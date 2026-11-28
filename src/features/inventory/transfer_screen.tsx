import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  VoucherData,
  VoucherKind,
  VoucherLine,
  VoucherPrint,
} from '../../core/print/voucher_print';
import {
  askVoucherPrint,
  type VoucherPrintOptions,
} from '../../core/print/voucher_print_dialog';
import { useAuthService, type AuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdCheckbox,
  ImdChipsRow,
  ImdDateField,
  ImdFld,
  ImdICard,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdLdText,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdEmojiText } from '../../core/ui/imd_icon';
import { ImdRbar } from '../../core/ui/imd_layout';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdBp, ImdSizes, type ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdCompact,
  ImdEmptyBox,
  ImdIconButton,
  ImdNote,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  imdConfirm,
  imdPrompt,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  AppDatabase,
  BeneficiaryUnit,
  Item,
  Transfer,
  Warehouse,
} from '../../data/db/app_database';
import { AuditRepo } from '../../data/repos/audit_repo';
import { CatalogRepo, displayBalance, type ItemUnit } from '../../data/repos/catalog_repo';
import { DailyRepo, type DailyEntitlement } from '../../data/repos/daily_repo';
import { DocKind } from '../../data/repos/documents_repo';
import {
  DocLineInput,
  MovementsRepo,
  TransferBlocked,
} from '../../data/repos/movements_repo';
import { RationRepo, type RationOrderFull } from '../../data/repos/ration_repo';
import { CylAction } from '../../domain/cylinders';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import { ActiveEntitlements } from '../../domain/entitlement_source';
import * as ent from '../../domain/entitlements';
import { LineQty, consolidateLines, convertQty } from '../../domain/line_consolidation';
import { StrengthSource, type StrengthCalculator } from '../../domain/strength';
import { StoreKind } from '../../domain/voucher_context';
import { DocLogView } from '../documents/doc_log_view';
import {
  ImdCheck,
  ImdCollapsibleSection,
  ImdDocCard,
  ImdDocLines,
  ImdDocTab,
  ImdDocTabsBar,
  ImdEntryBalanceCell,
  ImdEntryRowGrid,
  ImdEntryTable,
  ImdFormGrid,
  ImdGuidePanel,
  ImdItemPicker,
  ImdPrintTip,
  ImdQuickGrid,
  ImdReadonlyField,
  ImdRowMeta,
  ImdRvRow,
  ImdSoftCard,
  ImdStickyActions,
  ImdStickyPage,
  ImdUnitPicker,
  ImdValidationBox,
  ImdWorkflowSteps,
  imdDuplicateCount,
  imdIsFuture,
  imdToday,
} from './doc_kit';

let _trfRowSeq = 1;

function _num(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

function _tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function _tryParseInt(s: string): number | null {
  const t = s.trim();
  if (!/^-?\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isSafeInteger(n) ? n : null;
}

class TransferRow {
  itemId: string;
  unit: string;
  readonly qty: ImdTextController;

  /// حالة الأسطوانات المحوَّلة (للأصناف القابلة للتعبئة).
  cy: string;
  noAuto: boolean;
  readonly key: string;

  constructor({
    itemId = '',
    unit = '',
    qty = null,
    noAuto = false,
    cy = CylAction.transferFull,
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly qty?: number | null;
    readonly noAuto?: boolean;
    readonly cy?: string;
  } = {}) {
    this.itemId = itemId;
    this.unit = unit;
    this.qty = new ImdTextController(qty === null ? '' : _num(qty));
    this.noAuto = noAuto;
    this.cy = cy;
    this.key = `trf_row_${_trfRowSeq++}`;
  }
}

interface TransferSnapshotRow {
  readonly itemId: string;
  readonly unit: string;
  readonly qty: string;
  readonly noAuto: boolean;
  readonly cy: string;
}

interface TransferSnapshot {
  readonly camp: string;
  readonly from: string;
  readonly to: string;
  readonly date: string;
  readonly ref: string;
  readonly notes: string;
  readonly orderId: string;
  readonly orderRef: string;
  readonly matchEnt: boolean;
  readonly acDate: string;
  readonly acHead: string;
  readonly acDays: string;
  readonly rows: readonly TransferSnapshotRow[];
}

class TransferController {
  readonly db: AppDatabase;
  readonly catalog: CatalogRepo;
  readonly moves: MovementsRepo;

  getAuth: () => AuthService | null;
  getPerm: () => Perm;
  isMounted: () => boolean;
  notify: () => void;
  markDirty: () => void;

  tab = 'form';

  // TRF
  items: Item[] = [];
  whs: Warehouse[] = [];
  units: BeneficiaryUnit[] = [];
  ents: Record<string, DailyEntitlement> = {};

  /// مجموعات الاستحقاق: صنف التفريدة الواحد وأصنافه في المخزن.
  groups: EntitlementGroups = EntitlementGroups.none;

  /// قوة ومدة آخر «احتساب تلقائي بالاستحقاقات» — تُحفظ مع التحويل وتُطبع في صدره.
  /// صفر ⇒ تحويلٌ عادي. تُصفَّر بتفريغ النموذج.
  entStrength = 0;
  entDays = 1;

  calc: StrengthCalculator | null = null;
  fromBal: Record<string, number> = {};
  ready = false;
  busy = false;

  // النموذج
  camp = '';
  from = '';
  to = '';
  date: string = imdToday();
  ref = '';
  readonly notes = new ImdTextController();
  readonly rows: TransferRow[] = [];

  // الاحتساب التلقائي
  /// الطلبيات المعتمدة الجاهزة للتحويل من [from] — ما يُسحب منه.
  readyOrders: RationOrderFull[] = [];

  /// الطلبية التي بُني منها هذا التحويل — تُربط بمرجعه عند الإرسال.
  orderId = '';
  orderRef = '';

  /// مقارنة أصناف الطلبية بالمقرر — عرضٌ لا منع.
  matchEnt = false;

  acDate: string = imdToday();
  readonly acHead = new ImdTextController();
  readonly acDays = new ImdTextController('1');

  // المعلقة والسجل
  pending: Transfer[] | null = null;

  // سندات معلّقة داخل الجلسة (تبويب «سند جديد»)
  readonly suspended: ImdDocTab<TransferSnapshot>[] = [];
  tabSeq = 1;
  activeTabId = 0;

  constructor(
    db: AppDatabase,
    deps: {
      readonly getAuth: () => AuthService | null;
      readonly getPerm: () => Perm;
      readonly isMounted: () => boolean;
      readonly notify: () => void;
      readonly markDirty: () => void;
    },
  ) {
    this.db = db;
    this.catalog = new CatalogRepo(db);
    this.moves = new MovementsRepo(db);
    this.getAuth = deps.getAuth;
    this.getPerm = deps.getPerm;
    this.isMounted = deps.isMounted;
    this.notify = deps.notify;
    this.markDirty = deps.markDirty;
  }

  dispose(): void {
    for (const c of [this.notes, this.acHead, this.acDays]) {
      c.dispose();
    }
    for (const r of this.rows) {
      r.qty.dispose();
    }
  }

  /// قوة التحويل بحسب الاستحقاق ومدته كما تُحفظ وتُطبع: ما في حقلَي «إجمالي
  /// عدد الأفراد» و«مدة الإعاشة» متى اختير معسكرٌ مستفيد — لا آخر احتسابٍ
  /// تلقائي وحده. كان الإذن لا يحمل بيانات الاستحقاق إلا بعد ضغط «احتساب»،
  /// ويفقدها باستعادة المسودة (القوة لم تكن فيها). صفر ⇒ تحويلٌ عادي.
  get docStrength(): number {
    if (this.camp.length === 0 || this.assetTransfer) return 0;
    const typed = _tryParseDouble(this.acHead.text) ?? 0;
    return typed > 0 ? typed : this.entStrength;
  }

  get docDays(): number {
    const typed = _tryParseInt(this.acDays.text) ?? 0;
    return typed > 0 ? typed : this.entDays <= 0 ? 1 : this.entDays;
  }

  /// التجميع التلقائي وإعادة التوزيع على الوحدات (انظر [consolidateLines]).
  /// يُستدعى عند مغادرة حقل الكمية وعند إضافة سطر جديد.
  autoConsolidate(): void {
    const complete: TransferRow[] = [];
    const pending: TransferRow[] = [];
    for (const r of this.rows) {
      const it = this.item(r.itemId);
      const qty = _tryParseDouble(r.qty.text) ?? 0;
      if (it === null || r.unit.length === 0 || qty <= 0) {
        pending.push(r);
      } else {
        complete.push(r);
      }
    }
    if (complete.length < 2) return;

    const consolidated = consolidateLines(
      complete.map((r) => {
        const it = this.item(r.itemId)!;
        return new LineQty({
          // الممتلئة والفارغة لا تُدمجان في سطر واحد.
          groupKey: `${r.itemId}|${it.isRefillable ? r.cy : ''}`,
          unitName: r.unit,
          factor: this.catalog.factorOf(it, r.unit),
          qty: Number(r.qty.text.trim()),
        });
      }),
    );

    const before = complete.map((r) => {
      const it = this.item(r.itemId)!;
      return `${r.itemId}|${it.isRefillable ? r.cy : ''}|${r.unit}|${r.qty.text.trim()}`;
    });
    const after = consolidated.map((l) => `${l.groupKey}|${l.unitName}|${_num(l.qty)}`);
    if (before.join('§') === after.join('§')) return;

    for (const r of complete) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    for (const l of consolidated) {
      const parts = l.groupKey.split('|');
      this.rows.push(
        new TransferRow({
          itemId: parts[0] ?? '',
          unit: l.unitName,
          qty: l.qty,
          noAuto: true,
          cy: (parts[1] ?? '').length === 0 ? CylAction.transferFull : parts[1],
        }),
      );
    }
    this.rows.push(...pending);
    if (this.rows.length === 0) this.rows.push(new TransferRow());
    this.notify();
  }

  switchTab(t: string): void {
    this.tab = t;
    this.notify();
    if (t === 'form') void this.form();
    if (t === 'pending') void this.loadPending();
  }

  /// لقطة بيانات سند التحويل الحالي — لتعليق السند في تبويبٍ جانبي.
  captureDocSnapshot(): TransferSnapshot {
    return {
      camp: this.camp,
      from: this.from,
      to: this.to,
      date: this.date,
      ref: this.ref,
      notes: this.notes.text,
      orderId: this.orderId,
      orderRef: this.orderRef,
      matchEnt: this.matchEnt,
      acDate: this.acDate,
      acHead: this.acHead.text,
      acDays: this.acDays.text,
      rows: this.rows.map((r) => ({
        itemId: r.itemId,
        unit: r.unit,
        qty: r.qty.text,
        noAuto: r.noAuto,
        cy: r.cy,
      })),
    };
  }

  /// يكتب لقطةً محفوظةً من تبويبٍ معلّق رجوعًا إلى حقول النموذج.
  applySnapshot(data: TransferSnapshot): void {
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.camp = `${data.camp ?? ''}`;
    this.from = `${data.from ?? this.from}`;
    this.to = `${data.to ?? this.to}`;
    this.date = `${data.date ?? this.date}`;
    this.ref = `${data.ref ?? this.ref}`;
    imdSetText(this.notes, `${data.notes ?? ''}`);
    this.orderId = `${data.orderId ?? ''}`;
    this.orderRef = `${data.orderRef ?? ''}`;
    this.matchEnt = data.matchEnt === true;
    this.acDate = `${data.acDate ?? this.acDate}`;
    imdSetText(this.acHead, `${data.acHead ?? ''}`);
    imdSetText(this.acDays, `${data.acDays ?? '1'}`);
    this.rows.length = 0;
    if (Array.isArray(data.rows)) {
      for (const v of data.rows) {
        this.rows.push(
          new TransferRow({
            itemId: `${v.itemId ?? ''}`,
            unit: `${v.unit ?? ''}`,
            qty: _tryParseDouble(`${v.qty ?? ''}`),
            noAuto: v.noAuto === true,
            cy: `${v.cy ?? CylAction.transferFull}`,
          }),
        );
      }
    }
    if (this.rows.length === 0) this.rows.push(new TransferRow());
    this.notify();
    void this.refreshBal();
    void this.loadReady();
  }

  // ─────────────────────── تبويبات السندات المعلّقة ───────────────────────
  activeTabLabel(): string {
    return this.ref.length > 0 ? this.ref : 'سند بلا رقم';
  }

  /// زر «سند جديد»: يعلّق السند الحالي في تبويبٍ جانبي ويفتح سندًا فارغًا.
  openNewTab(): void {
    const snap = this.captureDocSnapshot();
    this.suspended.push(
      new ImdDocTab<TransferSnapshot>({
        id: this.activeTabId,
        label: this.activeTabLabel(),
        snapshot: snap,
      }),
    );
    this.activeTabId = this.tabSeq++;
    this.tab = 'form';
    this.notify();
    void this.form();
  }

  switchDocTab(id: number): void {
    if (id === this.activeTabId) return;
    const idx = this.suspended.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const [target] = this.suspended.splice(idx, 1);
    const current = new ImdDocTab<TransferSnapshot>({
      id: this.activeTabId,
      label: this.activeTabLabel(),
      snapshot: this.captureDocSnapshot(),
    });
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === target.id) this.suspended.splice(i, 1);
    }
    this.suspended.push(current);
    this.activeTabId = target.id;
    this.tab = 'form';
    this.notify();
    this.applySnapshot(target.snapshot);
  }

  closeDocTab(id: number): void {
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === id) this.suspended.splice(i, 1);
    }
    this.notify();
  }

  /// `trfFetchAll()` + `trfForm()`
  async form(): Promise<void> {
    const perm = this.getPerm();
    const items = await this.catalog.items();
    const whs = (await this.catalog.warehouses()).filter((w) => perm.canWh(w.name));
    const units = await this.catalog.units();
    const dailyRepo = new DailyRepo(this.db);
    const entList = await dailyRepo.entitlements();
    const ents: Record<string, DailyEntitlement> = {};
    for (const e of entList) {
      ents[e.itemId] = e;
    }
    const groups = await dailyRepo.entitlementGroups();
    const calc = await dailyRepo.calculator();
    const ref = await this.moves.nextRef('transfers', 'ح-');
    if (!this.isMounted()) return;
    this.items = items;
    this.whs = whs;
    this.units = units;
    this.ents = ents;
    this.groups = groups;
    this.calc = calc;
    this.camp = '';
    this.from = whs.length > 0 ? whs[0].name : '';
    this.to = whs.length > 1 ? whs[1].name : whs.length > 0 ? whs[0].name : '';
    this.date = imdToday();
    this.acDate = imdToday();
    imdSetText(this.acHead, '');
    imdSetText(this.acDays, '1');
    this.ref = ref;
    this.entStrength = 0;
    this.entDays = 1;
    imdSetText(this.notes, '');
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    this.rows.push(new TransferRow());
    this.ready = true;
    this.notify();
    await this.refreshBal();
    await this.loadReady();
  }

  async refreshBal(): Promise<void> {
    // بلا مستودع محدد: إجمالي مستودعات نطاق المستخدم من دفتر الحركات نفسه —
    // لا عمود `items.qty` القديم الذي لا يعرف المستودعات ولا الحركات.
    const b = await this.moves.balances({ warehouse: this.from, scope: this.getPerm().scope });
    if (this.isMounted()) {
      this.fromBal = b;
      this.notify();
    }
  }

  get camps(): BeneficiaryUnit[] {
    return this.units.filter((u) => u.type === 'camp' || u.parentId.length === 0);
  }

  feeds(w: Warehouse, campId: string): boolean {
    return w.feedsAllCamps || this.catalog.campsOf(w).includes(campId);
  }

  /// `trfWhOptionsFor(campId)`
  whsForCamp(campId: string): Warehouse[] {
    if (campId.length === 0) return this.whs;
    const f = this.whs.filter((w) => this.feeds(w, campId));
    return f.length > 0 ? f : this.whs;
  }

  item(id: string): Item | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  /// أسماء المخازن الرئيسية — بها يُعرف نوع التحويل المطبوع.
  get mainStores(): Set<string> {
    const s = new Set<string>();
    for (const w of this.whs) {
      if (w.isMain) s.add(w.name);
    }
    return s;
  }

  /// إذن تحويل **أصول ثابتة**: كل أصنافه أصول (بطاقة الصنف) — فلا احتساب
  /// بالاستحقاقات ولا مطابقة بخطة الاستحقاق: تلك للإعاشة. يُعرف من الأصناف وحدها.
  get assetTransfer(): boolean {
    const assetIds = new Set<string>();
    for (const i of this.items) {
      if (i.isAsset) assetIds.add(i.id);
    }
    return VoucherData.isAssetVoucher(
      this.rows.map((r) => r.itemId),
      assetIds,
    );
  }

  onItem(r: TransferRow, id: string): void {
    const it = this.item(id);
    r.itemId = id;
    const units: readonly ItemUnit[] = it === null ? [] : this.catalog.unitsOf(it);
    r.unit =
      units.find((u) => u.isBase)?.name ?? (units.length > 0 ? units[0].name : '');
    if (it !== null && !r.noAuto && this.rows[this.rows.length - 1] === r) {
      this.rows.push(new TransferRow());
    }
    this.markDirty();
    this.notify();
  }

  /// `trfCollect()`
  collect(): { readonly rows: DocLineInput[]; readonly err: string } {
    const rows: DocLineInput[] = [];
    for (const r of this.rows) {
      if (r.itemId.length === 0) continue;
      const it = this.item(r.itemId);
      if (it === null) continue;
      const qty = _tryParseDouble(r.qty.text) ?? 0;
      if (qty <= 0) {
        return { rows, err: `✖ أدخل كمية صالحة للصنف ${it.name}` };
      }
      rows.push(
        new DocLineInput({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          unitName: r.unit,
          factor: this.catalog.factorOf(it, r.unit),
          qty,
          cylinderAction: it.isRefillable ? r.cy : '',
        }),
      );
    }
    return { rows, err: '' };
  }

  balError(rows: readonly DocLineInput[]): string {
    const sum = new Map<string, number>();
    for (const r of rows) {
      sum.set(r.itemId, (sum.get(r.itemId) ?? 0) + r.baseQty);
    }
    for (const [key, val] of sum.entries()) {
      const have = this.fromBal[key] ?? 0;
      if (val > have + 1e-9) {
        return MovementsRepo.stockError(this.item(key), this.from, have, val);
      }
    }
    return '';
  }

  /// `trfValidateLive()`
  validate(): ImdCheck[] {
    const items: ImdCheck[] = [];
    if (this.from.length === 0 || this.to.length === 0) {
      items.push(
        new ImdCheck('warn', 'المستودعات غير مكتملة', 'حدّد المصدر والهدف قبل إرسال التحويل.'),
      );
    }
    if (this.from.length > 0 && this.from === this.to) {
      items.push(
        new ImdCheck('err', 'تحويل غير منطقي', 'لا يمكن التحويل من وإلى نفس المستودع.'),
      );
    }
    if (imdIsFuture(this.date)) {
      items.push(
        new ImdCheck('err', 'تاريخ غير صالح', 'تاريخ التحويل لا يمكن أن يكون في المستقبل.'),
      );
    }
    const c = this.collect();
    if (c.err.length > 0) {
      items.push(new ImdCheck('err', 'مشكلة في السطور', c.err.replace(/^✖\s*/, '')));
    }
    if (c.rows.length === 0) {
      items.push(
        new ImdCheck('warn', 'لا توجد أصناف بعد', 'أضف صنفًا واحدًا على الأقل قبل إرسال التحويل.'),
      );
    }
    if (imdDuplicateCount(c.rows, (r) => `${r.itemId}|${r.unitName}`) > 0) {
      items.push(new ImdCheck('warn', 'أصناف مكررة', 'ادمج السطور المتشابهة أو راجعها بدقة.'));
    }
    const bal = this.balError(c.rows);
    if (bal.length > 0) {
      items.push(new ImdCheck('err', 'الرصيد لا يكفي للتحويل', bal.replace(/^✖\s*/, '')));
    }
    if (c.rows.length > 0) {
      const totalBase = c.rows.reduce((a, b) => a + b.baseQty, 0);
      items.push(
        new ImdCheck(
          'ok',
          'ملخص سريع',
          `عدد السطور: ${nf(c.rows.length)} — إجمالي الكمية الأساسية: ${nf(totalBase)}`,
        ),
      );
    }
    return items;
  }

  /// `trfAutoCalcFromEntitlements()`
  async autoCalc(): Promise<void> {
    if (this.camp.length === 0) {
      showImdToast('✖ اختر المعسكر المستفيد أولًا');
      return;
    }
    const days = _tryParseInt(this.acDays.text) ?? 1;
    const date = this.acDate.length > 0 ? this.acDate : this.date;
    let head = _tryParseDouble(this.acHead.text) ?? 0;
    if (head === 0) {
      const camp = this.calc?.campStrengthOn(this.camp, date) ?? null;
      head = camp?.total ?? 0;
      imdSetText(this.acHead, _num(head));
      if (head === 0) {
        showImdToast(
          '✖ لا توجد تفريدة يومية لوحدات هذا المعسكر بهذا التاريخ — أدخل عدد الأفراد الإجمالي يدويًا في الحقل ثم أعد الاحتساب',
        );
        return;
      }
      const found =
        camp?.source === StrengthSource.campRecord ? 1 : (camp?.unitsCounted ?? 0);
      const of =
        camp?.source === StrengthSource.campRecord
          ? 1
          : this.units.filter((u) => u.parentId === this.camp).length;
      showImdToast(
        `ℹ تم جلب ${nf(head)} فردًا تلقائيًا من التفريدة اليومية (${found}/${of} وحدة لها تفريدة بهذا التاريخ)`,
      );
    }
    const entries = Object.values(this.ents).filter((e) => e.qtyPerPerson > 0);
    if (entries.length === 0 && this.groups.groups.every((g) => g.monthlyPerPerson <= 0)) {
      showImdToast(
        '✖ لا توجد استحقاقات مقررة بعد — اضبطها من شاشة «الاستحقاقات والمقررات»',
      );
      return;
    }
    // `entMeasureQty(e,it)/30` — المقرر الشهري بوحدة القياس المختارة، ومستحق كل
    // مجموعة استحقاق موزَّعًا على أصنافها برصيد المستودع المصدر.
    const fill = ent.EntitlementFill.compute({
      entitlements: entries.map(
        (e) =>
          new ent.Entitlement({
            itemId: e.itemId,
            qtyPerPerson: e.qtyPerPerson,
            measureUnitName: e.measureUnitName,
            measureFactor: e.measureFactor,
          }),
      ),
      groups: this.groups,
      strength: head,
      days,
      stock: this.fromBal,
      exists: (id) => {
        const it = this.item(id);
        return it !== null && !it.isAsset;
      },
    });
    let added = 0;
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    for (const l of fill.lines) {
      const it = this.item(l.itemId);
      if (it === null) continue;
      const uName = l.unitName.length > 0 ? l.unitName : it.baseUnit;
      this.rows.push(new TransferRow({ itemId: it.id, unit: uName, qty: l.qty, noAuto: true }));
      added++;
    }
    if (this.rows.length === 0) this.rows.push(new TransferRow());
    this.entStrength = head;
    this.entDays = days <= 0 ? 1 : days;
    this.markDirty();
    this.notify();
    if (this.isMounted()) {
      const short = fill.shortages;
      showImdToast(
        short.length === 0
          ? `✔ تم احتساب ${nf(added)} صنفًا تلقائيًا بناءً على الاستحقاقات — راجع الكميات قبل الإرسال`
          : `⚠ احتُسب ${nf(added)} صنفًا — رصيد «${this.from}» لا يغطي: ${short.join('؛ ')}`,
        { error: short.length > 0 },
      );
    }
  }

  /// يقرأ الطلبيات المعتمدة التي ينتظر أصحابها تحويلها من هذا المستودع.
  async loadReady(): Promise<void> {
    const wh = this.from;
    if (wh.length === 0) {
      if (this.isMounted()) {
        this.readyOrders = [];
        this.notify();
      }
      return;
    }
    const rows = await new RationRepo(this.db).readyForTransfer(wh);
    if (!this.isMounted() || this.from !== wh) return;
    this.readyOrders = rows;
    this.notify();
  }

  /// يسحب أصناف الطلبية وكمياتها المعتمدة إلى سطور التحويل.
  ///
  /// الكميات المسحوبة هي **المعتمدة** لا المطلوبة: ما أذن به ركن الإمداد هو
  /// ما يُحوَّل. وتبقى قابلة للتعديل هنا، لأن الرصيد وقت التنفيذ قد يقلّ عمّا
  /// كان وقت الاعتماد — ومن يوقّع على الحركة هو من يملك البضاعة.
  pullFrom(full: RationOrderFull): void {
    const approved = full.lines.filter((l) => l.approvedQty > 0);
    if (approved.length === 0) {
      showImdToast('✖ لا سطر معتمَد بكمية في هذه الطلبية');
      return;
    }
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    for (const l of approved) {
      const it = this.item(l.itemId);
      if (it === null) continue;
      this.rows.push(
        new TransferRow({
          itemId: l.itemId,
          unit: l.unitName.length === 0 ? it.baseUnit : l.unitName,
          qty: l.approvedQty,
          noAuto: true,
        }),
      );
    }
    if (this.rows.length === 0) this.rows.push(new TransferRow());
    this.to = full.order.requestingWarehouse;
    this.orderId = full.order.id;
    this.orderRef = full.order.refNo;
    this.markDirty();
    this.notify();
    showImdToast(
      `✔ سُحب ${nf(approved.length)} صنفًا من الطلبية ${full.order.refNo} — راجع الكميات قبل الإرسال`,
    );
  }

  /// المستحق الشهري للفرد من الصنف، أو `null` إن كان خارج المقرر.
  /// مقرر الصنف للفرد/شهر للعرض — والعضو في مجموعة يُعرض بمقرر مجموعته.
  scaleOf(itemId: string): string | null {
    const g = this.groups.groupOf(itemId);
    if (g !== null) {
      return g.monthlyPerPerson <= 0
        ? null
        : `${nf(g.monthlyPerPerson)} ${g.unitName} (${g.name})`;
    }
    const e = this.ents[itemId];
    if (e === undefined || e.qtyPerPerson <= 0) return null;
    return nf(e.qtyPerPerson);
  }

  /// `trfSend()`
  async send(): Promise<void> {
    const perm = this.getPerm();
    if (!perm.guard('transfer', 'create')) return;
    for (const wh of [this.from, this.to]) {
      if (wh.length > 0 && !perm.canWh(wh)) {
        showImdToast(Perm.scopeBlock(wh));
        return;
      }
      const frozen = await this.moves.frozenMessage(wh);
      if (!this.isMounted()) return;
      if (frozen !== null) {
        showImdToast(frozen);
        return;
      }
    }
    if (this.from.length === 0 || this.to.length === 0) {
      showImdToast('✖ اختر المستودعين');
      return;
    }
    if (this.date.length === 0) {
      showImdToast('✖ اختر تاريخ التحويل');
      return;
    }
    if (imdIsFuture(this.date)) {
      showImdToast('✖ تاريخ التحويل لا يمكن أن يكون في المستقبل');
      return;
    }
    if (this.ref.length === 0) {
      showImdToast('✖ المرجع غير جاهز — أعد فتح الشاشة');
      return;
    }
    if (this.from === this.to) {
      showImdToast('✖ لا يمكن التحويل لنفس المستودع');
      return;
    }
    const c = this.collect();
    if (c.err.length > 0) {
      showImdToast(c.err);
      return;
    }
    if (c.rows.length === 0) {
      showImdToast('✖ أضف صنفًا واحدًا على الأقل');
      return;
    }
    const bal = this.balError(c.rows);
    if (bal.length > 0) {
      showImdToast(bal);
      return;
    }
    // لقطة الإذن قبل تفريغ النموذج: بعد الإرسال تُعرض طباعته محفوظًا بنسخه.
    const snapshot = this.snapshot();
    let sent = false;
    this.busy = true;
    this.notify();
    try {
      if (await this.moves.hasRefConflict('transfers', this.ref, 'REJECTED')) {
        if (this.isMounted()) {
          showImdToast('✖ يوجد تحويل سابق بنفس المرجع — استخدم مرجعًا مختلفًا');
        }
        return;
      }
      if (!this.isMounted()) return;
      const ok = await imdConfirm(
        `إرسال أمر التحويل من «${this.from}» إلى «${this.to}»؟\nسيبقى معلقًا حتى يؤكد استلامه أمين المستودع الهدف.`,
      );
      if (!ok || !this.isMounted()) return;
      const camp = this.camps.find((x) => x.id === this.camp) ?? null;
      const actor = this.getAuth()?.currentUser ?? null;
      const linkedOrderId = this.orderId;
      const docStrength = this.docStrength;
      const docDays = this.docDays;
      const res = await this.moves.saveTransfer({
        fromWarehouse: this.from,
        toWarehouse: this.to,
        date: this.date,
        lines: c.rows,
        campId: this.camp,
        campName: camp?.name ?? '',
        strength: docStrength,
        durationDays: docStrength > 0 ? docDays : 1,
        refNo: this.ref,
        notes: this.notes.text.trim(),
        createdBy: actor?.email ?? '',
        actor,
        // الطلبية تُربط بمرجع التحويل في معاملة الحفظ نفسها (M-10): التنفيذ يقع
        // مع الحركة لا قبلها ولا بعدها، فلا طلبيةٌ منفَّذة بلا سند ولا العكس.
        linked:
          linkedOrderId.length === 0
            ? undefined
            : async (ref) => {
                const link = await new RationRepo(this.db).linkTransfer(linkedOrderId, {
                  transferRef: ref,
                  date: this.date,
                  actor: actor?.email ?? '',
                });
                return link.ok ? null : link.error;
              },
      });
      if (!this.isMounted()) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      this.orderId = '';
      this.orderRef = '';
      if (!this.isMounted()) return;
      showImdToast(`📤 أُرسل أمر التحويل — بانتظار تأكيد الاستلام من «${this.to}»`);
      sent = true;
      await this.form();
      await this.loadReady();
    } finally {
      if (this.isMounted()) {
        this.busy = false;
        this.notify();
      }
    }
    // بعد الإرسال: الإذن المحفوظ بنسخ المستودع المصدر والهدف والسائق (أو بعضها).
    // ومن لا يملك الطباعة لا يُسأل.
    if (
      sent &&
      snapshot !== null &&
      this.isMounted() &&
      this.getPerm().has('transfer', 'print')
    ) {
      const options = await askVoucherPrint(this.db, VoucherKind.transfer, { afterSave: true });
      if (options !== null && this.isMounted()) {
        await this.printSnapshot(snapshot, options, { saved: true, status: 'PENDING' });
      }
    }
  }

  /// بيانات الإذن الحالي للطباعة، أو `null` إن لم يكن فيه صنف.
  snapshot(): VoucherData | null {
    const c = this.collect();
    if (c.rows.length === 0) return null;
    const docStrength = this.docStrength;
    const docDays = this.docDays;
    return new VoucherData({
      title: 'إذن تحويل مخزني',
      kind: VoucherKind.transfer,
      statusLabel: 'معلّق بانتظار الاستلام',
      refNo: this.ref,
      date: this.date,
      warehouse: this.from,
      party: this.to,
      notes: this.notes.text.trim(),
      // نوع التحويل على الورقة: إمدادٌ من الرئيسي، أو إرجاعٌ إليه، أو بين فرعين.
      fromStore: StoreKind.of(this.from, this.mainStores),
      toStore: StoreKind.of(this.to, this.mainStores),
      // تحويلٌ بحسب الاستحقاق: جهته وقوته ومدته في صدر السند.
      strength: docStrength > 0 ? nf(docStrength) : '',
      days: docStrength > 0 ? nf(docDays) : '',
      campName:
        docStrength > 0 ? (this.camps.find((x) => x.id === this.camp)?.name ?? '') : '',
      lines: c.rows.map(
        (l) =>
          new VoucherLine({
            itemName: l.itemName,
            unitName: l.unitName,
            qty: l.qty,
            itemCode: l.itemCode,
            notes: l.notes,
            operation: CylAction.label(l.cylinderAction),
          }),
      ),
    });
  }

  /// طباعة النموذج الحالي (مسودة غير محفوظة) بالورق والنسخ المختارة.
  async print(): Promise<void> {
    if (!this.getPerm().guard('transfer', 'print')) return;
    const snapshot = this.snapshot();
    if (snapshot === null) {
      const err = this.collect().err;
      showImdToast(`✖ لا توجد أصناف للطباعة${err.length > 0 ? ` — ${err}` : ''}`);
      return;
    }
    const options = await askVoucherPrint(this.db, VoucherKind.transfer);
    if (options === null || !this.isMounted()) return;
    await this.printSnapshot(snapshot, options);
  }

  async printSnapshot(
    d: VoucherData,
    options: VoucherPrintOptions,
    { saved = false, status = '' }: { readonly saved?: boolean; readonly status?: string } = {},
  ): Promise<void> {
    try {
      await VoucherPrint.print({
        db: this.db,
        title: d.title,
        kind: d.kind,
        statusLabel: d.statusLabel,
        refNo: d.refNo,
        date: d.date,
        warehouse: d.warehouse,
        party: d.party,
        notes: d.notes,
        fromStore: d.fromStore,
        toStore: d.toStore,
        strength: d.strength,
        days: d.days,
        campName: d.campName,
        lines: d.lines,
        saved,
        status,
        options,
      });
    } catch (e) {
      if (this.isMounted()) showImdToast(`✖ تعذّرت الطباعة: ${e}`, { error: true });
    }
  }

  // ───────────────────────── بانتظار الاستلام ─────────────────────────
  async loadPending(): Promise<void> {
    this.pending = null;
    this.notify();
    const rows = await this.moves.pendingTransfers();
    if (this.isMounted()) {
      this.pending = rows;
      this.notify();
    }
  }

  group(docs: readonly Transfer[]): Map<string, Transfer[]> {
    const g = new Map<string, Transfer[]>();
    for (const d of docs) {
      const key = d.refNo.length > 0 ? d.refNo : `_${d.id}`;
      let list = g.get(key);
      if (list === undefined) {
        list = [];
        g.set(key, list);
      }
      list.push(d);
    }
    return g;
  }

  async receive(k: string, g: readonly Transfer[]): Promise<void> {
    // النطاق: الاستلام يتطلب أن يكون مستودع الوصول ضمن نطاق المستخدم.
    const perm = this.getPerm();
    if (!perm.canWh(g[0].destWarehouse)) {
      showImdToast(Perm.scopeBlock(g[0].destWarehouse));
      return;
    }
    // الاستلام يزيد رصيد المستودع الهدف، فيُمنع إن كان مجمّدًا بأمر جرد كبقية الحركات.
    const frozen = await this.moves.frozenMessage(g[0].destWarehouse);
    if (!this.isMounted()) return;
    if (frozen !== null) {
      showImdToast(frozen);
      return;
    }
    if (!(await imdConfirm(`تأكيد استلام التحويل «${k}» في المستودع الهدف؟`))) return;
    if (!this.isMounted()) return;
    const actor = this.getAuth()?.currentUser ?? null;
    try {
      await this.moves.markTransfersReceived(g);
      await new AuditRepo(this.db).write(
        'TRANSFER_RECEIVED',
        'transfer',
        'تأكيد استلام تحويل مخزني',
        {
          details: {
            refNo: k,
            warehouse: g[0].warehouse,
            target: g[0].destWarehouse,
            status: 'RECEIVED',
            itemCount: g.length,
            totalBaseQty: g.reduce((a, b) => a + b.baseQty, 0),
            risk: 'sensitive',
          },
          actor,
        },
      );
      if (this.isMounted()) showImdToast('✔ تم تأكيد الاستلام — أُغلق التحويل');
      await this.loadPending();
    } catch (e) {
      if (e instanceof TransferBlocked) {
        if (this.isMounted()) showImdToast(e.message, { error: true });
        await this.loadPending();
      } else {
        if (this.isMounted()) showImdToast(`✖ ${e}`);
      }
    }
  }

  async reject(k: string, g: readonly Transfer[]): Promise<void> {
    const perm = this.getPerm();
    if (!perm.canWh(g[0].destWarehouse)) {
      showImdToast(Perm.scopeBlock(g[0].destWarehouse));
      return;
    }
    const reason = await imdPrompt('سبب رفض التحويل:');
    if (reason === null || reason.trim().length === 0 || !this.isMounted()) return;
    const actor = this.getAuth()?.currentUser ?? null;
    try {
      await this.moves.markTransfersRejected(g, reason);
      await new AuditRepo(this.db).write('TRANSFER_REJECTED', 'transfer', 'رفض تحويل مخزني', {
        details: {
          refNo: k,
          warehouse: g[0].warehouse,
          target: g[0].destWarehouse,
          status: 'REJECTED',
          itemCount: g.length,
          reason: reason.trim(),
          risk: 'sensitive',
        },
        actor,
      });
      if (this.isMounted()) showImdToast('✖ رُفض التحويل');
      await this.loadPending();
    } catch (e) {
      if (this.isMounted()) showImdToast(`✖ ${e}`);
    }
  }
}

/// التحويل المخزني — نقل مطابق لـ `renderTransfer()`: إرسال تحويل جديد (مع الاحتساب التلقائي
/// بالاستحقاقات لمعسكر مستفيد)، بانتظار الاستلام (تأكيد أو رفض بسبب)، وسجل التحويلات.
export function TransferScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const c = useImdColors();
  const screenActions = useImdScreenActions();
  const dirtyFlag = useImdPageDirtyFlag();

  const [, setTick] = useState(0);
  const [viewportW, setViewportW] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200,
  );
  const mountedRef = useRef(true);
  const authRef = useRef(auth);
  authRef.current = auth;
  const dirtyRef = useRef(dirtyFlag);
  dirtyRef.current = dirtyFlag;

  const ctrlRef = useRef<TransferController | null>(null);
  if (db !== null && (ctrlRef.current === null || ctrlRef.current.db !== db)) {
    ctrlRef.current?.dispose();
    ctrlRef.current = new TransferController(db, {
      getAuth: () => authRef.current,
      getPerm: () => Perm.of(authRef.current),
      isMounted: () => mountedRef.current,
      notify: () => {
        if (mountedRef.current) setTick((t) => t + 1);
      },
      markDirty: () => {
        ImdPageDirty.mark(dirtyRef.current);
      },
    });
  }
  const ctrl = ctrlRef.current;

  useEffect(() => {
    mountedRef.current = true;
    const onResize = () => {
      if (typeof window !== 'undefined') setViewportW(window.innerWidth);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', onResize);
    }
    if (ctrl !== null) {
      void ctrl.form();
    }
    return () => {
      mountedRef.current = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
      }
      ctrlRef.current?.dispose();
    };
  }, [ctrl]);

  useEffect(() => {
    if (!screenActions || !ctrl) return;
    screenActions.register({
      onSave: () => {
        if (!ctrl.busy) void ctrl.send();
      },
      onPrint: () => {
        if (!ctrl.busy) void ctrl.print();
      },
      onNewDoc: () => {
        ctrl.openNewTab();
      },
      onRefresh: () => ctrl.refreshBal(),
    });
    return () => {
      screenActions.clear();
    };
  }, [screenActions, ctrl]);

  if (!db || !ctrl) {
    return (
      <ImdPage>
        <ImdLd text="جارٍ التهيئة…" />
      </ImdPage>
    );
  }

  const mobile = ImdBp.of(viewportW).mobile;
  const perm = Perm.of(auth);

  const lab = (l: string, f: ReactNode): ReactNode => (
    <ImdLabeled label={l} size={11}>
      {f}
    </ImdLabeled>
  );

  const whSelect = (
    value: string,
    opts: readonly Warehouse[],
    on: (v: string) => void,
  ): ReactNode => (
    <ImdSelect<string>
      value={value}
      items={
        opts.length === 0
          ? [['', perm.scope === null ? '— لا مستودعات —' : '— لا توجد مستودعات ضمن نطاقك —']]
          : opts.map((w): readonly [string, string] => [
              w.name,
              `${w.code.length > 0 ? `${w.code} — ` : ''}${w.name}`,
            ])
      }
      onChanged={(v) => on(v ?? '')}
    />
  );

  /// مكافئ الكمية بالوحدة الأساسية — يجعل التجميع التلقائي وإعادة التوزيع
  /// مرئيَّين للمستخدم بدل أن يتغيّر الرقم أمامه بلا تفسير.
  const baseHint = (r: TransferRow): ReactNode => {
    const it = ctrl.item(r.itemId);
    if (it === null || r.unit.length === 0) return null;
    const qty = _tryParseDouble(r.qty.text) ?? 0;
    const f = ctrl.catalog.factorOf(it, r.unit);
    if (qty <= 0 || f === 1) return null;
    return <ImdRowMeta text={`= ${nf(Math.round(qty * f * 1000) / 1000)} ${it.baseUnit}`} />;
  };

  /// الحقول التفاعلية لسطر صنفٍ واحد — بلا عنوانٍ فوقها ولا تخطيط: المصدر
  /// الوحيد لمنطق الإدخال، يستهلكه عرض الجوال وجدول سطح المكتب معًا.
  const rowFields = (r: TransferRow) => {
    const it = ctrl.item(r.itemId);
    const units: readonly ItemUnit[] = it === null ? [] : ctrl.catalog.unitsOf(it);
    const shown = it === null ? null : displayBalance(it, ctrl.fromBal[it.id] ?? 0);
    const meta =
      shown === null
        ? ''
        : ctrl.from.length > 0
          ? `رصيد «${ctrl.from}»: ${nf(shown.qty)} ${shown.unit}`
          : `الرصيد الكلي: ${nf(shown.qty)} ${shown.unit}`;
    const picker = (
      <ImdItemPicker
        items={ctrl.items}
        value={r.itemId}
        onChanged={(v) => ctrl.onItem(r, v)}
        detailOf={(i) => {
          const b = displayBalance(i, ctrl.fromBal[i.id] ?? 0);
          return `رصيد ${nf(b.qty)} ${b.unit}`;
        }}
      />
    );
    // رصيد المستودع المصدر — منه يُخصم التحويل، فهو الرقم الذي يُقارَن به.
    const balance = (
      <ImdEntryBalanceCell text={shown === null ? '' : `${nf(shown.qty)} ${shown.unit}`} />
    );
    const unit = (
      <ImdUnitPicker
        units={units.map((u) => u.name)}
        value={r.unit}
        onChanged={(v) => {
          // تغيير الوحدة يعيد احتساب الكمية بثبات الكمية بالوحدة الأساسية:
          // ١١٠٠ كجم ⇒ ٢٧٫٥ كيسًا، لا ١١٠٠ كيسًا.
          const next = v;
          const item = ctrl.item(r.itemId);
          const qty = _tryParseDouble(r.qty.text) ?? 0;
          if (
            item !== null &&
            qty > 0 &&
            r.unit.length > 0 &&
            next.length > 0 &&
            next !== r.unit
          ) {
            imdSetText(
              r.qty,
              _num(
                convertQty(
                  qty,
                  ctrl.catalog.factorOf(item, r.unit),
                  ctrl.catalog.factorOf(item, next),
                ),
              ),
            );
          }
          r.unit = next;
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    // مغادرة الحقل تجمع الأصناف المكررة تلقائيًا وتعيد توزيع الوحدات.
    const qty = (
      <div
        onBlur={() => {
          ctrl.autoConsolidate();
        }}
      >
        <ImdFld
          controller={r.qty}
          number
          onChanged={() => {
            ctrl.notify();
          }}
        />
      </div>
    );
    // **حالة الأسطوانة في صفّها لا تحته**: صندوقٌ مستقل يستقطع سطرًا لكل
    // أسطوانة، ويقطع تسلسل `Tab` من الكمية إلى السطر التالي.
    const refill = it !== null && it.isRefillable;
    const cy = (
      <ImdSelect<string>
        value={r.cy}
        items={CylAction.transferOptions}
        onChanged={(v) => {
          r.cy = v ?? r.cy;
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    const del = (
      <ImdIconButton
        icon="x"
        tooltip="حذف السطر"
        kind={ImdBtnKind.danger}
        onPressed={() => {
          const idx = ctrl.rows.indexOf(r);
          if (idx >= 0) ctrl.rows.splice(idx, 1);
          r.qty.dispose();
          if (ctrl.rows.length === 0) ctrl.rows.push(new TransferRow());
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    return { refill, meta, balance, picker, unit, qty, cy, del };
  };

  /// عرض سطح المكتب: الجدول الكثيف المشترك — الأسلوب نفسه في كل السندات.
  const renderDesktopTable = (): ReactNode => {
    const fields = ctrl.rows.map((r) => rowFields(r));
    const anyRefill = fields.some((f) => f.refill);
    const cell = ImdEntryTable.cell;

    const columns: ImdCol[] = [
      new ImdCol('الصنف', { flex: 3 }),
      new ImdCol('الرصيد', { width: 96 }),
      new ImdCol('الوحدة', { width: 112 }),
      new ImdCol('الكمية', { width: 88 }),
      ...(anyRefill ? [new ImdCol('حالة الأسطوانة', { width: 165 })] : []),
      new ImdCol('', { width: 56 }),
    ];

    return (
      <ImdEntryTable
        columns={columns}
        rowKeys={ctrl.rows.map((r) => r.key)}
        rows={fields.map((f) => [
          cell(f.picker),
          cell(f.balance),
          cell(f.unit),
          cell(f.qty),
          ...(anyRefill ? [cell(f.refill ? f.cy : null)] : []),
          cell(f.del),
        ])}
      />
    );
  };

  /// عرض الجوال: بطاقةٌ معنونة لكل صنف — الشاشة الضيّقة لا تتّسع لرأس جدول.
  const renderRowView = (index: number, r: TransferRow): ReactNode => {
    const f = rowFields(r);
    return (
      <ImdRvRow index={index} trailing={baseHint(r)}>
        <ImdEntryRowGrid
          item={f.picker}
          meta={f.meta}
          unit={f.unit}
          qty={f.qty}
          extras={f.refill ? [['حالة الأسطوانة', f.cy]] : []}
          actions={[f.del]}
        />
      </ImdRvRow>
    );
  };

  /// بطاقة السحب من طلبية — لا تظهر إلا إن كان هناك ما يُسحب.
  const renderPullCard = (colors: ImdColors): ReactNode => {
    const outOfPlan: string[] = [];
    if (ctrl.matchEnt && ctrl.orderId.length > 0) {
      for (const r of ctrl.rows) {
        if (r.itemId.length === 0) continue;
        if (ctrl.scaleOf(r.itemId) === null) {
          outOfPlan.push(ctrl.item(r.itemId)?.name ?? r.itemId);
        }
      }
    }
    const isAsset = ctrl.assetTransfer;
    return (
      <ImdICard title="سحب من طلبية معتمدة" icon="clipboard">
        <div className="flex flex-col items-stretch">
          <ImdPrintTip text="الطلبية طلبٌ لا حركة — والتحويل هو ما يحرّك الرصيد. اختر طلبية أذن بها ركن الإمداد فتُملأ أصنافها وكمياتها المعتمدة هنا، ثم راجعها وأرسلها. وعند الإرسال تُربط الطلبية بمرجع هذا التحويل." />
          <div style={{ height: 10 }} />
          {ctrl.readyOrders.length === 0 ? (
            <ImdEmptyBox text="لا طلبيات معتمدة بانتظار التحويل من هذا المستودع" />
          ) : (
            <ImdRbar bottom={0}>
              {ctrl.readyOrders.map((f) => (
                <div key={f.order.id} style={{ paddingBottom: 6 }}>
                  <ImdButtonOutline
                    label={`${f.order.refNo} → ${f.order.requestingWarehouse} (${nf(
                      f.lines.filter((l) => l.approvedQty > 0).length,
                    )} صنف)`}
                    icon="download"
                    small
                    onPressed={() => ctrl.pullFrom(f)}
                  />
                </div>
              ))}
            </ImdRbar>
          )}
          {ctrl.orderId.length > 0 && (
            <>
              <div style={{ height: 10 }} />
              <ImdChipsRow>
                <ImdChip
                  label={`مبنيّ على الطلبية ${ctrl.orderRef}`}
                  tone={ImdTone.info}
                  colors={colors}
                />
                {outOfPlan.length > 0 && !isAsset && (
                  <ImdChip
                    label={`خارج المقرر: ${outOfPlan.length}`}
                    tone={ImdTone.pend}
                    colors={colors}
                  />
                )}
              </ImdChipsRow>
              <div style={{ height: 8 }} />
              {!isAsset && (
                <ImdCheckbox
                  value={ctrl.matchEnt}
                  label="مطابقة الأصناف بخطة الاستحقاق (عرضٌ لا منع)"
                  onChanged={(v) => {
                    ctrl.matchEnt = v;
                    ctrl.notify();
                  }}
                />
              )}
              {ctrl.matchEnt && !isAsset && (
                <>
                  <div style={{ height: 8 }} />
                  <ImdTable
                    empty="لا سطور"
                    columns={[
                      new ImdCol('الصنف'),
                      new ImdCol('كمية التحويل', { numeric: true }),
                      new ImdCol('المقرر للفرد/شهر', { numeric: true }),
                      new ImdCol('المطابقة'),
                    ]}
                    pageSize={50}
                    rows={ctrl.rows
                      .filter((r) => r.itemId.length > 0)
                      .map((r) => [
                        <span key="name">{ctrl.item(r.itemId)?.name ?? r.itemId}</span>,
                        <span key="qty">{nf(_tryParseDouble(r.qty.text) ?? 0)}</span>,
                        <span key="scale">{ctrl.scaleOf(r.itemId) ?? '—'}</span>,
                        ctrl.scaleOf(r.itemId) === null ? (
                          <ImdChip
                            key="match"
                            label="خارج المقرر"
                            tone={ImdTone.pend}
                            colors={colors}
                          />
                        ) : (
                          <ImdChip
                            key="match"
                            label="ضمن المقرر"
                            tone={ImdTone.ok}
                            colors={colors}
                          />
                        ),
                      ])}
                  />
                  <div style={{ height: 6 }} />
                  <ImdPrintTip text="الأصناف خارج المقرر ليست خطأً بالضرورة — قد تكون طلبًا استثنائيًّا. لكنها تُعلَّم لتُراجَع قبل الإرسال." />
                </>
              )}
            </>
          )}
        </div>
      </ImdICard>
    );
  };

  const renderFormBody = (colors: ImdColors): ReactNode => {
    const collected = ctrl.collect();
    const checks = ctrl.validate();
    const hasRows = ctrl.rows.some((row) => row.itemId.length > 0);
    const activeStep =
      ctrl.from.length === 0 || ctrl.to.length === 0 || ctrl.from === ctrl.to
        ? 0
        : !hasRows
          ? 1
          : collected.err.length > 0 || checks.some((x) => x.level === 'err')
            ? 2
            : 3;
    const nextSteps = [
      'اختر مستودع المصدر والهدف، وتأكد أنهما مختلفان.',
      'أضف صنفًا وحدد الكمية المراد تحويلها.',
      'راجع كفاية الرصيد والتكرارات قبل الإرسال.',
      'التحويل جاهز للإرسال، وسيبقى معلقًا حتى يؤكد المستودع المستلم استلامه.',
    ];
    const toOpts = ctrl.whsForCamp(ctrl.camp);
    const campFiltered =
      ctrl.camp.length === 0 ? [] : ctrl.whs.filter((w) => ctrl.feeds(w, ctrl.camp));
    const note =
      ctrl.camp.length === 0
        ? ''
        : campFiltered.length > 0
          ? `🏕️ تمت التصفية تلقائيًا: ${nf(campFiltered.length)} مستودع يغذي هذا المعسكر`
          : '⚠ لا يوجد مستودع مرتبط بهذا المعسكر بعد — تُعرض كل المستودعات';

    return (
      <>
        <ImdGuidePanel>
          <ImdSoftCard>
            <div className="flex flex-col items-stretch">
              <ImdWorkflowSteps
                steps={[
                  'اختر المصدر والهدف',
                  'أضف الأصناف',
                  'راجع الرصيد',
                  'أرسل للتحويل المعلّق',
                ]}
                activeIndex={activeStep}
                hints={nextSteps}
              />
              <ImdQuickGrid
                cards={[
                  ['المستودعات', nf(ctrl.whs.length)],
                  ['الأصناف', nf(ctrl.items.length)],
                ]}
              />
              <ImdPrintTip text="التحويل لا يكتمل هنا نهائيًا؛ هو يدخل حالة «بانتظار الاستلام» لحد ما الجهة الهدف تأكد الاستلام أو ترفضه." />
            </div>
          </ImdSoftCard>
        </ImdGuidePanel>
        <div style={{ height: 8 }} />
        <ImdICard title="بيانات التحويل" icon="clipboard">
          <ImdCompact>
            <div className="flex flex-col items-stretch">
              {lab(
                '🏕️ المعسكر المستفيد (اختياري — للصرف الرئيسي عبر تحويل مخزني)',
                <ImdSelect<string>
                  value={ctrl.camp}
                  items={[
                    ['', '— بدون (تحويل عادي بين مستودعات) —'],
                    ...ctrl.camps.map((cp): readonly [string, string] => [
                      cp.id,
                      `${cp.code} — ${cp.name}`,
                    ]),
                  ]}
                  onChanged={(v) => {
                    ctrl.camp = v ?? '';
                    const opts = ctrl.whsForCamp(ctrl.camp);
                    if (!opts.some((w) => w.name === ctrl.to)) {
                      ctrl.to = opts.length > 0 ? opts[0].name : '';
                    }
                    ctrl.notify();
                  }}
                />,
              )}
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdFormGrid>
                {lab(
                  'من مستودع (المصدر) *',
                  whSelect(ctrl.from, ctrl.whs, (v) => {
                    ctrl.from = v;
                    ctrl.notify();
                    void ctrl.refreshBal();
                    void ctrl.loadReady();
                  }),
                )}
                <div className="flex flex-col items-stretch">
                  {lab(
                    'إلى مستودع (الهدف) *',
                    whSelect(ctrl.to, toOpts, (v) => {
                      ctrl.to = v;
                      ctrl.notify();
                    }),
                  )}
                  {note.length > 0 && (
                    <div style={{ paddingTop: 3 }}>
                      <ImdEmojiText
                        text={note}
                        iconSize={11}
                        style={{ fontSize: 11, color: colors.muted.css }}
                      />
                    </div>
                  )}
                </div>
                {lab(
                  'التاريخ',
                  <ImdDateField
                    value={ctrl.date}
                    onChanged={(v) => {
                      ctrl.date = v;
                      ctrl.notify();
                    }}
                  />,
                )}
                {lab('المرجع', <ImdReadonlyField text={ctrl.ref} />)}
              </ImdFormGrid>
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdCollapsibleSection title="ملاحظات">
                <ImdFld controller={ctrl.notes} />
              </ImdCollapsibleSection>
            </div>
          </ImdCompact>
        </ImdICard>
        {ctrl.from.length > 0 &&
          (ctrl.readyOrders.length > 0 || ctrl.orderId.length > 0) &&
          renderPullCard(colors)}
        {ctrl.camp.length > 0 && !ctrl.assetTransfer && (
          <ImdICard
            title="احتساب تلقائي بالاستحقاقات (بدل إدخال كل صنف يدويًا)"
            icon="calculator"
          >
            <div className="flex flex-col items-stretch">
              <ImdPrintTip text="تُحسب الكمية = الاستحقاق اليومي للفرد × إجمالي عدد الأفراد × مدة الإعاشة. عدد الأفراد يُجلب تلقائيًا من التفريدة اليومية لوحدات المعسكر (إجمالي المعسكر كاملاً وليس وحدة وحدة)، أو أدخله يدويًا إن لم تتوفر تفريدة." />
              <div style={{ height: 6 }} />
              <ImdNote
                text={`مصدر الاستحقاق: ${
                  ActiveEntitlements.of(
                    Object.values(ctrl.ents).map(
                      (e): readonly [string, string, number] => [
                        e.itemId,
                        e.itemName,
                        e.qtyPerPerson,
                      ],
                    ),
                    ctrl.groups,
                  ).summary
                }`}
              />
              <div style={{ height: 10 }} />
              <ImdRbar bottom={0}>
                <div style={{ width: mobile ? '100%' : 200 }}>
                  {lab(
                    'تاريخ التفريدة المعتمدة',
                    <ImdDateField
                      value={ctrl.acDate}
                      onChanged={(v) => {
                        ctrl.acDate = v;
                        ctrl.notify();
                      }}
                    />,
                  )}
                </div>
                <div style={{ width: mobile ? '100%' : 260 }}>
                  {lab(
                    'إجمالي عدد الأفراد (اتركه فارغًا للجلب التلقائي)',
                    <ImdFld
                      controller={ctrl.acHead}
                      number
                      hint="تلقائي من التفريدة"
                    />,
                  )}
                </div>
                <div style={{ width: mobile ? '100%' : 160 }}>
                  {lab(
                    'مدة الإعاشة (أيام)',
                    <ImdFld controller={ctrl.acDays} number />,
                  )}
                </div>
                <div style={{ paddingTop: 19 }}>
                  <ImdButton
                    label="احتساب الأصناف تلقائيًا"
                    icon="calculator"
                    onPressed={() => {
                      void ctrl.autoCalc();
                    }}
                  />
                </div>
              </ImdRbar>
            </div>
          </ImdICard>
        )}
        {mobile
          ? ctrl.rows.map((r, i) => (
              <Fragment key={r.key}>{renderRowView(i + 1, r)}</Fragment>
            ))
          : renderDesktopTable()}
        <ImdValidationBox
          title="فحص سريع قبل إرسال أمر التحويل"
          items={checks}
        />
      </>
    );
  };

  const renderPendingView = (colors: ImdColors): ReactNode => {
    const docs = ctrl.pending;
    if (docs === null) return <ImdLd text="جارٍ تحميل التحويلات المعلقة…" />;
    const groups = ctrl.group(docs);
    if (groups.size === 0) {
      return (
        <ImdICard>
          <ImdLdText text="لا توجد تحويلات معلقة حاليًا 👌" />
        </ImdICard>
      );
    }
    const w = perm.writable('transfer');
    return (
      <div className="flex flex-col items-stretch">
        <ImdChipsRow>
          <ImdChip
            label={`معلّقة: ${nf(groups.size)}`}
            tone={ImdTone.pend}
            colors={colors}
          />
        </ImdChipsRow>
        {Array.from(groups.entries()).map(([k, list]) => (
          <ImdDocCard
            key={k}
            head={[
              <ImdChip key="ref" label={k} tone={ImdTone.code} colors={colors} />,
              <ImdChip
                key="dir"
                label={`${list[0].warehouse} ← ${list[0].destWarehouse}`}
                tone={ImdTone.off}
                colors={colors}
              />,
              <ImdChip
                key="date"
                label={list[0].date.length === 0 ? '—' : list[0].date}
                tone={ImdTone.pend}
                colors={colors}
              />,
              <ImdChip
                key="cnt"
                label={`${nf(list.length)} صنف`}
                tone={ImdTone.ok}
                colors={colors}
              />,
            ]}
            body={
              <ImdDocLines
                lines={list.map(
                  (x): readonly [string, number, string] => [x.itemName, x.qty, x.unitName],
                )}
              />
            }
            actions={
              w
                ? [
                    <ImdButton
                      key="rec"
                      label="استلام وتأكيد التحويل"
                      icon="check"
                      small
                      onPressed={() => {
                        void ctrl.receive(k, list);
                      }}
                    />,
                    <ImdButton
                      key="rej"
                      label="رفض التحويل"
                      icon="x"
                      small
                      kind={ImdBtnKind.danger}
                      onPressed={() => {
                        void ctrl.reject(k, list);
                      }}
                    />,
                  ]
                : undefined
            }
          />
        ))}
      </div>
    );
  };

  // ───────────────────────── العرض ─────────────────────────
  const head = (
    <>
      <ImdPageTitle
        title="التحويل المخزني"
        icon="refresh"
        subtitle="إرسال واستلام تحويلات بين المستودعات بدورة اعتماد ثنائية (إرسال ← استلام وتأكيد)"
        actions={[
          <ImdButtonOutline
            key="new"
            label="سند جديد"
            icon="plus-square"
            small
            onPressed={() => ctrl.openNewTab()}
          />,
          <ImdItabs
            key="tabs"
            value={ctrl.tab}
            onChanged={(v) => ctrl.switchTab(v)}
            tabs={[
              new ImdTab('form', 'إرسال تحويل جديد', { icon: 'file' }),
              new ImdTab('pending', 'بانتظار الاستلام', { icon: 'hourglass' }),
              new ImdTab('hist', 'سجل التحويلات', { icon: 'file' }),
            ]}
          />,
        ]}
      />
      {ctrl.suspended.length > 0 && (
        <ImdDocTabsBar<TransferSnapshot>
          activeLabel={ctrl.activeTabLabel()}
          suspended={ctrl.suspended}
          onSelect={(id) => ctrl.switchDocTab(id)}
          onClose={(id) => ctrl.closeDocTab(id)}
        />
      )}
    </>
  );

  if (ctrl.tab !== 'form') {
    return (
      <ImdPage>
        {head}
        {ctrl.tab === 'pending' ? (
          renderPendingView(c)
        ) : (
          <DocLogView kinds={new Set([DocKind.transfer])} embedded />
        )}
      </ImdPage>
    );
  }
  if (!ctrl.ready) {
    return (
      <ImdPage>
        {head}
        <ImdLd text="جارٍ التهيئة…" />
      </ImdPage>
    );
  }
  if (!perm.writable('transfer')) {
    return (
      <ImdPage>
        {head}
        <ImdICard title="عرض فقط" icon="eye">
          <div style={{ paddingTop: 6, paddingBottom: 6 }}>
            <ImdLdText text="إرسال التحويلات متاح لمدير النظام" />
          </div>
        </ImdICard>
      </ImdPage>
    );
  }
  if (ctrl.whs.length < 2) {
    return (
      <ImdPage>
        {head}
        <ImdICard>
          <ImdLdText text="يلزم وجود مستودعين على الأقل لإجراء تحويل — أضف مستودعًا من شاشة «استلام بضاعة»" />
        </ImdICard>
      </ImdPage>
    );
  }

  return (
    <ImdStickyPage
      sticky={
        <ImdStickyActions caption="يتم الإغلاق النهائي من شاشة التحويلات المعلقة بعد الاستلام">
          <ImdButtonOutline
            label="+ سطر جديد"
            small
            onPressed={
              ctrl.busy
                ? null
                : () => {
                    ctrl.autoConsolidate();
                    ctrl.rows.push(new TransferRow());
                    ctrl.markDirty();
                    ctrl.notify();
                  }
            }
          />
          <ImdButtonOutline
            label="طباعة إذن التحويل…"
            icon="printer"
            small
            onPressed={
              ctrl.busy
                ? null
                : () => {
                    void ctrl.print();
                  }
            }
          />
          <ImdButton
            label="إرسال أمر التحويل (بانتظار الاستلام)"
            icon="upload"
            busy={ctrl.busy}
            onPressed={() => {
              void ctrl.send();
            }}
          />
        </ImdStickyActions>
      }
    >
      {head}
      {renderFormBody(c)}
    </ImdStickyPage>
  );
}
