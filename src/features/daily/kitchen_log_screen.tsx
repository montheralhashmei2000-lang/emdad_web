import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import type { ImdColor, ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdIconButton,
  ImdNote,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTab,
  ImdTone,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Entitlement,
  Facility,
  Item,
  KitchenLog,
} from '../../data/db/app_database';
import { CatalogRepo, ItemUnit } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { MealPlanFull, MealPlanRepo } from '../../data/repos/meal_plan_repo';
import { PermAction } from '../../domain/access_control';
import {
  VarianceIndicator,
  VarianceLevel,
  varianceLevelLabel,
} from '../../domain/entitlement_actual';
import { MealPlanCalc } from '../../domain/meal_plan';
import { DispensePolicy } from '../../domain/ration_dispenser';
import { MealHeadcount } from '../../domain/strength';
import {
  ImdDocCard,
  ImdItemPicker,
  ImdReadonlyField,
  ImdRowLabel,
  ImdRvRow,
  imdToday,
} from '../inventory/doc_kit';
import { RationVarianceView } from './ration_variance_view';

/// أسماء الوجبات — بلا رموز تعبيرية لأن القوائم المنسدلة تعرض نصًا عاديًا.
const MEALS: Readonly<Record<string, string>> = {
  BREAKFAST: 'فطور',
  LUNCH: 'غداء',
  DINNER: 'عشاء',
  SUHOOR: 'سحور',
  IFTAR: 'إفطار رمضان',
};

const MEAL_ENTRIES: readonly (readonly [string, string])[] = Object.entries(MEALS);

const KITCHEN_LOG_TABS = [
  new ImdTab('form', 'تسجيل استهلاك وجبة', { icon: 'file' }),
  new ImdTab('hist', 'السجل والمقارنات', { icon: 'clipboard' }),
  new ImdTab('variance', 'مؤشر الانحراف', { icon: 'chart' }),
] as const;

const FALLBACK_UNITS: readonly ItemUnit[] = [new ItemUnit({ name: '—', factor: 1 })];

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

class KitchenLogRowState {
  readonly key: number;
  itemId = '';
  unitName = '';
  readonly qty = new ImdTextController();

  constructor(key: number) {
    this.key = key;
  }

  dispose(): void {
    this.qty.dispose();
  }
}

export interface KitchenLogScreenProps {
  readonly embedded?: boolean;
}

/// سجل التشغيل والطهي اليومي — نقل `renderKitchenLog()`:
/// تبويب تسجيل استهلاك وجبة (بيانات الوجبة + سطور الأصناف مع مقارنة فورية بالمقرر)،
/// وتبويب السجل والمقارنات (بطاقات مجمّعة بالمطبخ + التاريخ + الوجبة).
/// القوة المستفيدة تُحسب للمطبخ بتاريخ اليوم المحدد وحده — وبقوة الوجبة إن أُدخلت.
///
/// **المتوقَّع من الخطة لا من المقرر حين توجد خطة:** الوجبة الواحدة كانت تُقارن
/// بحصة اليوم كله من المقرر (المقرر الشهري ÷ ٣٠ × القوة)، فيظهر غداءٌ طُبخ كما
/// خُطط له «توفيرًا» بثلثي الحصة. الآن: خطةٌ نشطة تغطي اليوم والوجبة ⇒ المتوقَّع
/// كمية الخطة للفرد × قوة الوجبة (والبديل بكمية بديله)؛ وإلا المقرر اليومي كما كان.
export function KitchenLogScreen({ embedded = false }: KitchenLogScreenProps = {}) {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);
  const daily = useMemo(() => (db ? new DailyRepo(db) : null), [db]);

  const notesRef = useRef<ImdTextController | null>(null);
  const histQRef = useRef<ImdTextController | null>(null);
  const nextRowKeyRef = useRef(1);
  const rowsRef = useRef<KitchenLogRowState[] | null>(null);

  if (notesRef.current === null) notesRef.current = new ImdTextController();
  if (histQRef.current === null) histQRef.current = new ImdTextController();
  if (rowsRef.current === null) {
    rowsRef.current = [new KitchenLogRowState(nextRowKeyRef.current++)];
  }

  const notesCtrl = notesRef.current;
  const histQCtrl = histQRef.current;
  const rows = rowsRef.current;

  const [, setTick] = useState(0);
  const bump = useCallback(() => setTick((t) => t + 1), []);

  const [items, setItems] = useState<readonly Item[]>([]);
  const [facilities, setFacilities] = useState<readonly Facility[]>([]);
  const [entitlements, setEntitlements] = useState<readonly Entitlement[]>([]);
  const [hist, setHist] = useState<readonly KitchenLog[]>([]);

  const [tab, setTab] = useState<string>('form');
  const [date, setDate] = useState<string>(() => imdToday());
  const [facilityId, setFacilityId] = useState<string>('');
  const [meal, setMeal] = useState<string>('LUNCH');

  /// قوة الوجبة المختارة (المدخَلة لها، وإلا قوة اليوم).
  const [strength, setStrength] = useState<number>(0);
  const [mealHc, setMealHc] = useState<MealHeadcount>(
    () => new MealHeadcount({ dayTotal: 0 }),
  );
  const [plan, setPlan] = useState<MealPlanFull | null>(null);
  const [policy, setPolicy] = useState<DispensePolicy>(DispensePolicy.defaults);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const facilityIdRef = useRef(facilityId);
  const dateRef = useRef(date);
  const mealRef = useRef(meal);
  facilityIdRef.current = facilityId;
  dateRef.current = date;
  mealRef.current = meal;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      notesCtrl.dispose();
      histQCtrl.dispose();
      if (rowsRef.current !== null) {
        for (const r of rowsRef.current) {
          r.dispose();
        }
      }
    };
  }, [notesCtrl, histQCtrl]);

  const writable = perm.admin || perm.manage('kitchenLog');

  /// `klogRefreshStrength()` — قوة اليوم والوجبات، والخطة النشطة على المرفق.
  const refreshStrength = useCallback(
    async (facId: string, day: string, currentMeal: string) => {
      if (!db || !daily) return;
      if (facId.length === 0 || day.length === 0) {
        setStrength(0);
        setPlan(null);
        return;
      }
      const [meals, activePlan] = await Promise.all([
        daily.mealStrength(facId, day),
        new MealPlanRepo(db).activeOn(day, { facilityId: facId }),
      ]);
      if (!mountedRef.current) return;
      setMealHc(meals);
      setStrength(meals.forMeal(currentMeal));
      setPlan(activePlan);
    },
    [db, daily],
  );

  /// `klogFetchAll()`
  const load = useCallback(async () => {
    if (!db || !catalog || !daily) return;
    const [nextItems, nextFacilities, nextEnts, nextHist, nextPolicy] =
      await Promise.all([
        catalog.items(),
        catalog.facilities(),
        daily.entitlements(),
        daily.kitchenLogs(),
        new MealDispatchRepo(db).policy(),
      ]);
    if (!mountedRef.current) return;
    // مطابخ نطاق المستخدم وأفرانه وحدها: المرفق يتبع مستودعه (`canWh`؛ مرفقٌ
    // بلا مستودع يبقى للجميع كما كان).
    const own = nextFacilities.filter((f) => perm.canWh(f.warehouse));
    const ownIds = new Set(own.map((f) => f.id));
    setItems(nextItems);
    setFacilities(own);
    setEntitlements(nextEnts);
    setHist(
      nextHist.filter((h) => h.facilityId.length === 0 || ownIds.has(h.facilityId)),
    );
    setPolicy(nextPolicy);
    setLoading(false);
    await refreshStrength(facilityIdRef.current, dateRef.current, mealRef.current);
  }, [db, catalog, daily, perm, refreshStrength]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  /// المتوقَّع من الخطة للوجبة المختارة (الصنف ⇦ الأساس) — فارغ بلا خطة تغطيها.
  const planExpect = useMemo<Record<string, number>>(() => {
    if (plan === null) return {};
    return MealPlanCalc.mealExpectation({
      entries: plan.domainEntries,
      date,
      mealType: meal,
      persons: strength,
    });
  }, [plan, date, meal, strength]);

  const itemById = useCallback(
    (id: string): Item | null => {
      for (const it of items) {
        if (it.id === id) return it;
      }
      return null;
    },
    [items],
  );

  const entOf = useCallback(
    (itemId: string): Entitlement | null => {
      for (const e of entitlements) {
        if (e.itemId === itemId) return e;
      }
      return null;
    },
    [entitlements],
  );

  const unitsOf = useCallback(
    (it: Item | null): readonly ItemUnit[] => {
      if (it === null || !catalog) return FALLBACK_UNITS;
      const list = catalog.unitsOf(it);
      return list.length > 0 ? list : FALLBACK_UNITS;
    },
    [catalog],
  );

  const factorOf = useCallback(
    (it: Item | null, unitName: string): number => {
      for (const u of unitsOf(it)) {
        if (u.name === unitName) return u.factor <= 0 ? 1 : u.factor;
      }
      return 1;
    },
    [unitsOf],
  );

  /// المقرر اليومي بوحدة الأساس = (المقرر الشهري ÷ 30) × قوة اليوم — `entBaseQty(ent,it)/30*strength`.
  const expectedBase = useCallback(
    (e: Entitlement): number =>
      ((e.qtyPerPerson * (e.measureFactor <= 0 ? 1 : e.measureFactor)) / 30.0) *
      mealHc.dayTotal,
    [mealHc.dayTotal],
  );

  /// المتوقَّع لصنف ومصدره: من الخطة إن كان في وجبتها، وإلا المقرر اليومي.
  const expectedFor = useCallback(
    (itemId: string): { readonly base: number; readonly fromPlan: boolean } | null => {
      if (Object.keys(planExpect).length > 0) {
        const v = planExpect[itemId];
        // خطةٌ تغطي الوجبة ولم تذكر الصنف: لم يكن متوقَّعًا — صفرٌ يُظهر صرفه تجاوزًا.
        return { base: v ?? 0, fromPlan: true };
      }
      const ent = entOf(itemId);
      if (ent === null || ent.qtyPerPerson === 0 || mealHc.dayTotal === 0) {
        return null;
      }
      return { base: expectedBase(ent), fromPlan: false };
    },
    [planExpect, entOf, mealHc.dayTotal, expectedBase],
  );

  const levelOf = useCallback(
    (expected: number, actual: number): VarianceLevel =>
      VarianceIndicator.classify({
        standard: expected,
        actual,
        tolerance: policy.tolerancePct,
        under: policy.underPct,
      }),
    [policy.tolerancePct, policy.underPct],
  );

  const levelColor = useCallback(
    (l: VarianceLevel): ImdColor => {
      switch (l) {
        case VarianceLevel.normal:
          return c.success;
        case VarianceLevel.underIssued:
          return c.warn;
        case VarianceLevel.overIssued:
          return c.danger;
      }
    },
    [c],
  );

  /// `klogCalcRow(rowEl)` — نص المقارنة تحت اختيار الصنف.
  const rowMeta = (
    r: KitchenLogRowState,
  ): readonly [text: string, color: ImdColor | null] => {
    const it = itemById(r.itemId);
    if (it === null) return ['', null];
    const factor = factorOf(it, r.unitName);
    const actualBase = (tryParseDouble(r.qty.text) ?? 0) * factor;
    const exp = expectedFor(r.itemId);
    if (exp === null || strength === 0) {
      return [
        `المستهلك: ${nf(actualBase)} ${it.baseUnit} (لا يوجد مقرر/قوة لمقارنته)`,
        null,
      ];
    }
    const expected = exp.base;
    const diff = actualBase - expected;
    const pct = expected === 0 ? 0.0 : dartRound((diff / expected) * 1000) / 10;
    const level = levelOf(expected, actualBase);
    return [
      `${exp.fromPlan ? 'المتوقَّع من الخطة' : 'المقرر اليومي'}: ${nf(dartRound(expected * 100) / 100)} ${it.baseUnit} — ` +
        `الفرق: ${diff > 0 ? '+' : ''}${nf(dartRound(diff * 100) / 100)} (${nf(pct)}%) — ${varianceLevelLabel(level)}`,
      actualBase === 0 ? null : levelColor(level),
    ];
  };

  /// `klogSave()`
  const save = useCallback(async () => {
    if (!daily) return;
    if (!perm.guard('kitchenLog', PermAction.create)) return;
    if (facilityId.length === 0) {
      showImdToast('✖ اختر المطبخ/الفرن', { error: true, colors: c });
      return;
    }
    if (date.length === 0) {
      showImdToast('✖ اختر التاريخ', { error: true, colors: c });
      return;
    }
    const fac = facilities.find((f) => f.id === facilityId);
    const out: Array<
      readonly [KitchenLogRowState, Item, number, number]
    > = [];
    for (const r of rows) {
      if (r.itemId.length === 0) continue;
      const it = itemById(r.itemId);
      if (it === null) continue;
      const qty = tryParseDouble(r.qty.text) ?? 0;
      if (qty <= 0) {
        showImdToast(`✖ أدخل كمية مستهلكة صالحة للصنف ${it.name}`, {
          error: true,
          colors: c,
        });
        return;
      }
      const factor = factorOf(it, r.unitName);
      out.push([r, it, qty, qty * factor]);
    }
    if (out.length === 0) {
      showImdToast('✖ أضف صنفًا واحدًا على الأقل', { error: true, colors: c });
      return;
    }

    setSaving(true);
    await daily.atomic(async () => {
      for (const [r, it, qty, baseQty] of out) {
        const exp = strength === 0 ? null : expectedFor(it.id);
        await daily.saveKitchenLog({
          facilityId,
          facilityName: fac?.name ?? '',
          date,
          mealType: meal,
          strength,
          itemId: it.id,
          itemName: it.name,
          unitName: r.unitName,
          qty,
          baseQty,
          expectedBase: exp?.base ?? 0,
          notes: notesCtrl.text.trim(),
        });
      }
    });
    if (!mountedRef.current) return;
    setSaving(false);
    for (const r of rows) {
      r.dispose();
    }
    rows.length = 0;
    rows.push(new KitchenLogRowState(nextRowKeyRef.current++));
    imdSetText(notesCtrl, '');
    bump();
    showImdToast('✔ حُفظ سجل استهلاك الوجبة', { colors: c });
    await load();
  }, [
    daily,
    perm,
    facilityId,
    date,
    facilities,
    rows,
    itemById,
    factorOf,
    strength,
    expectedFor,
    meal,
    notesCtrl,
    c,
    bump,
    load,
  ]);

  const saveRef = useRef(save);
  const loadRef = useRef(load);
  const tabRef = useRef(tab);
  saveRef.current = save;
  loadRef.current = load;
  tabRef.current = tab;

  // Ctrl+S وF5 وCtrl+P لهذه الصفحة (CLAUDE.md §8 البند 24): تُسجَّل في خانة الصفحة
  // فلا تعمل إلا وهي الظاهرة.
  useEffect(() => {
    if (!screenActions) return;
    screenActions.register({
      onSave: () => {
        if (mountedRef.current && tabRef.current === 'form') {
          void saveRef.current();
        }
      },
      onRefresh: () => {
        if (mountedRef.current) {
          void loadRef.current();
        }
      },
    });
  }, [screenActions]);

  const renderForm = () => {
    if (!writable) {
      return (
        <ImdICard title="عرض فقط" icon="eye" colors={c}>
          <ImdLd text="تسجيل الاستهلاك متاح لمدير النظام" colors={c} />
        </ImdICard>
      );
    }
    if (facilities.length === 0) {
      return (
        <ImdICard colors={c}>
          <ImdLd
            text="لا مطابخ/أفران مسجلة — أضفها من شاشة «المطابخ والأفران»"
            colors={c}
          />
        </ImdICard>
      );
    }

    const hasPlanExpect = Object.keys(planExpect).length > 0;

    return (
      <div className="flex flex-col items-stretch">
        <ImdICard title="بيانات الوجبة" icon="clipboard" colors={c}>
          <div className="flex flex-col items-stretch">
            <ImdF2 cols={4}>
              <ImdLabeled label="المطبخ/الفرن *" size={11} colors={c}>
                <ImdSelect<string>
                  hint="— اختر المطبخ/الفرن —"
                  items={facilities.map((f) => [f.id, f.name] as const)}
                  value={facilityId.length === 0 ? null : facilityId}
                  onChanged={(v) => {
                    const next = v ?? '';
                    setFacilityId(next);
                    void refreshStrength(next, date, meal);
                  }}
                  colors={c}
                />
              </ImdLabeled>
              <ImdLabeled label="التاريخ" size={11} colors={c}>
                <ImdDateField
                  value={date}
                  onChanged={(v) => {
                    setDate(v);
                    void refreshStrength(facilityId, v, meal);
                  }}
                  colors={c}
                />
              </ImdLabeled>
              <ImdLabeled label="الوجبة" size={11} colors={c}>
                <ImdSelect<string>
                  items={MEAL_ENTRIES}
                  value={meal}
                  onChanged={(v) => {
                    const next = v ?? meal;
                    setMeal(next);
                    setStrength(mealHc.forMeal(next));
                  }}
                  colors={c}
                />
              </ImdLabeled>
              <ImdLabeled
                label={
                  mealHc.isExplicit(meal)
                    ? 'قوة الوجبة (المدخَلة)'
                    : 'القوة المستفيدة (تلقائي)'
                }
                size={11}
                colors={c}
              >
                <ImdReadonlyField text={nf(strength)} color={c.accent} colors={c} />
              </ImdLabeled>
            </ImdF2>
            <div className="h-[10px]" />
            <ImdNote
              text={
                hasPlanExpect
                  ? `المقارنة بالمتوقَّع من خطة «${plan!.plan.name}» لهذه الوجبة × قوتها.`
                  : 'لا خطة نشطة تغطي هذه الوجبة — المقارنة بحصة اليوم من نسب الاستحقاق.'
              }
              colors={c}
            />
            <div className="h-[10px]" />
            <ImdLabeled label="ملاحظات" size={11} colors={c}>
              <ImdFld controller={notesCtrl} colors={c} />
            </ImdLabeled>
          </div>
        </ImdICard>

        {rows.map((r) => {
          const it = itemById(r.itemId);
          const units = unitsOf(it);
          if (r.unitName.length === 0 && it !== null) {
            const baseUnit = units.find((u) => u.isBase) ?? units[0];
            r.unitName = baseUnit.name;
          }
          const [meta, metaColor] = rowMeta(r);
          return (
            <KitchenLogLineRow
              key={r.key}
              row={r}
              items={items}
              units={units}
              meta={meta}
              metaColor={metaColor}
              colors={c}
              onPickItem={(id) => {
                r.itemId = id;
                const us = unitsOf(itemById(id));
                const baseUnit = us.find((u) => u.isBase) ?? us[0];
                r.unitName = baseUnit.name;
                // سطر جديد تلقائيًا عند اختيار الصنف في آخر سطر (كما في `onSel`).
                if (rows[rows.length - 1] === r) {
                  rows.push(new KitchenLogRowState(nextRowKeyRef.current++));
                }
                bump();
              }}
              onChangeUnit={(u) => {
                r.unitName = u;
                bump();
              }}
              onChangeQty={() => bump()}
              onRemove={() => {
                const idx = rows.indexOf(r);
                if (idx >= 0) rows.splice(idx, 1);
                r.dispose();
                if (rows.length === 0) {
                  rows.push(new KitchenLogRowState(nextRowKeyRef.current++));
                }
                bump();
              }}
            />
          );
        })}

        <div className="flex justify-start">
          <ImdButtonOutline
            label="سطر صنف جديد"
            icon="plus"
            small
            colors={c}
            onPressed={() => {
              rows.push(new KitchenLogRowState(nextRowKeyRef.current++));
              bump();
            }}
          />
        </div>
        <div className="h-[10px]" />
        <ImdButton
          label="حفظ سجل الاستهلاك"
          icon="check"
          expand
          busy={saving}
          onPressed={saving ? null : () => void save()}
          colors={c}
        />
      </div>
    );
  };

  /// `klogHist()` — بطاقات مجمّعة بـ (المطبخ + التاريخ + الوجبة).
  const renderHistory = () => {
    const q = histQCtrl.text.trim().toLowerCase();
    const groups = new Map<string, KitchenLog[]>();
    for (const r of hist) {
      if (
        q.length > 0 &&
        !r.facilityName.toLowerCase().includes(q) &&
        !r.itemName.toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = `${r.facilityId}|${r.date}|${r.mealType}`;
      let list = groups.get(key);
      if (list === undefined) {
        list = [];
        groups.set(key, list);
      }
      list.push(r);
    }

    const groupList = Array.from(groups.entries());

    return (
      <ImdICard
        title="سجل الاستهلاك اليومي ومقارنته بالمقرر"
        icon="clipboard"
        colors={c}
      >
        <div className="flex flex-col items-stretch">
          <ImdFld
            controller={histQCtrl}
            hint="المطبخ أو الصنف…"
            onChanged={() => bump()}
            colors={c}
          />
          <div className="h-3" />
          {groupList.length === 0 ? (
            <ImdLd text="لا سجلات مطابقة" colors={c} />
          ) : (
            groupList.map(([gKey, g]) => {
              const f = g[0];
              const totVar = g.reduce((a, x) => a + x.varianceBase, 0);
              // مؤشر الانحراف لكل صنفٍ له متوقَّع؛ وسطرٌ قديم بلا متوقَّع لا يُحكم عليه.
              const levelForLog = (x: KitchenLog): VarianceLevel | null =>
                x.expectedBase > 0 ? levelOf(x.expectedBase, x.baseQty) : null;
              const groupLevels: VarianceLevel[] = [];
              for (const x of g) {
                const l = levelForLog(x);
                if (l !== null) groupLevels.push(l);
              }
              const levels = VarianceIndicator.summary(groupLevels);
              const overCount = levels[VarianceLevel.overIssued] ?? 0;
              const underCount = levels[VarianceLevel.underIssued] ?? 0;

              return (
                <ImdDocCard
                  key={gKey}
                  colors={c}
                  head={[
                    <span
                      key="fac"
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        color: c.text.css,
                      }}
                    >
                      {f.facilityName.length === 0 ? '—' : f.facilityName}
                    </span>,
                    <ImdChip
                      key="date"
                      label={f.date}
                      tone={ImdTone.off}
                      colors={c}
                    />,
                    <ImdChip
                      key="meal"
                      label={MEALS[f.mealType] ?? f.mealType}
                      tone={ImdTone.code}
                      colors={c}
                    />,
                    <ImdChip
                      key="str"
                      label={`قوة: ${nf(f.strength)}`}
                      tone={ImdTone.ok}
                      colors={c}
                    />,
                    <ImdChip
                      key="var"
                      label={`إجمالي الفرق: ${totVar > 0 ? '+' : ''}${nf(dartRound(totVar * 100) / 100)}`}
                      tone={
                        totVar > 0
                          ? ImdTone.err
                          : totVar < 0
                            ? ImdTone.ok
                            : ImdTone.off
                      }
                      colors={c}
                    />,
                    ...(overCount > 0
                      ? [
                          <ImdChip
                            key="over"
                            label={`${varianceLevelLabel(VarianceLevel.overIssued)}: ${nf(overCount)}`}
                            tone={ImdTone.err}
                            colors={c}
                          />,
                        ]
                      : []),
                    ...(underCount > 0
                      ? [
                          <ImdChip
                            key="under"
                            label={`${varianceLevelLabel(VarianceLevel.underIssued)}: ${nf(underCount)}`}
                            tone={ImdTone.pend}
                            colors={c}
                          />,
                        ]
                      : []),
                  ]}
                  body={
                    <div
                      style={{
                        fontSize: 13,
                        lineHeight: 1.9,
                        color: c.text.css,
                      }}
                    >
                      {g.map((x, i) => {
                        const lvl = levelForLog(x);
                        const varColor =
                          lvl !== null
                            ? levelColor(lvl)
                            : x.varianceBase > 0
                              ? c.danger
                              : x.varianceBase < 0
                                ? c.accent
                                : c.text;
                        return (
                          <Fragment key={`${x.id}-${i}`}>
                            {i > 0 && ' · '}
                            <span>{x.itemName} فعلي: </span>
                            <span className="font-bold">{nf(x.qty)}</span>
                            <span> {x.unitName} </span>
                            <span
                              className="font-black"
                              style={{ color: varColor.css }}
                            >
                              ({x.varianceBase > 0 ? '+' : ''}
                              {nf(dartRound(x.varianceBase * 100) / 100)})
                            </span>
                          </Fragment>
                        );
                      })}
                    </div>
                  }
                />
              );
            })
          )}
        </div>
      </ImdICard>
    );
  };

  const content = (
    <>
      {!embedded && (
        <ImdPageTitle
          title="سجل التشغيل والطهي اليومي"
          icon="utensils"
          subtitle="تسجيل الكميات المستهلكة فعليًا لكل وجبة ومقارنتها بنسب الاستحقاق المعتمدة لكشف الهدر أو التوفير"
          colors={c}
        />
      )}
      <ImdItabs
        value={tab}
        onChanged={(v) => setTab(v)}
        tabs={KITCHEN_LOG_TABS}
        colors={c}
      />
      <div className="h-3" />
      {loading ? (
        <ImdLd text="⏳ جارٍ التحميل…" colors={c} />
      ) : tab === 'form' ? (
        renderForm()
      ) : tab === 'variance' ? (
        <RationVarianceView />
      ) : (
        renderHistory()
      )}
    </>
  );

  if (embedded) {
    return <div className="flex flex-col items-stretch">{content}</div>;
  }

  return <ImdPage>{content}</ImdPage>;
}

/// الصنف (ومعه سطر المقارنة)، الوحدة، الكمية، زر الحذف.
function KitchenLogLineRow({
  row,
  items,
  units,
  meta,
  metaColor,
  colors: c,
  onPickItem,
  onChangeUnit,
  onChangeQty,
  onRemove,
}: {
  readonly row: KitchenLogRowState;
  readonly items: readonly Item[];
  readonly units: readonly ItemUnit[];
  readonly meta: string;
  readonly metaColor: ImdColor | null;
  readonly colors: ImdColors;
  readonly onPickItem: (itemId: string) => void;
  readonly onChangeUnit: (unitName: string) => void;
  readonly onChangeQty: () => void;
  readonly onRemove: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(800);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  // حاويةٌ لا شاشة: السطر يلتفّ حين يضيق عن ثلاثة حقول متجاورة (لا نقطة فصل جوال).
  const narrow = width < 680;
  const delW = 46;
  const fieldW = narrow
    ? width
    : Math.max(120, (width - delW - 8 * 3) / 3);
  const halfNarrowW = Math.max(100, (width - delW - 8) / 2);

  return (
    <ImdRvRow colors={c}>
      <div ref={hostRef} className="w-full">
        <div className="flex flex-wrap items-start gap-2">
          <div
            className="flex min-w-0 flex-col items-stretch"
            style={{ width: narrow ? '100%' : fieldW }}
          >
            <ImdRowLabel text="الصنف" colors={c} />
            <ImdItemPicker
              items={items}
              value={row.itemId}
              onChanged={onPickItem}
              colors={c}
            />
            {meta.length > 0 && (
              <div
                className="pt-1.5"
                style={{
                  fontSize: 11.5,
                  fontWeight: metaColor === null ? 500 : 900,
                  color: (metaColor ?? c.muted).css,
                }}
              >
                {meta}
              </div>
            )}
          </div>

          <div
            className="flex min-w-0 flex-col items-stretch"
            style={{ width: narrow ? halfNarrowW : fieldW }}
          >
            <ImdRowLabel text="الوحدة" colors={c} />
            <ImdSelect<string>
              items={units.map((u) => [u.name, u.name] as const)}
              value={row.unitName.length === 0 ? null : row.unitName}
              onChanged={(v) => onChangeUnit(v ?? row.unitName)}
              colors={c}
            />
          </div>

          <div
            className="flex min-w-0 flex-col items-stretch"
            style={{ width: narrow ? halfNarrowW : fieldW }}
          >
            <ImdRowLabel text="الكمية المستهلكة فعليًا" colors={c} />
            <ImdFld
              controller={row.qty}
              number
              onChanged={() => onChangeQty()}
              colors={c}
            />
          </div>

          <div className="pt-[18px]">
            <ImdIconButton
              icon="x"
              kind={ImdBtnKind.danger}
              tooltip="حذف السطر"
              onPressed={onRemove}
              colors={c}
            />
          </div>
        </div>
      </div>
    </ImdRvRow>
  );
}
