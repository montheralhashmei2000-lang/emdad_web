import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ids } from '../../core/ids';
import { usePerm, type Perm } from '../../core/security/perm';
import { useImdColors } from '../../core/theme/imd_theme';
import {
  ImdCheckbox,
  ImdDateField,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdLd,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdCol,
  ImdIconButton,
  ImdNote,
  ImdPanel,
  ImdSegmented,
  ImdSelect,
  ImdTab,
  ImdTable,
  imdConfirm,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  AppDatabase,
  Facility,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { MealPlanRepo } from '../../data/repos/meal_plan_repo';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import {
  DishMealSet,
  DishMenu,
  DishPlanEngine,
  DishRate,
  MealDish,
} from '../../domain/meal_dishes';
import {
  MealPlanRules,
  MealType,
  StandardMap,
  StandardRations,
  StdPlanKind,
} from '../../domain/meal_plan';
import { GuideCatalogItem, SupplyGuide } from '../../domain/supply_guide';
import { OwnedControllers } from './owned_controllers';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface MealDishesViewProps {
  readonly db: AppDatabase;
  readonly writable: boolean;
  readonly actor?: string;
}

/// «الأطباق الأساسية» في خطط الوجبات: مكتبة الأطباق، والقائمة الأسبوعية (طبق كل يومٍ
/// ووجبة)، وتوزيع التوابع على الوجبات. والكميات كلها من الاستحقاق ([DishPlanEngine]).
export function MealDishesView({
  db,
  writable,
  actor = '',
}: MealDishesViewProps) {
  const perm = usePerm();
  const c = useImdColors();
  const dirtyFlag = useImdPageDirtyFlag();
  const repo = useMemo(() => new MealPlanRepo(db), [db]);

  const [menu, setMenu] = useState<DishMenu>(DishMenu.empty);
  const [rates, setRates] = useState<readonly DishRate[]>([]);
  const [groups, setGroups] = useState<EntitlementGroups>(
    EntitlementGroups.none,
  );
  const [map, setMap] = useState<StandardMap>(StandardMap.empty);
  const [mealSet, setMealSet] = useState<DishMealSet>(DishMealSet.standard);
  const [loading, setLoading] = useState<boolean>(true);
  const [dirty, setDirty] = useState<boolean>(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const nextMenu = await repo.dishMenu();
    const nextRates = await repo.dishRates();
    const nextGroups = await new DailyRepo(db).entitlementGroups();
    const nextMap = await new MealDispatchRepo(db).standardMap();
    if (!mountedRef.current) return;
    setMenu(nextMenu);
    setRates(nextRates);
    setGroups(nextGroups);
    setMap(nextMap);
    setLoading(false);
    setDirty(false);
  }, [db, repo]);

  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = useCallback(
    (key: string): string => {
      for (const r of rates) {
        if (r.key === key) return r.name;
      }
      return groups.byKey(key)?.name ?? key;
    },
    [rates, groups],
  );

  const change = useCallback(
    (m: DishMenu) => {
      setMenu(m);
      setDirty(true);
      ImdPageDirty.mark(dirtyFlag);
    },
    [dirtyFlag],
  );

  const save = async () => {
    await repo.saveDishMenu(menu, { actor });
    if (!mountedRef.current) return;
    setDirty(false);
    showImdToast('✔ حُفظت الأطباق والقائمة الأسبوعية');
  };

  const suggest = async (set: DishMealSet) => {
    const s = DishPlanEngine.fromTemplate(set, map, groups, {
      nameOfKey: nameOf,
    });
    if (s.dishes.length === 0) {
      showImdToast(
        '✖ لا مكوّنات قياسية مربوطة بأصناف — اربطها من «نسب الاستحقاق» أولًا',
        { error: true },
      );
      return;
    }
    const replace =
      menu.dishes.length === 0 ||
      (await imdConfirm(
        `تُضاف ${nf(s.dishes.length)} طبقًا من ${set.label} وتُملأ أيام ${set.label} في القائمة الأسبوعية بها. متابعة؟`,
      ));
    if (!replace || !mountedRef.current) return;
    const ids = new Set(menu.dishes.map((d) => d.id));
    change(
      menu.copyWith({
        dishes: [...menu.dishes, ...s.dishes.filter((d) => !ids.has(d.id))],
        weekly: { ...menu.weekly, ...s.weekly },
      }),
    );
  };

  /// «معيار 4 — الدليل التمويني»: ستة أطباق، والقائمة الأسبوعية للوجبات الثلاث (السبت
  /// إلى الجمعة)، وأوزان التوابع — على أصناف الجهة ومجموعاتها المحفوظة. أطباق الجهة
  /// الأخرى وخانات رمضان تبقى. تُراجَع ثم تُحفظ.
  const applyGuide = async () => {
    const items = await new CatalogRepo(db).items();
    if (!mountedRef.current) return;
    const plan = SupplyGuide.plan(
      items.map(
        (i) =>
          new GuideCatalogItem({
            id: i.id,
            code: i.code,
            name: i.name,
            baseUnit: i.baseUnit,
          }),
      ),
    );
    // المجموعات المحفوظة هي ما يُحتسب: طبقٌ يشير إلى مجموعة دليلٍ لم تُحفظ بعد يُنبَّه إليه.
    const missingGroups = plan.groups
      .filter((g) => groups.byKey(g.key) === null)
      .map((g) => g.name);
    const guideMenu = plan.menu;
    if (guideMenu.dishes.length === 0) {
      showImdToast('✖ لا صنف يطابق أطباق الدليل التمويني', { error: true });
      return;
    }
    const rated = new Set(rates.map((r) => r.key));
    const unratedSet = new Set<string>();
    for (const d of guideMenu.dishes) {
      for (const k of d.components) {
        if (!rated.has(k)) {
          unratedSet.add(
            groups.byKey(k)?.name ?? plan.entitlements[k]?.item.name ?? k,
          );
        }
      }
    }
    const unrated = Array.from(unratedSet);
    const confirmed = await imdConfirm(
      `تطبيق ${SupplyGuide.label} على الأطباق؟\n` +
        `• ${nf(guideMenu.dishes.length)} أطباق: ${guideMenu.dishes.map((d) => d.name).join('، ')}.\n` +
        '• القائمة الأسبوعية للإفطار والغداء والعشاء من السبت إلى الجمعة (تُستبدل خاناتها؛ رمضان يبقى).\n' +
        `• أوزان ${nf(Object.keys(guideMenu.baseWeights).length)} من التوابع على الوجبات.` +
        `${
          missingGroups.length === 0
            ? ''
            : `\n⚠ مجموعاتٌ لم تُحفظ بعد: ${missingGroups.join('، ')} — ادمج «معيار 4» في نسب الاستحقاق أولًا.`
        }` +
        `${
          unrated.length === 0
            ? ''
            : `\n⚠ مكوّناتٌ بلا مقرر محفوظ (لا يُولَّد لها سطر): ${unrated.slice(0, 8).join('، ')}.`
        }`,
    );
    if (!confirmed || !mountedRef.current) return;
    change(SupplyGuide.mergeMenu(menu, guideMenu));
    setMealSet(DishMealSet.standard);
    showImdToast('✔ طُبِّق الدليل التمويني على الأطباق — راجعها ثم احفظ');
  };

  // ───────────────────────── الأطباق

  const editDish = async (d?: MealDish) => {
    const out = await showDishEditor({ dish: d, rates });
    if (out === null || !mountedRef.current) return;
    const list = [...menu.dishes.filter((x) => x.id !== out.id), out];
    change(menu.copyWith({ dishes: list }));
  };

  const deleteDish = async (d: MealDish) => {
    const used = Object.values(menu.weekly).filter((v) =>
      v.includes(d.id),
    ).length;
    const confirmed = await imdConfirm(
      `حذف الطبق «${d.name}»؟${
        used > 0 ? `\nيُرفع من ${nf(used)} خانة في القائمة الأسبوعية.` : ''
      }`,
      { ok: 'حذف', danger: true },
    );
    if (!confirmed || !mountedRef.current) return;
    const nextWeekly: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(menu.weekly)) {
      const kept = v.filter((id) => id !== d.id);
      if (kept.length > 0) nextWeekly[k] = kept;
    }
    change(
      menu.copyWith({
        dishes: menu.dishes.filter((x) => x.id !== d.id),
        weekly: nextWeekly,
      }),
    );
  };

  // ───────────────────────── القائمة الأسبوعية

  const editCell = async (idx: number, meal: string) => {
    const key = DishMenu.slot(idx, meal);
    const picked = await pickDishes({
      title: `${StandardRations.weeklyDayNames[idx]} — ${MealType.label(meal)}`,
      dishes: menu.dishes.filter((d) => d.fits(meal)),
      selected: menu.weekly[key] ?? [],
    });
    if (picked === null || !mountedRef.current) return;
    const weekly: Record<string, readonly string[]> = { ...menu.weekly };
    if (picked.length === 0) {
      delete weekly[key];
    } else {
      weekly[key] = picked;
    }
    change(menu.copyWith({ weekly }));
  };

  // ───────────────────────── التوابع

  const editWeights = async (r: DishRate) => {
    const current =
      menu.baseWeights[r.key] ??
      DishPlanEngine.defaultWeights(r.key, mealSet, map, groups);
    const out = await showWeightsEditor({ rate: r, set: mealSet, current });
    if (out === null || !mountedRef.current) return;
    const all: Record<string, Readonly<Record<string, number>>> = {
      ...menu.baseWeights,
    };
    if (Object.keys(out).length === 0) {
      delete all[r.key];
    } else {
      all[r.key] = out;
    }
    change(menu.copyWith({ baseWeights: all }));
  };

  const weightsText = (r: DishRate): string => {
    const custom = menu.baseWeights[r.key];
    const w =
      custom ?? DishPlanEngine.defaultWeights(r.key, mealSet, map, groups);
    const used: [string, number][] = [];
    let sum = 0;
    for (const [k, v] of Object.entries(w)) {
      if (mealSet.meals.includes(k)) {
        used.push([k, v]);
        sum += v;
      }
    }
    if (sum <= 0) return `— لا يُصرف في ${mealSet.label}`;
    return (
      `${used
        .map(
          ([k, v]) =>
            `${MealType.label(k)} ${nf(dartRound((v / sum) * 1000) / 10)}٪`,
        )
        .join('، ')}` + `${custom === undefined ? ' (تلقائي)' : ''}`
    );
  };

  const renderCell = (idx: number, meal: string, w: boolean) => {
    const ids = menu.weekly[DishMenu.slot(idx, meal)] ?? [];
    const names = ids.map((id) => menu.dish(id)?.name ?? id);
    return (
      <div className="inline-flex items-center gap-1">
        <span
          className="min-w-0"
          style={{ color: (names.length === 0 ? c.faint : c.text).css }}
        >
          {names.length === 0 ? '—' : names.join(' + ')}
        </span>
        {w && (
          <ImdIconButton
            icon="edit"
            tooltip="اختيار الطبق"
            onPressed={() => {
              void editCell(idx, meal);
            }}
            colors={c}
          />
        )}
      </div>
    );
  };

  if (loading) return <ImdLd text="⏳ جارٍ تحميل الأطباق…" colors={c} />;

  const w = writable;
  const comps = menu.componentKeys;
  const base = rates.filter((r) => !comps.has(r.key));
  const canDelete = perm.canDelete('mealPlans');

  return (
    <div className="flex flex-col items-stretch">
      <ImdICard colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdNote
            text={
              'حدِّد **الطبق الأساسي** لكل يومٍ ووجبة، والنظام يحسب مكوّناتها من الاستحقاق: مستحق مكوّن ' +
              'الطبق على مدى الخطة يُقسَم على مرات تقديمه، و**التوابع** (كل ما له مقرر وليس في طبق: الخبز والشاي ' +
              'والسكر والزيت والبهارات…) مقررها اليومي موزَّعٌ على الوجبات. والمجموعة تُوزَّع على أصنافها بنسبها.'
            }
            colors={c}
          />
          <div className="h-2" />
          <ImdNote
            text={
              rates.length === 0
                ? 'لا مقررات فعّالة بعد — اضبط «مقررات الأصناف» أو «مجموعات الاستحقاق» في نسب الاستحقاق؛ منها تُحسب الكميات.'
                : `المقررات الفعّالة: ${nf(rates.length)} (أصنافٌ ومجموعات) — مكوّنات أطباق: ${nf(
                    rates.filter((r) => comps.has(r.key)).length,
                  )}، توابع: ${nf(base.length)}.`
            }
            colors={c}
          />
          <div className="h-2" />
          <div className="flex flex-wrap gap-2">
            {w && (
              <>
                <ImdButton
                  label={dirty ? 'حفظ التعديلات' : 'حفظ'}
                  icon="save"
                  small
                  onPressed={
                    dirty
                      ? () => {
                          void save();
                        }
                      : null
                  }
                  colors={c}
                />
                <ImdButtonOutline
                  label="طبق جديد"
                  icon="plus-square"
                  small
                  onPressed={() => {
                    void editDish();
                  }}
                  colors={c}
                />
                <ImdButtonOutline
                  label="اقتراح من القالب القياسي"
                  icon="zap"
                  small
                  onPressed={() => {
                    void suggest(DishMealSet.standard);
                  }}
                  colors={c}
                />
                <ImdButtonOutline
                  label="اقتراح من قالب رمضان"
                  icon="zap"
                  small
                  onPressed={() => {
                    void suggest(DishMealSet.ramadan);
                  }}
                  colors={c}
                />
                <ImdButtonOutline
                  label="تطبيق الدليل التمويني (معيار 4)"
                  icon="zap"
                  small
                  onPressed={() => {
                    void applyGuide();
                  }}
                  colors={c}
                />
              </>
            )}
            <ImdButtonOutline
              label="تحديث"
              icon="refresh"
              small
              onPressed={() => {
                void load();
              }}
              colors={c}
            />
          </div>
        </div>
      </ImdICard>

      <ImdPanel
        title={`الأطباق الأساسية (${nf(menu.dishes.length)})`}
        icon="utensils"
        colors={c}
      >
        <ImdTable
          empty="لا أطباق بعد — «طبق جديد» أو «اقتراح من القالب القياسي»"
          columns={[
            new ImdCol('الطبق'),
            new ImdCol('الوجبات'),
            new ImdCol('المكوّنات'),
            ...(w ? [new ImdCol('', { center: true })] : []),
          ]}
          pageSize={50}
          colors={c}
          rows={menu.dishes.map((d) => [
            <span key="name" className="font-semibold">
              {d.name}
            </span>,
            <span key="meals">
              {d.meals.length === 0
                ? 'كل الوجبات'
                : d.meals.map(MealType.label).join('، ')}
            </span>,
            <span key="comps">{d.components.map(nameOf).join('، ')}</span>,
            ...(w
              ? [
                  <div key="acts" className="inline-flex items-center gap-1">
                    <ImdIconButton
                      icon="edit"
                      tooltip="تعديل الطبق"
                      onPressed={() => {
                        void editDish(d);
                      }}
                      colors={c}
                    />
                    {canDelete && (
                      <ImdIconButton
                        icon="trash"
                        tooltip="حذف الطبق"
                        onPressed={() => {
                          void deleteDish(d);
                        }}
                        colors={c}
                      />
                    )}
                  </div>,
                ]
              : []),
          ])}
        />
      </ImdPanel>

      <ImdPanel title="القائمة الأسبوعية" icon="calendar" colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdSegmented<DishMealSet>
            tabs={DishMealSet.values.map((s) => new ImdTab(s, s.label))}
            value={mealSet}
            onChanged={setMealSet}
            colors={c}
          />
          <div className="h-2" />
          <ImdTable
            columns={[
              new ImdCol('اليوم'),
              ...mealSet.meals.map((m) => new ImdCol(MealType.label(m))),
            ]}
            colors={c}
            rows={Array.from({ length: 7 }, (_, idx) => [
              <span key="day" className="font-semibold">
                {StandardRations.weeklyDayNames[idx]}
              </span>,
              ...mealSet.meals.map((m) => renderCell(idx, m, w)),
            ])}
          />
        </div>
      </ImdPanel>

      <ImdPanel
        title={`التوابع وتوزيعها على الوجبات (${nf(base.length)})`}
        icon="scale"
        colors={c}
      >
        <ImdTable
          empty="لا توابع — كل المقررات مكوّناتٌ في أطباق"
          columns={[
            new ImdCol('الصنف / المجموعة'),
            new ImdCol('المقرر الشهري للفرد', { numeric: true }),
            new ImdCol('التوزيع على الوجبات'),
            ...(w ? [new ImdCol('', { center: true })] : []),
          ]}
          pageSize={50}
          colors={c}
          rows={base.map((r) => [
            <span key="name">{r.name}</span>,
            <span key="monthly">
              {nf(r.monthly)} {r.unit}
            </span>,
            <span key="weights">{weightsText(r)}</span>,
            ...(w
              ? [
                  <ImdIconButton
                    key="edit"
                    icon="sliders"
                    tooltip="توزيع الوجبات"
                    onPressed={() => {
                      void editWeights(r);
                    }}
                    colors={c}
                  />,
                ]
              : []),
          ])}
        />
      </ImdPanel>
    </div>
  );
}

interface DishEditorState {
  name: string;
  meals: Set<string>;
  comps: Set<string>;
  q: string;
}

function DishEditorBody({
  state,
  initialName,
  rates,
  colors: c,
}: {
  readonly state: DishEditorState;
  readonly initialName: string;
  readonly rates: readonly DishRate[];
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="اسم الطبق" colors={c}>
        <OwnedControllers
          initial={[initialName]}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              hint="مثال: جبن وحلاوة"
              onChanged={(v) => {
                state.name = v.trim();
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled label="يصلح لوجبات (بلا اختيار ⇒ كلها)" colors={c}>
        <div className="flex flex-wrap gap-x-3.5 gap-y-1">
          {MealType.all.map((m) => (
            <ImdCheckbox
              key={m}
              value={state.meals.has(m)}
              label={MealType.label(m)}
              onChanged={(v) => {
                if (v) state.meals.add(m);
                else state.meals.delete(m);
                bump();
              }}
              colors={c}
            />
          ))}
        </div>
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled
        label={`المكوّنات (${nf(state.comps.size)}) — من المقررات الفعّالة: صنفٌ أو مجموعة استحقاق`}
        colors={c}
      >
        <OwnedControllers
          initial={['']}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              hint="بحث…"
              onChanged={(v) => {
                state.q = v.trim();
                bump();
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-1.5" />
      <div className="max-h-[300px] overflow-y-auto">
        <div className="flex flex-col items-stretch">
          {rates.length === 0 && (
            <ImdNote
              text="لا مقررات فعّالة — اضبط نسب الاستحقاق أو مجموعاتها أولًا."
              colors={c}
            />
          )}
          {rates
            .filter((r) => state.q.length === 0 || r.name.includes(state.q))
            .map((r) => (
              <ImdCheckbox
                key={r.key}
                value={state.comps.has(r.key)}
                label={`${EntitlementGroups.isGroupKey(r.key) ? 'مجموعة: ' : ''}${r.name} — ${nf(r.monthly)} ${r.unit} شهريًّا`}
                onChanged={(v) => {
                  if (v) state.comps.add(r.key);
                  else state.comps.delete(r.key);
                  bump();
                }}
                colors={c}
              />
            ))}
        </div>
      </div>
    </div>
  );
}

/// محرّر طبق: اسمه ووجباته ومكوّناته (من المقررات الفعّالة). `null` ⇒ أُلغي.
export async function showDishEditor({
  dish,
  rates,
}: {
  readonly dish?: MealDish | null;
  readonly rates: readonly DishRate[];
}): Promise<MealDish | null> {
  const initialName = dish?.name ?? '';
  const state: DishEditorState = {
    name: initialName,
    meals: new Set(dish?.meals ?? []),
    comps: new Set(dish?.components ?? []),
    q: '',
  };
  const ok = await showImdModal<boolean>({
    title: dish == null ? 'طبق جديد' : `تعديل الطبق «${dish.name}»`,
    icon: 'utensils',
    maxWidth: 640,
    builder: (ctx) => (
      <DishEditorBody
        state={state}
        initialName={initialName}
        rates={rates}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="تم"
          icon="check"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  if (ok !== true) return null;
  if (state.name.length === 0 || state.comps.size === 0) {
    showImdToast('✖ اكتب اسم الطبق واختر مكوّنًا واحدًا على الأقل', {
      error: true,
    });
    return null;
  }
  return new MealDish({
    id: dish?.id ?? Ids.next('dish'),
    name: state.name,
    meals: MealType.all.filter((m) => state.meals.has(m)),
    components: rates
      .filter((r) => state.comps.has(r.key))
      .map((r) => r.key),
  });
}

function PickDishesBody({
  picked,
  dishes,
  colors: c,
}: {
  readonly picked: Set<string>;
  readonly dishes: readonly MealDish[];
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      {dishes.length === 0 ? (
        <ImdNote
          text="لا أطباق تصلح لهذه الوجبة — عرّفها في تبويب «الأطباق الأساسية»."
          colors={c}
        />
      ) : (
        dishes.map((d) => (
          <ImdCheckbox
            key={d.id}
            value={picked.has(d.id)}
            label={d.name}
            onChanged={(v) => {
              if (v) picked.add(d.id);
              else picked.delete(d.id);
              bump();
            }}
            colors={c}
          />
        ))
      )}
      <div className="h-2" />
      <ImdNote
        text="أكثر من طبق في الوجبة جائز (جبن + حلاوة). وبلا طبق تبقى الوجبة بتوابعها وحدها."
        colors={c}
      />
    </div>
  );
}

/// اختيار أطباق خانة (يومٍ ووجبة). `null` ⇒ أُلغي، وقائمةٌ فارغة ⇒ بلا طبق.
export async function pickDishes({
  title,
  dishes,
  selected,
}: {
  readonly title: string;
  readonly dishes: readonly MealDish[];
  readonly selected: readonly string[];
}): Promise<string[] | null> {
  const picked = new Set<string>(selected);
  const ok = await showImdModal<boolean>({
    title: `الطبق الأساسي — ${title}`,
    icon: 'utensils',
    maxWidth: 520,
    builder: (ctx) => (
      <PickDishesBody picked={picked} dishes={dishes} colors={ctx.colors} />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="تم"
          icon="check"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  if (ok !== true) return null;
  return dishes.filter((d) => picked.has(d.id)).map((d) => d.id);
}

/// أوزان تابعٍ على وجبات المجموعة. `null` ⇒ أُلغي، وفارغة ⇒ العودة إلى التلقائي.
export async function showWeightsEditor({
  rate,
  set,
  current,
}: {
  readonly rate: DishRate;
  readonly set: DishMealSet;
  readonly current: Readonly<Record<string, number>>;
}): Promise<Record<string, number> | null> {
  const values: Record<string, string> = {};
  for (const m of set.meals) {
    values[m] = `${current[m] ?? 0}`;
  }
  let reset = false;
  const ok = await showImdModal<boolean>({
    title: `توزيع «${rate.name}» على وجبات ${set.label}`,
    icon: 'sliders',
    maxWidth: 520,
    builder: (ctx) => (
      <div className="flex flex-col items-stretch">
        <ImdNote
          text="أوزانٌ نسبية: ١ و١ = مناصفة، و٠ = لا يُصرف في الوجبة. المقرر اليومي يُقسم بها."
          colors={ctx.colors}
        />
        <div className="h-2" />
        <OwnedControllers
          initial={set.meals.map((m) => values[m])}
          builder={(cs) => (
            <ImdF2>
              {set.meals.map((m, i) => (
                <ImdLabeled key={m} label={MealType.label(m)} colors={ctx.colors}>
                  <ImdFld
                    controller={cs[i]}
                    number
                    onChanged={(v) => {
                      values[m] = v;
                    }}
                    colors={ctx.colors}
                  />
                </ImdLabeled>
              ))}
            </ImdF2>
          )}
        />
      </div>
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButtonOutline
          label="التلقائي"
          onPressed={() => {
            reset = true;
            ctx.close(true);
          }}
          colors={ctx.colors}
        />
        <ImdButton
          label="تم"
          icon="check"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  if (ok !== true) return null;
  if (reset) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(values)) {
    const parsed = tryParseDouble(v);
    if (parsed !== null && parsed > 0) {
      out[k] = parsed;
    }
  }
  return out;
}

/// طلب خطةٍ من قائمة الأطباق.
export class DishPlanRequest {
  readonly name: string;
  readonly start: string;
  readonly days: number;
  readonly set: DishMealSet;
  readonly facilityId: string;
  readonly warehouse: string;

  constructor({
    name,
    start,
    days,
    set,
    facilityId = '',
    warehouse = '',
  }: {
    readonly name: string;
    readonly start: string;
    readonly days: number;
    readonly set: DishMealSet;
    readonly facilityId?: string;
    readonly warehouse?: string;
  }) {
    this.name = name;
    this.start = start;
    this.days = days;
    this.set = set;
    this.facilityId = facilityId;
    this.warehouse = warehouse;
  }
}

interface DishPlanDialogState {
  kind: StdPlanKind;
  set: DishMealSet;
  start: string;
  facilityId: string;
  warehouse: string;
  typed: string;
}

function DishPlanDialogBody({
  state,
  facilities,
  warehouses,
  canWh,
  colors: c,
}: {
  readonly state: DishPlanDialogState;
  readonly facilities: readonly Facility[];
  readonly warehouses: readonly Warehouse[];
  readonly canWh: (w: string) => boolean;
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdF2>
        <ImdLabeled label="الوجبات" colors={c}>
          <ImdSelect<DishMealSet>
            items={DishMealSet.values.map((s) => [s, s.label] as const)}
            value={state.set}
            onChanged={(v) => {
              state.set = v ?? state.set;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المدة" colors={c}>
          <ImdSelect<StdPlanKind>
            items={StdPlanKind.values.map((k) => [k, k.label] as const)}
            value={state.kind}
            onChanged={(v) => {
              state.kind = v ?? state.kind;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="تاريخ البداية" colors={c}>
          <ImdDateField
            value={state.start}
            onChanged={(v) => {
              state.start = v;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المطبخ / الفرن" colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— الوحدة كلها —'] as const,
              ...facilities.map((f) => [f.id, f.name] as const),
            ]}
            value={state.facilityId}
            onChanged={(v) => {
              state.facilityId = v ?? '';
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المستودع المصروف منه" colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— بلا تحديد —'] as const,
              ...warehouses
                .filter((w) => canWh(w.name))
                .map((w) => [w.name, w.name] as const),
            ]}
            value={state.warehouse}
            onChanged={(v) => {
              state.warehouse = v ?? '';
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-2.5" />
      <ImdLabeled label="اسم الخطة (فارغ = اسمٌ تلقائي)" colors={c}>
        <OwnedControllers
          initial={['']}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              onChanged={(v) => {
                state.typed = v.trim();
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdNote
        text={
          'كل يومٍ أطباقُ يومه من القائمة الأسبوعية، والكميات من الاستحقاق: مستحق المدة لكل مكوّن طبقٍ ' +
          'مقسومًا على مرات تقديمه، والتوابع بمقررها اليومي. وتغيير طبق أي يوم بعدها يعيد الحساب.'
        }
        colors={c}
      />
    </div>
  );
}

/// نافذة «خطة من قائمة الأطباق». `null` ⇒ أُلغي.
export async function showDishPlanDialog({
  facilities,
  warehouses,
  perm,
}: {
  readonly facilities: readonly Facility[];
  readonly warehouses: readonly Warehouse[];
  readonly perm?: Perm | null;
}): Promise<DishPlanRequest | null> {
  const canWh = (w: string): boolean => (perm ? perm.canWh(w) : true);
  const state: DishPlanDialogState = {
    kind: StdPlanKind.monthly,
    set: DishMealSet.standard,
    start: MealPlanRules.ymd(new Date()),
    facilityId: '',
    warehouse: '',
    typed: '',
  };
  const ok = await showImdModal<boolean>({
    title: 'خطة من قائمة الأطباق',
    icon: 'utensils',
    maxWidth: 620,
    builder: (ctx) => (
      <DishPlanDialogBody
        state={state}
        facilities={facilities}
        warehouses={warehouses}
        canWh={canWh}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="توليد الخطة"
          icon="zap"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  if (ok !== true) return null;
  return new DishPlanRequest({
    name:
      state.typed.length === 0
        ? `قائمة الأطباق — ${state.set.label} — ${state.kind.label} — ${state.start}`
        : state.typed,
    start: state.start,
    days: state.kind.days,
    set: state.set,
    facilityId: state.facilityId,
    warehouse: state.warehouse,
  });
}
