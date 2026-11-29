import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdCheckbox,
  ImdChipsRow,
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
import { arDay, arDigits, nf } from '../../core/ui/imd_format';
import { ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdIconButton,
  ImdNote,
  ImdPage,
  ImdPageTitle,
  ImdPanel,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Entitlement,
  Facility,
  Item,
  MealPlan,
  MealPlanEntry,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import {
  MealPlanFull,
  MealPlanRepo,
  type DishPlanRecord,
  type GeneratedPlanResult,
} from '../../data/repos/meal_plan_repo';
import { PermAction } from '../../domain/access_control';
import {
  DishMenu,
  DishPlanEngine,
  type DishPlanResult,
} from '../../domain/meal_dishes';
import {
  MealPlanCalc,
  MealPlanDiff,
  MealPlanRules,
  MealPlanStatus,
  MealPlanType,
  MealRequirement,
  MealType,
} from '../../domain/meal_plan';
import {
  MealDishesView,
  pickDishes,
  showDishPlanDialog,
} from './meal_dishes_view';
import {
  askCopyDayTarget,
  askDuplicatePlan,
  showApplyTemplateDialog,
  showBomEditDialog,
  showNewFromTemplateDialog,
} from './meal_plan_dialogs';
import { printMealPlan } from './meal_plan_print';
import { OwnedControllers } from './owned_controllers';
import { showStandardMapDialog } from './standard_map_dialog';
import { showStandardTuneDialog } from './standard_tune_dialog';

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function ifEmpty(s: string, other: string): string {
  return s.length === 0 ? other : s;
}

function statusTone(status: string): ImdTone {
  switch (status) {
    case MealPlanStatus.active:
      return ImdTone.ok;
    case MealPlanStatus.draft:
      return ImdTone.off;
    case MealPlanStatus.archived:
      return ImdTone.code;
    default:
      return ImdTone.off;
  }
}

const PLAN_TABS = [
  new ImdTab('plans', 'الخطط', { icon: 'clipboard' }),
  new ImdTab('menu', 'قائمة الطعام', { icon: 'utensils' }),
  new ImdTab('dishes', 'الأطباق الأساسية', { icon: 'utensils' }),
  new ImdTab('compare', 'مقارنة خطتين', { icon: 'scale' }),
] as const;

interface AddEntryState {
  meal: string;
  itemId: string;
  critical: boolean;
  subId: string;
  qtyText: string;
  subQtyText: string;
}

function AddEntryBody({
  state,
  items,
  ents,
  colors: c,
}: {
  readonly state: AddEntryState;
  readonly items: readonly Item[];
  readonly ents: Readonly<Record<string, Entitlement>>;
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="الوجبة" colors={c}>
        <ImdSelect<string>
          items={MealType.all.map((m) => [m, MealType.label(m)] as const)}
          value={state.meal}
          onChanged={(v) => {
            state.meal = v ?? MealType.lunch;
            bump();
          }}
          colors={c}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled label="الصنف" colors={c}>
        <ImdSelect<string>
          hint="اختر الصنف"
          items={items.map((i) => [i.id, `${i.code} · ${i.name}`] as const)}
          value={state.itemId.length === 0 ? null : state.itemId}
          onChanged={(v) => {
            state.itemId = v ?? '';
            // درجة الصنف من مقرره إن صُنِّف هناك.
            state.critical = ents[state.itemId]?.isCritical ?? true;
            bump();
          }}
          colors={c}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled label="الكمية للفرد الواحد" colors={c}>
        <OwnedControllers
          initial={['']}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              number
              onChanged={(v) => {
                state.qtyText = v;
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdCheckbox
        value={state.critical}
        label="أساسيٌّ حرج (نقصه بلا بديل يوقف صرف الوجبة)"
        onChanged={(v) => {
          state.critical = v;
          bump();
        }}
        colors={c}
      />
      <div className="h-2.5" />
      <ImdF2>
        <ImdLabeled label="الصنف البديل (اختياري)" colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— بلا بديل —'] as const,
              ...items
                .filter((i) => i.id !== state.itemId)
                .map((i) => [i.id, `${i.code} · ${i.name}`] as const),
            ]}
            value={state.subId}
            onChanged={(v) => {
              state.subId = v ?? '';
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="كمية البديل للفرد" colors={c}>
          <OwnedControllers
            initial={['']}
            builder={(cs) => (
              <ImdFld
                controller={cs[0]}
                number
                enabled={state.subId.length > 0}
                onChanged={(v) => {
                  state.subQtyText = v;
                }}
                colors={c}
              />
            )}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-2.5" />
      <ImdNote
        text={
          'الكمية **للفرد الواحد** في هذه الوجبة. الإجمالي يُحسب ' +
          'بضربها في قوة الوجبة (أو قوة ذلك اليوم من التفريدة). والبديل يُصرف تلقائيًا ' +
          'حين لا يكفي الأصل — وإن لم يُحدَّد هنا فبديل الصنف في «نسب الاستحقاق».'
        }
        colors={c}
      />
    </div>
  );
}

export interface MealPlanScreenProps {
  readonly embedded?: boolean;
}

/// خطط الوجبات: قائمة الطعام يومًا بيوم، واحتياجها من القوة المسجّلة، ومقارنة
/// خطتين.
///
/// ثلاثة تبويبات في شاشة واحدة لا ثلاث شاشات: بناء الخطة وقراءة احتياجها
/// ومقارنتها عملٌ واحد يجري في جلسة واحدة، وتفريقه على مسارات يجعل كل انتقال
/// إعادة تحميل.
export function MealPlanScreen({ embedded = false }: MealPlanScreenProps = {}) {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const repo = useMemo(() => (db ? new MealPlanRepo(db) : null), [db]);

  const [tab, setTab] = useState<string>('plans');
  const [plans, setPlans] = useState<readonly MealPlan[]>([]);
  const [items, setItems] = useState<readonly Item[]>([]);
  const [facilities, setFacilities] = useState<readonly Facility[]>([]);
  const [warehouses, setWarehouses] = useState<readonly Warehouse[]>([]);
  const [ents, setEnts] = useState<Readonly<Record<string, Entitlement>>>({});

  const [open, setOpen] = useState<MealPlanFull | null>(null);
  /// خطة الأطباق المفتوحة (مجموعة وجباتها وأطباق كل يومٍ ووجبة)، أو `null`.
  const [dishPlan, setDishPlan] = useState<DishPlanRecord | null>(null);
  const [dishMenu, setDishMenu] = useState<DishMenu>(DishMenu.empty);
  const [needs, setNeeds] = useState<readonly MealRequirement[]>([]);
  const [persons, setPersons] = useState<Readonly<Record<string, number>>>({});

  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [diffs, setDiffs] = useState<readonly MealPlanDiff[]>([]);

  const nameRef = useRef<ImdTextController | null>(null);
  const notesRef = useRef<ImdTextController | null>(null);
  if (nameRef.current === null) nameRef.current = new ImdTextController();
  if (notesRef.current === null) notesRef.current = new ImdTextController();

  const [planType, setPlanType] = useState<string>(MealPlanType.weekly);
  const [start, setStart] = useState<string>(() => MealPlanRules.ymd(new Date()));
  const [customEnd, setCustomEnd] = useState<string>('');
  const [facilityId, setFacilityId] = useState<string>('');
  const [warehouse, setWarehouse] = useState<string>('');
  const [editId, setEditId] = useState<string | null>(null);

  const [filterStatus, setFilterStatus] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const openIdRef = useRef<string | null>(null);
  openIdRef.current = open?.plan.id ?? null;

  const actor = auth?.currentUser?.email ?? '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      nameRef.current?.dispose();
      notesRef.current?.dispose();
    };
  }, []);

  const span = useMemo(
    () => MealPlanRules.spanOf(planType, start, { customEnd }),
    [planType, start, customEnd],
  );

  const openPlan = useCallback(
    async (id: string) => {
      if (!repo) return;
      const full = await repo.byId(id);
      if (full === null || !mountedRef.current) return;
      const nextPersons = await repo.personsByDay(full.span);
      const nextDishPlan = await repo.dishPlan(id);
      const nextDishMenu =
        nextDishPlan === null ? DishMenu.empty : await repo.dishMenu();
      const nextNeeds = MealPlanCalc.requirements({
        entries: full.domainEntries,
        personsByDay: nextPersons,
      });
      if (!mountedRef.current) return;
      setOpen(full);
      setDishPlan(nextDishPlan);
      setDishMenu(nextDishMenu);
      setPersons(nextPersons);
      setNeeds(nextNeeds);
    },
    [repo],
  );

  const renderData = useCallback(
    async (statusOverride?: string) => {
      if (!db || !repo) return;
      const status = statusOverride ?? filterStatus;
      const scope = perm.scope;
      const nextPlans = await repo.plans({ status, scope });
      const nextItems = await new CatalogRepo(db).items();
      const nextFacilities = await new CatalogRepo(db).facilities();
      const nextWarehouses = await new CatalogRepo(db).warehouses();
      const nextEnts = await new DailyRepo(db).entitlements();
      if (!mountedRef.current) return;
      const entsMap: Record<string, Entitlement> = {};
      for (const e of nextEnts) {
        entsMap[e.itemId] = e;
      }
      setPlans(nextPlans);
      setItems(nextItems);
      setFacilities(nextFacilities);
      setWarehouses(nextWarehouses);
      setEnts(entsMap);
      setLoading(false);
      if (openIdRef.current !== null) {
        await openPlan(openIdRef.current);
      }
    },
    [db, repo, filterStatus, perm.scope, openPlan],
  );

  useEffect(() => {
    void renderData();
  }, [renderData]);

  const loadForm = useCallback((p: MealPlan | null) => {
    if (nameRef.current) imdSetText(nameRef.current, p?.name ?? '');
    if (notesRef.current) imdSetText(notesRef.current, p?.notes ?? '');
    setEditId(p?.id ?? null);
    setPlanType(p?.planType ?? MealPlanType.weekly);
    setStart(p?.startDate ?? MealPlanRules.ymd(new Date()));
    setCustomEnd(p?.endDate ?? '');
    setFacilityId(p?.facilityId ?? '');
    setWarehouse(p?.warehouse ?? '');
  }, []);

  const save = useCallback(async () => {
    if (!repo) return;
    if (
      !perm.guard(
        'mealPlans',
        editId === null ? PermAction.create : PermAction.edit,
      )
    ) {
      return;
    }
    setBusy(true);
    const facility = facilities.find((f) => f.id === facilityId);
    const res = await repo.savePlan({
      id: editId,
      name: nameRef.current?.text ?? '',
      planType,
      span,
      facilityId,
      facilityName: facility?.name ?? '',
      warehouse,
      notes: (notesRef.current?.text ?? '').trim(),
      actor,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    showImdToast(res.ok ? '✔ حُفظت الخطة' : res.error, { error: !res.ok });
    if (res.ok) {
      loadForm(null);
      await renderData();
      await openPlan(res.planId);
    }
  }, [
    repo,
    perm,
    editId,
    facilities,
    facilityId,
    planType,
    span,
    warehouse,
    actor,
    loadForm,
    renderData,
    openPlan,
  ]);

  const saveRef = useRef(save);
  saveRef.current = save;

  // Ctrl+S وF5 وCtrl+P لهذه الصفحة (CLAUDE.md §8 البند 24): تُسجَّل في خانة الصفحة
  // فلا تعمل إلا وهي الظاهرة.
  useEffect(() => {
    if (!screenActions) return;
    screenActions.register({
      onSave: () => {
        if (mountedRef.current) void saveRef.current();
      },
    });
    return () => {
      screenActions.clear();
    };
  }, [screenActions]);

  const activate = async (p: MealPlan) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.approve)) return;
    const res = await repo.activate(p.id, { actor });
    if (!mountedRef.current) return;
    showImdToast(res.ok ? '✔ نُشّطت الخطة' : res.error, { error: !res.ok });
    await renderData();
  };

  const archive = async (p: MealPlan) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    await repo.archive(p.id, { actor });
    if (!mountedRef.current) return;
    showImdToast('✔ أُرشفت الخطة');
    await renderData();
  };

  /// صلاحية الحذف وحدها: [Perm.writable] يصدق بالإضافة أو التعديل، فكان زرُّ
  /// الحذف يظهر لمن لا يملكه.
  const canDel = perm.canDelete('mealPlans');

  /// حذف سطرٍ من الخطة — محروسٌ كحذف الخطة نفسها.
  const deleteEntry = async (e: MealPlanEntry, planId: string) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.delete)) return;
    try {
      await repo.deleteEntry(e.id);
      await openPlan(planId);
    } catch (err) {
      if (mountedRef.current) {
        showImdToast(`✖ ${err}`, { error: true });
      }
    }
  };

  const deletePlan = async (p: MealPlan) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.delete)) return;
    if (
      !(await imdConfirm(`حذف خطة «${p.name}» ووجباتها؟`, {
        ok: 'حذف',
        danger: true,
      }))
    ) {
      return;
    }
    if (!mountedRef.current) return;
    const res = await repo.delete(p.id, { actor });
    if (!mountedRef.current) return;
    showImdToast(res.ok ? '✔ حُذفت الخطة' : res.error, { error: !res.ok });
    if (res.ok && open?.plan.id === p.id) {
      openIdRef.current = null;
      setOpen(null);
    }
    await renderData();
  };

  const duplicate = async (p: MealPlan) => {
    if (!repo) return;
    const req = await askDuplicatePlan(p);
    if (req === null || !mountedRef.current) return;
    const res = await repo.duplicate({
      sourceId: p.id,
      newName: req.name,
      newStart: req.start,
      actor,
    });
    if (!mountedRef.current) return;
    showImdToast(res.ok ? '✔ استُنسخت الخطة' : res.error, { error: !res.ok });
    await renderData();
  };

  const addEntry = async (date: string) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    const state: AddEntryState = {
      meal: MealType.lunch,
      itemId: '',
      critical: true,
      subId: '',
      qtyText: '',
      subQtyText: '',
    };
    const ok = await showImdModal<boolean>({
      title: `إضافة صنف — ${MealPlanRules.weekdayOf(date)} ${arDigits(date)}`,
      icon: 'utensils',
      maxWidth: 460,
      builder: (ctx) => (
        <AddEntryBody
          state={state}
          items={items}
          ents={ents}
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
            label="إضافة"
            icon="check"
            onPressed={() => ctx.close(true)}
            colors={ctx.colors}
          />
        </>
      ),
    });
    const value = tryParseDouble(state.qtyText) ?? 0;
    const subValue = tryParseDouble(state.subQtyText) ?? 0;
    if (ok !== true || !mountedRef.current || open === null) return;
    const item = items.find((i) => i.id === state.itemId);
    if (item === undefined) {
      showImdToast('✖ اختر الصنف', { error: true });
      return;
    }
    const sub = items.find((i) => i.id === state.subId);
    const res = await repo.addEntry({
      planId: open.plan.id,
      entryDate: date,
      mealType: state.meal,
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name,
      unitName: item.baseUnit,
      factor: 1,
      qtyPerPerson: value,
      isCritical: state.critical,
      substituteItemId: sub?.id ?? '',
      substituteItemName: sub?.name ?? '',
      substituteUnitName: sub?.baseUnit ?? '',
      substituteQtyPerPerson: sub === undefined ? 0 : subValue,
    });
    if (!mountedRef.current) return;
    if (!res.ok) showImdToast(res.error, { error: true });
    await openPlan(open.plan.id);
  };

  /// درجة سطرٍ قائم وبديله.
  const editBom = async (e: MealPlanEntry) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    const edit = await showBomEditDialog({ entry: e, items });
    if (edit === null || !mountedRef.current) return;
    const sub = edit.substitute;
    const res = await repo.updateEntryBom({
      entryId: e.id,
      isCritical: edit.isCritical,
      substituteItemId: sub?.id ?? '',
      substituteItemName: sub?.name ?? '',
      substituteUnitName: sub?.baseUnit ?? '',
      substituteQtyPerPerson: sub === null ? 0 : edit.substituteQty,
    });
    if (!mountedRef.current) return;
    if (!res.ok) showImdToast(res.error, { error: true });
    if (open !== null) await openPlan(open.plan.id);
  };

  // ───────────────────────── المعايير القياسية والقوالب الجاهزة

  const editStandardMap = async () => {
    if (!db) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    const dispatchRepo = new MealDispatchRepo(db);
    const current = await dispatchRepo.standardMap();
    const groups = await new DailyRepo(db).entitlementGroups();
    if (!mountedRef.current) return;
    const map = await showStandardMapDialog({ items, current, groups });
    if (map === null || !mountedRef.current) return;
    await dispatchRepo.saveStandardMap(map, { actor });
    if (mountedRef.current) {
      showImdToast(`✔ حُفظ ربط ${nf(map.linkedCount)} مكوّنًا`);
    }
  };

  /// كميات القوالب الجاهزة: نسبة عامة وتخصيص لكل وجبةٍ ومكوّن.
  const tuneTemplates = async () => {
    if (!db) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    await showStandardTuneDialog({ repo: new MealDispatchRepo(db), actor });
  };

  const templateToast = (res: GeneratedPlanResult, done: string) => {
    showImdToast(
      res.unlinked.length === 0
        ? `✔ ${done} (${nf(res.lines)} سطرًا) — راجِع الكميات قبل التنشيط`
        : `✔ ${done} (${nf(res.lines)} سطرًا) — سقط ${nf(res.unlinked.length)} مكوّنًا بلا صنف مربوط`,
    );
  };

  /// خطةٌ جديدة من قالبٍ جاهز (قياسي، رمضان، صيفي، ميدان) — مسودةٌ للمراجعة.
  const generate = async () => {
    if (!db) return;
    if (!perm.guard('mealPlans', PermAction.create)) return;
    const req = await showNewFromTemplateDialog({
      db,
      items,
      facilities,
      warehouses,
      perm,
      actor,
    });
    if (req === null || !mountedRef.current) return;
    setBusy(true);
    const res = await new MealPlanRepo(db).generateStandard({
      kind: req.kind,
      template: req.template,
      name: req.name,
      startDate: req.start,
      map: req.map,
      facilityId: req.facilityId,
      facilityName:
        facilities.find((f) => f.id === req.facilityId)?.name ?? '',
      warehouse: req.warehouse,
      actor,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.result.ok) {
      showImdToast(res.result.error, { error: true });
      return;
    }
    templateToast(res, 'وُلّدت الخطة مسودةً');
    await renderData();
    await openPlan(res.result.planId);
    if (mountedRef.current) setTab('menu');
  };

  const dishToast = (b: DishPlanResult | null, done: string) => {
    const extra: string[] = [
      ...(b !== null && b.unserved.length > 0
        ? [`لم يُقدَّم في الخطة: ${b.unserved.slice(0, 4).join('، ')}`]
        : []),
      ...(b !== null ? b.notes.slice(0, 2) : []),
    ];
    showImdToast(
      extra.length === 0 ? `✔ ${done}` : `⚠ ${done} — ${extra.join(' — ')}`,
      { error: extra.length > 0 },
    );
  };

  /// خطةٌ من قائمة الأطباق الأسبوعية — الكميات من الاستحقاق.
  const generateFromDishes = async () => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.create)) return;
    const req = await showDishPlanDialog({ facilities, warehouses, perm });
    if (req === null || !mountedRef.current) return;
    setBusy(true);
    const res = await repo.generateFromDishes({
      days: req.days,
      set: req.set,
      name: req.name,
      startDate: req.start,
      facilityId: req.facilityId,
      facilityName:
        facilities.find((f) => f.id === req.facilityId)?.name ?? '',
      warehouse: req.warehouse,
      actor,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.result.ok) {
      showImdToast(res.result.error, { error: true });
      return;
    }
    dishToast(res.built, `وُلّدت الخطة مسودةً (${nf(res.lines)} سطرًا)`);
    await renderData();
    await openPlan(res.result.planId);
    if (mountedRef.current) setTab('menu');
  };

  /// تغيير الطبق الأساسي ليومٍ ووجبة في خطة أطباق — يُعاد حساب الخطة كلها.
  const changeDish = async (
    openFull: MealPlanFull,
    date: string,
    meal: string,
  ) => {
    if (!repo) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    const plan = dishPlan;
    if (plan === null) return;
    const picked = await pickDishes({
      title: `${MealPlanRules.weekdayOf(date)} ${arDigits(date)} — ${MealType.label(meal)}`,
      dishes: dishMenu.dishes.filter((d) => d.fits(meal)),
      selected: plan.slots[DishPlanEngine.slotKey(date, meal)] ?? [],
    });
    if (picked === null || !mountedRef.current) return;
    setBusy(true);
    const res = await repo.setDishSlot({
      planId: openFull.plan.id,
      date,
      meal,
      dishIds: picked,
      actor,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.result.ok) {
      showImdToast(res.result.error, { error: true });
      return;
    }
    dishToast(res.built, 'غُيِّر الطبق وأُعيد حساب الخطة');
    await openPlan(openFull.plan.id);
  };

  /// تطبيق قالبٍ على الخطة المفتوحة: يملأ أيامها الخالية أو يستبدل وجباتها كلها.
  const applyTemplate = async (openFull: MealPlanFull) => {
    if (!db || !repo) return;
    if (!perm.guard('mealPlans', PermAction.edit)) return;
    const req = await showApplyTemplateDialog({
      db,
      plan: openFull.plan,
      items,
      hasEntries: openFull.entries.length > 0,
      actor,
    });
    if (req === null || !mountedRef.current) return;
    setBusy(true);
    const res = await repo.applyTemplate({
      planId: openFull.plan.id,
      template: req.template,
      map: req.map,
      replace: req.replace,
      actor,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.result.ok) {
      showImdToast(res.result.error, { error: true });
      return;
    }
    templateToast(res, `طُبِّق ${req.template.label}`);
    await openPlan(openFull.plan.id);
  };

  const copyDay = async (from: string) => {
    if (!repo || open === null) return;
    const to = await askCopyDayTarget(from);
    if (to === null || !mountedRef.current || open === null) return;
    const n = await repo.copyDay({ planId: open.plan.id, from, to });
    if (!mountedRef.current) return;
    showImdToast(
      n > 0 ? `✔ نُسخ ${n} صنفًا` : '✖ لا شيء لينسخ أو اليوم خارج المدى',
      { error: n === 0 },
    );
    await openPlan(open.plan.id);
  };

  const compare = async () => {
    if (!repo) return;
    if (compareA.length === 0 || compareB.length === 0 || compareA === compareB) {
      return;
    }
    setBusy(true);
    const a = await repo.byId(compareA);
    const b = await repo.byId(compareB);
    if (!mountedRef.current) return;
    setBusy(false);
    setDiffs(
      a === null || b === null
        ? []
        : MealPlanCalc.compare({ a: a.domainEntries, b: b.domainEntries }),
    );
  };

  // ───────────────────────── تبويب الخطط

  const can = perm.writable('mealPlans');

  const renderPlanForm = () => (
    <div className="flex flex-col items-stretch">
      <ImdF2>
        <ImdLabeled label="اسم الخطة *" size={11} colors={c}>
          <ImdFld controller={nameRef.current!} colors={c} />
        </ImdLabeled>
        <ImdLabeled label="نوع الخطة *" size={11} colors={c}>
          <ImdSelect<string>
            items={MealPlanType.all.map(
              (t) => [t, MealPlanType.label(t)] as const,
            )}
            value={planType}
            onChanged={(v) => setPlanType(v ?? MealPlanType.weekly)}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="تاريخ البداية *" size={11} colors={c}>
          <ImdDateField value={start} onChanged={setStart} colors={c} />
        </ImdLabeled>
        <ImdLabeled
          label={
            planType === MealPlanType.custom
              ? 'تاريخ النهاية *'
              : 'تاريخ النهاية (يُحسب)'
          }
          size={11}
          colors={c}
        >
          <ImdDateField
            value={span.end}
            enabled={planType === MealPlanType.custom}
            onChanged={setCustomEnd}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المطبخ / الفرن" size={11} colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— الوحدة كلها —'] as const,
              ...facilities.map((f) => [f.id, f.name] as const),
            ]}
            value={facilityId}
            onChanged={(v) => setFacilityId(v ?? '')}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المستودع المصروف منه" size={11} colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— بلا تحديد —'] as const,
              ...warehouses
                .filter((w) => perm.canWh(w.name))
                .map((w) => [w.name, w.name] as const),
            ]}
            value={warehouse}
            onChanged={(v) => setWarehouse(v ?? '')}
            colors={c}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-2.5" />
      <ImdLabeled label="ملاحظات" colors={c}>
        <ImdFld controller={notesRef.current!} maxLines={2} colors={c} />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdChipsRow>
        <ImdChip
          label={`المدة: ${nf(span.days)} يوم`}
          tone={ImdTone.info}
          colors={c}
        />
        <ImdChip
          label={`${arDigits(span.start)} ← ${arDigits(span.end)}`}
          tone={ImdTone.code}
          colors={c}
        />
      </ImdChipsRow>
      <div className="h-3" />
      <div className="flex flex-wrap gap-2.5">
        <ImdButton
          label={editId === null ? 'إنشاء الخطة' : 'حفظ التعديل'}
          icon="check"
          busy={busy}
          onPressed={() => {
            void save();
          }}
          colors={c}
        />
        {editId !== null && (
          <ImdButtonOutline
            label="إلغاء"
            icon="x"
            onPressed={() => loadForm(null)}
            colors={c}
          />
        )}
      </div>
    </div>
  );

  const renderPlansTable = () => (
    <ImdTable
      empty="لا توجد خطط وجبات"
      minWidth={720}
      onRowTap={(i) => {
        void openPlan(plans[i].id);
        setTab('menu');
      }}
      columns={[
        new ImdCol('الخطة'),
        new ImdCol('النوع'),
        new ImdCol('المدى'),
        new ImdCol('المطبخ'),
        new ImdCol('الحالة'),
        new ImdCol('', { center: true }),
      ]}
      pageSize={50}
      colors={c}
      rows={plans.map((p) => [
        <span key="name" className="font-semibold">
          {p.name}
        </span>,
        <span key="type">{MealPlanType.label(p.planType)}</span>,
        <span key="span">
          {arDay(p.startDate)} ← {arDay(p.endDate)}
        </span>,
        <span key="fac">
          {p.facilityName.length === 0 ? 'الوحدة كلها' : p.facilityName}
        </span>,
        <ImdChip
          key="st"
          label={MealPlanStatus.label(p.status)}
          tone={statusTone(p.status)}
          colors={c}
        />,
        <div
          key="acts"
          className="flex flex-wrap items-center justify-center gap-1.5"
        >
          <ImdIconButton
            icon="utensils"
            tooltip="قائمة الطعام"
            onPressed={() => {
              void openPlan(p.id);
              setTab('menu');
            }}
            colors={c}
          />
          {can && (
            <ImdIconButton
              icon="edit"
              tooltip="تعديل"
              onPressed={() => loadForm(p)}
              colors={c}
            />
          )}
          {can && (
            <ImdIconButton
              icon="copy"
              tooltip="استنساخ"
              onPressed={() => {
                void duplicate(p);
              }}
              colors={c}
            />
          )}
          {can && p.status !== MealPlanStatus.active && (
            <ImdIconButton
              icon="check"
              tooltip="تنشيط"
              onPressed={() => {
                void activate(p);
              }}
              colors={c}
            />
          )}
          {can && p.status === MealPlanStatus.active && (
            <ImdIconButton
              icon="archive"
              tooltip="أرشفة"
              onPressed={() => {
                void archive(p);
              }}
              colors={c}
            />
          )}
          {canDel && (
            <ImdIconButton
              icon="trash"
              tooltip="حذف"
              onPressed={() => {
                void deletePlan(p);
              }}
              colors={c}
            />
          )}
        </div>,
      ])}
    />
  );

  const renderPlansTab = () => (
    <>
      <ImdICard colors={c}>
        <ImdF2>
          <ImdLabeled label="تصفية بالحالة" size={11} colors={c}>
            <ImdSelect<string>
              items={[
                ['', 'كل الحالات'] as const,
                ...MealPlanStatus.all.map(
                  (s) => [s, MealPlanStatus.label(s)] as const,
                ),
              ]}
              value={filterStatus}
              onChanged={(v) => {
                const next = v ?? '';
                setFilterStatus(next);
                void renderData(next);
              }}
              colors={c}
            />
          </ImdLabeled>
          <ImdLabeled label=" " size={11} colors={c}>
            <div className="flex flex-wrap gap-2.5">
              <ImdButtonOutline
                label="تحديث"
                icon="refresh"
                small
                onPressed={() => {
                  void renderData();
                }}
                colors={c}
              />
              {can && (
                <ImdButtonOutline
                  label="خطة جديدة"
                  icon="plus-square"
                  small
                  onPressed={() => loadForm(null)}
                  colors={c}
                />
              )}
              {can && (
                <ImdButtonOutline
                  label="قالبٌ جاهز"
                  icon="zap"
                  small
                  onPressed={
                    busy
                      ? null
                      : () => {
                          void generate();
                        }
                  }
                  colors={c}
                />
              )}
              {can && (
                <ImdButtonOutline
                  label="خطة من قائمة الأطباق"
                  icon="utensils"
                  small
                  onPressed={
                    busy
                      ? null
                      : () => {
                          void generateFromDishes();
                        }
                  }
                  colors={c}
                />
              )}
              {can && (
                <ImdButtonOutline
                  label="ربط المكوّنات القياسية"
                  icon="link"
                  small
                  onPressed={() => {
                    void editStandardMap();
                  }}
                  colors={c}
                />
              )}
              {can && (
                <ImdButtonOutline
                  label="كميات القوالب"
                  icon="edit"
                  small
                  onPressed={() => {
                    void tuneTemplates();
                  }}
                  colors={c}
                />
              )}
            </div>
          </ImdLabeled>
        </ImdF2>
      </ImdICard>
      {can && (
        <ImdPanel
          title={editId === null ? 'خطة جديدة' : 'تعديل الخطة'}
          icon={editId === null ? 'plus-square' : 'edit'}
          colors={c}
        >
          {renderPlanForm()}
        </ImdPanel>
      )}
      <ImdPanel title="الخطط" icon="list" colors={c}>
        {renderPlansTable()}
      </ImdPanel>
    </>
  );

  // ───────────────────────── تبويب قائمة الطعام

  /// أطباق اليوم في خطة أطباق: لكل وجبةٍ طبقها الأساسي وزرّ تغييره.
  const renderDishRow = (openFull: MealPlanFull, date: string) => {
    const plan = dishPlan!;
    const archived = openFull.plan.status === MealPlanStatus.archived;
    return (
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {plan.set.meals.map((meal) => {
          const ids = plan.slots[DishPlanEngine.slotKey(date, meal)] ?? [];
          const dishNames = ids
            .map((id) => dishMenu.dish(id)?.name ?? id)
            .join(' + ');
          return (
            <ImdChip
              key={meal}
              label={`${MealType.label(meal)}: ${ifEmpty(dishNames, '— توابع فقط')}`}
              tone={ImdTone.info}
              icon="utensils"
              onTap={
                can && !archived && !busy
                  ? () => {
                      void changeDish(openFull, date, meal);
                    }
                  : null
              }
              colors={c}
            />
          );
        })}
        {can && !archived && (
          <span style={{ fontSize: 11.5, color: c.faint.css }}>
            انقر الوجبة لتغيير طبقها
          </span>
        )}
      </div>
    );
  };

  const renderDayCard = (openFull: MealPlanFull, date: string) => {
    const dayEntries = openFull.entries.filter((e) => e.entryDate === date);
    const dayPersons = persons[date] ?? 0;
    return (
      <div
        key={date}
        className="mb-2.5 flex flex-col items-stretch rounded-[10px] p-3"
        style={{
          backgroundColor: c.subtle.css,
          border: `1px solid ${c.ring.css}`,
        }}
      >
        <div className="flex items-center">
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
            <span className="font-bold" style={{ fontSize: 13.5 }}>
              {MealPlanRules.weekdayOf(date)} · {arDigits(date)}
            </span>
            <ImdChip
              label={
                dayPersons > 0 ? `القوة: ${nf(dayPersons)}` : 'لا تفريدة'
              }
              tone={dayPersons > 0 ? ImdTone.ok : ImdTone.pend}
              colors={c}
            />
          </div>
          {can && (
            <div className="flex shrink-0 items-center gap-1.5">
              <ImdIconButton
                icon="plus-square"
                tooltip="إضافة صنف"
                onPressed={() => {
                  void addEntry(date);
                }}
                colors={c}
              />
              <ImdIconButton
                icon="copy"
                tooltip="نسخ وجبات هذا اليوم إلى يوم آخر"
                onPressed={
                  dayEntries.length === 0
                    ? null
                    : () => {
                        void copyDay(date);
                      }
                }
                colors={c}
              />
            </div>
          )}
        </div>
        {dishPlan !== null && renderDishRow(openFull, date)}
        {dayEntries.length === 0 ? (
          <div className="mt-2" style={{ fontSize: 12.5, color: c.faint.css }}>
            لا وجبات في هذا اليوم
          </div>
        ) : (
          MealType.all
            .filter((meal) => dayEntries.some((e) => e.mealType === meal))
            .map((meal) => (
              <div key={meal} className="mt-2 flex flex-col items-start">
                <div
                  className="font-semibold"
                  style={{ fontSize: 12.5, color: c.muted.css }}
                >
                  {MealType.label(meal)}
                </div>
                <div className="h-1" />
                {dayEntries
                  .filter((e) => e.mealType === meal)
                  .map((e) => (
                    <div
                      key={e.id}
                      className="flex w-full items-center gap-1 py-0.5"
                    >
                      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <span>
                          {e.itemName} — {nf(e.qtyPerPerson)} {e.unitName} للفرد
                        </span>
                        {!e.isCritical && (
                          <ImdChip
                            label="تكميلي"
                            tone={ImdTone.off}
                            colors={c}
                          />
                        )}
                        {e.substituteItemId.length > 0 && (
                          <ImdChip
                            label={`بديل: ${e.substituteItemName} ${nf(e.substituteQtyPerPerson)}`}
                            tone={ImdTone.info}
                            colors={c}
                          />
                        )}
                      </div>
                      {dayPersons > 0 && (
                        <span style={{ fontSize: 12, color: c.muted.css }}>
                          = {nf(e.qtyPerPerson * e.factor * dayPersons)}{' '}
                          {e.unitName}
                        </span>
                      )}
                      {can && (
                        <ImdIconButton
                          icon="edit"
                          tooltip="الدرجة والبديل"
                          onPressed={() => {
                            void editBom(e);
                          }}
                          colors={c}
                        />
                      )}
                      {canDel && (
                        <ImdIconButton
                          icon="trash"
                          tooltip="حذف"
                          onPressed={() => {
                            void deleteEntry(e, openFull.plan.id);
                          }}
                          colors={c}
                        />
                      )}
                    </div>
                  ))}
              </div>
            ))
        )}
      </div>
    );
  };

  const renderMenuTab = () => {
    if (open === null) {
      return (
        <ImdPanel title="قائمة الطعام" icon="utensils" colors={c}>
          <ImdEmptyBox
            text="اختر خطة من تبويب «الخطط» لعرض قائمتها"
            colors={c}
          />
        </ImdPanel>
      );
    }
    const missingDays = open.span.dates.filter(
      (d) => (persons[d] ?? 0) === 0,
    ).length;

    const panelActions = [
      ...(perm.has('mealPlans', 'print') && db
        ? [
            <ImdButtonOutline
              key="print"
              label="طباعة"
              icon="printer"
              small
              onPressed={
                busy
                  ? null
                  : () => {
                      void printMealPlan(db, open);
                    }
              }
              colors={c}
            />,
          ]
        : []),
      ...(can && open.plan.status !== MealPlanStatus.archived
        ? [
            <ImdButtonOutline
              key="apply"
              label="تطبيق قالب"
              icon="zap"
              small
              onPressed={
                busy
                  ? null
                  : () => {
                      void applyTemplate(open);
                    }
              }
              colors={c}
            />,
          ]
        : []),
    ];

    return (
      <>
        <ImdKpis colors={c}>
          <ImdKpi
            label="أيام الخطة"
            value={nf(open.span.days)}
            colors={c}
          />
          <ImdKpi
            label="مدخلات الوجبات"
            value={nf(open.entries.length)}
            colors={c}
          />
          <ImdKpi label="الأصناف" value={nf(needs.length)} colors={c} />
          <ImdKpi
            label="أيام بلا تفريدة"
            value={nf(missingDays)}
            extra={
              missingDays === 0 ? null : (
                <ImdChip
                  label="الاحتياج ناقص"
                  tone={ImdTone.pend}
                  colors={c}
                />
              )
            }
            colors={c}
          />
        </ImdKpis>
        {missingDays > 0 && (
          <ImdNote
            text={
              `يوجد ${nf(missingDays)} يومًا بلا قوة مسجّلة في التفريدة. ` +
              'احتياج تلك الأيام يُحسب **صفرًا** لا تقديرًا — سجّل التفريدة ليكتمل ' +
              'الحساب.'
            }
            margin="0 0 12px 0"
            colors={c}
          />
        )}
        <ImdPanel
          title={`قائمة الطعام: ${open.plan.name}`}
          icon="calendar"
          actions={panelActions}
          colors={c}
        >
          <div className="flex flex-col items-stretch">
            {open.span.dates.map((date) => renderDayCard(open, date))}
          </div>
        </ImdPanel>
        <ImdPanel
          title="احتياج الخطة من المستودع"
          icon="calculator"
          colors={c}
        >
          <ImdTable
            empty="لا احتياج محسوب بعد"
            columns={[
              new ImdCol('الصنف'),
              new ImdCol('أيام الظهور', { numeric: true }),
              new ImdCol('الإجمالي بوحدة الأساس', { numeric: true }),
              new ImdCol('الوحدة'),
            ]}
            pageSize={50}
            colors={c}
            rows={needs.map((r) => [
              <span key="name">{r.itemName}</span>,
              <span key="days">{nf(r.days)}</span>,
              <span key="qty" className="font-semibold">
                {nf(r.baseQty)}
              </span>,
              <span key="unit">{r.unitName}</span>,
            ])}
          />
        </ImdPanel>
      </>
    );
  };

  // ───────────────────────── تبويب المقارنة

  const renderCompareTab = () => (
    <>
      <ImdPanel title="مقارنة خطتين" icon="scale" colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdF2>
            <ImdLabeled label="الخطة (أ)" size={11} colors={c}>
              <ImdSelect<string>
                hint="اختر خطة"
                items={plans.map((p) => [p.id, p.name] as const)}
                value={compareA.length === 0 ? null : compareA}
                onChanged={(v) => setCompareA(v ?? '')}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="الخطة (ب)" size={11} colors={c}>
              <ImdSelect<string>
                hint="اختر خطة"
                items={plans.map((p) => [p.id, p.name] as const)}
                value={compareB.length === 0 ? null : compareB}
                onChanged={(v) => setCompareB(v ?? '')}
                colors={c}
              />
            </ImdLabeled>
          </ImdF2>
          <div className="h-2.5" />
          <ImdNote
            text={
              'المقارنة على **الكمية للفرد** لا على الإجمالي: الإجمالي ' +
              'يتبدّل بتبدّل القوة، فمقارنته تخلط تغيّر القائمة بتغيّر العدد.'
            }
            colors={c}
          />
          <div className="h-3" />
          <div className="flex justify-start">
            <ImdButton
              label="قارن"
              icon="scale"
              busy={busy}
              onPressed={
                compareA.length === 0 ||
                compareB.length === 0 ||
                compareA === compareB
                  ? null
                  : () => {
                      void compare();
                    }
              }
              colors={c}
            />
          </div>
        </div>
      </ImdPanel>
      {diffs.length > 0 && (
        <ImdPanel title="الفروق" icon="list" colors={c}>
          <ImdTable
            empty="لا فروق"
            minWidth={640}
            columns={[
              new ImdCol('الصنف'),
              new ImdCol('الخطة (أ)', { numeric: true }),
              new ImdCol('الخطة (ب)', { numeric: true }),
              new ImdCol('الفرق', { numeric: true }),
              new ImdCol('التغير'),
            ]}
            pageSize={50}
            colors={c}
            rows={diffs.map((d) => [
              <span key="name">{d.itemName}</span>,
              <span key="a">{nf(d.qtyA)}</span>,
              <span key="b">{nf(d.qtyB)}</span>,
              <span
                key="delta"
                className="font-semibold"
                style={{
                  color: (d.delta === 0
                    ? c.muted
                    : d.delta > 0
                      ? c.danger
                      : c.success
                  ).css,
                }}
              >
                {d.delta > 0 ? '+' : ''}
                {nf(d.delta)}
              </span>,
              d.onlyInB ? (
                <ImdChip
                  key="chg"
                  label="صنف جديد"
                  tone={ImdTone.info}
                  colors={c}
                />
              ) : d.onlyInA ? (
                <ImdChip
                  key="chg"
                  label="أُسقط"
                  tone={ImdTone.err}
                  colors={c}
                />
              ) : (
                <span key="chg">
                  {d.pct > 0 ? '+' : ''}
                  {nf(d.pct)}٪
                </span>
              ),
            ])}
          />
        </ImdPanel>
      )}
    </>
  );

  const tabBody = (
    <>
      <ImdItabs tabs={PLAN_TABS} value={tab} onChanged={setTab} colors={c} />
      {tab === 'plans' && renderPlansTab()}
      {tab === 'menu' && renderMenuTab()}
      {tab === 'dishes' && db !== null && (
        <MealDishesView db={db} writable={can} actor={actor} />
      )}
      {tab === 'compare' && renderCompareTab()}
    </>
  );

  if (embedded) {
    if (loading) return <ImdLd text="⏳ جارٍ تحميل الخطط…" colors={c} />;
    return <div className="flex flex-col items-stretch">{tabBody}</div>;
  }

  if (loading) {
    return (
      <ImdPage>
        <ImdPageTitle title="خطط الوجبات" icon="utensils" colors={c} />
        <ImdLd text="⏳ جارٍ التحميل…" colors={c} />
      </ImdPage>
    );
  }

  return (
    <ImdPage>
      <ImdPageTitle
        title="خطط الوجبات"
        icon="utensils"
        subtitle={
          'قائمة الطعام يومًا بيوم: ما يُطبخ وكم لكل فرد. الاحتياج يُحسب ' +
          'من قوة كل يوم المسجّلة في التفريدة'
        }
        colors={c}
      />
      {tabBody}
    </ImdPage>
  );
}
