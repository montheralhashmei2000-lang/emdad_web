import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ExcelExport } from '../../core/export/excel_export';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdFiles } from '../../core/ui/imd_files';
import {
  ImdCheckbox,
  ImdChipsRow,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdSearchBar,
  ImdTextController,
} from '../../core/ui/imd_form';
import { isoDay, nf } from '../../core/ui/imd_format';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdBp, ImdSizes } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdNote,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Item } from '../../data/db/tables/core_tables';
import { TemplateKind } from '../../data/migration/excel_templates/excel_templates';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { EntitlementAccountRepo } from '../../data/repos/entitlement_account_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { PermAction } from '../../domain/access_control';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import { ActiveEntitlements } from '../../domain/entitlement_source';
import { StandardMap } from '../../domain/meal_plan';
import {
  kConsumptionWindows,
  OfficialMerge,
  RationCycle,
  RationPlanConfig,
  RationSource,
} from '../../domain/official_rations';
import { PrintForms } from '../../domain/print_forms';
import { GuideCatalogItem, SupplyGuide } from '../../domain/supply_guide';
import { ExcelTemplatesButton } from '../excel_templates/excel_templates_dialog';
import { EntitlementGroupsView } from './entitlement_groups_view';
import {
  showOfficialSheetDialog,
  showPackSettingsDialog,
} from './official_ration_dialogs';
import { showStandardMapDialog } from './standard_map_dialog';

function tryParseDouble(v: string): number | null {
  const s = v.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// حالة سطر واحد في الشبكة مع قيمه الأصلية لكشف التعديل (`data-q0/u0/n0`).
///
/// v28: ودرجة الصنف (أساسي حرج / تكميلي) وبديله القياسي ومعامله — بها يقرّر
/// صرف الوجبات ما يوقف الوجبة وما يُستبدل.
class RatRow {
  readonly item: Item;
  readonly qty0: string;
  readonly unit0: string;
  readonly notes0: string;
  readonly critical0: boolean;
  readonly sub0: string;
  readonly ratio0: string;
  readonly qty: ImdTextController;
  readonly notes: ImdTextController;
  readonly ratio: ImdTextController;
  unit: string;
  critical: boolean;
  sub: string;

  constructor({
    item,
    qty0,
    unit0,
    notes0,
    critical0 = true,
    sub0 = '',
    ratio0 = '',
  }: {
    readonly item: Item;
    readonly qty0: string;
    readonly unit0: string;
    readonly notes0: string;
    readonly critical0?: boolean;
    readonly sub0?: string;
    readonly ratio0?: string;
  }) {
    this.item = item;
    this.qty0 = qty0;
    this.unit0 = unit0;
    this.notes0 = notes0;
    this.critical0 = critical0;
    this.sub0 = sub0;
    this.ratio0 = ratio0;
    this.qty = new ImdTextController(qty0);
    this.notes = new ImdTextController(notes0);
    this.ratio = new ImdTextController(ratio0);
    this.unit = unit0;
    this.critical = critical0;
    this.sub = sub0;
  }

  /// معامل البديل مكتوبٌ وليس رقمًا موجبًا، أو بديلٌ بلا معامل.
  get badRatio(): boolean {
    if (this.sub.length === 0) return false;
    const v = tryParseDouble(this.ratio.text);
    return v === null || v <= 0;
  }

  get hasEnt(): boolean {
    return (tryParseDouble(this.qty.text) ?? 0) > 0;
  }

  /// القيمة مكتوبة لكنها ليست رقمًا موجبًا (`ratBad`).
  get bad(): boolean {
    const t = this.qty.text.trim();
    if (t.length === 0) return false;
    const v = tryParseDouble(t);
    return v === null || v < 0;
  }

  get dirty(): boolean {
    return (
      RatRow.norm(this.qty.text) !== this.qty0 ||
      this.unit !== this.unit0 ||
      this.notes.text.trim() !== this.notes0 ||
      this.critical !== this.critical0 ||
      this.sub !== this.sub0 ||
      (this.sub.length > 0 && RatRow.norm(this.ratio.text) !== this.ratio0)
    );
  }

  static norm(v: string): string {
    const t = v.trim();
    if (t.length === 0) return '';
    const n = tryParseDouble(t);
    if (n === null) return t;
    const r = dartRound(n * 1000) / 1000;
    return r % 1 === 0 ? Math.trunc(r).toString() : r.toString();
  }

  dispose(): void {
    this.qty.dispose();
    this.notes.dispose();
    this.ratio.dispose();
  }
}

const HEADS: readonly string[] = [
  'م',
  'الصنف',
  'المقرر الشهري',
  'وحدة المقرر',
  'اليومي',
  'الدورة',
  'حرج',
  'الصنف البديل',
  'معامل البديل',
  'ملاحظات',
];

const FLEX: readonly number[] = [1, 5, 3, 3, 2, 2, 2, 3, 2, 3];
const PAGE_SIZE = 50;

function imdTodayIso(): string {
  return isoDay(new Date());
}

/// ضبط الاستحقاقات والمقررات — نقل `renderRatios()`:
/// إدخال شبكي مباشر لكل صنف (المقرر الشهري للفرد + وحدة القياس + ملاحظات)،
/// مع معدل يومي واستحقاق الدورة محسوبين، ورقائق تصفية (الكل / لها مقرر / بدون
/// مقرر)، وحفظ جماعي للسطور المعدَّلة فقط، وتصدير إكسل وطباعة لائحة رسمية.
///
/// **الإدخال اليدوي هو الافتراضي.** ويُختار معيارٌ رسمي (الـ٣٢ صنفًا التفصيلي أو
/// الـ٢٧ المدمج) ودورة صرف (٣١ / ٣٠ / ١٥ / ٧ / يوم) فيُدمج على الأصناف المربوطة
/// بمكوّناته — تعديلاتٌ في الشبكة تُراجَع وتُحفظ بالزر المعتاد ([OfficialMerge]).
export function RatiosScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();
  const dirtyFlag = useImdPageDirtyFlag();

  const mountedRef = useRef(true);
  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);
  const daily = useMemo(() => (db ? new DailyRepo(db) : null), [db]);

  const qRef = useRef<ImdTextController | null>(null);
  if (qRef.current === null) {
    qRef.current = new ImdTextController();
  }

  const rowsRef = useRef<RatRow[]>([]);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const [gridWidth, setGridWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200,
  );

  /// all | set | zero
  const [filter, setFilter] = useState<string>('all');
  const [loading, setLoading] = useState<boolean>(true);
  /// معيار الاستحقاق ودورة الصرف — إعدادٌ مزامَن (`rationPlanConfig`).
  const [cfg, setCfg] = useState<RationPlanConfig>(() => new RationPlanConfig());
  /// items | groups
  const [tab, setTab] = useState<string>('items');
  /// صفحة الشبكة الحالية (٥٠ صنفًا في الصفحة).
  const [page, setPage] = useState<number>(0);
  /// مجموعات الاستحقاق — صنف التفريدة الواحد وأصنافه في المخزن.
  const [groups, setGroups] = useState<EntitlementGroups>(
    EntitlementGroups.none,
  );
  const [map, setMap] = useState<StandardMap>(StandardMap.empty);
  const [, setTick] = useState<number>(0);

  const bump = useCallback(() => setTick((t) => t + 1), []);

  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const permRef = useRef(perm);
  permRef.current = perm;
  const authRef = useRef(auth);
  authRef.current = auth;
  const dirtyFlagRef = useRef(dirtyFlag);
  dirtyFlagRef.current = dirtyFlag;

  const writable = perm.admin || perm.has('ratios', PermAction.edit);

  const factorOf = useCallback(
    (it: Item, unitName: string): number => {
      if (catalog === null) return 1;
      for (const u of catalog.unitsOf(it)) {
        if (u.name === unitName) return u.factor <= 0 ? 1 : u.factor;
      }
      return 1;
    },
    [catalog],
  );

  /// استحقاق الفرد لدورة الصرف المختارة: (المقرر ÷ ٣٠) × أيام الدورة.
  const periodOf = useCallback((monthly: number): number => {
    return dartRound((monthly / 30) * cfgRef.current.cycle.days * 1000) / 1000;
  }, []);

  const visibleRows = useCallback((): RatRow[] => {
    const q = (qRef.current?.text ?? '').trim().toLowerCase();
    const curFilter = filterRef.current;
    return rowsRef.current.filter((r) => {
      if (
        q.length > 0 &&
        !`${r.item.code} ${r.item.name}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (curFilter === 'set') return r.hasEnt;
      if (curFilter === 'zero') return !r.hasEnt;
      return true;
    });
  }, []);

  /// `ratLoadData()` + `ratPaintRows()`
  const load = useCallback(async () => {
    if (db === null || catalog === null || daily === null) return;
    const [items, entList, nextCfg, nextGroups, nextMap] = await Promise.all([
      catalog.items(),
      daily.entitlements(),
      new MealDispatchRepo(db).rationPlanConfig(),
      daily.entitlementGroups(),
      new MealDispatchRepo(db).standardMap(),
    ]);
    if (!mountedRef.current) return;

    const ents = new Map(entList.map((e) => [e.itemId, e]));
    for (const r of rowsRef.current) {
      r.dispose();
    }
    rowsRef.current = items.map((it) => {
      const units = catalog.unitsOf(it);
      const ex = ents.get(it.id);
      const saved = ex?.measureUnitName ?? '';
      const sel = units.some((u) => u.name === saved)
        ? saved
        : (units.find((u) => u.isBase) ?? units[0]).name;
      // `entMeasureQty`: المقرر يُعرض بوحدة القياس المختارة، فيُحوَّل من وحدة الأساس إليها.
      let qty = '';
      if (ex !== undefined && ex.qtyPerPerson !== 0) {
        const savedFactor = ex.measureFactor <= 0 ? 1.0 : ex.measureFactor;
        const baseQty = ex.qtyPerPerson * savedFactor;
        qty = RatRow.norm(`${baseQty / factorOf(it, sel)}`);
      }
      const sub =
        ex === undefined || ex.substituteItemId === it.id
          ? ''
          : ex.substituteItemId;
      return new RatRow({
        item: it,
        qty0: qty,
        unit0: sel,
        notes0: ex?.notes ?? '',
        critical0: ex?.isCritical ?? true,
        sub0: sub,
        ratio0:
          sub.length === 0 || ex!.substituteRatio <= 0
            ? ''
            : RatRow.norm(`${ex!.substituteRatio}`),
      });
    });

    setCfg(nextCfg);
    setGroups(nextGroups);
    setMap(nextMap);
    setLoading(false);
    bump();
  }, [bump, catalog, daily, db, factorOf]);

  /// `ratSaveAll()` — تُحفظ السطور المعدَّلة فقط بعد التحقق من كل القيم.
  const saveAll = useCallback(async () => {
    if (daily === null) return;
    if (!permRef.current.guard('ratios', PermAction.edit)) return;
    if (rowsRef.current.length === 0) {
      showImdToast('✖ لا توجد بيانات لحفظها', { error: true });
      return;
    }
    for (let i = 0; i < rowsRef.current.length; i++) {
      const r = rowsRef.current[i];
      if (r.bad) {
        showImdToast(
          `✖ قيمة الاستحقاق غير صحيحة للصنف «${r.item.name}» بالسطر ${nf(i + 1)}`,
          { error: true },
        );
        return;
      }
      if (r.badRatio) {
        showImdToast(
          `✖ معامل البديل للصنف «${r.item.name}» بالسطر ${nf(i + 1)} رقمٌ أكبر من صفر`,
          { error: true },
        );
        return;
      }
    }
    const dirty = rowsRef.current.filter((r) => r.dirty);
    if (dirty.length === 0) {
      showImdToast('ℹ لا توجد تعديلات لحفظها');
      return;
    }

    let saved = 0;
    for (const r of dirty) {
      const qty = tryParseDouble(r.qty.text) ?? 0;
      const notes = r.notes.text.trim();
      // سطر فارغ بلا مقرر سابق ولا درجةٍ أو بديل: لا يُنشأ له سجل.
      if (
        qty === 0 &&
        notes.length === 0 &&
        r.qty0.length === 0 &&
        r.notes0.length === 0 &&
        r.critical &&
        r.critical0 &&
        r.sub.length === 0 &&
        r.sub0.length === 0
      ) {
        continue;
      }
      const sub =
        rowsRef.current.find((x) => x.item.id === r.sub)?.item ?? null;
      await daily.saveEntitlement({
        itemId: r.item.id,
        itemName: r.item.name,
        qtyPerPerson: qty,
        measureUnitName: r.unit,
        measureFactor: factorOf(r.item, r.unit),
        notes,
        isCritical: r.critical,
        substituteItemId: sub?.id ?? '',
        substituteItemName: sub?.name ?? '',
        substituteRatio: sub === null ? 0 : (tryParseDouble(r.ratio.text) ?? 0),
      });
      saved++;
    }
    if (!mountedRef.current) return;
    if (saved === 0) {
      showImdToast('ℹ لا توجد مقررات جديدة لحفظها');
      await load();
      return;
    }
    showImdToast(`✔ تم حفظ وتحديث مقررات ${nf(saved)} صنف بنجاح`);
    await load();
  }, [daily, factorOf, load]);

  /// يحفظ اختيار المعيار والدورة والعبوات — إعدادٌ مزامَن يُدقَّق.
  const saveCfg = useCallback(
    async (next: RationPlanConfig) => {
      if (db === null) return;
      if (!permRef.current.guard('ratios', PermAction.edit)) return;
      setCfg(next);
      cfgRef.current = next;
      await new MealDispatchRepo(db).saveRationPlanConfig(next, {
        actor: authRef.current?.currentUser?.email ?? '',
      });
    },
    [db],
  );

  /// يحفظ مجموعات الاستحقاق — `true` إن حُفظت.
  const saveGroups = useCallback(
    async (next: EntitlementGroups): Promise<boolean> => {
      if (daily === null) return false;
      if (!permRef.current.guard('ratios', PermAction.edit)) return false;
      const err = await daily.saveEntitlementGroups(next, {
        actor: authRef.current?.currentUser?.email ?? '',
      });
      if (!mountedRef.current) return false;
      if (err !== null) {
        showImdToast(err, { error: true });
        return false;
      }
      setGroups(next);
      groupsRef.current = next;
      showImdToast(`✔ حُفظت مجموعات الاستحقاق (${nf(next.groups.length)})`);
      return true;
    },
    [daily],
  );

  /// «معيار الاستهلاك»: مقررات الأصناف من استهلاك الفرد الفعلي في المطابخ والأفران
  /// خلال النافذة المختارة. الأصناف بلا استهلاك تبقى كما هي، ومقرر كل مجموعة
  /// استحقاقٍ يتحدّث من استهلاك أعضائها مجتمعين (يُحفظ فورًا، وتُراجَع الشبكة ثم تُحفظ).
  const mergeConsumption = useCallback(async () => {
    if (db === null || catalog === null) return;
    const days = cfgRef.current.consumptionDays;
    const foundWin = kConsumptionWindows.find((w) => w[0] === days);
    const winLabel = foundWin ? foundWin[1] : `${days} يومًا`;
    const res = await new EntitlementAccountRepo(db).consumption({ days });
    if (!mountedRef.current) return;
    if (res.isEmpty) {
      showImdToast(
        res.missingStrength > 0
          ? `✖ لاستهلاك ${nf(res.missingStrength)} مرفقٍ/يومٍ لا قوةَ مسجَّلة — سجّل التفريدة أولًا`
          : `✖ لا استهلاك مسجَّل في المطابخ والأفران خلال آخر ${winLabel}`,
        { error: true },
      );
      return;
    }
    const curGroups = groupsRef.current;
    const conv = res.asEntitlements(curGroups);
    const changedGroups = conv.groups.groups.filter(
      (g) =>
        Math.abs(
          g.monthlyPerPerson - (curGroups.byKey(g.key)?.monthlyPerPerson ?? 0),
        ) > 1e-9,
    );
    const confirmed = await imdConfirm(
      `دمج معيار الاستهلاك — متوسط آخر ${winLabel} — على ${nf(conv.entitlements.length)} صنفًا؟\n` +
        `من ${nf(res.recordedDays)} يومَ استهلاكٍ و${nf(res.facilities)} مرفقٍ، أيام الأفراد ${nf(res.personDays)}` +
        `${res.missingStrength > 0 ? `\n(أُسقط ${nf(res.missingStrength)} مرفقٍ/يومٍ لا قوةَ له)` : ''}\n` +
        `${changedGroups.length === 0 ? '' : `ويتحدّث مقرر ${nf(changedGroups.length)} مجموعةِ استحقاقٍ فورًا.\n`}` +
        'الأصناف بلا استهلاك تبقى كما هي، والشبكة لا تُحفظ إلا بزر الحفظ.',
    );
    if (!confirmed || !mountedRef.current) return;
    if (changedGroups.length > 0 && !(await saveGroups(conv.groups))) return;
    if (!mountedRef.current) return;

    let n = 0;
    for (const e of conv.entitlements) {
      const r = rowsRef.current.find((x) => x.item.id === e.itemId);
      if (r === undefined) continue;
      const units = catalog.unitsOf(r.item);
      const base = units.find((u) => u.isBase) ?? units[0];
      r.unit = base.name;
      r.qty.text = RatRow.norm(
        `${e.qtyPerPerson / (base.factor <= 0 ? 1 : base.factor)}`,
      );
      if (r.notes.text.trim().length === 0) {
        r.notes.text = `من استهلاك المطابخ والأفران — متوسط آخر ${winLabel}`;
      }
      n++;
    }
    ImdPageDirty.mark(dirtyFlagRef.current);
    bump();
    showImdToast(`✔ دُمج معيار الاستهلاك على ${nf(n)} صنفًا — راجعها ثم احفظ`);
  }, [bump, catalog, db, saveGroups]);

  /// «معيار 4 — الدليل التمويني»: الأصناف المفردة بمقرراتها ودرجتها وبدائلها في الشبكة
  /// (تُراجَع ثم تُحفظ بالزر المعتاد)، ومجموعات الدليل تُحفظ فورًا — تحلّ محلّ ما يحمل
  /// اسمها، وأعضاؤها يُرفعون من أي مجموعةٍ أخرى. الأطباق والقائمة الأسبوعية والتوابع
  /// من «خطط الوجبات ← الأطباق الأساسية».
  const mergeGuide = useCallback(async () => {
    if (catalog === null) return;
    const plan = SupplyGuide.plan(
      rowsRef.current.map(
        (r) =>
          new GuideCatalogItem({
            id: r.item.id,
            code: r.item.code,
            name: r.item.name,
            baseUnit: r.item.baseUnit,
          }),
      ),
    );
    if (plan.isEmpty) {
      showImdToast(
        '✖ لا صنف في الأصناف يطابق الدليل التمويني (بالكود أو الاسم)',
        { error: true },
      );
      return;
    }
    const next = SupplyGuide.mergeGroups(groupsRef.current, plan.groups);
    const entCount = Object.keys(plan.entitlements).length;
    const confirmed = await imdConfirm(
      `دمج ${SupplyGuide.label}؟\n` +
        `• ${nf(entCount)} صنفًا مفردًا بمقرره الشهري (أساس ٣٠ يومًا) ودرجته وبديله — في الشبكة، ` +
        'ولا تُحفظ إلا بزر الحفظ.\n' +
        `• ${nf(plan.groups.length)} مجموعة استحقاق تُحفظ فورًا: ${plan.groups.map((g) => g.name).join('، ')}.\n` +
        `${plan.issues.length === 0 ? '' : `لم يُطبَّق (${nf(plan.issues.length)}): ${plan.issues.slice(0, 6).join('؛ ')}${plan.issues.length > 6 ? '…' : ''}\n`}` +
        'ثم طبِّق الأطباق والقائمة الأسبوعية من «خطط الوجبات ← الأطباق الأساسية».',
    );
    if (!confirmed || !mountedRef.current) return;
    if (plan.groups.length > 0 && !(await saveGroups(next))) return;
    if (!mountedRef.current) return;

    const latestGroups = groupsRef.current;
    for (const r of rowsRef.current) {
      const e = plan.entitlements[r.item.id];
      if (e === undefined || latestGroups.groupOf(r.item.id) !== null) continue;
      const units = catalog.unitsOf(r.item);
      const base = units.find((u) => u.isBase) ?? units[0];
      r.unit = base.name;
      r.qty.text = RatRow.norm(
        `${e.monthlyBase / (base.factor <= 0 ? 1 : base.factor)}`,
      );
      r.critical = e.isCritical;
      r.sub = e.substituteItemId;
      r.ratio.text =
        e.substituteItemId.length === 0
          ? ''
          : RatRow.norm(`${e.substituteRatio}`);
      r.notes.text = e.note;
    }
    ImdPageDirty.mark(dirtyFlagRef.current);
    bump();
    showImdToast(
      `✔ دُمج الدليل التمويني على ${nf(entCount)} صنفًا — راجعها ثم احفظ`,
    );
  }, [bump, catalog, saveGroups]);

  /// يدمج المعيار المختار على الأصناف المربوطة بمكوّناته: المقرر بأساس ثلاثين
  /// يومًا (فيعطي صرف الدورة المختارة رقم الجدول)، والدرجة والبديل الرسمي —
  /// تعديلاتٌ غير محفوظة تُراجَع ثم تُحفظ بالزر المعتاد.
  const mergeStandard = useCallback(async () => {
    if (db === null || catalog === null) return;
    if (!permRef.current.guard('ratios', PermAction.edit)) return;
    const curCfg = cfgRef.current;
    if (curCfg.consumption) return mergeConsumption();
    if (curCfg.guide) return mergeGuide();
    const standard = curCfg.standard;
    if (standard === null) {
      showImdToast('✖ اختر المعيار أولًا — الوضع الحالي يدوي', { error: true });
      return;
    }
    const repo = new MealDispatchRepo(db);
    let stdMap = await repo.standardMap();
    if (!mountedRef.current) return;
    if (stdMap.linkedCount === 0) {
      const m = await showStandardMapDialog({
        items: rowsRef.current.map((r) => r.item),
        current: stdMap,
        groups: groupsRef.current,
      });
      if (m === null || !mountedRef.current) return;
      await repo.saveStandardMap(m, {
        actor: authRef.current?.currentUser?.email ?? '',
      });
      stdMap = m;
      setMap(m);
    }
    const res = OfficialMerge.suggestions({
      standard,
      cycle: curCfg.cycle,
      variant: curCfg.variantFor(standard),
      map: stdMap,
    });
    if (!mountedRef.current) return;
    const byItemCount = Object.keys(res.byItem).length;
    if (byItemCount === 0) {
      showImdToast(
        `✖ لا صنف مربوطٌ بسطرٍ من ${curCfg.source.label} — اربط المكوّنات القياسية`,
        { error: true },
      );
      return;
    }
    const missing = res.unlinked.map((s) => s.itemName);
    const confirmed = await imdConfirm(
      `دمج ${curCfg.source.label} — دورة ${curCfg.cycle.label} — على ${nf(byItemCount)} صنفًا؟\n` +
        `يُكتب المقرر الشهري بأساس ٣٠ يومًا فيعطي صرفُ ${curCfg.cycle.label} رقمَ الجدول، ` +
        'وتُستبدل الوحدة والدرجة والبديل في الشبكة ولا تُحفظ إلا بزر الحفظ.' +
        `${missing.length === 0 ? '' : `\nبلا صنفٍ مربوط (${nf(missing.length)}): ${missing.slice(0, 8).join('، ')}${missing.length > 8 ? '…' : ''}`}`,
    );
    if (!confirmed || !mountedRef.current) return;

    const curGroups = groupsRef.current;
    for (const r of rowsRef.current) {
      const s = res.byItem[r.item.id];
      // عضو مجموعة استحقاق: مقرره من مجموعته لا من سطره.
      if (s === undefined || curGroups.groupOf(r.item.id) !== null) continue;
      const units = catalog.unitsOf(r.item);
      const base = units.find((u) => u.isBase) ?? units[0];
      r.unit = base.name;
      r.qty.text = RatRow.norm(
        `${s.monthlyBase / (base.factor <= 0 ? 1 : base.factor)}`,
      );
      r.critical = s.isCritical;
      if (s.substituteItemId.length > 0) {
        r.sub = s.substituteItemId;
        r.ratio.text = RatRow.norm(`${s.substituteRatio}`);
      }
      if (r.notes.text.trim().length === 0) {
        r.notes.text = `وفق ${curCfg.source.label} — ${(res.specsOf[r.item.id] ?? []).map((x) => x.itemName).join(' + ')}`;
      }
    }
    ImdPageDirty.mark(dirtyFlagRef.current);
    bump();
    showImdToast(
      `✔ دُمج المعيار على ${nf(byItemCount)} صنفًا — راجعها ثم احفظ`,
    );
  }, [bump, catalog, db, mergeConsumption, mergeGuide]);

  const packSettings = useCallback(async () => {
    if (!permRef.current.guard('ratios', PermAction.edit)) return;
    const next = await showPackSettingsDialog(cfgRef.current);
    if (next === null || !mountedRef.current) return;
    await saveCfg(next);
    if (mountedRef.current) {
      showImdToast('✔ حُفظت العبوات وسياسة التقريب');
    }
  }, [saveCfg]);

  const editStandardMap = useCallback(async () => {
    if (db === null) return;
    if (!permRef.current.guard('ratios', PermAction.edit)) return;
    const repo = new MealDispatchRepo(db);
    const current = await repo.standardMap();
    if (!mountedRef.current) return;
    const m = await showStandardMapDialog({
      items: rowsRef.current.map((r) => r.item),
      current,
      groups: groupsRef.current,
    });
    if (m === null || !mountedRef.current) return;
    await repo.saveStandardMap(m, {
      actor: authRef.current?.currentUser?.email ?? '',
    });
    if (mountedRef.current) {
      setMap(m);
      showImdToast(`✔ حُفظ ربط ${nf(m.linkedCount)} مكوّنًا`);
    }
  }, [db]);

  const nameOf = useCallback(
    (itemId: string): string =>
      rowsRef.current.find((r) => r.item.id === itemId)?.item.name ?? '',
    [],
  );

  /// `ratExportExcel()`
  const exportExcel = useCallback(async () => {
    if (!permRef.current.guard('ratios', 'export')) return;
    const rows: string[][] = [];
    for (let i = 0; i < rowsRef.current.length; i++) {
      const r = rowsRef.current[i];
      const q = tryParseDouble(r.qty.text) ?? 0;
      rows.push([
        nf(i + 1),
        r.item.code,
        r.item.name,
        RatRow.norm(q.toString()),
        r.unit,
        q === 0 ? '0' : RatRow.norm((q / 30).toString()),
        q === 0 ? '0' : RatRow.norm(periodOf(q).toString()),
        r.notes.text.trim(),
        r.critical ? 'أساسي حرج' : 'تكميلي',
        nameOf(r.sub),
        r.sub.length === 0 ? '' : RatRow.norm(r.ratio.text),
      ]);
    }
    const bytes = ExcelExport.build({
      sheetName: 'المقررات',
      // الاستحقاق الشهري واليومي واستحقاق الدورة ومعامل البديل — والكود والوحدة نصّان.
      numericColumns: new Set([3, 5, 6, 10]),
      headers: [
        'م',
        'كود الصنف',
        'اسم الصنف',
        'الاستحقاق الشهري للفرد',
        'وحدة القياس للمقرر',
        'المعدل اليومي للفرد',
        `استحقاق الدورة (${cfgRef.current.cycle.label})`,
        'ملاحظات',
        'الدرجة',
        'الصنف البديل',
        'معامل البديل',
      ],
      rows,
    });
    if (!mountedRef.current) return;
    const path = await ImdFiles.saveBytes('المقررات.xlsx', bytes);
    if (path !== null && mountedRef.current) {
      showImdToast('✔ صُدِّر الملف');
    }
  }, [nameOf, periodOf]);

  /// `ratPrintMilitary()` — لائحة المقررات الرسمية.
  const printDoc = useCallback(async () => {
    if (db === null) return;
    if (!permRef.current.guard('ratios', 'print')) return;
    const visible = visibleRows();
    if (visible.length === 0) {
      showImdToast('✖ لا توجد بيانات للطباعة', { error: true });
      return;
    }
    const layout = await new SettingsRepo(db).printLayoutFor(PrintForms.ratios);
    let i = 0;
    await DocumentPdf.printDoc({
      doc: new PrintDoc({
        title: 'لائحة الاستحقاقات والمقررات المعتمدة',
        headers: [
          'م',
          'الكود',
          'الصنف',
          'المقرر الشهري للفرد',
          'الوحدة',
          'المعدل اليومي',
          `استحقاق ${cfgRef.current.cycle.label}`,
          'الدرجة',
          'البديل',
          'ملاحظات',
        ],
        columnFlex: [1, 2, 5, 3, 2, 3, 3, 2, 3, 4],
        rows: visible.map((r) => {
          const parsed = tryParseDouble(r.qty.text) ?? 0;
          return [
            nf(++i),
            r.item.code,
            r.item.name,
            RatRow.norm(r.qty.text),
            r.unit,
            r.hasEnt ? nf(dartRound((parsed / 30) * 1000) / 1000) : '—',
            r.hasEnt ? nf(periodOf(parsed)) : '—',
            r.critical ? 'أساسي' : 'تكميلي',
            r.sub.length === 0
              ? '—'
              : `${nameOf(r.sub)} × ${RatRow.norm(r.ratio.text)}`,
            r.notes.text.trim(),
          ];
        }),
        leftValues: { date: imdTodayIso() },
        fieldValues: {
          notes:
            `عدد الأصناف: ${nf(visible.length)} — المعيار: ${cfgRef.current.source.label} — ` +
            `دورة الصرف: ${cfgRef.current.cycle.label}`,
        },
      }),
      layout,
    });
  }, [db, nameOf, periodOf, visibleRows]);

  const saveAllRef = useRef(saveAll);
  saveAllRef.current = saveAll;
  const loadRef = useRef(load);
  loadRef.current = load;
  const printDocRef = useRef(printDoc);
  printDocRef.current = printDoc;

  useEffect(() => {
    mountedRef.current = true;
    // Ctrl+S وF5 وCtrl+P لهذه الصفحة: تُسجَّل في خانة الصفحة فلا تعمل إلا وهي الظاهرة.
    screenActions?.register({
      onSave: () => {
        if (mountedRef.current) void saveAllRef.current();
      },
      onRefresh: () => {
        if (mountedRef.current) void loadRef.current();
      },
      onPrint: () => {
        if (mountedRef.current) void printDocRef.current();
      },
    });
    void load();
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      qRef.current?.dispose();
      qRef.current = null;
      for (const r of rowsRef.current) {
        r.dispose();
      }
      rowsRef.current = [];
    };
  }, [load, screenActions]);

  useEffect(() => {
    const el = gridContainerRef.current;
    if (el === null) return;
    const update = () => {
      if (el.clientWidth > 0) setGridWidth(el.clientWidth);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tab, loading]);

  const rows = rowsRef.current;
  const dirtyCount = rows.filter((r) => r.dirty).length;
  const setCount = rows.filter((r) => r.hasEnt).length;
  const visible = visibleRows();

  const renderFilterChip = (value: string, label: string, tone: ImdTone) => {
    const on = filter === value;
    return (
      <div
        key={value}
        className="inline-flex rounded-full"
        style={{
          border: `2px solid ${on ? c.accent.css : 'transparent'}`,
        }}
      >
        <ImdChip
          label={label}
          tone={tone}
          onTap={() => {
            setFilter(value);
            setPage(0);
          }}
        />
      </div>
    );
  };

  const renderRowCells = (index: number, r: RatRow, w: boolean): ReactNode[] => {
    const units = catalog ? catalog.unitsOf(r.item) : [];
    const qv = tryParseDouble(r.qty.text) ?? 0;
    const dailyText = r.bad
      ? 'قيمة غير صحيحة'
      : qv > 0
        ? `${nf(dartRound((qv / 30) * 1000) / 1000)} ${r.unit}`
        : '—';
    const grp = groups.groupOf(r.item.id);

    return [
      <span key="idx">{nf(index + 1)}</span>,
      <div key="item" className="truncate">
        <span className="font-bold">{r.item.code}</span>
        <span> — {r.item.name}</span>
        {grp !== null && (
          <span
            className="font-bold"
            style={{ color: c.accent.css, fontSize: 12 }}
          >
            {'  '}↳ ضمن «{grp.name}»
          </span>
        )}
      </div>,
      <ImdFld
        key="qty"
        controller={r.qty}
        number
        dense
        enabled={w}
        hint="0"
        onChanged={() => bump()}
      />,
      <ImdSelect<string>
        key="unit"
        dense
        items={units.map((u) => [u.name, u.name] as const)}
        value={r.unit}
        onChanged={
          w
            ? (v) => {
                r.unit = v ?? r.unit;
                bump();
              }
            : null
        }
      />,
      <div
        key="daily"
        className="text-center font-black"
        style={{ color: (r.bad ? c.danger : c.accent).css }}
      >
        {dailyText}
      </div>,
      <div key="period" className="text-center font-bold">
        {r.bad ? '—' : qv > 0 ? `${nf(periodOf(qv))} ${r.unit}` : '—'}
      </div>,
      <ImdCheckbox
        key="critical"
        value={r.critical}
        label={r.critical ? 'حرج' : 'تكميلي'}
        onChanged={
          w
            ? (v) => {
                r.critical = v;
                ImdPageDirty.mark(dirtyFlagRef.current);
                bump();
              }
            : null
        }
      />,
      <ImdSelect<string>
        key="sub"
        dense
        items={[
          ['', '— بلا بديل —'],
          ...rows
            .filter((x) => x.item.id !== r.item.id)
            .map((x) => [x.item.id, x.item.name] as const),
        ]}
        value={r.sub}
        onChanged={
          w
            ? (v) => {
                r.sub = v ?? '';
                if (r.sub.length === 0) r.ratio.text = '';
                bump();
              }
            : null
        }
      />,
      <ImdFld
        key="ratio"
        controller={r.ratio}
        number
        dense
        enabled={w && r.sub.length > 0}
        hint="معامل"
        errorText={
          r.badRatio && r.ratio.text.trim().length > 0 ? 'رقم موجب' : null
        }
        onChanged={() => bump()}
      />,
      <ImdFld
        key="notes"
        controller={r.notes}
        dense
        enabled={w}
        hint="ملاحظة…"
        onChanged={() => bump()}
      />,
    ];
  };

  /// شبكة الإدخال **بعرضٍ ثابت**: الأعمدة بنسبٍ من عرض الشاشة (`flex`) فلا
  /// تمريرَ أفقيًّا على سطح المكتب، والحقول مضغوطة. على الهاتف (≤٩٠٠) يبقى الجدول
  /// الأفقي المعتاد — ٩ أعمدةٌ لا تتّسع في ٣٦٠ بكسلًا بأي ضغط.
  const renderGrid = () => {
    if (visible.length === 0) {
      return (
        <ImdEmptyBox text="لا توجد أصناف بعد — أضفها من شاشة «إدارة الأصناف»" />
      );
    }

    if (gridWidth <= ImdBp.mobileMax) {
      return (
        <ImdTable
          minWidth={1320}
          columns={[
            new ImdCol('م', { numeric: true }),
            new ImdCol('الصنف (الكود والاسم)'),
            new ImdCol('الاستحقاق الشهري للفرد', { auto: false, width: 170 }),
            new ImdCol('وحدة القياس للمقرر', { auto: false, width: 160 }),
            new ImdCol('المعدل اليومي للفرد', { auto: false, width: 140 }),
            new ImdCol(`استحقاق ${cfg.cycle.label}`, {
              auto: false,
              width: 150,
            }),
            new ImdCol('أساسي حرج', {
              auto: false,
              width: 96,
              center: true,
            }),
            new ImdCol('الصنف البديل', { auto: false, width: 200 }),
            new ImdCol('معامل البديل', { auto: false, width: 120 }),
            new ImdCol('ملاحظات', { auto: false, width: 200 }),
          ]}
          pageSize={50}
          rowColor={(i) =>
            i < visible.length && visible[i].dirty
              ? c.warnSoft.withValues({ alpha: 0.5 })
              : null
          }
          rows={visible.map((r, i) => renderRowCells(i, r, writable))}
        />
      );
    }

    const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    const curPage = Math.max(0, Math.min(page, pages - 1));
    const from = curPage * PAGE_SIZE;
    const shown = visible.slice(from, Math.min(from + PAGE_SIZE, visible.length));
    const heads = [...HEADS];
    heads[5] = cfg.cycle.label;

    return (
      <div
        className="flex flex-col items-stretch overflow-hidden"
        style={{
          backgroundColor: c.surface.css,
          border: `1px solid ${c.line.css}`,
          borderRadius: ImdSizes.radius,
        }}
      >
        <div
          className="flex items-center"
          style={{
            backgroundColor: c.subtle.css,
            padding: '8px 6px',
          }}
        >
          {FLEX.map((fl, i) => (
            <div
              key={i}
              className="min-w-0 truncate px-[3px] font-extrabold"
              style={{
                flex: fl,
                fontSize: 12,
                color: c.muted.css,
              }}
            >
              {heads[i]}
            </div>
          ))}
        </div>

        {shown.map((r, i) => {
          const cells = renderRowCells(from + i, r, writable);
          return (
            <div
              key={r.item.id}
              className="flex items-center"
              style={{
                padding: '3px 6px',
                backgroundColor: r.dirty
                  ? c.warnSoft.withValues({ alpha: 0.5 }).css
                  : undefined,
                borderTop: `1px solid ${c.line.withValues({ alpha: 0.6 }).css}`,
              }}
            >
              {cells.map((cell, k) => (
                <div
                  key={k}
                  className="min-w-0 px-[3px]"
                  style={{ flex: FLEX[k] }}
                >
                  {cell}
                </div>
              ))}
            </div>
          );
        })}

        {pages > 1 && (
          <div className="flex flex-wrap items-center gap-2 p-2">
            <ImdButtonOutline
              label="السابق"
              small
              onPressed={
                curPage === 0 ? null : () => setPage(curPage - 1)
              }
            />
            <span style={{ fontSize: 12, color: c.muted.css }}>
              صفحة {nf(curPage + 1)} من {nf(pages)}
            </span>
            <ImdButtonOutline
              label="التالي"
              small
              onPressed={
                curPage >= pages - 1 ? null : () => setPage(curPage + 1)
              }
            />
          </div>
        )}
      </div>
    );
  };

  /// بطاقة المعيار: يدوي (الافتراضي) أو أحد المعايير الأربعة، ودورة الصرف، والدمج.
  const renderStandardCard = () => {
    const src = cfg.source;
    const stdNote =
      src === RationSource.manual
        ? 'المقررات تُدخل يدويًّا (الافتراضي). اختر معيارًا لدمج نسبه على الأصناف، ' +
          'وعمود «الدورة» يتبع دورة الصرف المختارة.'
        : src === RationSource.consumption
          ? 'معيار الاستهلاك: مقرر كل صنفٍ من استهلاك الفرد الفعلي في المطابخ والأفران (سجل الطهي) ' +
            'خلال النافذة المختارة، بقوة كل مرفقٍ في يوم استهلاكه. الأصناف بلا استهلاك تبقى كما هي.'
          : src === RationSource.standard4
            ? `${SupplyGuide.label}: ${SupplyGuide.note}. الدمج يكتب مقررات الأصناف المفردة (بأكوادها، ` +
              'وإلا بأسمائها) في الشبكة، ويحفظ مجموعاته (البقوليات، الدقيق، الزيت، الصلصة، الشاي، الثوم، ' +
              'البهارات، القشطة)؛ والأطباق والقائمة الأسبوعية من «خطط الوجبات».'
            : `${src.label}: ${src.standard!.description} الدمج يكتب مقرر كل صنفٍ مربوط بأساس ٣٠ يومًا ` +
              `فيعطي صرفُ ${cfg.cycle.label} رقمَ الجدول، والسطور غير المربوطة تُذكر قبل الدمج.`;

    return (
      <ImdICard>
        <div className="flex flex-col items-stretch">
          <ImdF2 cols={3}>
            <ImdLabeled label="مصدر المقررات" size={11}>
              <ImdSelect<RationSource>
                items={RationSource.values.map((s) => [s, s.label] as const)}
                value={src}
                onChanged={
                  writable
                    ? (v) => {
                        if (v !== null) void saveCfg(cfg.copyWith({ source: v }));
                      }
                    : null
                }
              />
            </ImdLabeled>
            <ImdLabeled label="دورة الصرف" size={11}>
              <ImdSelect<RationCycle>
                items={RationCycle.values.map((cy) => [cy, cy.label] as const)}
                value={cfg.cycle}
                onChanged={
                  writable
                    ? (v) => {
                        if (v !== null) void saveCfg(cfg.copyWith({ cycle: v }));
                      }
                    : null
                }
              />
            </ImdLabeled>
            {src === RationSource.consumption && (
              <ImdLabeled label="متوسط الاستهلاك خلال" size={11}>
                <ImdSelect<number>
                  items={kConsumptionWindows.map((x) => [x[0], x[1]] as const)}
                  value={cfg.consumptionDays}
                  onChanged={
                    writable
                      ? (v) => {
                          if (v !== null) {
                            void saveCfg(cfg.copyWith({ consumptionDays: v }));
                          }
                        }
                      : null
                  }
                />
              </ImdLabeled>
            )}
          </ImdF2>
          <div className="h-2" />
          <ImdNote text={stdNote} />
          <div className="h-2" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {writable && (
              <ImdButtonOutline
                label="دمج المعيار على الأصناف"
                icon="zap"
                small
                onPressed={
                  loading || src === RationSource.manual
                    ? null
                    : () => {
                        void mergeStandard();
                      }
                }
              />
            )}
            {src.isTable && db !== null && (
              <ImdButtonOutline
                label="جدول المعيار وحاسبة التفريدة"
                icon="calculator"
                small
                onPressed={() => {
                  void showOfficialSheetDialog({ db, config: cfg });
                }}
              />
            )}
            {writable && src.isTable && (
              <ImdButtonOutline
                label="العبوات والتقريب"
                icon="package"
                small
                onPressed={() => {
                  void packSettings();
                }}
              />
            )}
          </div>
        </div>
      </ImdICard>
    );
  };

  return (
    <ImdPage>
      <ImdPageTitle
        title="ضبط الاستحقاقات والمقررات (إدخال شبكي مباشر)"
        icon="scale"
        subtitle={
          'المقرر الشهري للفرد لكل صنف بوحدة القياس المختارة — ' +
          'يُحتسب تلقائيًا في الصرف والتحويل: (المقرر ÷ ٣٠) × القوة × الأيام — ' +
          'يدويًّا (الافتراضي) أو بدمج معيارٍ رسمي'
        }
        actions={[
          <ExcelTemplatesButton
            key="tpl"
            kind={TemplateKind.entitlements}
            onImported={load}
          />,
        ]}
      />
      <ImdItabs
        value={tab}
        onChanged={setTab}
        tabs={[
          new ImdTab('items', 'مقررات الأصناف', { icon: 'scale' }),
          new ImdTab(
            'groups',
            `مجموعات الاستحقاق (${nf(groups.groups.length)})`,
            { icon: 'package' },
          ),
        ]}
      />
      {tab === 'groups' ? (
        loading ? (
          <ImdLd text="⏳ جارٍ التحميل…" />
        ) : (
          <EntitlementGroupsView
            groups={groups}
            items={rows.map((r) => r.item)}
            writable={writable}
            config={cfg}
            map={map}
            onSave={saveGroups}
          />
        )
      ) : (
        <>
          <ImdICard>
            <div className="flex flex-col items-stretch">
              <ImdSearchBar
                controller={qRef.current}
                hint="بحث باسم أو كود الصنف..."
                onChanged={() => {
                  setPage(0);
                  bump();
                }}
                actions={[
                  ...(writable
                    ? [
                        <ImdButton
                          key="save"
                          label={
                            dirtyCount > 0
                              ? `حفظ جميع المقررات (${nf(dirtyCount)})`
                              : 'حفظ جميع المقررات'
                          }
                          icon="save"
                          onPressed={() => {
                            void saveAll();
                          }}
                        />,
                        <ImdButtonOutline
                          key="revert"
                          label="تراجع عن التعديلات"
                          icon="rotate-ccw"
                          small
                          onPressed={
                            dirtyCount === 0
                              ? null
                              : () => {
                                  void (async () => {
                                    if (
                                      await imdConfirm(
                                        'تجاهل كل التعديلات غير المحفوظة؟',
                                      )
                                    ) {
                                      await load();
                                    }
                                  })();
                                }
                          }
                        />,
                        <ImdButtonOutline
                          key="map"
                          label="ربط المكوّنات القياسية"
                          icon="link"
                          small
                          onPressed={
                            loading
                              ? null
                              : () => {
                                  void editStandardMap();
                                }
                          }
                        />,
                      ]
                    : []),
                  <ImdButtonOutline
                    key="export"
                    label="تصدير للإكسيل"
                    icon="download"
                    small
                    onPressed={() => {
                      void exportExcel();
                    }}
                  />,
                  <ImdButtonOutline
                    key="print"
                    label="طباعة اللائحة الرسمية"
                    icon="printer"
                    small
                    onPressed={() => {
                      void printDoc();
                    }}
                  />,
                ]}
              />
              <div className="h-1" />
              <ImdChipsRow bottom={0}>
                {renderFilterChip(
                  'all',
                  `الأصناف: ${nf(rows.length)}`,
                  ImdTone.ok,
                )}
                {renderFilterChip(
                  'set',
                  `لها مقرر: ${nf(setCount)}`,
                  ImdTone.code,
                )}
                {renderFilterChip(
                  'zero',
                  `بدون مقرر: ${nf(rows.length - setCount)}`,
                  ImdTone.pend,
                )}
                {dirtyCount > 0 && (
                  <ImdChip
                    label={`✏️ تعديلات غير محفوظة: ${nf(dirtyCount)}`}
                    tone={ImdTone.off}
                  />
                )}
              </ImdChipsRow>
            </div>
          </ImdICard>

          {renderStandardCard()}

          {/* ما يحتسبه الصرف والتحويل الآن — «المعيار» اليدوي لا يُفرغ مقرراتٍ محفوظة. */}
          {!loading && (
            <ImdNote
              text={
                `المقررات الفعّالة في الصرف والتحويل: ${ActiveEntitlements.of(
                  rows.map(
                    (r) =>
                      [
                        r.item.id,
                        r.item.name,
                        tryParseDouble(r.qty.text) ?? 0,
                      ] as const,
                  ),
                  groups,
                ).summary}. ` +
                '«المعيار» يدويٌّ أو غيره لا يُفرغ ما حُفظ — صفّر مقرر الصنف هنا أو مقرر المجموعة في «مجموعات الاستحقاق».'
              }
            />
          )}

          <div ref={gridContainerRef} className="w-full">
            {loading ? (
              <ImdLd text="⏳ جارٍ تحميل الأصناف ونسب الاستحقاق…" />
            ) : (
              renderGrid()
            )}
          </div>
        </>
      )}
    </ImdPage>
  );
}
