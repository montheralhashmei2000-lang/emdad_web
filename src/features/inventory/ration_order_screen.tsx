import { useEffect, useRef, useState } from 'react';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { useAuthService } from '../../core/security/auth_service';
import { Perm, usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdEmptyState } from '../../core/ui/imd_empty_state';
import {
  ImdChipsRow,
  ImdDateField,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdLd,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { arDay, nf } from '../../core/ui/imd_format';
import { ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdCompact,
  ImdIconButton,
  ImdPage,
  ImdPageTitle,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Item,
  RationOrder,
  SupplyAuthority,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo, type ItemUnit } from '../../data/repos/catalog_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { MovementsRepo } from '../../data/repos/movements_repo';
import {
  RationLineInput,
  RationOrderFull,
  RationRepo,
  type RationResult,
} from '../../data/repos/ration_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { PermAction } from '../../domain/access_control';
import { convertQty } from '../../domain/line_consolidation';
import {
  RationSource,
  kConsumptionWindows,
  rationCycleLabel,
} from '../../domain/official_rations';
import { PrintForms } from '../../domain/print_forms';
import {
  RationFulfillKind,
  RationKind,
  RationPriority,
  RationRules,
  RationStatus,
} from '../../domain/ration_order';
import { askOfficialOrder } from '../daily/official_ration_dialogs';
import {
  ImdCheck,
  ImdCollapsibleSection,
  ImdDocTab,
  ImdDocTabsBar,
  ImdEntryBalanceCell,
  ImdEntryTable,
  ImdFormGrid,
  ImdGuidePanel,
  ImdItemPicker,
  ImdReadonlyField,
  ImdStickyActions,
  ImdStickyPage,
  ImdUnitPicker,
  ImdValidationBox,
  ImdWorkflowSteps,
} from './doc_kit';
import { RationApproveSheet } from './ration_order/ration_approve_sheet';

let _lineKeySeq = 1;

function _num(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

function _tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function _todayIso(): string {
  return new Date().toISOString().substring(0, 10);
}

class _LineDraft {
  itemId: string;
  readonly qty: ImdTextController;

  /// وحدة الطلب — فارغةٌ تعني وحدة الأساس (كما كان الحال دومًا قبل أن
  /// تُختار الوحدة صراحةً): الطلبية طلبٌ لا حركة، فلا تحويل وحداتٍ حقيقي
  /// يجري عليها، لكن الطالب قد يعرف كميته بوحدةٍ غير الأساس (كرتونًا لا
  /// كيلو) فيطلب بها مباشرةً بدل أن يحسبها بنفسه.
  unit: string;

  /// ملاحظة السطر — سبب طلبٍ خاص أو ظرفٌ يخصّ هذا الصنف وحده.
  readonly notes: ImdTextController;

  /// هوية السطر عبر إعادة البناء — بها يبقى متحكّمه وتركيزه لو حُذف سطرٌ
  /// قبله، بدل أن تُعاد بقية الأسطر من فهارسها الجديدة.
  readonly key: string;

  constructor({
    itemId = '',
    qty = 0,
    unit = '',
    notes = '',
  }: {
    readonly itemId?: string;
    readonly qty?: number;
    readonly unit?: string;
    readonly notes?: string;
  } = {}) {
    this.itemId = itemId;
    this.qty = new ImdTextController(qty > 0 ? `${qty}` : '');
    this.unit = unit;
    this.notes = new ImdTextController(notes);
    this.key = `rq_line_${_lineKeySeq++}`;
  }

  dispose(): void {
    this.qty.dispose();
    this.notes.dispose();
  }
}

interface RationOrderSnapshot {
  readonly editId: string | null;
  readonly kind: string;
  readonly authorityId: string;
  readonly requesting: string;
  readonly supplying: string;
  readonly date: string;
  readonly requiredDate: string;
  readonly priority: string;
  readonly notes: string;
  readonly lines: readonly {
    readonly itemId: string;
    readonly qty: string;
    readonly unit: string;
    readonly notes: string;
  }[];
}

function MatchReceiptBody({
  refs,
  pickedRef,
  colors,
}: {
  readonly refs: ReadonlyMap<string, string>;
  readonly pickedRef: { current: string };
  readonly colors: ImdColors;
}) {
  const [picked, setPicked] = useState<string>(pickedRef.current);
  const items: (readonly [string, string])[] = [
    ['', '— اختر —'],
    ...Array.from(refs.entries()).map(([k, v]) => [k, v] as const),
  ];

  return (
    <div className="flex flex-col items-stretch">
      <div style={{ fontSize: 12.5, color: colors.muted.css, lineHeight: 1.6 }}>
        الطلبية طلبٌ لا حركة. وسند التوريد هو ما أدخل الإعاشة فعلًا — بربطهما
        يُعرف ما وصل مما طُلب.
      </div>
      <div style={{ height: 12 }} />
      <ImdLabeled label="سند التوريد *" colors={colors}>
        <ImdSelect<string>
          items={items}
          value={picked}
          onChanged={(v) => {
            const next = v ?? '';
            pickedRef.current = next;
            setPicked(next);
          }}
          colors={colors}
        />
      </ImdLabeled>
      {refs.size === 0 && (
        <>
          <div style={{ height: 8 }} />
          <ImdEmptyState.NoData
            title="لا توجد سندات توريد بعد"
            message="سجّل الاستلام أولًا"
            colors={colors}
          />
        </>
      )}
    </div>
  );
}

function _tone(status: string): ImdTone {
  switch (status) {
    case RationStatus.draft:
      return ImdTone.off;
    case RationStatus.pending:
      return ImdTone.pend;
    case RationStatus.approved:
      return ImdTone.info;
    case RationStatus.received:
      return ImdTone.ok;
    case RationStatus.rejected:
      return ImdTone.err;
    default:
      return ImdTone.off;
  }
}

/// طلبيات الإعاشة: فرعٌ يطلب من مستودع مورِّد، ثم تُعتمد وتُستلم.
///
/// الاستلام هنا ليس تعليمًا على ورقة: يولّد سند استلام حقيقي في المستودع
/// الطالب (انظر [RationRepo.receive])، فالرصيد يتحرك كما يتحرك بأي استلام آخر.
///
/// **والاعتماد قرارٌ لا تصديق.** المورِّد نادرًا ما يملك كل ما طُلب منه، فله
/// أن يقلّص الكمية سطرًا سطرًا — وهذا ما يفتحه [RationApproveSheet]. ولأن القرار
/// لا يصحّ على عمياء، يُعرض معه رصيدُ المورِّد الفعلي لكل صنف.
export function RationOrderScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();
  const dirtyFlag = useImdPageDirtyFlag();

  const [, setTick] = useState(0);
  const mountedRef = useRef(true);
  const bump = () => {
    if (mountedRef.current) setTick((t) => t + 1);
  };

  const authRef = useRef(auth);
  authRef.current = auth;
  const permRef = useRef(perm);
  permRef.current = perm;
  const dirtyFlagRef = useRef(dirtyFlag);
  dirtyFlagRef.current = dirtyFlag;

  const repoRef = useRef<RationRepo | null>(null);
  const catalogRef = useRef<CatalogRepo | null>(null);
  if (db) {
    if (!repoRef.current || repoRef.current.db !== db) {
      repoRef.current = new RationRepo(db);
    }
    if (!catalogRef.current || catalogRef.current.db !== db) {
      catalogRef.current = new CatalogRepo(db);
    }
  }

  const stateRef = useRef<{
    orders: RationOrder[];
    warehouses: Warehouse[];
    items: Item[];
    open: RationOrderFull | null;
    supplyBal: Record<string, number>;
    balLoading: boolean;
    authorities: SupplyAuthority[];
    mainWh: string;
    kind: string;
    authorityId: string;
    notes: ImdTextController;
    lines: _LineDraft[];
    requesting: string;
    supplying: string;
    date: string;
    requiredDate: string;
    priority: string;
    filterStatus: string;
    editId: string | null;
    loading: boolean;
    busy: boolean;
    suspended: ImdDocTab<RationOrderSnapshot>[];
    tabSeq: number;
    activeTabId: number;
  } | null>(null);

  if (stateRef.current === null) {
    stateRef.current = {
      orders: [],
      warehouses: [],
      items: [],
      open: null,
      supplyBal: {},
      balLoading: false,
      authorities: [],
      mainWh: '',
      kind: RationKind.branch,
      authorityId: '',
      notes: new ImdTextController(),
      lines: [new _LineDraft()],
      requesting: '',
      supplying: '',
      date: _todayIso(),
      requiredDate: '',
      priority: RationPriority.normal,
      filterStatus: '',
      editId: null,
      loading: true,
      busy: false,
      suspended: [],
      tabSeq: 1,
      activeTabId: 0,
    };
  }

  const st = stateRef.current;

  /// سطرٌ فارغ في آخر الجدول دائمًا (كشاشة التحويل): جدول الإدخال لا يختفي،
  /// والسطر الأخير جاهزٌ للصنف التالي.
  const ensureBlank = () => {
    if (
      st.lines.length === 0 ||
      st.lines[st.lines.length - 1].itemId.length > 0
    ) {
      st.lines.push(new _LineDraft());
    }
  };

  /// السطور التي أدخل فيها المستخدم شيئًا — الفارغ (بلا صنف ولا كمية) لا
  /// يدخل التحقق ولا الحفظ، وإلا منع السطرُ الدائم الحفظَ («كل سطر يحتاج صنفًا»).
  const filledLines = (): _LineDraft[] =>
    st.lines.filter(
      (l) => l.itemId.length > 0 || l.qty.text.trim().length > 0,
    );

  const authorityName = (): string =>
    st.authorities.find((a) => a.id === st.authorityId)?.name ?? '';

  const render = async () => {
    if (!db || !repoRef.current) return;
    const scope = permRef.current.scope;
    const orders = await repoRef.current.orders({
      status: st.filterStatus,
      scope,
    });
    const warehouses = await new CatalogRepo(db).warehouses();
    const items = await new CatalogRepo(db).items();
    const authorities = await repoRef.current.authorities({ onlyActive: true });
    const main = await repoRef.current.mainWarehouseName();
    if (!mountedRef.current) return;
    st.orders = orders;
    st.warehouses = warehouses;
    st.items = items;
    st.authorities = authorities;
    st.mainWh = main;
    st.loading = false;
    bump();
  };

  /// أرصدة مستودعٍ بعينه — تُستعمل للطالب عند البناء وللمورِّد عند الاعتماد.
  const balancesOf = async (
    warehouse: string,
  ): Promise<Record<string, number>> => {
    if (!db || warehouse.trim().length === 0) return {};
    return new MovementsRepo(db).balances({ warehouse });
  };

  const loadSupplyBalances = async () => {
    const wh = st.supplying;
    if (wh.length === 0) {
      st.supplyBal = {};
      bump();
      return;
    }
    st.balLoading = true;
    bump();
    const bal = await balancesOf(wh);
    if (!mountedRef.current || st.supplying !== wh) return;
    st.supplyBal = bal;
    st.balLoading = false;
    bump();
  };

  const resetForm = () => {
    for (const l of st.lines) l.dispose();
    st.lines = [];
    ensureBlank();
    imdSetText(st.notes, '');
    st.editId = null;
    st.kind = RationKind.branch;
    st.authorityId = '';
    st.requesting = '';
    st.supplying = '';
    st.supplyBal = {};
    st.date = _todayIso();
    st.requiredDate = '';
    st.priority = RationPriority.normal;
    bump();
  };

  /// لقطة بيانات الطلبية الجاري تحريرها — لتعليقها في تبويبٍ جانبي.
  const captureDocSnapshot = (): RationOrderSnapshot => ({
    editId: st.editId,
    kind: st.kind,
    authorityId: st.authorityId,
    requesting: st.requesting,
    supplying: st.supplying,
    date: st.date,
    requiredDate: st.requiredDate,
    priority: st.priority,
    notes: st.notes.text,
    lines: filledLines().map((l) => ({
      itemId: l.itemId,
      qty: l.qty.text,
      unit: l.unit,
      notes: l.notes.text,
    })),
  });

  /// يكتب لقطةً محفوظةً من تبويبٍ معلّق رجوعًا إلى حقول النموذج.
  const applySnapshot = (data: RationOrderSnapshot) => {
    for (const l of st.lines) l.dispose();
    st.editId = data.editId ?? null;
    st.kind = data.kind ?? RationKind.branch;
    st.authorityId = data.authorityId ?? '';
    st.requesting = data.requesting ?? '';
    st.supplying = data.supplying ?? '';
    st.date = data.date ?? st.date;
    st.requiredDate = data.requiredDate ?? '';
    st.priority = data.priority ?? RationPriority.normal;
    imdSetText(st.notes, data.notes ?? '');
    st.lines = Array.isArray(data.lines)
      ? data.lines.map(
          (v) =>
            new _LineDraft({
              itemId: v.itemId ?? '',
              qty: _tryParseDouble(v.qty ?? '') ?? 0,
              unit: v.unit ?? '',
              notes: v.notes ?? '',
            }),
        )
      : [];
    ensureBlank();
    bump();
    void loadSupplyBalances();
  };

  // ─────────────────────── تبويبات الطلبيات المعلّقة ───────────────────────
  const activeTabLabel = (): string =>
    st.requesting.length > 0 ? st.requesting : 'طلبية بلا جهة';

  /// زر «طلبية جديدة»: يعلّق الطلبية الحالية في تبويبٍ جانبي ويفتح طلبية فارغة.
  const openNewTab = () => {
    const snap = captureDocSnapshot();
    st.suspended = [
      ...st.suspended,
      new ImdDocTab<RationOrderSnapshot>({
        id: st.activeTabId,
        label: activeTabLabel(),
        snapshot: snap,
      }),
    ];
    st.activeTabId = st.tabSeq++;
    resetForm();
  };

  const switchDocTab = (id: number) => {
    if (id === st.activeTabId) return;
    const idx = st.suspended.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const target = st.suspended[idx];
    const current = new ImdDocTab<RationOrderSnapshot>({
      id: st.activeTabId,
      label: activeTabLabel(),
      snapshot: captureDocSnapshot(),
    });
    st.suspended = [
      ...st.suspended.filter((t) => t.id !== target.id),
      current,
    ];
    st.activeTabId = target.id;
    applySnapshot(target.snapshot);
  };

  const closeDocTab = (id: number) => {
    st.suspended = st.suspended.filter((t) => t.id !== id);
    bump();
  };

  const inputOf = (l: _LineDraft): RationLineInput => {
    const item = st.items.find((i) => i.id === l.itemId) ?? null;
    // بلا وحدةٍ مختارة: وحدة الأساس بمعامل ١، كما كان الحال دومًا. ووحدةٌ
    // مختارة تحمل معاملها الفعلي — فالكمية المطلوبة تُفهم بوحدتها لا
    // بافتراض أنها بالأساس دائمًا.
    const unitName = l.unit.length > 0 ? l.unit : (item?.baseUnit ?? '');
    const factor =
      item !== null && l.unit.length > 0 && catalogRef.current
        ? catalogRef.current.factorOf(item, l.unit)
        : 1.0;
    return new RationLineInput({
      itemId: l.itemId,
      itemCode: item?.code ?? '',
      itemName: item?.name ?? '',
      unitName,
      factor,
      requestedQty: _tryParseDouble(l.qty.text) ?? 0,
      notes: l.notes.text.trim(),
    });
  };

  const save = async () => {
    if (!repoRef.current) return;
    const p = permRef.current;
    if (
      !p.guard(
        'rationOrders',
        st.editId === null ? PermAction.create : PermAction.edit,
      )
    ) {
      return;
    }
    if (!p.canWh(st.requesting)) {
      showImdToast(Perm.scopeBlock(st.requesting), { error: true });
      return;
    }
    st.busy = true;
    bump();
    const res = await repoRef.current.save({
      id: st.editId,
      kind: st.kind,
      authorityId: st.authorityId,
      authorityName: authorityName(),
      requestingWarehouse: st.requesting,
      supplyingWarehouse: st.supplying,
      date: st.date,
      requiredDate: st.requiredDate,
      priority: st.priority,
      notes: st.notes.text.trim(),
      lines: filledLines().map(inputOf),
      actor: authRef.current?.currentUser?.email ?? '',
    });
    if (!mountedRef.current) return;
    st.busy = false;
    bump();
    showImdToast(res.ok ? `✔ حُفظت الطلبية ${res.refNo}` : res.error, {
      error: !res.ok,
    });
    if (res.ok) {
      resetForm();
      await render();
    }
  };

  /// يحتسب أصناف الطلبية من معيار الاستحقاق الرسمي لقوةٍ ودورة: الصنف الموجود
  /// في الطلبية تُحدَّث كميته ووحدته، والجديد يُضاف قبل السطر الفارغ. لا يُحفظ
  /// شيء — الطلبية تُراجَع ثم تُحفظ كالمعتاد.
  const fromStandard = async () => {
    if (!db || !repoRef.current) return;
    const cfg = await new MealDispatchRepo(db).rationPlanConfig();
    if (!mountedRef.current) return;
    const req = await askOfficialOrder(cfg);
    if (req === null || !mountedRef.current) return;
    const label =
      req.source === RationSource.manual
        ? 'نسب الاستحقاق المحفوظة'
        : req.source.label;
    const plan = req.source.isTable
      ? await repoRef.current.planFromStandard({
          standard: req.source.standard!,
          config: req.config,
          headcount: req.headcount,
          days: req.days,
        })
      : await repoRef.current.planFromRates({
          consumption: req.source === RationSource.consumption,
          windowDays: req.config.consumptionDays,
          headcount: req.headcount,
          days: req.days,
          stock:
            Object.keys(st.supplyBal).length === 0 ? null : st.supplyBal,
        });
    if (!mountedRef.current) return;
    if (plan.lines.length === 0) {
      showImdToast(
        req.source.isTable
          ? `✖ لا صنف مربوطٌ بسطرٍ من ${label} — اربط المكوّنات القياسية من «نسب الاستحقاق»`
          : req.source === RationSource.consumption
            ? '✖ لا استهلاك مسجَّل في المطابخ والأفران خلال النافذة المختارة (أو لا قوة لها)'
            : '✖ لا نسب استحقاق محفوظة — اضبطها من «نسب الاستحقاق»',
        { error: true },
      );
      return;
    }
    const window =
      req.source === RationSource.consumption
        ? `متوسط ${kConsumptionWindows.find((w) => w[0] === req.config.consumptionDays)?.[1] ?? ''}`
        : rationCycleLabel(req.config.cycle);
    const tag = `${label} — ${window} — ${nf(req.headcount)} فرد`;

    const kept: _LineDraft[] = [];
    for (const l of st.lines) {
      const blank = l.itemId.length === 0 && l.qty.text.trim().length === 0;
      if (blank) {
        l.dispose();
      } else {
        kept.push(l);
      }
    }
    st.lines = kept;
    for (const p of plan.lines) {
      const note =
        p.carry > 0
          ? `${tag} — كسرٌ مرحَّل ${nf(p.carry)} (${p.packLabel})`
          : tag;
      const existing = st.lines.find((l) => l.itemId === p.itemId) ?? null;
      if (existing !== null) {
        existing.unit = p.unitName;
        imdSetText(existing.qty, `${p.qty}`);
        imdSetText(existing.notes, note);
      } else {
        st.lines.push(
          new _LineDraft({
            itemId: p.itemId,
            qty: p.qty,
            unit: p.unitName,
            notes: note,
          }),
        );
      }
    }
    ensureBlank();
    ImdPageDirty.mark(dirtyFlagRef.current);
    bump();

    const missing = plan.unlinked.length;
    const short = plan.shortages;
    showImdToast(
      `${short.length === 0 ? '✔' : '⚠'} احتُسب ${nf(plan.lines.length)} صنفًا من ${label}` +
        `${missing > 0 ? ` — ${nf(missing)} سطرًا بلا صنفٍ مربوط` : ''}` +
        `${short.length === 0 ? '' : ` — رصيد المورِّد لا يغطي: ${short.join('؛ ')}`} — راجِع ثم احفظ`,
      { error: short.length > 0 },
    );
  };

  const editOrder = async (o: RationOrder) => {
    if (!repoRef.current) return;
    const full = await repoRef.current.byId(o.id);
    if (full === null || !mountedRef.current) return;
    for (const l of st.lines) l.dispose();
    st.lines = full.lines.map(
      (l) =>
        new _LineDraft({
          itemId: l.itemId,
          qty: l.requestedQty,
          unit: l.unitName,
          notes: l.notes,
        }),
    );
    ensureBlank();
    imdSetText(st.notes, o.notes);
    st.editId = o.id;
    st.kind = o.orderKind;
    st.authorityId = o.authorityId;
    st.requesting = o.requestingWarehouse;
    st.supplying = o.supplyingWarehouse;
    st.date = o.date;
    st.requiredDate = o.requiredDate;
    st.priority = o.priority;
    bump();
    await loadSupplyBalances();
  };

  /// المخزن الرئيسي يطلب باسمه، والفرعي يطلب من الرئيسي — يُملآن تلقائيًّا
  /// بدل أن يُتركا لاختيارٍ قد يخطئ المسار.
  const applyKind = (kind: string) => {
    st.kind = kind;
    if (RationKind.isMain(kind)) {
      st.requesting = st.mainWh;
      st.supplying = '';
      st.supplyBal = {};
    } else {
      st.authorityId = '';
      if (st.requesting === st.mainWh) st.requesting = '';
      st.supplying = st.mainWh;
    }
    ImdPageDirty.mark(dirtyFlagRef.current);
    bump();
    if (!RationKind.isMain(kind)) void loadSupplyBalances();
  };

  const askReason = async (): Promise<string | null> => {
    const ctrl = new ImdTextController();
    const out = await showImdModal<string>({
      title: 'رفض الطلبية',
      icon: 'alert',
      maxWidth: 420,
      builder: (ctx) => (
        <ImdLabeled label="سبب الرفض *" colors={ctx.colors}>
          <ImdFld controller={ctrl} maxLines={3} colors={ctx.colors} />
        </ImdLabeled>
      ),
      actions: (ctx) => (
        <>
          <ImdButtonOutline
            label="إلغاء"
            onPressed={() => ctx.close(null)}
            colors={ctx.colors}
          />
          <ImdButton
            label="رفض"
            icon="x"
            kind={ImdBtnKind.danger}
            onPressed={() => ctx.close(ctrl.text)}
            colors={ctx.colors}
          />
        </>
      ),
    });
    ctrl.dispose();
    return out;
  };

  const act = async (o: RationOrder, action: string) => {
    if (!repoRef.current) return;
    const p = permRef.current;
    const needed =
      action === 'approve' || action === 'reject'
        ? PermAction.approve
        : PermAction.edit;
    if (!p.guard('rationOrders', needed)) return;

    const actor = authRef.current?.currentUser?.email ?? '';
    st.busy = true;
    bump();
    let res: RationResult;
    switch (action) {
      case 'submit':
        res = await repoRef.current.submit(o.id, { actor });
        break;
      case 'reject': {
        const reason = await askReason();
        if (reason === null) {
          if (mountedRef.current) {
            st.busy = false;
            bump();
          }
          return;
        }
        res = await repoRef.current.reject(o.id, { reason, actor });
        break;
      }
      case 'delete': {
        if (!mountedRef.current) return;
        const ok = await imdConfirm(`حذف الطلبية ${o.refNo}؟`, {
          ok: 'حذف',
          danger: true,
        });
        if (!ok) {
          if (mountedRef.current) {
            st.busy = false;
            bump();
          }
          return;
        }
        res = await repoRef.current.delete(o.id, { actor });
        break;
      }
      default:
        return;
    }
    if (!mountedRef.current) return;
    st.busy = false;
    bump();
    showImdToast(res.ok ? `✔ تم الإجراء على ${res.refNo}` : res.error, {
      error: !res.ok,
    });
    if (res.ok) {
      if (st.editId === o.id) resetForm();
      await render();
    }
  };

  /// الاعتماد: يفتح ورقة الكميات بدل أن يُقرّ المطلوب كله بضغطة.
  const approve = async (o: RationOrder) => {
    if (!repoRef.current) return;
    const p = permRef.current;
    if (!p.guard('rationOrders', PermAction.approve)) return;

    st.busy = true;
    bump();
    const full = await repoRef.current.byId(o.id);
    const available = await balancesOf(o.supplyingWarehouse);
    if (!mountedRef.current) return;
    st.busy = false;
    bump();
    if (full === null) return;

    const decided = await showImdModal<Record<string, number>>({
      title: `اعتماد الطلبية ${o.refNo}`,
      icon: 'check',
      maxWidth: 680,
      builder: (ctx) => (
        <RationApproveSheet
          full={full}
          available={available}
          onClose={(v) => ctx.close(v)}
          colors={ctx.colors}
        />
      ),
    });
    if (decided === null || !mountedRef.current) return;

    st.busy = true;
    bump();
    const res = await repoRef.current.approve(o.id, {
      approved: decided,
      actor: authRef.current?.currentUser?.email ?? '',
      exempt: p.admin,
    });
    if (!mountedRef.current) return;
    st.busy = false;
    bump();

    const cut = Object.entries(decided).filter(([lineId, val]) => {
      const reqQty =
        full.lines.find((l) => l.id === lineId)?.requestedQty ?? 0;
      return val < reqQty;
    }).length;
    showImdToast(
      res.ok
        ? cut === 0
          ? `✔ اعتُمدت الطلبية ${res.refNo} بكامل المطلوب`
          : `✔ اعتُمدت الطلبية ${res.refNo} — قُلِّص ${cut} سطرًا`
        : res.error,
      { error: !res.ok },
    );
    if (res.ok) await render();
  };

  /// مطابقة طلبية المخزن الرئيسي بسند التوريد الذي جاء بها.
  const matchReceipt = async (o: RationOrder) => {
    if (!db || !repoRef.current) return;
    const p = permRef.current;
    if (!p.guard('rationOrders', PermAction.edit)) return;

    const recent = await new MovementsRepo(db).recentReceipts();
    if (!mountedRef.current) return;
    // سندات التوريد المتاحة للمطابقة — أحدثها أولًا، بلا تكرار المرجع.
    const refs = new Map<string, string>();
    for (const r of recent) {
      if (r.refNo.length === 0) continue;
      if (!refs.has(r.refNo)) {
        refs.set(r.refNo, `${r.refNo} — ${r.date} — ${r.supplier}`);
      }
    }

    const pickedRef = { current: '' };
    const chosen = await showImdModal<string>({
      title: `مطابقة الطلبية ${o.refNo} بسند توريد`,
      icon: 'link',
      maxWidth: 520,
      builder: (ctx) => (
        <MatchReceiptBody
          refs={refs}
          pickedRef={pickedRef}
          colors={ctx.colors}
        />
      ),
      actions: (ctx) => (
        <>
          <ImdButtonOutline
            label="إلغاء"
            onPressed={() => ctx.close(null)}
            colors={ctx.colors}
          />
          <ImdButton
            label="مطابقة"
            icon="link"
            onPressed={() => ctx.close(pickedRef.current)}
            colors={ctx.colors}
          />
        </>
      ),
    });
    if (chosen === null || chosen.length === 0 || !mountedRef.current) return;

    st.busy = true;
    bump();
    const res = await repoRef.current.matchReceipt(o.id, {
      receiptRef: chosen,
      actor: authRef.current?.currentUser?.email ?? '',
    });
    if (!mountedRef.current) return;
    st.busy = false;
    bump();
    showImdToast(
      res.ok ? `✔ طوبقت ${o.refNo} بالسند ${chosen}` : res.error,
      { error: !res.ok },
    );
    if (res.ok) await render();
  };

  const showLines = async (o: RationOrder) => {
    if (!repoRef.current) return;
    const full = await repoRef.current.byId(o.id);
    if (full === null || !mountedRef.current) return;
    st.open = full;
    bump();
  };

  /// طباعة الطلبية مستندًا — تُحمل بين المستودعين وتُوقَّع.
  const printOrder = async (full: RationOrderFull) => {
    if (!db) return;
    if (!permRef.current.guard('rationOrders', PermAction.print)) return;
    const o = full.order;
    const layout = await new SettingsRepo(db).printLayoutFor(
      PrintForms.rationOrder,
    );
    if (!mountedRef.current) return;
    let i = 1;
    const footerParts = [
      ...(o.requiredDate.length > 0
        ? [`تاريخ الاحتياج: ${o.requiredDate}`]
        : []),
      ...(o.priority === RationPriority.urgent ? ['أولوية: عاجل'] : []),
      ...(o.receiptRef.length > 0 ? [`سند الاستلام: ${o.receiptRef}`] : []),
      ...(o.rejectReason.length > 0 ? [`سبب الرفض: ${o.rejectReason}`] : []),
    ];
    await DocumentPdf.printDoc({
      layout,
      doc: new PrintDoc({
        title: `طلبية إعاشة — ${RationStatus.label(o.status)}`,
        headers: [
          'م',
          'الكود',
          'اسم الصنف',
          'الوحدة',
          'مطلوب',
          'معتمد',
          'مستلم',
        ],
        columnFlex: [1, 2, 6, 2, 2, 2, 2],
        rows: full.lines.map((l) => [
          `${i++}`,
          l.itemCode,
          l.itemName,
          l.unitName,
          nf(l.requestedQty),
          nf(l.approvedQty),
          nf(l.receivedQty),
        ]),
        leftValues: { date: o.date, refNo: o.refNo },
        fieldValues: {
          warehouse: o.requestingWarehouse,
          party: o.supplyingWarehouse,
          notes: o.notes,
        },
        footerNote: footerParts.join(' · '),
      }),
    });
  };

  /// الطباعة من الشريط: الطلبية المحفوظة الجاري تعديلها. الطلبية الجديدة
  /// لا رقم لها ولا سطور معتمدة بعد، فتُحفظ أولًا.
  const printCurrent = async () => {
    const id = st.editId;
    if (id === null) {
      showImdToast(
        'ℹ احفظ الطلبية أولًا ثم اطبعها — أو اطبع طلبيةً من السجل',
      );
      return;
    }
    if (!repoRef.current) return;
    const full = await repoRef.current.byId(id);
    if (full !== null && mountedRef.current) await printOrder(full);
  };

  const actionsRef = useRef({
    save,
    openNewTab,
    render,
  });
  actionsRef.current = { save, openNewTab, render };

  useEffect(() => {
    mountedRef.current = true;
    void actionsRef.current.render();
    screenActions?.register({
      onSave: () => {
        if (!st.busy) void actionsRef.current.save();
      },
      onNewDoc: () => actionsRef.current.openNewTab(),
      onRefresh: () => void actionsRef.current.render(),
    });
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      st.notes.dispose();
      for (const l of st.lines) l.dispose();
    };
  }, [db, screenActions]);

  /// ملاحظات المسودة الحيّة — تُعرض قبل الحفظ لا بعد رفضه.
  const checks = (): ImdCheck[] => {
    const out: ImdCheck[] = [];
    const routeError = RationRules.validateRouting({
      kind: st.kind,
      requesting: st.requesting,
      supplying: st.supplying,
      authorityId: st.authorityId,
      mainWarehouse: st.mainWh,
    });
    if (routeError !== null) {
      out.push(new ImdCheck('err', 'مسار الطلبية', routeError));
    }

    const dateError = RationRules.validateRequiredDate(
      st.date,
      st.requiredDate,
    );
    if (dateError !== null) {
      out.push(new ImdCheck('err', 'التواريخ', dateError));
    }

    const lineError = RationRules.validateLines(
      filledLines().map((l) => inputOf(l).draft),
    );
    if (lineError !== null) {
      out.push(new ImdCheck('err', 'سطور الطلبية', lineError));
    }

    // تجاوزُ رصيد المورِّد ليس منعًا: للفرع أن يطلب ما يتوقّع وروده. لكنه
    // يُقال له الآن لا عند الاعتماد، فيبني تخطيطه على ما سيصله فعلًا.
    if (RationKind.isMain(st.kind)) {
      out.push(
        new ImdCheck(
          'ok',
          'هذه الطلبية لا تحرّك المخزون',
          'اعتمادها إشعارٌ للجهة. ويُطابَق ما يصل بسند التوريد لاحقًا من زر ' +
            '«مطابقة بتوريد».',
        ),
      );
    }
    if (
      !RationKind.isMain(st.kind) &&
      st.supplying.length > 0 &&
      !st.balLoading
    ) {
      for (const l of st.lines) {
        if (l.itemId.length === 0) continue;
        const want = _tryParseDouble(l.qty.text) ?? 0;
        if (want <= 0) continue;
        const have = st.supplyBal[l.itemId] ?? 0;
        if (want <= have) continue;
        const item = st.items.find((i) => i.id === l.itemId) ?? null;
        out.push(
          new ImdCheck(
            'warn',
            `رصيد المورِّد لا يكفي: ${item?.name ?? l.itemId}`,
            `المطلوب ${nf(want)} والمتاح لدى «${st.supplying}» ${nf(have)} — ` +
              'الطلب مسموح، لكن الاعتماد قد يُقلَّص.',
          ),
        );
      }
    }
    return out;
  };

  /// وحدة الطلب لصنف السطر — قائمة وحدات صنفه، أو فارغة إن لم يُختر صنفٌ بعد.
  /// تغييرها يحوّل الكمية بمعامل الوحدتين (كما في بقية السندات): ١١٠٠ كجم
  /// ⇒ ٢٧٫٥ كيسًا، لا ١١٠٠ كيسًا.
  const unitFieldFor = (l: _LineDraft) => {
    const item = st.items.find((i) => i.id === l.itemId) ?? null;
    const units: readonly ItemUnit[] =
      item === null || !catalogRef.current
        ? []
        : catalogRef.current.unitsOf(item);
    return (
      <ImdUnitPicker
        units={units.map((u) => u.name)}
        value={l.unit}
        onChanged={(v) => {
          const next = v;
          const previous = l.unit;
          const qty = _tryParseDouble(l.qty.text) ?? 0;
          l.unit = next;
          if (
            item !== null &&
            catalogRef.current &&
            qty > 0 &&
            previous.length > 0 &&
            next.length > 0 &&
            next !== previous
          ) {
            imdSetText(
              l.qty,
              _num(
                convertQty(
                  qty,
                  catalogRef.current.factorOf(item, previous),
                  catalogRef.current.factorOf(item, next),
                ),
              ),
            );
          }
          ImdPageDirty.mark(dirtyFlagRef.current);
          bump();
        }}
        colors={c}
      />
    );
  };

  /// محرّر أسطر الطلبية — الجدول الكثيف المشترك نفسه في بقية السندات.
  ///
  /// الطلبية طلبٌ لا حركة، فلا إجراء أسطوانة فيها؛ لكن الوحدة تبقى مفيدة:
  /// الطالب قد يعرف كميته بوحدةٍ غير الأساس (كرتونًا لا كيلو) فيطلب بها
  /// مباشرةً بدل أن يحسبها بنفسه — بلا وحدةٍ مختارة تبقى الأساس كما كانت
  /// دومًا. والملاحظة لكل صنفٍ سبب طلبٍ خاص لا يخصّ الطلبية كلّها.
  const renderLinesTableEditor = () => {
    const cell = ImdEntryTable.cell;
    return (
      <ImdEntryTable
        columns={[
          new ImdCol('الصنف', { flex: 3 }),
          new ImdCol('المتاح', { width: 96 }),
          new ImdCol('الوحدة', { width: 112 }),
          new ImdCol('الكمية', { width: 96 }),
          new ImdCol('ملاحظة', { flex: 2 }),
          new ImdCol('', { width: 56 }),
        ]}
        rowKeys={st.lines.map((l) => l.key)}
        rows={st.lines.map((l) => [
          // المنتقي بالبحث لا القائمة المنسدلة: أصناف النظام بالمئات،
          // والتمرير بينها في كل سطر أبطأ من كتابة حرفين.
          cell(
            <ImdItemPicker
              items={st.items}
              value={l.itemId}
              onChanged={(v) => {
                l.itemId = v;
                const item = st.items.find((i) => i.id === v) ?? null;
                const units: readonly ItemUnit[] =
                  item === null || !catalogRef.current
                    ? []
                    : catalogRef.current.unitsOf(item);
                l.unit =
                  units.find((u) => u.isBase)?.name ??
                  (units.length > 0 ? units[0].name : '');
                ensureBlank();
                ImdPageDirty.mark(dirtyFlagRef.current);
                bump();
              }}
              colors={c}
            />,
          ),
          cell(
            <ImdEntryBalanceCell
              text={
                st.supplying.length === 0 || l.itemId.length === 0
                  ? ''
                  : nf(st.supplyBal[l.itemId] ?? 0)
              }
              colors={c}
            />,
          ),
          cell(unitFieldFor(l)),
          cell(
            <ImdFld
              controller={l.qty}
              number={true}
              hint="الكمية"
              onChanged={() => bump()}
              colors={c}
            />,
          ),
          cell(
            <ImdFld
              controller={l.notes}
              hint="ملاحظة على هذا الصنف…"
              colors={c}
            />,
          ),
          cell(
            <ImdIconButton
              icon="trash"
              tooltip="حذف السطر"
              onPressed={() => {
                st.lines = st.lines.filter((x) => x !== l);
                l.dispose();
                ensureBlank();
                ImdPageDirty.mark(dirtyFlagRef.current);
                bump();
              }}
              colors={c}
            />,
          ),
        ])}
        colors={c}
      />
    );
  };

  const renderForm = () => {
    const checkList = checks();
    return (
      <ImdCompact>
        <div className="flex flex-col items-stretch">
          <ImdFormGrid>
            <ImdLabeled label="نوع الطلبية *" size={11} colors={c}>
              <ImdSelect<string>
                items={RationKind.all.map(
                  (k) => [k, RationKind.label(k)] as const,
                )}
                value={st.kind}
                onChanged={(v) => applyKind(v ?? RationKind.branch)}
                colors={c}
              />
            </ImdLabeled>

            {/* المخزن الرئيسي يطلب من جهةٍ في تسلسل الفرقة، لا من مستودع: لا رصيد لها يُنقَص، فاعتمادها إشعارٌ يُطابَق بتوريده لاحقًا. */}
            {RationKind.isMain(st.kind) ? (
              <>
                <ImdLabeled label="الجهة المطلوب منها *" size={11} colors={c}>
                  <ImdSelect<string>
                    items={[
                      ['', '— اختر —'] as const,
                      ...st.authorities.map(
                        (a) =>
                          [
                            a.id,
                            a.title.length === 0
                              ? a.name
                              : `${a.name} — ${a.title}`,
                          ] as const,
                      ),
                    ]}
                    value={st.authorityId}
                    onChanged={(v) => {
                      st.authorityId = v ?? '';
                      ImdPageDirty.mark(dirtyFlagRef.current);
                      bump();
                    }}
                    colors={c}
                  />
                </ImdLabeled>
                <ImdLabeled label="المستودع الطالب" size={11} colors={c}>
                  <ImdReadonlyField
                    text={
                      st.mainWh.length === 0
                        ? '— لم يُعيَّن مخزن رئيسي —'
                        : st.mainWh
                    }
                    colors={c}
                  />
                </ImdLabeled>
              </>
            ) : (
              <>
                <ImdLabeled label="المستودع الطالب *" size={11} colors={c}>
                  <ImdSelect<string>
                    items={[
                      ['', '— اختر —'] as const,
                      ...st.warehouses
                        .filter(
                          (w) => w.name !== st.mainWh && perm.canWh(w.name),
                        )
                        .map((w) => [w.name, w.name] as const),
                    ]}
                    value={st.requesting}
                    onChanged={(v) => {
                      st.requesting = v ?? '';
                      ImdPageDirty.mark(dirtyFlagRef.current);
                      bump();
                    }}
                    colors={c}
                  />
                </ImdLabeled>
                {/* المخزن الفرعي يطلب من الرئيسي وحده، فلا خيار يُعرض. */}
                <ImdLabeled label="المطلوب منه" size={11} colors={c}>
                  <ImdReadonlyField
                    text={
                      st.mainWh.length === 0
                        ? '— لم يُعيَّن مخزن رئيسي —'
                        : st.mainWh
                    }
                    colors={c}
                  />
                </ImdLabeled>
              </>
            )}

            <ImdLabeled label="تاريخ الطلبية" size={11} colors={c}>
              <ImdDateField
                value={st.date}
                onChanged={(v) => {
                  st.date = v;
                  ImdPageDirty.mark(dirtyFlagRef.current);
                  bump();
                }}
                colors={c}
              />
            </ImdLabeled>

            <ImdLabeled label="تاريخ الاحتياج" size={11} colors={c}>
              <ImdDateField
                value={st.requiredDate}
                onChanged={(v) => {
                  st.requiredDate = v;
                  ImdPageDirty.mark(dirtyFlagRef.current);
                  bump();
                }}
                colors={c}
              />
            </ImdLabeled>

            <ImdLabeled label="الأولوية" size={11} colors={c}>
              <ImdSelect<string>
                items={RationPriority.all.map(
                  (p) => [p, RationPriority.label(p)] as const,
                )}
                value={st.priority}
                onChanged={(v) => {
                  st.priority = v ?? RationPriority.normal;
                  ImdPageDirty.mark(dirtyFlagRef.current);
                  bump();
                }}
                colors={c}
              />
            </ImdLabeled>
          </ImdFormGrid>

          <div style={{ height: 8 }} />

          <div className="flex items-center gap-2">
            {/* Wrap لا Row: على الهاتف يلتفّ التلميح تحت العنوان بدل أن يفيض. */}
            <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span
                style={{
                  fontWeight: 700,
                  fontSize: 14,
                  color: c.text.css,
                }}
              >
                الأصناف المطلوبة
              </span>
              {st.supplying.length === 0 ? (
                <span style={{ fontSize: 11.5, color: c.muted.css }}>
                  اختر المورِّد ليظهر رصيده
                </span>
              ) : st.balLoading ? (
                <span style={{ fontSize: 11.5, color: c.muted.css }}>
                  {`⏳ يُقرأ رصيد «${st.supplying}»…`}
                </span>
              ) : null}
              <ImdButtonOutline
                label="احتساب من المعيار"
                icon="calculator"
                small={true}
                onPressed={st.busy ? null : () => void fromStandard()}
                colors={c}
              />
            </div>
            <ImdButtonOutline
              label="إضافة صنف"
              icon="plus-square"
              small={true}
              onPressed={() => {
                st.lines.push(new _LineDraft());
                ImdPageDirty.mark(dirtyFlagRef.current);
                bump();
              }}
              colors={c}
            />
          </div>

          <div style={{ height: 8 }} />
          {renderLinesTableEditor()}
          <div style={{ height: 6 }} />

          <ImdCollapsibleSection title="ملاحظات" colors={c}>
            <ImdFld controller={st.notes} maxLines={2} colors={c} />
          </ImdCollapsibleSection>

          {(filledLines().length > 0 || st.requesting.length > 0) && (
            <>
              <div style={{ height: 12 }} />
              <ImdValidationBox
                title="مراجعة الطلبية"
                items={checkList}
                colors={c}
              />
            </>
          )}
        </div>
      </ImdCompact>
    );
  };

  const renderTable = (can: boolean) => (
    <ImdTable
      empty="لا توجد طلبيات"
      minWidth={820}
      onRowTap={(i) => void showLines(st.orders[i])}
      columns={[
        new ImdCol('المرجع'),
        new ImdCol('النوع'),
        new ImdCol('من ← إلى'),
        new ImdCol('التاريخ'),
        new ImdCol('الحالة'),
        new ImdCol('المستند المنفِّذ'),
        new ImdCol('', { center: true }),
      ]}
      pageSize={50}
      rows={st.orders.map((o) => [
        // Wrap لا Row: الخلية ضيّقة، وسطرٌ لا يلتفّ يفيض على جاره.
        <div
          key="ref"
          className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
        >
          <span style={{ fontWeight: 600 }}>{o.refNo}</span>
          {o.priority === RationPriority.urgent && (
            <ImdChip label="عاجل" tone={ImdTone.err} colors={c} />
          )}
        </div>,
        <ImdChip
          key="kind"
          label={
            RationKind.isMain(o.orderKind) ? 'رئيسي ← جهة' : 'فرعي ← رئيسي'
          }
          tone={RationKind.isMain(o.orderKind) ? ImdTone.info : ImdTone.off}
          colors={c}
        />,
        <span key="route">
          {RationKind.isMain(o.orderKind)
            ? `${o.requestingWarehouse} ← ${o.authorityName}`
            : `${o.requestingWarehouse} ← ${o.supplyingWarehouse}`}
        </span>,
        <span key="date">{arDay(o.date)}</span>,
        <ImdChip
          key="status"
          label={RationStatus.labelOf(o.status, o.orderKind)}
          tone={_tone(o.status)}
          colors={c}
        />,
        // الطلبية لا تحرّك مخزونًا: هذا العمود هو كل صلتها به.
        o.fulfillRef.length === 0 ? (
          <span
            key="fulfill"
            style={{ color: c.muted.css, fontSize: 12.5 }}
          >
            {o.status === RationStatus.approved
              ? RationKind.isMain(o.orderKind)
                ? 'بانتظار التوريد'
                : 'بانتظار التحويل'
              : '—'}
          </span>
        ) : (
          <ImdChip
            key="fulfill"
            label={`${RationFulfillKind.label(o.fulfillKind)}: ${o.fulfillRef}`}
            tone={ImdTone.code}
            colors={c}
          />
        ),
        <div
          key="actions"
          className="flex flex-wrap items-center justify-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          {RationRules.canEdit(o.status) && can && (
            <ImdIconButton
              icon="edit"
              tooltip="تعديل"
              onPressed={() => void editOrder(o)}
              colors={c}
            />
          )}
          {RationRules.canSubmit(o.status) && can && (
            <ImdIconButton
              icon="upload"
              tooltip="إرسال"
              onPressed={() => void act(o, 'submit')}
              colors={c}
            />
          )}
          {RationRules.canApprove(o.status) && can && (
            <ImdIconButton
              icon="check"
              tooltip="اعتماد بالكميات"
              onPressed={() => void approve(o)}
              colors={c}
            />
          )}
          {/* طلبية المخزن الرئيسي تُطابَق بسند توريد. أما الفرعية فلا زرّ لها هنا: يسحبها أمين المخزن من شاشة التحويل، فيقع التنفيذ مع الحركة لا قبلها. */}
          {RationRules.canFulfill(o.status) &&
            RationKind.isMain(o.orderKind) &&
            can && (
              <ImdIconButton
                icon="link"
                tooltip="مطابقة بسند توريد"
                onPressed={() => void matchReceipt(o)}
                colors={c}
              />
            )}
          {RationRules.canFulfill(o.status) &&
            !RationKind.isMain(o.orderKind) && (
              <ImdIconButton
                icon="truck"
                tooltip="تُسحب من شاشة التحويل — اضغط للتفاصيل"
                onPressed={() =>
                  showImdToast(
                    `ℹ افتح «التحويل المخزني» من «${o.supplyingWarehouse}» ` +
                      `واضغط «سحب من طلبية» لتنفيذ ${o.refNo}`,
                  )
                }
                colors={c}
              />
            )}
          {RationRules.canReject(o.status) && can && (
            <ImdIconButton
              icon="x"
              tooltip="رفض"
              onPressed={() => void act(o, 'reject')}
              colors={c}
            />
          )}
          <ImdIconButton
            icon="printer"
            tooltip="طباعة"
            onPressed={() => {
              void (async () => {
                if (!repoRef.current) return;
                const full = await repoRef.current.byId(o.id);
                if (full !== null && mountedRef.current) {
                  await printOrder(full);
                }
              })();
            }}
            colors={c}
          />
          {RationRules.canDelete(o.status) && can && (
            <ImdIconButton
              icon="trash"
              tooltip="حذف"
              onPressed={() => void act(o, 'delete')}
              colors={c}
            />
          )}
        </div>,
      ])}
      colors={c}
    />
  );

  const renderLinesTable = (full: RationOrderFull) => (
    <div className="flex flex-col items-stretch">
      <ImdChipsRow>
        <ImdChip
          label={RationStatus.labelOf(full.order.status, full.order.orderKind)}
          tone={_tone(full.order.status)}
          colors={c}
        />
        {full.order.fulfillRef.length > 0 && (
          <ImdChip
            label={`${RationFulfillKind.label(full.order.fulfillKind)}: ${full.order.fulfillRef}`}
            tone={ImdTone.code}
            colors={c}
          />
        )}
        {full.order.receiptRef.length > 0 && (
          <ImdChip
            label={`سند الاستلام: ${full.order.receiptRef}`}
            tone={ImdTone.code}
            colors={c}
          />
        )}
        {full.order.rejectReason.length > 0 && (
          <ImdChip
            label={`سبب الرفض: ${full.order.rejectReason}`}
            tone={ImdTone.err}
            colors={c}
          />
        )}
      </ImdChipsRow>
      <div style={{ height: 8 }} />
      <ImdTable
        empty="لا سطور"
        columns={[
          new ImdCol('الصنف'),
          new ImdCol('الوحدة'),
          new ImdCol('مطلوب', { numeric: true }),
          new ImdCol('معتمد', { numeric: true }),
          new ImdCol('مستلم', { numeric: true }),
          new ImdCol('الفرق', { numeric: true }),
        ]}
        pageSize={50}
        rows={full.lines.map((l) => [
          <span key="item">{`${l.itemCode} · ${l.itemName}`}</span>,
          <span key="unit">{l.unitName}</span>,
          <span key="req">{nf(l.requestedQty)}</span>,
          <span key="app">{nf(l.approvedQty)}</span>,
          <span key="rec">{nf(l.receivedQty)}</span>,
          // الفرق بين ما طُلب وما اعتُمد: سببُ العجز إن وقع، ودليلٌ
          // على أن التقليص كان قرارًا مسجَّلًا لا سهوًا.
          l.approvedQty < l.requestedQty ? (
            <span key="diff" style={{ color: c.danger.css }}>
              {`−${nf(l.requestedQty - l.approvedQty)}`}
            </span>
          ) : (
            <span key="diff" style={{ color: c.muted.css }}>
              —
            </span>
          ),
        ])}
        colors={c}
      />
      <div style={{ height: 10 }} />
      <div className="flex flex-wrap gap-2.5">
        <ImdButtonOutline
          label="طباعة الطلبية"
          icon="printer"
          small={true}
          onPressed={() => void printOrder(full)}
          colors={c}
        />
        <ImdButtonOutline
          label="إغلاق"
          icon="x"
          small={true}
          onPressed={() => {
            st.open = null;
            bump();
          }}
          colors={c}
        />
      </div>
    </div>
  );

  if (st.loading) {
    return (
      <ImdPage>
        <ImdPageTitle title="طلبيات الإعاشة" icon="clipboard" colors={c} />
        <ImdLd text="⏳ جارٍ التحميل…" colors={c} />
      </ImdPage>
    );
  }

  const can = perm.writable('rationOrders');
  const counts: Record<string, number> = {};
  for (const s of RationStatus.all) {
    counts[s] = st.orders.filter((o) => o.status === s).length;
  }
  const urgent = st.orders.filter(
    (o) => o.priority === RationPriority.urgent && RationStatus.open.includes(o.status),
  ).length;

  const head = (
    <>
      <ImdPageTitle
        title="طلبيات الإعاشة"
        icon="clipboard"
        subtitle={
          'الطلبية طلبٌ لا حركة: لا تمسّ المخزون. ' +
          'وما يحرّكه سندُ التحويل أو التوريد الذي تُربط به بعد الاعتماد'
        }
        colors={c}
      />
      {st.suspended.length > 0 && (
        <ImdDocTabsBar<RationOrderSnapshot>
          activeLabel={activeTabLabel()}
          suspended={st.suspended}
          onSelect={switchDocTab}
          onClose={closeDocTab}
          colors={c}
        />
      )}
      <ImdGuidePanel colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdWorkflowSteps
            steps={[
              'يبني الطالب المسودة: المخزن الرئيسي من جهة، وغيره من المخزن الرئيسي',
              'يرسلها فتُرفع إلى ركن الإمداد',
              'يعتمدها ركن الإمداد كاملةً أو مقلَّصة',
              'الفرعية تُسحب في شاشة التحويل، والرئيسية تُطابَق بسند توريد',
            ]}
            colors={c}
          />
          <ImdKpis colors={c}>
            <ImdKpi
              label="إجمالي الطلبيات"
              value={nf(st.orders.length)}
              colors={c}
            />
            <ImdKpi
              label="مسودات"
              value={nf(counts[RationStatus.draft] ?? 0)}
              colors={c}
            />
            <ImdKpi
              label="بانتظار الاعتماد"
              value={nf(counts[RationStatus.pending] ?? 0)}
              extra={
                (counts[RationStatus.pending] ?? 0) === 0 ? null : (
                  <ImdChip label="يحتاج إجراء" tone={ImdTone.pend} colors={c} />
                )
              }
              colors={c}
            />
            <ImdKpi
              label="معتمدة بانتظار التنفيذ"
              value={nf(counts[RationStatus.approved] ?? 0)}
              extra={
                (counts[RationStatus.approved] ?? 0) === 0 ? null : (
                  <ImdChip
                    label="تحويل أو توريد"
                    tone={ImdTone.info}
                    colors={c}
                  />
                )
              }
              colors={c}
            />
            <ImdKpi
              label="عاجلة مفتوحة"
              value={nf(urgent)}
              extra={
                urgent === 0 ? null : (
                  <ImdChip label="عاجل" tone={ImdTone.err} colors={c} />
                )
              }
              colors={c}
            />
            <ImdKpi
              label="منفَّذة"
              value={nf(counts[RationStatus.received] ?? 0)}
              colors={c}
            />
          </ImdKpis>
        </div>
      </ImdGuidePanel>
    </>
  );

  const afterNodes = [
    <ImdICard key="filter" colors={c}>
      <ImdF2>
        <ImdLabeled label="تصفية بالحالة" size={11} colors={c}>
          <ImdSelect<string>
            items={[
              ['', 'كل الحالات'] as const,
              ...RationStatus.all.map(
                (s) => [s, RationStatus.label(s)] as const,
              ),
            ]}
            value={st.filterStatus}
            onChanged={(v) => {
              st.filterStatus = v ?? '';
              bump();
              void render();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label=" " size={11} colors={c}>
          <div className="flex flex-wrap gap-2.5">
            <ImdButtonOutline
              label="تحديث"
              icon="refresh"
              small={true}
              onPressed={() => void render()}
              colors={c}
            />
          </div>
        </ImdLabeled>
      </ImdF2>
    </ImdICard>,
    <ImdPanel key="log" title="سجل الطلبيات" icon="list" colors={c}>
      {renderTable(can)}
    </ImdPanel>,
    ...(st.open !== null
      ? [
          <ImdPanel
            key="open-lines"
            title={`سطور الطلبية ${st.open.order.refNo}`}
            icon="package"
            colors={c}
          >
            {renderLinesTable(st.open)}
          </ImdPanel>,
        ]
      : []),
  ];

  // بلا صلاحية كتابة: لا نموذج ولا شريط إجراءات.
  if (!can) {
    return (
      <ImdPage>
        {head}
        {afterNodes}
      </ImdPage>
    );
  }

  // كسندات العمليات المخزنية: النموذج يمرّ وأزرار الحفظ/الجديد/الطباعة
  // ملتصقةٌ بالأسفل، والتصفية والسجل بعدها.
  return (
    <ImdStickyPage
      sticky={
        <ImdStickyActions colors={c}>
          <ImdButtonOutline
            label="طلبية جديدة"
            icon="plus-square"
            small={true}
            onPressed={st.busy ? null : openNewTab}
            colors={c}
          />
          <ImdButtonOutline
            label="طباعة الطلبية"
            icon="printer"
            small={true}
            onPressed={st.busy ? null : () => void printCurrent()}
            colors={c}
          />
          {st.editId !== null && (
            <ImdButtonOutline
              label="إلغاء التعديل"
              icon="x"
              small={true}
              onPressed={st.busy ? null : resetForm}
              colors={c}
            />
          )}
          <ImdButton
            label={st.editId === null ? 'حفظ كمسودة' : 'حفظ التعديل'}
            icon="check"
            busy={st.busy}
            onPressed={() => void save()}
            colors={c}
          />
        </ImdStickyActions>
      }
      after={[<div key="spacer" style={{ height: 14 }} />, ...afterNodes]}
    >
      {head}
      <ImdPanel
        title={st.editId === null ? 'طلبية جديدة' : 'تعديل مسودة'}
        icon={st.editId === null ? 'plus-square' : 'edit'}
        colors={c}
      >
        {renderForm()}
      </ImdPanel>
    </ImdStickyPage>
  );
}
