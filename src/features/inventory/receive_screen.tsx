import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { VoucherKind, VoucherLine, VoucherPrint } from '../../core/print/voucher_print';
import { askVoucherPrint } from '../../core/print/voucher_print_dialog';
import { useAuthService, type AuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdChipsRow,
  ImdDateField,
  ImdFld,
  ImdICard,
  ImdInputGroup,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdLdText,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdBp, ImdSizes, type ImdColors } from '../../core/ui/imd_tokens';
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
  ImdSelect,
  ImdTab,
  ImdTone,
  imdConfirm,
  imdPrompt,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { AppDatabase, Item, Receipt, Supplier, Warehouse } from '../../data/db/app_database';
import { AuditRepo } from '../../data/repos/audit_repo';
import { CatalogRepo, displayBalance, type ItemUnit } from '../../data/repos/catalog_repo';
import { DocKind } from '../../data/repos/documents_repo';
import { DocLineInput, MovementsRepo } from '../../data/repos/movements_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { CylAction } from '../../domain/cylinders';
import { LineQty, consolidateLines, convertQty } from '../../domain/line_consolidation';
import { DocLogView } from '../documents/doc_log_view';
import {
  ImdBarcodeInput,
  ImdCheck,
  ImdCollapsibleSection,
  ImdDocCard,
  ImdDocTab,
  ImdDocTabsBar,
  ImdDocWarehouse,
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

let _receiveRowSeq = 1;

function _num(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

function _tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/// سطر صنفٍ في سند الوارد.
class ReceiveRow {
  itemId: string;
  unit: string;
  readonly qty: ImdTextController;
  cy: string;

  /// تاريخ انتهاء صلاحية الدفعة (اختياري).
  expiry: string;
  noAuto: boolean;
  readonly key: string;

  constructor({
    itemId = '',
    unit = '',
    qty = null,
    cy = 'RECEIVE_FULL',
    expiry = '',
    noAuto = false,
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly qty?: number | null;
    readonly cy?: string;
    readonly expiry?: string;
    readonly noAuto?: boolean;
  } = {}) {
    this.itemId = itemId;
    this.unit = unit;
    this.qty = new ImdTextController(qty === null ? '' : _num(qty));
    this.cy = cy;
    this.expiry = expiry;
    this.noAuto = noAuto;
    this.key = `rc_row_${_receiveRowSeq++}`;
  }
}

interface ReceiveSnapshotRow {
  readonly itemId: string;
  readonly unit: string;
  readonly qty: string;
  readonly cy: string;
  readonly expiry: string;
  readonly noAuto: boolean;
}

/// لقطة بيانات سند الوارد الكاملة — تُستخدم لتعليق السند الحالي عند فتح
/// سندٍ جديد، والعودة إليه لاحقًا داخل نفس الجلسة.
interface ReceiveSnapshot {
  readonly wh: string;
  readonly sup: string;
  readonly date: string;
  readonly ref: string;
  readonly c1: string;
  readonly c2: string;
  readonly c3: string;
  readonly inv: string;
  readonly notes: string;
  readonly rows: readonly ReceiveSnapshotRow[];
}

class ReceiveController {
  readonly db: AppDatabase;
  readonly catalog: CatalogRepo;
  readonly moves: MovementsRepo;

  getAuth: () => AuthService | null;
  getPerm: () => Perm;
  isMounted: () => boolean;
  notify: () => void;

  tab = 'form';

  // RC
  items: Item[] = [];
  sups: Supplier[] = [];
  whs: Warehouse[] = [];
  ready = false;
  busy = false;

  /// يُقرأ من الإعدادات: مخزنٌ بلا موادّ تنتهي لا يحتاج العمود.
  showExpiry = true;
  loadedDraftRef = '';
  whBal: Record<string, number> = {};

  // النموذج
  wh = '';
  sup = '';
  date = imdToday();
  ref = '';
  readonly c1 = new ImdTextController();
  readonly c2 = new ImdTextController();
  readonly c3 = new ImdTextController();
  readonly inv = new ImdTextController();
  readonly notes = new ImdTextController();
  readonly rows: ReceiveRow[] = [];

  // المسودات والسجل
  drafts: Receipt[] | null = null;

  // سندات معلّقة داخل الجلسة (تبويب «سند جديد»)
  readonly suspended: ImdDocTab<ReceiveSnapshot>[] = [];
  tabSeq = 1;
  activeTabId = 0;

  constructor(
    db: AppDatabase,
    deps: {
      readonly getAuth: () => AuthService | null;
      readonly getPerm: () => Perm;
      readonly isMounted: () => boolean;
      readonly notify: () => void;
    },
  ) {
    this.db = db;
    this.catalog = new CatalogRepo(db);
    this.moves = new MovementsRepo(db);
    this.getAuth = deps.getAuth;
    this.getPerm = deps.getPerm;
    this.isMounted = deps.isMounted;
    this.notify = deps.notify;
  }

  dispose(): void {
    for (const c of [this.c1, this.c2, this.c3, this.inv, this.notes]) {
      c.dispose();
    }
    for (const r of this.rows) {
      r.qty.dispose();
    }
  }

  async loadPrefs(): Promise<void> {
    const id = await new SettingsRepo(this.db).identity();
    if (!this.isMounted()) return;
    this.showExpiry = id.showExpiry;
    this.notify();
  }

  switchTab(t: string): void {
    this.tab = t;
    this.notify();
    if (t === 'form') void this.form();
    if (t === 'drafts') void this.loadDrafts();
  }

  // ─────────────────────── تبويبات السندات المعلّقة ───────────────────────
  activeTabLabel(): string {
    return this.ref.length > 0 ? this.ref : 'سند بلا رقم';
  }

  captureSnapshot(): ReceiveSnapshot {
    return {
      wh: this.wh,
      sup: this.sup,
      date: this.date,
      ref: this.ref,
      c1: this.c1.text,
      c2: this.c2.text,
      c3: this.c3.text,
      inv: this.inv.text,
      notes: this.notes.text,
      rows: this.rows.map((r) => ({
        itemId: r.itemId,
        unit: r.unit,
        qty: r.qty.text,
        cy: r.cy,
        expiry: r.expiry,
        noAuto: r.noAuto,
      })),
    };
  }

  restoreSnapshot(s: ReceiveSnapshot): void {
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.wh = s.wh;
    this.sup = s.sup;
    this.date = s.date;
    this.ref = s.ref;
    this.c1.text = s.c1;
    this.c2.text = s.c2;
    this.c3.text = s.c3;
    this.inv.text = s.inv;
    this.notes.text = s.notes;
    this.loadedDraftRef = '';
    this.rows.length = 0;
    for (const r of s.rows) {
      this.rows.push(
        new ReceiveRow({
          itemId: r.itemId,
          unit: r.unit,
          qty: _tryParseDouble(r.qty),
          cy: r.cy,
          expiry: r.expiry,
          noAuto: r.noAuto,
        }),
      );
    }
    this.notify();
    void this.refreshBal();
  }

  /// زر «سند جديد»: يعلّق السند الحالي في تبويبٍ جانبي ويفتح سندًا فارغًا.
  openNewTab(): void {
    const snap = this.captureSnapshot();
    this.suspended.push(
      new ImdDocTab<ReceiveSnapshot>({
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
    const current = new ImdDocTab<ReceiveSnapshot>({
      id: this.activeTabId,
      label: this.activeTabLabel(),
      snapshot: this.captureSnapshot(),
    });
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === target.id) this.suspended.splice(i, 1);
    }
    this.suspended.push(current);
    this.activeTabId = target.id;
    this.tab = 'form';
    this.notify();
    this.restoreSnapshot(target.snapshot);
  }

  closeDocTab(id: number): void {
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === id) this.suspended.splice(i, 1);
    }
    this.notify();
  }

  // ───────────────────────── النموذج ─────────────────────────
  /// `rcFetchAll()` + `rcForm()`
  async form({ keepValues = false }: { readonly keepValues?: boolean } = {}): Promise<void> {
    this.loadedDraftRef = '';
    const perm = this.getPerm();
    const items = await this.catalog.items();
    const sups = [...(await this.catalog.suppliers())].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const whs = (await this.catalog.warehouses()).filter((w) => perm.canWh(w.name));
    const ref = await this.moves.nextRef('receipts', 'و-');
    if (!this.isMounted()) return;
    this.items = items;
    this.sups = sups;
    this.whs = whs;
    if (!keepValues) {
      this.wh = whs.length > 0 ? whs[0].name : '';
      this.sup = sups.length > 0 ? sups[0].name : '';
      this.date = imdToday();
      this.ref = ref;
      for (const c of [this.c1, this.c2, this.c3, this.inv, this.notes]) {
        c.text = '';
      }
      for (const r of this.rows) {
        r.qty.dispose();
      }
      this.rows.length = 0;
      this.rows.push(new ReceiveRow());
    }
    this.ready = true;
    this.notify();
    await this.refreshBal();
  }

  async refreshBal(): Promise<void> {
    // بلا مستودع محدد: إجمالي مستودعات نطاق المستخدم من دفتر الحركات نفسه —
    // لا عمود `items.qty` القديم الذي لا يعرف المستودعات ولا الحركات.
    const b = await this.moves.balances({
      warehouse: this.wh,
      scope: this.getPerm().scope,
    });
    if (!this.isMounted()) return;
    this.whBal = b;
    this.notify();
  }

  item(id: string): Item | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  addRow(pre?: ReceiveRow): void {
    // التجميع قبل فتح سطر جديد: هذا أحد موضعي الاستدعاء التلقائي.
    this.autoConsolidate();
    this.rows.push(pre ?? new ReceiveRow());
    this.notify();
  }

  /// دفعةٌ أخرى من الصنف نفسه: الصنف ووحدته وإجراء أسطوانته تُنسخ، والكمية
  /// وتاريخ الصلاحية يُتركان فارغين.
  ///
  /// تفريغ الكمية ليس كسلًا: [autoConsolidate] يدمج السطور المتطابقة في
  /// المفتاح (صنف|أسطوانة|صلاحية) ويجمع كمياتها، فنسخةٌ كاملةٌ كانت ستُدمج في
  /// أصلها فورًا وتُضاعف كميته بدل أن تفتح سطرًا. والسطر بكميةٍ صفر يبقى
  /// «قيد الإكمال» فلا يمسّه الدمج حتى يكتبه المستخدم.
  copyRow(r: ReceiveRow): void {
    const at = this.rows.indexOf(r);
    if (at < 0) return;
    this.rows.splice(
      at + 1,
      0,
      new ReceiveRow({ itemId: r.itemId, unit: r.unit, cy: r.cy, noAuto: true }),
    );
    this.notify();
  }

  onItem(r: ReceiveRow, id: string): void {
    const it = this.item(id);
    r.itemId = id;
    const units: readonly ItemUnit[] = it === null ? [] : this.catalog.unitsOf(it);
    r.unit = units.find((u) => u.isBase)?.name ?? (units.length > 0 ? units[0].name : '');
    if (it !== null && !r.noAuto && this.rows[this.rows.length - 1] === r) {
      this.rows.push(new ReceiveRow());
    }
    this.notify();
  }

  /// `rcCollect()`
  collect(): { readonly rows: DocLineInput[]; readonly err: string } {
    const rows: DocLineInput[] = [];
    const map = new Map<string, number>();
    for (const r of this.rows) {
      if (r.itemId.length === 0) continue;
      const it = this.item(r.itemId);
      if (it === null) continue;
      if (r.unit.length === 0) {
        return { rows, err: `✖ اختر وحدة قياس للصنف ${it.name}` };
      }
      const qty = _tryParseDouble(r.qty.text) ?? 0;
      if (qty <= 0) {
        return { rows, err: '✖ الكميات يجب أن تكون أكبر من صفر' };
      }
      const f = this.catalog.factorOf(it, r.unit);
      const cy = it.isRefillable ? r.cy : '';
      // دفعتان بتاريخي صلاحية مختلفين سطران مختلفان.
      const key = `${r.itemId}|${r.unit}|${cy}|${r.expiry}`;
      if (!map.has(key)) {
        map.set(key, rows.length);
        rows.push(
          new DocLineInput({
            itemId: r.itemId,
            itemCode: it.code,
            itemName: it.name,
            unitName: r.unit,
            factor: f,
            qty,
            cylinderAction: cy,
            expiryDate: r.expiry,
          }),
        );
      } else {
        const i = map.get(key)!;
        const o = rows[i];
        rows[i] = new DocLineInput({
          itemId: o.itemId,
          itemCode: o.itemCode,
          itemName: o.itemName,
          unitName: o.unitName,
          factor: o.factor,
          qty: o.qty + qty,
          cylinderAction: o.cylinderAction,
          expiryDate: o.expiryDate,
        });
      }
    }
    return { rows, err: '' };
  }

  /// `rcMergeRows()`
  /// التجميع التلقائي وإعادة التوزيع على الوحدات.
  ///
  /// يحل محل زر «دمج التكرار» الذي أُزيل: يُستدعى عند مغادرة حقل الكمية وعند
  /// إضافة سطر جديد، فيجمع الصنف المتكرر بوحداته المختلفة ويعيد توزيعه
  /// (٥٠ كيس + ٩٠ كجم ⇒ ٥٢ كيس + ١٠ كجم). الأسطر غير المكتملة تُترك كما هي.
  autoConsolidate(): void {
    const complete: ReceiveRow[] = [];
    const pending: ReceiveRow[] = [];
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

    const keyOf = (r: ReceiveRow): string => {
      const it = this.item(r.itemId)!;
      return `${r.itemId}|${it.isRefillable ? r.cy : ''}|${r.expiry}`;
    };

    const consolidated = consolidateLines(
      complete.map(
        (r) =>
          new LineQty({
            groupKey: keyOf(r),
            unitName: r.unit,
            factor: this.catalog.factorOf(this.item(r.itemId)!, r.unit),
            qty: Number(r.qty.text.trim()),
          }),
      ),
    );

    // لا إعادة بناء بلا تغيير: إتلاف المتحكّمات يفقد موضع المؤشر بلا داعٍ.
    const before = complete.map((r) => `${keyOf(r)}|${r.unit}|${r.qty.text.trim()}`);
    const after = consolidated.map((l) => `${l.groupKey}|${l.unitName}|${_num(l.qty)}`);
    if (before.join('§') === after.join('§')) return;

    for (const r of complete) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    for (const l of consolidated) {
      const parts = l.groupKey.split('|');
      this.rows.push(
        new ReceiveRow({
          itemId: parts[0],
          unit: l.unitName,
          qty: l.qty,
          cy: parts[1].length === 0 ? 'RECEIVE_FULL' : parts[1],
          expiry: parts[2] ?? '',
          noAuto: true,
        }),
      );
    }
    this.rows.push(...pending);
    if (this.rows.length === 0) this.rows.push(new ReceiveRow());
    this.notify();
  }

  /// `rcScanGo()`
  scan(code: string): void {
    const it = this.items.find((x) => x.barcode === code || x.code === code) ?? null;
    if (it === null) {
      showImdToast(`✖ الباركود/الكود (${code}) غير معرّف`);
      return;
    }
    for (const r of this.rows) {
      if (r.itemId === it.id) {
        r.qty.text = _num((_tryParseDouble(r.qty.text) ?? 0) + 1);
        this.autoConsolidate();
        this.notify();
        return;
      }
    }
    const row = new ReceiveRow({ itemId: it.id, qty: 1 });
    const units = this.catalog.unitsOf(it);
    row.unit = units.find((u) => u.isBase)?.name ?? (units.length > 0 ? units[0].name : '');
    // يحل محل السطر الفارغ الأخير كي يبقى سطر فارغ واحد في النهاية.
    this.rows.push(row);
    if (this.rows[this.rows.length - 1].itemId.length > 0) {
      this.rows.push(new ReceiveRow());
    }
    this.notify();
    showImdToast(`➕ أُضيف: ${it.name}`);
  }

  /// `rcValidateLive()`
  validate(): ImdCheck[] {
    const items: ImdCheck[] = [];
    const c = this.collect();
    if (this.wh.length === 0) {
      items.push(
        new ImdCheck(
          'warn',
          'المستودع غير محدد',
          'اختَر المستودع الذي ستدخل عليه الكميات قبل الحفظ.',
        ),
      );
    }
    if (this.sup.length === 0) {
      items.push(
        new ImdCheck(
          'warn',
          'المورّد غير محدد',
          'اختَر الجهة الموردة لتجنب سند ناقص البيانات.',
        ),
      );
    }
    if (imdIsFuture(this.date)) {
      items.push(
        new ImdCheck(
          'err',
          'تاريخ غير صالح',
          'تاريخ سند الوارد لا يمكن أن يكون في المستقبل.',
        ),
      );
    }
    if (c.err.length > 0) {
      items.push(
        new ImdCheck('err', 'مشكلة في الأصناف', c.err.replace(/^✖\s*/, '')),
      );
    }
    if (c.rows.length === 0) {
      items.push(
        new ImdCheck(
          'warn',
          'لا توجد أصناف بعد',
          'أضف صنفًا واحدًا على الأقل قبل الحفظ أو الاعتماد.',
        ),
      );
    }
    const expired = c.rows.filter(
      (r) => r.expiryDate.length > 0 && r.expiryDate <= this.date,
    );
    if (expired.length > 0) {
      items.push(
        new ImdCheck(
          'warn',
          'دفعة منتهية الصلاحية',
          `«${expired[0].itemName}» تنتهي صلاحيته في تاريخ السند أو قبله — تأكد من التاريخ قبل الاستلام.`,
        ),
      );
    }
    if (
      imdDuplicateCount(
        c.rows,
        (r) => `${r.itemId}|${r.unitName}|${r.cylinderAction}`,
      ) > 0
    ) {
      // محفوظٌ مطابقًا للمصدر
    }
    if (c.rows.length > 0) {
      const totalBase = c.rows.reduce((a, b) => a + b.baseQty, 0);
      items.push(
        new ImdCheck(
          'ok',
          'ملخص سريع',
          `عدد السطور الفعلية: ${nf(c.rows.length)} — إجمالي الكميات الأساسية: ${nf(totalBase)}`,
        ),
      );
    }
    return items;
  }

  /// `rcSave(draft)`
  async save(draft: boolean): Promise<void> {
    const perm = this.getPerm();
    if (!perm.guard('receive', draft ? 'create' : 'approve')) return;
    if (this.wh.length > 0 && !perm.canWh(this.wh)) {
      showImdToast(Perm.scopeBlock(this.wh));
      return;
    }
    const frozen = await this.moves.frozenMessage(this.wh);
    if (!this.isMounted()) return;
    if (frozen !== null) {
      showImdToast(frozen);
      return;
    }
    if (this.wh.length === 0) {
      showImdToast('✖ اختر المستودع (أو أضف واحدًا بزر ➕)');
      return;
    }
    if (this.sup.length === 0) {
      showImdToast('✖ اختر الجهة الموردة');
      return;
    }
    if (this.date.length === 0) {
      showImdToast('✖ اختر تاريخ السند');
      return;
    }
    if (imdIsFuture(this.date)) {
      showImdToast('✖ تاريخ السند لا يمكن أن يكون في المستقبل');
      return;
    }
    if (this.ref.length === 0) {
      showImdToast('✖ المرجع غير جاهز — أعد فتح الشاشة');
      return;
    }
    const c = this.collect();
    if (c.err.length > 0) {
      showImdToast(c.err);
      return;
    }
    if (c.rows.length === 0) {
      showImdToast('✖ القائمة فارغة — أضف صنفًا واحدًا على الأقل');
      return;
    }
    this.busy = true;
    this.notify();
    try {
      const conflict = await this.moves.hasRefConflict('receipts', this.ref, 'DRAFT');
      if (!this.isMounted()) return;
      if (conflict && this.loadedDraftRef !== this.ref) {
        showImdToast('✖ يوجد سند وارد سابق بنفس المرجع — غيّر المرجع أو راجع السجل');
        return;
      }
      if (
        !draft &&
        !(await imdConfirm(
          'اعتماد السند النهائي؟\nستُضاف الكميات إلى الأرصدة ولا يمكن التراجع.',
        ))
      ) {
        return;
      }
      if (!this.isMounted()) return;
      const actor = this.getAuth()?.currentUser ?? null;
      const res = await this.moves.saveReceipt({
        warehouse: this.wh,
        supplier: this.sup,
        date: this.date,
        lines: c.rows,
        refNo: this.ref,
        invoiceNo: this.inv.text.trim(),
        committee: this.c1.text.trim(),
        supervision: this.c2.text.trim(),
        audit: this.c3.text.trim(),
        notes: this.notes.text.trim(),
        draft,
        replaceDraft: this.loadedDraftRef === this.ref,
        createdBy: actor?.email ?? '',
        actor,
      });
      if (!this.isMounted()) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      if (!this.isMounted()) return;
      this.loadedDraftRef = '';
      showImdToast(
        draft
          ? '💾 حُفظت المسودة — لم تُؤثر على الأرصدة'
          : '🎉 تم الاستلام وإضافة الأرصدة بنجاح',
      );
      await this.form();
    } finally {
      if (this.isMounted()) {
        this.busy = false;
        this.notify();
      }
    }
  }

  /// زر ➕ بجانب المستودع/المورد (`addQ`).
  async quickAdd(warehouse: boolean): Promise<void> {
    const n = await imdPrompt(`اسم ${warehouse ? 'المستودع' : 'مورد'} الجديد:`);
    if (n === null || n.trim().length === 0 || !this.isMounted()) return;
    try {
      if (warehouse) {
        await this.catalog.quickAddWarehouse(n);
      } else {
        await this.catalog.quickAddSupplier(n);
      }
      if (!this.isMounted()) return;
      showImdToast(`✔ أُضيف: ${n.trim()}`);
      await this.form();
    } catch (e) {
      if (this.isMounted()) showImdToast(`✖ ${e}`);
    }
  }

  async print(): Promise<void> {
    if (!this.getPerm().guard('receive', 'print')) return;
    const c = this.collect();
    if (c.rows.length === 0) {
      showImdToast(
        `✖ لا توجد أصناف للطباعة${c.err.length > 0 ? ` — ${c.err}` : ''}`,
      );
      return;
    }
    // الورق (A4 أو حراري): سند التوريد بلا نسخٍ مُعنونة.
    const options = await askVoucherPrint(this.db, VoucherKind.receive);
    if (options === null || !this.isMounted()) return;
    await VoucherPrint.print({
      options,
      db: this.db,
      title: 'سند توريد مخزني',
      kind: VoucherKind.receive,
      refNo: this.ref,
      date: this.date,
      warehouse: this.wh,
      party: this.sup,
      notes: this.notes.text.trim(),
      invoiceNo: this.inv.text.trim(),
      audit: this.c3.text.trim(),
      supervision: this.c2.text.trim(),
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

  // ───────────────────────── المسودات ─────────────────────────
  async loadDrafts(): Promise<void> {
    this.drafts = null;
    this.notify();
    const rows = await new MovementsRepo(this.db).draftReceipts();
    if (!this.isMounted()) return;
    this.drafts = rows;
    this.notify();
  }

  groupDrafts(docs: readonly Receipt[]): Map<string, Receipt[]> {
    const g = new Map<string, Receipt[]>();
    for (const d of docs) {
      const k = d.refNo.length > 0 ? d.refNo : `_${d.id}`;
      let list = g.get(k);
      if (!list) {
        list = [];
        g.set(k, list);
      }
      list.push(d);
    }
    return g;
  }

  private scopeOk(wh: string): boolean {
    const perm = this.getPerm();
    if (!perm.canWh(wh)) {
      showImdToast(Perm.scopeBlock(wh));
      return false;
    }
    return true;
  }

  async approveDraft(k: string, g: readonly Receipt[]): Promise<void> {
    if (!this.getPerm().guard('receive', 'approve')) return;
    if (!this.scopeOk(g[0].warehouse) || !this.isMounted()) return;
    if (!(await imdConfirm(`اعتماد المسودة ${k} وإضافة أرصدتها إلى الأصناف؟`))) {
      return;
    }
    if (!this.isMounted()) return;
    const actor = this.getAuth()?.currentUser ?? null;
    try {
      const res = await this.moves.approveReceiptDraft(g, { actor });
      if (!this.isMounted()) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      showImdToast('🎉 اعتُمدت المسودة وأُضيف الرصيد');
    } catch (e) {
      if (this.isMounted()) showImdToast(`✖ ${e}`);
      return;
    }
    await this.loadDrafts();
  }

  async deleteDraft(k: string, g: readonly Receipt[]): Promise<void> {
    if (!this.scopeOk(g[0].warehouse) || !this.isMounted()) return;
    if (!(await imdConfirm('حذف هذه المسودة نهائيًا؟', { ok: 'حذف', danger: true }))) {
      return;
    }
    if (!this.isMounted()) return;
    const actor = this.getAuth()?.currentUser ?? null;
    try {
      await new MovementsRepo(this.db).deleteReceiptRows(g.map((d) => d.id));
      await new AuditRepo(this.db).write('RECEIPT_DRAFT_DELETED', 'receipt', 'حذف مسودة وارد', {
        details: {
          refNo: k,
          warehouse: g[0].warehouse,
          target: g[0].supplier,
          status: 'DELETED',
          itemCount: g.length,
          risk: 'sensitive',
        },
        actor,
      });
      if (this.isMounted()) showImdToast('✔ حُذفت المسودة');
    } catch (e) {
      if (this.isMounted()) showImdToast(`✖ ${e}`);
      return;
    }
    await this.loadDrafts();
  }

  /// `rcLoadDraft(g)`
  async loadDraft(g: readonly Receipt[]): Promise<void> {
    await this.form();
    if (!this.isMounted()) return;
    const f = g[0];
    this.ref = f.refNo;
    this.date = f.date;
    imdSetText(this.notes, f.notes);
    imdSetText(this.inv, f.invoiceNo);
    imdSetText(this.c1, f.committee);
    imdSetText(this.c2, f.supervision);
    imdSetText(this.c3, f.audit);
    if (this.whs.some((w) => w.name === f.warehouse)) this.wh = f.warehouse;
    if (this.sups.some((s) => s.name === f.supplier)) this.sup = f.supplier;
    for (const r of this.rows) {
      r.qty.dispose();
    }
    this.rows.length = 0;
    for (const d of g) {
      this.rows.push(
        new ReceiveRow({
          itemId: d.itemId,
          unit: d.unitName,
          qty: d.qty,
          cy: d.cylinderAction.length === 0 ? 'RECEIVE_FULL' : d.cylinderAction,
          expiry: d.expiryDate,
          noAuto: true,
        }),
      );
    }
    if (this.rows.length === 0) this.rows.push(new ReceiveRow());
    this.loadedDraftRef = f.refNo;
    this.tab = 'form';
    this.notify();
    await this.refreshBal();
    if (this.isMounted()) showImdToast('📝 حُمّلت المسودة للتعديل');
  }
}

/// `<button class="btn" style="background:#f39c12;color:#fff">` — زر «حفظ كمسودة» البرتقالي.
function OrangeButton({
  label,
  onPressed,
  busy = false,
  colors,
}: {
  readonly label: string;
  readonly onPressed: () => void;
  readonly busy?: boolean;
  readonly colors: ImdColors;
}) {
  return (
    <ImdButton
      label={label}
      icon="save"
      busy={busy}
      onPressed={onPressed}
      colors={colors.orangeAccent}
    />
  );
}

interface ReceiveRowFields {
  readonly refill: boolean;
  readonly hasExpiry: boolean;
  readonly meta: string;
  readonly balance: ReactNode;
  readonly picker: ReactNode;
  readonly unit: ReactNode;
  readonly qty: ReactNode;
  readonly cy: ReactNode;
  readonly expiry: ReactNode;
  readonly copy: ReactNode | null;
  readonly delete: ReactNode;
}

/// استلام بضاعة — نقل مطابق لـ `renderReceive()`: سند الوارد الجديد، المسودات، السجل.
export function ReceiveScreen() {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const [, setTick] = useState(0);
  const mountedRef = useRef(true);
  const authRef = useRef(auth);
  authRef.current = auth;

  const ctrlRef = useRef<ReceiveController | null>(null);
  if (db !== null && (ctrlRef.current === null || ctrlRef.current.db !== db)) {
    ctrlRef.current = new ReceiveController(db, {
      getAuth: () => authRef.current,
      getPerm: () => Perm.of(authRef.current),
      isMounted: () => mountedRef.current,
      notify: () => {
        if (mountedRef.current) setTick((t) => t + 1);
      },
    });
  }
  const ctrl = ctrlRef.current;

  useEffect(() => {
    mountedRef.current = true;
    const current = ctrlRef.current;
    if (!current) return;
    void current.form();
    void current.loadPrefs();
    screenActions?.register({
      onSave: () => {
        if (!current.busy) void current.save(true);
      },
      onPrint: () => {
        if (!current.busy) void current.print();
      },
      onNewDoc: () => current.openNewTab(),
      onRefresh: () => void current.form({ keepValues: true }),
    });
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      current.dispose();
    };
  }, [db, screenActions]);

  if (!ctrl) {
    return (
      <ImdPage>
        <ImdLd text="جارٍ التهيئة…" />
      </ImdPage>
    );
  }

  const perm = Perm.of(auth);

  const baseHint = (r: ReceiveRow): ReactNode => {
    const it = ctrl.item(r.itemId);
    if (it === null || r.unit.length === 0) return null;
    const qty = _tryParseDouble(r.qty.text) ?? 0;
    const f = ctrl.catalog.factorOf(it, r.unit);
    if (qty <= 0 || f === 1) return null;
    return <ImdRowMeta text={`= ${nf(Math.round(qty * f * 1000) / 1000)} ${it.baseUnit}`} />;
  };

  const rowFields = (r: ReceiveRow): ReceiveRowFields => {
    const it = ctrl.item(r.itemId);
    const units: readonly ItemUnit[] = it === null ? [] : ctrl.catalog.unitsOf(it);
    const meta =
      it === null
        ? ''
        : ctrl.wh.length > 0
          ? (() => {
              const b = displayBalance(it, ctrl.whBal[it.id] ?? 0);
              return `رصيد «${ctrl.wh}»: ${nf(b.qty)} ${b.unit}`;
            })()
          : (() => {
              const b = displayBalance(it, ctrl.whBal[it.id] ?? 0);
              return (
                `الرصيد: ${nf(b.qty)} ${b.unit}` +
                `${it.barcode.length > 0 ? ` • باركود: ${it.barcode}` : ''}`
              );
            })();

    const picker = (
      <ImdItemPicker
        items={ctrl.items}
        value={r.itemId}
        onChanged={(v) => ctrl.onItem(r, v)}
        detailOf={(i) => {
          const b = displayBalance(i, ctrl.whBal[i.id] ?? 0);
          return `رصيد ${nf(b.qty)} ${b.unit}`;
        }}
      />
    );

    const balance = (
      <ImdEntryBalanceCell
        text={
          it === null
            ? ''
            : (() => {
                const b = displayBalance(it, ctrl.whBal[it.id] ?? 0);
                return `${nf(b.qty)} ${b.unit}`;
              })()
        }
      />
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
          ctrl.notify();
        }}
      />
    );

    // مغادرة الحقل تجمع الأصناف المكررة تلقائيًا وتعيد توزيع الوحدات.
    const qty = (
      <div
        className="w-full"
        onBlur={() => {
          ctrl.autoConsolidate();
        }}
      >
        <ImdFld
          controller={r.qty}
          number={true}
          onChanged={() => ctrl.notify()}
        />
      </div>
    );

    // الأسطوانات أصول تُعبّأ لا مواد تنتهي، فلا صلاحية لها. ويُخفى العمود
    // كذلك إن أُطفئ من الإعدادات.
    const hasExpiry = ctrl.showExpiry && it !== null && !it.isRefillable;
    const refill = it !== null && it.isRefillable;
    const cy = (
      <ImdSelect<string>
        value={r.cy}
        items={CylAction.receiveOptions}
        onChanged={(v) => {
          r.cy = v ?? r.cy;
          ctrl.notify();
        }}
      />
    );

    const expiry = (
      <div className="flex w-full items-center gap-1">
        <div className="min-w-0 flex-1">
          <ImdDateField
            value={r.expiry}
            onChanged={(v) => {
              r.expiry = v;
              ctrl.notify();
            }}
          />
        </div>
        {r.expiry.length > 0 && (
          <ImdIconButton
            icon="x"
            tooltip="بلا صلاحية"
            onPressed={() => {
              r.expiry = '';
              ctrl.notify();
            }}
          />
        )}
      </div>
    );

    const copy: ReactNode | null =
      r.itemId.length === 0 ? null : (
        <ImdIconButton
          icon="plus-square"
          tooltip="دفعة أخرى من هذا الصنف"
          onPressed={() => ctrl.copyRow(r)}
        />
      );

    const del = (
      <ImdIconButton
        icon="x"
        tooltip="حذف السطر"
        kind={ImdBtnKind.danger}
        onPressed={() => {
          const idx = ctrl.rows.indexOf(r);
          if (idx >= 0) {
            ctrl.rows.splice(idx, 1);
            r.qty.dispose();
          }
          if (ctrl.rows.length === 0) ctrl.rows.push(new ReceiveRow());
          ctrl.notify();
        }}
      />
    );

    return {
      refill,
      hasExpiry,
      balance,
      meta,
      picker,
      unit,
      qty,
      cy,
      expiry,
      copy,
      delete: del,
    };
  };

  const renderMobileRow = (index: number, r: ReceiveRow): ReactNode => {
    const f = rowFields(r);
    const extras: [string, ReactNode][] = [];
    if (f.refill) extras.push(['نوع العملية', f.cy]);
    if (f.hasExpiry) extras.push(['تاريخ الانتهاء', f.expiry]);
    const actions: ReactNode[] = [];
    if (f.copy !== null) actions.push(f.copy);
    actions.push(f.delete);
    return (
      <ImdRvRow key={r.key} index={index} trailing={baseHint(r)}>
        <ImdEntryRowGrid
          item={f.picker}
          meta={f.meta}
          unit={f.unit}
          qty={f.qty}
          extras={extras}
          actions={actions}
        />
      </ImdRvRow>
    );
  };

  const renderDesktopTable = (): ReactNode => {
    const fields = ctrl.rows.map((r) => rowFields(r));
    const anyRefill = fields.some((f) => f.refill);
    const anyExpiry = fields.some((f) => f.hasExpiry);

    const columns: ImdCol[] = [
      new ImdCol('الصنف', { flex: 3 }),
      new ImdCol('الرصيد', { width: 96 }),
      new ImdCol('الوحدة', { width: 112 }),
      new ImdCol('الكمية', { width: 88 }),
    ];
    if (anyRefill) columns.push(new ImdCol('نوع العملية', { width: 150 }));
    if (anyExpiry) columns.push(new ImdCol('تاريخ الانتهاء', { width: 150 }));
    columns.push(new ImdCol('', { width: 96 }));

    return (
      <ImdEntryTable
        columns={columns}
        rowKeys={ctrl.rows.map((r) => r.key)}
        rows={fields.map((f) => {
          const rowCells: ReactNode[] = [
            ImdEntryTable.cell(f.picker),
            ImdEntryTable.cell(f.balance),
            ImdEntryTable.cell(f.unit),
            ImdEntryTable.cell(f.qty),
          ];
          if (anyRefill) rowCells.push(ImdEntryTable.cell(f.refill ? f.cy : null));
          if (anyExpiry) rowCells.push(ImdEntryTable.cell(f.hasExpiry ? f.expiry : null));
          const actionBtns: ReactNode[] = [];
          if (f.copy !== null) actionBtns.push(f.copy);
          actionBtns.push(f.delete);
          rowCells.push(ImdEntryTable.actions(actionBtns));
          return rowCells;
        })}
      />
    );
  };

  const renderDraftsView = (): ReactNode => {
    const docs = ctrl.drafts;
    if (docs === null) return <ImdLd text="جارٍ تحميل المسودات…" />;
    const groups = ctrl.groupDrafts(docs);
    if (groups.size === 0) {
      return (
        <ImdICard>
          <ImdLdText text="لا توجد مسودات محفوظة 👌" />
        </ImdICard>
      );
    }
    return (
      <div className="flex flex-col items-stretch">
        <ImdChipsRow>
          <ImdChip label={`مسودات: ${nf(groups.size)}`} tone={ImdTone.code} />
        </ImdChipsRow>
        {Array.from(groups.entries()).map(([k, list]) => (
          <ImdDocCard
            key={k}
            head={[
              <ImdChip key="ref" label={k} tone={ImdTone.code} />,
              <span key="sup" className="font-bold">
                {list[0].supplier.length === 0 ? '—' : list[0].supplier}
              </span>,
              <ImdChip
                key="date"
                label={list[0].date.length === 0 ? '—' : list[0].date}
                tone={ImdTone.off}
              />,
              <ImdChip
                key="cnt"
                label={`${nf(list.length)} صنف`}
                tone={ImdTone.ok}
              />,
              <ImdDocWarehouse
                key="wh"
                name={list[0].warehouse}
                icon="building"
              />,
            ]}
            actions={[
              <ImdButtonOutline
                key="load"
                label="عرض في السند"
                icon="eye"
                small={true}
                onPressed={() => void ctrl.loadDraft(list)}
              />,
              <ImdButton
                key="approve"
                label="اعتماد وتسجيل"
                icon="check"
                small={true}
                onPressed={() => void ctrl.approveDraft(k, list)}
              />,
              <ImdButton
                key="delete"
                label="حذف"
                icon="trash"
                small={true}
                kind={ImdBtnKind.danger}
                onPressed={() => void ctrl.deleteDraft(k, list)}
              />,
            ]}
          />
        ))}
      </div>
    );
  };

  const renderFormBody = (): ReactNode => {
    const mobile = ImdBp.of().mobile;

    const selWithAdd = (
      label: string,
      value: string,
      opts: readonly (readonly [string, string])[],
      empty: string,
      on: (v: string) => void,
      isWh: boolean,
    ) => (
      <ImdLabeled label={label} size={11}>
        <ImdInputGroup
          field={
            <ImdSelect<string>
              value={value}
              items={opts.length === 0 ? [['', empty]] : opts}
              onChanged={(v) => on(v ?? '')}
            />
          }
          button={
            <ImdIconButton
              icon="plus"
              tooltip="إضافة سريعة"
              onPressed={() => void ctrl.quickAdd(isWh)}
            />
          }
        />
      </ImdLabeled>
    );

    const whField = selWithAdd(
      'التخزين في (المستودع) *',
      ctrl.wh,
      ctrl.whs.map((w) => [
        w.name,
        `${w.code.length > 0 ? `${w.code} — ` : ''}${w.name}`,
      ]),
      perm.scope === null ? '— لا مستودعات —' : '— لا توجد مستودعات ضمن نطاقك —',
      (v) => {
        ctrl.wh = v;
        ctrl.notify();
        void ctrl.refreshBal();
      },
      true,
    );

    const supField = selWithAdd(
      'الجهة الموردة *',
      ctrl.sup,
      ctrl.sups.map((s) => [s.name, s.name]),
      '— لا موردين —',
      (v) => {
        ctrl.sup = v;
        ctrl.notify();
      },
      false,
    );

    const dateField = (
      <ImdLabeled label="تاريخ التوريد" size={11}>
        <ImdDateField
          value={ctrl.date}
          onChanged={(v) => {
            ctrl.date = v;
            ctrl.notify();
          }}
        />
      </ImdLabeled>
    );

    const refField = (
      <ImdLabeled label="المرجع (سند)" size={11}>
        <ImdReadonlyField text={ctrl.ref} />
      </ImdLabeled>
    );

    const fld = (l: string, controller: ImdTextController) => (
      <ImdLabeled label={l} size={11}>
        <ImdFld controller={controller} />
      </ImdLabeled>
    );

    const collected = ctrl.collect();
    const validation = ctrl.validate();
    const activeStep =
      ctrl.wh.length === 0 || ctrl.sup.length === 0 || imdIsFuture(ctrl.date)
        ? 0
        : !ctrl.rows.some((r) => r.itemId.length > 0)
          ? 1
          : collected.err.length > 0 || validation.some((x) => x.level === 'err')
            ? 2
            : 3;

    return (
      <>
        <ImdGuidePanel>
          <ImdSoftCard>
            <div className="flex flex-col items-stretch">
              <ImdWorkflowSteps
                steps={[
                  'بيانات السند',
                  'إضافة الأصناف',
                  'مراجعة وطباعة',
                  'حفظ مسودة أو اعتماد نهائي',
                ]}
                activeIndex={activeStep}
                hints={[
                  'حدد المستودع والجهة الموردة، وتأكد أن تاريخ التوريد ليس في المستقبل.',
                  'أضف صنفًا واحدًا على الأقل وحدد وحدته وكميته.',
                  'راجع الكميات وتواريخ الصلاحية والتكرارات قبل الحفظ.',
                  'اكتمل التحقق. احفظ كمسودة، أو اعتمد السند نهائيًا لإدخال الكميات للمخزون.',
                ]}
              />
              <ImdQuickGrid
                cards={[
                  ['الأصناف المتاحة', nf(ctrl.items.length)],
                  ['الموردون', nf(ctrl.sups.length)],
                  ['المستودعات', nf(ctrl.whs.length)],
                ]}
              />
              <ImdPrintTip text="لو السند لسه غير مكتمل: احفظه كمسودة الأول. ولو جاهز للمخزون الفعلي: استخدم الاعتماد النهائي مرة واحدة فقط." />
            </div>
          </ImdSoftCard>
        </ImdGuidePanel>
        <div style={{ height: 8 }} />
        <ImdICard title="بيانات السند الرئيسية" icon="clipboard">
          <ImdCompact>
            <div className="flex flex-col items-stretch">
              <ImdFormGrid>
                {whField}
                {supField}
                {dateField}
                {refField}
              </ImdFormGrid>
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdFormGrid>
                {/* «لجنة الفحص» أُزيلت من الشاشة بطلب الجهة؛ عمودها باقٍ في القاعدة */}
                {fld('الرقابة والتفتيش', ctrl.c2)}
                {fld('المراجعة والتدقيق', ctrl.c3)}
                {fld('رقم الفاتورة/التاجر', ctrl.inv)}
              </ImdFormGrid>
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdCollapsibleSection title="ملاحظات">
                <ImdFld controller={ctrl.notes} />
              </ImdCollapsibleSection>
            </div>
          </ImdCompact>
        </ImdICard>
        <ImdICard title="ماسح الباركود / الإضافة السريعة" icon="tag">
          <ImdBarcodeInput
            hint="مرّر قارئ الباركود أو اكتب الكود ثم Enter…"
            onSubmit={(code) => ctrl.scan(code)}
          />
        </ImdICard>
        {mobile
          ? ctrl.rows.map((r, i) => (
              <Fragment key={r.key}>{renderMobileRow(i + 1, r)}</Fragment>
            ))
          : renderDesktopTable()}
        <ImdValidationBox
          title="فحص سريع قبل حفظ سند الوارد"
          items={validation}
        />
      </>
    );
  };

  const head = (
    <>
      <ImdPageTitle
        title="استلام بضاعة"
        icon="download"
        subtitle="سند توريد مخزني — اعتماد فوري أو مسودة + سجل الواردات السابقة"
        actions={[
          <ImdButtonOutline
            key="new-doc"
            label="سند جديد"
            icon="plus-square"
            small={true}
            onPressed={() => ctrl.openNewTab()}
          />,
          <ImdItabs
            key="tabs"
            value={ctrl.tab}
            onChanged={(t) => ctrl.switchTab(t)}
            tabs={[
              new ImdTab('form', 'سند الوارد الجديد', { icon: 'file' }),
              new ImdTab('drafts', 'المسودات', { icon: 'save' }),
              new ImdTab('hist', 'السجل', { icon: 'file' }),
            ]}
          />,
        ]}
      />
      {ctrl.suspended.length > 0 && (
        <ImdDocTabsBar<ReceiveSnapshot>
          activeLabel={ctrl.activeTabLabel()}
          suspended={ctrl.suspended}
          onSelect={(id) => ctrl.switchDocTab(id)}
          onClose={(id) => ctrl.closeDocTab(id)}
        />
      )}
    </>
  );

  if (ctrl.tab === 'form') {
    const w = perm.writable('receive');
    if (!ctrl.ready) {
      return (
        <ImdPage>
          <div data-imd-receive-screen="true" className="flex flex-col items-stretch">
            {head}
            <ImdLd text="جارٍ التهيئة…" />
          </div>
        </ImdPage>
      );
    }
    if (!w) {
      return (
        <ImdPage>
          <div data-imd-receive-screen="true" className="flex flex-col items-stretch">
            {head}
            <ImdICard title="عرض فقط" icon="eye">
              <div style={{ paddingBlock: 6 }}>
                <ImdLdText text="تسجيل السندات متاح لمدير النظام — راجع تبويب «📜 السجل»" />
              </div>
            </ImdICard>
          </div>
        </ImdPage>
      );
    }
    return (
      <ImdStickyPage
        sticky={
          <ImdStickyActions caption="تنبيه: الاعتماد النهائي يضيف الكميات مباشرة إلى الرصيد">
            <ImdButtonOutline
              label="+ سطر جديد"
              small={true}
              onPressed={ctrl.busy ? null : () => ctrl.addRow()}
            />
            <ImdButtonOutline
              label="طباعة سند التوريد"
              icon="printer"
              small={true}
              onPressed={ctrl.busy ? null : () => void ctrl.print()}
            />
            <OrangeButton
              label="حفظ كمسودة"
              busy={ctrl.busy}
              colors={c}
              onPressed={() => void ctrl.save(true)}
            />
            <ImdButton
              label="اعتماد وتسجيل سند الوارد"
              icon="check"
              busy={ctrl.busy}
              onPressed={() => void ctrl.save(false)}
            />
          </ImdStickyActions>
        }
      >
        <div data-imd-receive-screen="true" className="flex flex-col items-stretch">
          {head}
          {renderFormBody()}
        </div>
      </ImdStickyPage>
    );
  }

  return (
    <ImdPage>
      <div data-imd-receive-screen="true" className="flex flex-col items-stretch">
        {head}
        {ctrl.tab === 'drafts' ? (
          renderDraftsView()
        ) : (
          <DocLogView kinds={new Set([DocKind.receipt])} embedded={true} />
        )}
      </div>
    </ImdPage>
  );
}
