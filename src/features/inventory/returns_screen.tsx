import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { VoucherKind, VoucherLine, VoucherPrint } from '../../core/print/voucher_print';
import { askVoucherPrint } from '../../core/print/voucher_print_dialog';
import { useAuthService, type AuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase } from '../../core/theme/imd_theme';
import {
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
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdBp, ImdSizes } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdCol,
  ImdCompact,
  ImdIconButton,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTab,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  AppDatabase,
  BeneficiaryUnit,
  Item,
  Supplier,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo, displayBalance, type ItemUnit } from '../../data/repos/catalog_repo';
import { DocKind } from '../../data/repos/documents_repo';
import { DocLineInput, MovementsRepo } from '../../data/repos/movements_repo';
import { CylAction } from '../../domain/cylinders';
import { LineQty, consolidateLines, convertQty } from '../../domain/line_consolidation';
import { DocLogView } from '../documents/doc_log_view';
import {
  ImdCheck,
  ImdCollapsibleSection,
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
  ImdRowLabel,
  ImdRowMeta,
  ImdRvRow,
  ImdSoftCard,
  ImdStickyActions,
  ImdStickyPage,
  ImdTargetPills,
  ImdUnitPicker,
  ImdValidationBox,
  ImdWorkflowSteps,
  imdIsFuture,
  imdToday,
} from './doc_kit';

let _retRowSeq = 1;

function _num(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

function _tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

class ReturnRow {
  itemId = '';
  unit = '';
  readonly qty: ImdTextController = new ImdTextController();

  /// حالة الأسطوانات المرتجعة (للأصناف القابلة للتعبئة) — العهدة تعود فارغة غالبًا.
  cy: string = CylAction.returnEmpty;
  readonly key: string;

  constructor() {
    this.key = `ret_row_${_retRowSeq++}`;
  }
}

interface ReturnSnapshotRow {
  readonly itemId: string;
  readonly unit: string;
  readonly qty: string;
  readonly cy: string;
}

interface ReturnSnapshot {
  readonly uWh: string;
  readonly uUnit: string;
  readonly uDate: string;
  readonly uRef: string;
  readonly uNotes: string;
  readonly uRows: readonly ReturnSnapshotRow[];
  readonly sWh: string;
  readonly sSup: string;
  readonly sDate: string;
  readonly sRef: string;
  readonly sOrig: string;
  readonly sNotes: string;
  readonly sRows: readonly ReturnSnapshotRow[];
}

class ReturnsController {
  readonly db: AppDatabase;
  readonly catalog: CatalogRepo;
  readonly moves: MovementsRepo;

  getAuth: () => AuthService | null;
  getPerm: () => Perm;
  isMounted: () => boolean;
  notify: () => void;
  markDirty: () => void;

  tab = 'unit';
  cond = 'GOOD';
  items: Item[] = [];
  whs: Warehouse[] = [];
  units: BeneficiaryUnit[] = [];
  sups: Supplier[] = [];
  whBal: Record<string, number> = {};
  ready = false;
  busy = false;

  // مرتجع الوحدة
  uWh = '';
  uUnit = '';
  uDate: string = imdToday();
  uRef = '';
  readonly uNotes = new ImdTextController();
  readonly uRows: ReturnRow[] = [];

  // مرتجع المورد
  sWh = '';
  sSup = '';
  sDate: string = imdToday();
  sRef = '';
  readonly sOrig = new ImdTextController();
  readonly sNotes = new ImdTextController();
  readonly sRows: ReturnRow[] = [];

  // سندات معلّقة داخل الجلسة (تبويب «سند جديد»)
  readonly suspended: ImdDocTab<ReturnSnapshot>[] = [];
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
    for (const c of [this.uNotes, this.sOrig, this.sNotes]) {
      c.dispose();
    }
    for (const r of [...this.uRows, ...this.sRows]) {
      r.qty.dispose();
    }
  }

  switchTab(t: string): void {
    this.tab = t;
    this.notify();
    if (t === 'hist') {
      // السجل يُدار داخل DocLogView
    } else {
      void this.fetch();
    }
  }

  /// لقطة بيانات نموذجَي المرتجع (من وحدة وإلى مورّد معًا) — لتعليق السند
  /// الحالي في تبويبٍ جانبي.
  captureDocSnapshot(): ReturnSnapshot {
    return {
      uWh: this.uWh,
      uUnit: this.uUnit,
      uDate: this.uDate,
      uRef: this.uRef,
      uNotes: this.uNotes.text,
      uRows: this.uRows.map((r) => ({
        itemId: r.itemId,
        unit: r.unit,
        qty: r.qty.text,
        cy: r.cy,
      })),
      sWh: this.sWh,
      sSup: this.sSup,
      sDate: this.sDate,
      sRef: this.sRef,
      sOrig: this.sOrig.text,
      sNotes: this.sNotes.text,
      sRows: this.sRows.map((r) => ({
        itemId: r.itemId,
        unit: r.unit,
        qty: r.qty.text,
        cy: r.cy,
      })),
    };
  }

  private rowsFrom(saved: readonly ReturnSnapshotRow[] | undefined): ReturnRow[] {
    if (!Array.isArray(saved)) return [];
    return saved.map((v) => {
      const r = new ReturnRow();
      r.itemId = `${v.itemId ?? ''}`;
      r.unit = `${v.unit ?? ''}`;
      r.qty.text = `${v.qty ?? ''}`;
      r.cy = `${v.cy ?? CylAction.returnEmpty}`;
      return r;
    });
  }

  /// يكتب لقطةً محفوظةً من تبويبٍ معلّق رجوعًا إلى حقول النموذجَين.
  applySnapshot(data: ReturnSnapshot): void {
    for (const r of [...this.uRows, ...this.sRows]) {
      r.qty.dispose();
    }
    this.uWh = `${data.uWh ?? this.uWh}`;
    this.uUnit = `${data.uUnit ?? ''}`;
    this.uDate = `${data.uDate ?? this.uDate}`;
    this.uRef = `${data.uRef ?? this.uRef}`;
    imdSetText(this.uNotes, `${data.uNotes ?? ''}`);
    this.uRows.length = 0;
    this.uRows.push(...this.rowsFrom(data.uRows));
    if (this.uRows.length === 0) this.uRows.push(new ReturnRow());

    this.sWh = `${data.sWh ?? this.sWh}`;
    this.sSup = `${data.sSup ?? ''}`;
    this.sDate = `${data.sDate ?? this.sDate}`;
    this.sRef = `${data.sRef ?? this.sRef}`;
    imdSetText(this.sOrig, `${data.sOrig ?? ''}`);
    imdSetText(this.sNotes, `${data.sNotes ?? ''}`);
    this.sRows.length = 0;
    this.sRows.push(...this.rowsFrom(data.sRows));
    if (this.sRows.length === 0) this.sRows.push(new ReturnRow());
    this.notify();
    void this.refreshBal();
  }

  // ─────────────────────── تبويبات السندات المعلّقة ───────────────────────
  activeTabLabel(): string {
    const ref = this.tab === 'unit' ? this.uRef : this.sRef;
    return ref.length > 0 ? ref : 'سند بلا رقم';
  }

  /// زر «سند جديد»: يعلّق السند الحالي في تبويبٍ جانبي ويفتح سندًا فارغًا.
  openNewTab(): void {
    const snap = this.captureDocSnapshot();
    this.suspended.push(
      new ImdDocTab<ReturnSnapshot>({
        id: this.activeTabId,
        label: this.activeTabLabel(),
        snapshot: snap,
      }),
    );
    this.activeTabId = this.tabSeq++;
    if (this.tab === 'hist') this.tab = 'unit';
    this.notify();
    void this.fetch();
  }

  switchDocTab(id: number): void {
    if (id === this.activeTabId) return;
    const idx = this.suspended.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const [target] = this.suspended.splice(idx, 1);
    const current = new ImdDocTab<ReturnSnapshot>({
      id: this.activeTabId,
      label: this.activeTabLabel(),
      snapshot: this.captureDocSnapshot(),
    });
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === target.id) this.suspended.splice(i, 1);
    }
    this.suspended.push(current);
    this.activeTabId = target.id;
    if (this.tab === 'hist') this.tab = 'unit';
    this.notify();
    this.applySnapshot(target.snapshot);
  }

  closeDocTab(id: number): void {
    for (let i = this.suspended.length - 1; i >= 0; i--) {
      if (this.suspended[i].id === id) this.suspended.splice(i, 1);
    }
    this.notify();
  }

  /// `retFetchAll()`
  async fetch(): Promise<void> {
    const perm = this.getPerm();
    const items = await this.catalog.items();
    const whs = (await this.catalog.warehouses()).filter((w) => perm.canWh(w.name));
    const units = await this.catalog.units();
    const sups = [...(await this.catalog.suppliers())].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const ref = await this.moves.nextRef('returns', 'رد-');
    if (!this.isMounted()) return;
    this.items = items;
    this.whs = whs;
    this.units = units;
    this.sups = sups;
    if (this.tab === 'unit') {
      this.uWh = whs.length > 0 ? whs[0].name : '';
      this.uUnit = '';
      this.uDate = imdToday();
      this.uRef = ref;
      imdSetText(this.uNotes, '');
      for (const r of this.uRows) {
        r.qty.dispose();
      }
      this.uRows.length = 0;
      this.uRows.push(new ReturnRow());
    } else {
      this.sWh = whs.length > 0 ? whs[0].name : '';
      this.sSup = '';
      this.sDate = imdToday();
      this.sRef = ref;
      imdSetText(this.sOrig, '');
      imdSetText(this.sNotes, '');
      for (const r of this.sRows) {
        r.qty.dispose();
      }
      this.sRows.length = 0;
      this.sRows.push(new ReturnRow());
    }
    this.ready = true;
    this.notify();
    await this.refreshBal();
  }

  /// معرّف الوحدة من اسمها المعروض في القائمة.
  ///
  /// القائمة تعرض الاسم لأنه ما يقرؤه المستخدم، والمعرّف هو ما يُحفظ: الاسم
  /// يتبدّل بإعادة تسمية، والمعرّف لا.
  unitIdOf(name: string): string {
    const n = name.trim();
    if (n.length === 0) return '';
    for (const u of this.units) {
      if (u.name.trim() === n) return u.id;
    }
    return '';
  }

  async refreshBal(): Promise<void> {
    const wh = this.tab === 'unit' ? this.uWh : this.sWh;
    // بلا مستودع محدد: إجمالي مستودعات نطاق المستخدم من دفتر الحركات نفسه —
    // لا عمود `items.qty` القديم الذي لا يعرف المستودعات ولا الحركات.
    const b = await this.moves.balances({ warehouse: wh, scope: this.getPerm().scope });
    if (this.isMounted()) {
      this.whBal = b;
      this.notify();
    }
  }

  item(id: string): Item | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  /// التجميع التلقائي وإعادة التوزيع على الوحدات (انظر [consolidateLines]).
  /// تعمل على قائمة الأسطر المعروضة (مرتجع من وحدة أو إلى مورّد).
  autoConsolidate(rows: ReturnRow[]): void {
    const complete: ReturnRow[] = [];
    const pending: ReturnRow[] = [];
    for (const r of rows) {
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
          groupKey: r.itemId,
          unitName: r.unit,
          factor: this.catalog.factorOf(it, r.unit),
          qty: Number(r.qty.text.trim()),
        });
      }),
    );

    const before = complete.map((r) => `${r.itemId}|${r.unit}|${r.qty.text.trim()}`);
    const after = consolidated.map(
      (l) => `${l.groupKey}|${l.unitName}|${l.qty === Math.round(l.qty) ? Math.trunc(l.qty) : l.qty}`,
    );
    if (before.join('§') === after.join('§')) return;

    for (const r of complete) {
      r.qty.dispose();
    }
    const rebuilt: ReturnRow[] = [
      ...consolidated.map((l) => {
        const nr = new ReturnRow();
        nr.itemId = l.groupKey;
        nr.unit = l.unitName;
        nr.qty.text = l.qty === Math.round(l.qty) ? String(Math.trunc(l.qty)) : `${l.qty}`;
        return nr;
      }),
      ...pending,
    ];
    rows.length = 0;
    rows.push(...rebuilt);
    if (rows.length === 0) rows.push(new ReturnRow());
    this.notify();
  }

  onItem(rows: ReturnRow[], r: ReturnRow, id: string): void {
    const it = this.item(id);
    r.itemId = id;
    const units: readonly ItemUnit[] = it === null ? [] : this.catalog.unitsOf(it);
    r.unit =
      units.find((u) => u.isBase)?.name ?? (units.length > 0 ? units[0].name : '');
    if (it !== null && rows[rows.length - 1] === r) {
      rows.push(new ReturnRow());
    }
    this.markDirty();
    this.notify();
  }

  /// `retCollect(boxId, checkBalance)`
  collect(
    rows: readonly ReturnRow[],
    checkBalance: boolean,
  ): { readonly rows: DocLineInput[]; readonly err: string } {
    const out: DocLineInput[] = [];
    for (const r of rows) {
      if (r.itemId.length === 0) continue;
      const it = this.item(r.itemId);
      if (it === null) continue;
      const qty = _tryParseDouble(r.qty.text) ?? 0;
      if (qty <= 0) {
        return { rows: out, err: `✖ أدخل كمية صالحة للصنف ${it.name}` };
      }
      const f = this.catalog.factorOf(it, r.unit);
      const have = this.whBal[it.id] ?? 0;
      if (checkBalance && qty * f > have + 1e-9) {
        return {
          rows: out,
          err: `✖ الرصيد المتاح من «${it.name}» لا يكفي لإرجاعه للمورّد (${nf(have)} ${it.baseUnit})`,
        };
      }
      out.push(
        new DocLineInput({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          unitName: r.unit,
          factor: f,
          qty,
          cylinderAction: it.isRefillable ? r.cy : '',
        }),
      );
    }
    return { rows: out, err: '' };
  }

  balError(rows: readonly DocLineInput[], wh: string): string {
    const sum = new Map<string, number>();
    for (const r of rows) {
      sum.set(r.itemId, (sum.get(r.itemId) ?? 0) + r.baseQty);
    }
    for (const [key, val] of sum.entries()) {
      const have = this.whBal[key] ?? 0;
      if (val > have + 1e-9) {
        return MovementsRepo.stockError(this.item(key), wh, have, val);
      }
    }
    return '';
  }

  /// `retValidateUnitLive()`
  validateUnit(): ImdCheck[] {
    const items: ImdCheck[] = [];
    if (this.uWh.length === 0) {
      items.push(new ImdCheck('warn', 'المستودع غير محدد', 'اختَر المستودع المستلم للمرتجع.'));
    }
    if (this.uUnit.length === 0) {
      items.push(new ImdCheck('warn', 'الوحدة غير محددة', 'اختَر الوحدة التي أعادت الأصناف.'));
    }
    if (imdIsFuture(this.uDate)) {
      items.push(
        new ImdCheck('err', 'تاريخ غير صالح', 'تاريخ المرتجع لا يمكن أن يكون في المستقبل.'),
      );
    }
    const c = this.collect(this.uRows, false);
    if (c.err.length > 0) {
      items.push(new ImdCheck('err', 'مشكلة في السطور', c.err.replace(/^✖\s*/, '')));
    }
    if (c.rows.length === 0) {
      items.push(
        new ImdCheck('warn', 'لا توجد أصناف بعد', 'أضف صنفًا واحدًا على الأقل قبل الاعتماد.'),
      );
    }
    items.push(
      new ImdCheck(
        'ok',
        'نوع المرتجع الحالي',
        this.cond === 'GOOD'
          ? 'مرتجع صالح — سيُعاد للمخزون عند الاعتماد.'
          : 'مرتجع تالف — سيسجل توثيقيًا بدون إضافة رصيد.',
      ),
    );
    return items;
  }

  /// `retValidateSupplierLive()`
  validateSupplier(): ImdCheck[] {
    const items: ImdCheck[] = [];
    if (this.sWh.length === 0) {
      items.push(
        new ImdCheck('warn', 'المستودع غير محدد', 'اختَر المستودع الذي سيخرج منه مرتجع المورد.'),
      );
    }
    if (this.sSup.length === 0) {
      items.push(new ImdCheck('warn', 'المورد غير محدد', 'اختَر الجهة الموردة قبل الاعتماد.'));
    }
    if (imdIsFuture(this.sDate)) {
      items.push(
        new ImdCheck('err', 'تاريخ غير صالح', 'تاريخ المرتجع لا يمكن أن يكون في المستقبل.'),
      );
    }
    if (this.sOrig.text.trim().length === 0) {
      items.push(
        new ImdCheck(
          'warn',
          'مرجع السند الأصلي غير مدخل',
          'مش إجباري تقنيًا، لكن مهم جدًا للتتبع والمراجعة.',
        ),
      );
    }
    if (this.sNotes.text.trim().length === 0) {
      items.push(
        new ImdCheck(
          'warn',
          'سبب الإرجاع غير مكتوب',
          'اكتب سبب الإرجاع لتقليل اللخبطة والمراجعات اليدوية.',
        ),
      );
    }
    const c = this.collect(this.sRows, true);
    if (c.err.length > 0) {
      items.push(new ImdCheck('err', 'مشكلة في السطور', c.err.replace(/^✖\s*/, '')));
    }
    if (c.rows.length === 0) {
      items.push(
        new ImdCheck('warn', 'لا توجد أصناف بعد', 'أضف صنفًا واحدًا على الأقل قبل الاعتماد.'),
      );
    }
    const bal = this.balError(c.rows, this.sWh);
    if (bal.length > 0) {
      items.push(new ImdCheck('err', 'الرصيد لا يكفي', bal.replace(/^✖\s*/, '')));
    }
    return items;
  }

  /// `retSaveUnit()`
  async saveUnit(): Promise<void> {
    const perm = this.getPerm();
    if (!perm.guard('returns', 'create')) return;
    if (this.uWh.length > 0 && !perm.canWh(this.uWh)) {
      showImdToast(Perm.scopeBlock(this.uWh));
      return;
    }
    const frozen = await this.moves.frozenMessage(this.uWh);
    if (!this.isMounted()) return;
    if (frozen !== null) {
      showImdToast(frozen);
      return;
    }
    if (this.uWh.length === 0) {
      showImdToast('✖ اختر المستودع');
      return;
    }
    if (this.uUnit.length === 0) {
      showImdToast('✖ اختر الوحدة المرتجعة');
      return;
    }
    if (this.uDate.length === 0) {
      showImdToast('✖ اختر تاريخ المرتجع');
      return;
    }
    if (imdIsFuture(this.uDate)) {
      showImdToast('✖ تاريخ المرتجع لا يمكن أن يكون في المستقبل');
      return;
    }
    if (this.uRef.length === 0) {
      showImdToast('✖ المرجع غير جاهز — أعد فتح الشاشة');
      return;
    }
    const c = this.collect(this.uRows, false);
    if (c.err.length > 0) {
      showImdToast(c.err);
      return;
    }
    if (c.rows.length === 0) {
      showImdToast('✖ أضف صنفًا واحدًا على الأقل');
      return;
    }
    const isGood = this.cond === 'GOOD';
    this.busy = true;
    this.notify();
    try {
      if (await this.moves.hasRefConflict('returns', this.uRef, '')) {
        if (this.isMounted()) {
          showImdToast('✖ يوجد مرتجع سابق بنفس المرجع — استخدم مرجعًا مختلفًا');
        }
        return;
      }
      if (!this.isMounted()) return;
      const ok = await imdConfirm(
        isGood
          ? 'اعتماد المرتجع وإضافة الكميات إلى الرصيد؟'
          : 'اعتماد المرتجع كإتلاف (لن تُضاف الكميات إلى الرصيد)؟',
      );
      if (!ok || !this.isMounted()) return;
      const actor = this.getAuth()?.currentUser ?? null;
      const res = await this.moves.saveReturn({
        warehouse: this.uWh,
        party: this.uUnit,
        beneficiaryUnitId: this.unitIdOf(this.uUnit),
        beneficiaryUnitName: this.uUnit,
        date: this.uDate,
        lines: c.rows,
        type: 'FROM_UNIT',
        condition: isGood ? 'صالحة' : 'تالفة',
        refNo: this.uRef,
        notes: this.uNotes.text.trim(),
        createdBy: actor?.email ?? '',
        actor,
      });
      if (!this.isMounted()) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      if (!this.isMounted()) return;
      showImdToast(
        isGood ? '🎉 تم تسجيل المرتجع وإضافته للرصيد' : '✔ تم تسجيل المرتجع كإتلاف',
      );
      await this.fetch();
    } finally {
      if (this.isMounted()) {
        this.busy = false;
        this.notify();
      }
    }
  }

  /// `retSaveSupplier()`
  async saveSupplier(): Promise<void> {
    const perm = this.getPerm();
    if (!perm.guard('returns', 'create')) return;
    if (this.sWh.length > 0 && !perm.canWh(this.sWh)) {
      showImdToast(Perm.scopeBlock(this.sWh));
      return;
    }
    const frozen = await this.moves.frozenMessage(this.sWh);
    if (!this.isMounted()) return;
    if (frozen !== null) {
      showImdToast(frozen);
      return;
    }
    if (this.sWh.length === 0) {
      showImdToast('✖ اختر المستودع');
      return;
    }
    if (this.sSup.length === 0) {
      showImdToast('✖ اختر الجهة الموردة');
      return;
    }
    if (this.sDate.length === 0) {
      showImdToast('✖ اختر تاريخ المرتجع');
      return;
    }
    if (imdIsFuture(this.sDate)) {
      showImdToast('✖ تاريخ المرتجع لا يمكن أن يكون في المستقبل');
      return;
    }
    if (this.sRef.length === 0) {
      showImdToast('✖ المرجع غير جاهز — أعد فتح الشاشة');
      return;
    }
    const c = this.collect(this.sRows, true);
    if (c.err.length > 0) {
      showImdToast(c.err);
      return;
    }
    if (c.rows.length === 0) {
      showImdToast('✖ أضف صنفًا واحدًا على الأقل');
      return;
    }
    const bal = this.balError(c.rows, this.sWh);
    if (bal.length > 0) {
      showImdToast(bal);
      return;
    }
    this.busy = true;
    this.notify();
    try {
      if (await this.moves.hasRefConflict('returns', this.sRef, '')) {
        if (this.isMounted()) {
          showImdToast('✖ يوجد مرتجع سابق بنفس المرجع — استخدم مرجعًا مختلفًا');
        }
        return;
      }
      if (!this.isMounted()) return;
      if (!(await imdConfirm('اعتماد مرتجع المورّد؟ سيتم خصم الكميات من الرصيد الحالي.'))) return;
      if (!this.isMounted()) return;
      const actor = this.getAuth()?.currentUser ?? null;
      const res = await this.moves.saveReturn({
        warehouse: this.sWh,
        party: this.sSup,
        date: this.sDate,
        lines: c.rows,
        type: 'TO_SUPPLIER',
        origRef: this.sOrig.text.trim(),
        refNo: this.sRef,
        notes: this.sNotes.text.trim(),
        createdBy: actor?.email ?? '',
        actor,
      });
      if (!this.isMounted()) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      if (!this.isMounted()) return;
      showImdToast('✔ تم تسجيل مرتجع المورّد وخصم الرصيد');
      await this.fetch();
    } finally {
      if (this.isMounted()) {
        this.busy = false;
        this.notify();
      }
    }
  }

  /// `retPrint(isUnit)`
  async print(isUnit: boolean): Promise<void> {
    if (!this.getPerm().guard('returns', 'print')) return;
    const c = this.collect(isUnit ? this.uRows : this.sRows, false);
    if (c.rows.length === 0) {
      showImdToast(`✖ لا توجد أصناف للطباعة${c.err.length > 0 ? ` — ${c.err}` : ''}`);
      return;
    }
    // الورق (A4 أو حراري): المرتجع بلا نسخٍ مُعنونة.
    const kind = isUnit ? VoucherKind.returnFromUnit : VoucherKind.returnToSupplier;
    const options = await askVoucherPrint(this.db, kind);
    if (options === null || !this.isMounted()) return;
    await VoucherPrint.print({
      options,
      db: this.db,
      title: isUnit ? 'سند مرتجع من وحدة مستفيدة' : 'سند مرتجع إلى مورّد',
      kind: isUnit ? VoucherKind.returnFromUnit : VoucherKind.returnToSupplier,
      condition: isUnit ? (this.cond === 'GOOD' ? 'صالحة' : 'تالفة') : '',
      origRef: isUnit ? '' : this.sOrig.text.trim(),
      refNo: isUnit ? this.uRef : this.sRef,
      date: isUnit ? this.uDate : this.sDate,
      warehouse: isUnit ? this.uWh : this.sWh,
      party: isUnit ? this.uUnit : this.sSup,
      notes: isUnit ? this.uNotes.text.trim() : this.sNotes.text.trim(),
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
}

/// المرتجعات — نقل مطابق لـ `renderReturns()`: مرتجع من وحدة (صالح يُعاد للرصيد أو تالف توثيقي)،
/// مرتجع إلى مورّد (يخصم الرصيد)، وسجل المرتجعات.
export function ReturnsScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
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

  const ctrlRef = useRef<ReturnsController | null>(null);
  if (db !== null && (ctrlRef.current === null || ctrlRef.current.db !== db)) {
    ctrlRef.current?.dispose();
    ctrlRef.current = new ReturnsController(db, {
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
      void ctrl.fetch();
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
        if (ctrl.busy) return;
        if (ctrl.tab === 'unit') {
          void ctrl.saveUnit();
        } else if (ctrl.tab === 'supplier') {
          void ctrl.saveSupplier();
        }
      },
      onPrint: () => {
        if (!ctrl.busy && ctrl.tab !== 'hist') {
          void ctrl.print(ctrl.tab === 'unit');
        }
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

  const whSelect = (value: string, on: (v: string) => void): ReactNode => (
    <ImdSelect<string>
      value={value}
      items={
        ctrl.whs.length === 0
          ? [['', perm.scope === null ? '— لا مستودعات —' : '— لا توجد مستودعات ضمن نطاقك —']]
          : ctrl.whs.map((w): readonly [string, string] => [w.name, w.name])
      }
      onChanged={(v) => on(v ?? '')}
    />
  );

  /// مكافئ الكمية بالوحدة الأساسية — يجعل التجميع التلقائي وإعادة التوزيع
  /// مرئيَّين للمستخدم بدل أن يتغيّر الرقم أمامه بلا تفسير.
  const baseHint = (r: ReturnRow): ReactNode => {
    const it = ctrl.item(r.itemId);
    if (it === null || r.unit.length === 0) return null;
    const qty = _tryParseDouble(r.qty.text) ?? 0;
    const f = ctrl.catalog.factorOf(it, r.unit);
    if (qty <= 0 || f === 1) return null;
    return <ImdRowMeta text={`= ${nf(Math.round(qty * f * 1000) / 1000)} ${it.baseUnit}`} />;
  };

  /// الحقول التفاعلية لسطر صنفٍ واحد — بلا عنوانٍ فوقها ولا تخطيط: المصدر
  /// الوحيد لمنطق الإدخال، يستهلكه عرض الجوال وجدول سطح المكتب معًا.
  const rowFields = (rows: ReturnRow[], r: ReturnRow, metaLabel: string) => {
    const it = ctrl.item(r.itemId);
    const units: readonly ItemUnit[] = it === null ? [] : ctrl.catalog.unitsOf(it);
    const wh = ctrl.tab === 'unit' ? ctrl.uWh : ctrl.sWh;
    const shown = it === null ? null : displayBalance(it, ctrl.whBal[it.id] ?? 0);
    const meta =
      shown === null
        ? ''
        : wh.length > 0
          ? `رصيد «${wh}»: ${nf(shown.qty)} ${shown.unit}`
          : `${metaLabel}: ${nf(shown.qty)} ${shown.unit}`;
    const picker = (
      <ImdItemPicker
        items={ctrl.items}
        value={r.itemId}
        onChanged={(v) => ctrl.onItem(rows, r, v)}
        detailOf={(i) => (i.baseUnit.length === 0 ? '' : `وحدة ${i.baseUnit}`)}
      />
    );
    // رصيد المستودع المعنيّ — إليه يعود مرتجع الوحدة، ومنه يخرج مرتجع المورد.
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
          ctrl.autoConsolidate(rows);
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
    // **حالة الأسطوانة في صفّها لا تحته.**
    const refill = it !== null && it.isRefillable;
    const cy = (
      <ImdSelect<string>
        value={r.cy}
        items={CylAction.returnOptions}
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
          const idx = rows.indexOf(r);
          if (idx >= 0) rows.splice(idx, 1);
          r.qty.dispose();
          if (rows.length === 0) rows.push(new ReturnRow());
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    return { refill, meta, balance, picker, unit, qty, cy, del };
  };

  /// عرض سطح المكتب: الجدول الكثيف المشترك — يخدم تبويبَي المرتجعات كليهما.
  const renderDesktopTable = (rows: ReturnRow[], metaLabel: string): ReactNode => {
    const fields = rows.map((r) => rowFields(rows, r, metaLabel));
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
        rowKeys={rows.map((r) => r.key)}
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
  const renderRowView = (
    index: number,
    rows: ReturnRow[],
    r: ReturnRow,
    metaLabel: string,
  ): ReactNode => {
    const f = rowFields(rows, r, metaLabel);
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

  const renderUnitForm = (): ReactNode => {
    const fields: ReactNode[] = [
      lab(
        'المستودع المستلم *',
        whSelect(ctrl.uWh, (v) => {
          ctrl.uWh = v;
          ctrl.notify();
          void ctrl.refreshBal();
        }),
      ),
      lab(
        'الوحدة المرتجعة *',
        <ImdSelect<string>
          value={ctrl.uUnit}
          items={[
            ['', '— اختر الوحدة —'],
            ...ctrl.units.map((u): readonly [string, string] => [u.name, `${u.code} — ${u.name}`]),
          ]}
          onChanged={(v) => {
            ctrl.uUnit = v ?? '';
            ctrl.notify();
          }}
        />,
      ),
      lab(
        'التاريخ',
        <ImdDateField
          value={ctrl.uDate}
          onChanged={(v) => {
            ctrl.uDate = v;
            ctrl.notify();
          }}
        />,
      ),
      lab('المرجع', <ImdReadonlyField text={ctrl.uRef} />),
    ];
    const uc = ctrl.collect(ctrl.uRows, false);
    // «حدد الحالة» لا تُعطِّل: `_cond` مضبوطةٌ دائمًا (صالح افتراضًا)، فتُعدّ
    // منجزةً بمجرد اكتمال الترويسة، والعائق التالي هو الأصناف.
    const uStep =
      ctrl.uWh.length === 0 || ctrl.uUnit.length === 0 || imdIsFuture(ctrl.uDate)
        ? 0
        : uc.err.length > 0 || uc.rows.length === 0
          ? 2
          : 3;

    return (
      <>
        <ImdGuidePanel>
          <ImdSoftCard>
            <div className="flex flex-col items-stretch">
              <ImdWorkflowSteps
                steps={['اختر الوحدة والمستودع', 'حدد الحالة', 'أضف الأصناف', 'اطبع أو اعتمد']}
                activeIndex={uStep}
                hints={[
                  'اختر الوحدة التي أعادت الأصناف والمستودع المستلم، وتأكد أن التاريخ ليس في المستقبل.',
                  'حدد حالة المرتجع: صالح يعود للمخزون، وتالف يُسجَّل توثيقيًا بلا رصيد.',
                  'أضف صنفًا واحدًا على الأقل وحدد وحدته وكميته.',
                  'اكتمل التحقق. اطبع المرتجع أو اعتمده.',
                ]}
              />
              <ImdQuickGrid
                cards={[
                  ['المستودعات', nf(ctrl.whs.length)],
                  ['الوحدات', nf(ctrl.units.length)],
                  ['الأصناف', nf(ctrl.items.length)],
                ]}
              />
              <ImdPrintTip text="الأصناف الصالحة تُعاد للرصيد. الأصناف التالفة تُسجل توثيقيًا فقط بدون إضافة مخزون." />
            </div>
          </ImdSoftCard>
        </ImdGuidePanel>
        <div style={{ height: 8 }} />
        <ImdICard title="بيانات مرتجع الوحدة" icon="clipboard">
          <ImdCompact>
            <div className="flex flex-col items-stretch">
              <ImdFormGrid>{fields}</ImdFormGrid>
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdRowLabel text="حالة الأصناف المرتجعة" />
              <ImdTargetPills<string>
                value={ctrl.cond}
                onChanged={(v) => {
                  ctrl.cond = v;
                  ctrl.markDirty();
                  ctrl.notify();
                }}
                tabs={[
                  new ImdTab('GOOD', '✅ صالحة — تُضاف للرصيد'),
                  new ImdTab('DAMAGED', '💥 تالفة — تُسجَّل إتلافًا (بدون إضافة للرصيد)'),
                ]}
              />
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdCollapsibleSection title="ملاحظات">
                <ImdFld controller={ctrl.uNotes} />
              </ImdCollapsibleSection>
            </div>
          </ImdCompact>
        </ImdICard>
        {mobile
          ? ctrl.uRows.map((r, i) => (
              <Fragment key={r.key}>{renderRowView(i + 1, ctrl.uRows, r, 'الرصيد الحالي')}</Fragment>
            ))
          : renderDesktopTable(ctrl.uRows, 'الرصيد الحالي')}
        <ImdValidationBox
          title="فحص سريع قبل اعتماد مرتجع الوحدة"
          items={ctrl.validateUnit()}
        />
      </>
    );
  };

  const renderSupplierForm = (): ReactNode => {
    const fields: ReactNode[] = [
      lab(
        'المستودع المرسل منه *',
        whSelect(ctrl.sWh, (v) => {
          ctrl.sWh = v;
          ctrl.notify();
          void ctrl.refreshBal();
        }),
      ),
      lab(
        'الجهة الموردة *',
        <ImdSelect<string>
          value={ctrl.sSup}
          items={[
            ['', '— اختر المورد —'],
            ...ctrl.sups.map((s): readonly [string, string] => [s.name, s.name]),
          ]}
          onChanged={(v) => {
            ctrl.sSup = v ?? '';
            ctrl.notify();
          }}
        />,
      ),
      lab(
        'التاريخ',
        <ImdDateField
          value={ctrl.sDate}
          onChanged={(v) => {
            ctrl.sDate = v;
            ctrl.notify();
          }}
        />,
      ),
      lab('المرجع', <ImdReadonlyField text={ctrl.sRef} />),
    ];
    const sc = ctrl.collect(ctrl.sRows, true);
    // ربط السند الأصلي موصًى به لا إلزامي («إن وجد»)، فلا يُعدّ عائقًا —
    // تنبيهه يبقى في صندوق الفحص.
    const sStep =
      ctrl.sWh.length === 0 || ctrl.sSup.length === 0 || imdIsFuture(ctrl.sDate)
        ? 0
        : sc.err.length > 0 ||
            sc.rows.length === 0 ||
            ctrl.balError(sc.rows, ctrl.sWh).length > 0
          ? 2
          : 3;

    return (
      <>
        <ImdGuidePanel>
          <ImdSoftCard>
            <div className="flex flex-col items-stretch">
              <ImdWorkflowSteps
                steps={[
                  'اختر المورد والمستودع',
                  'اربط السند الأصلي إن وجد',
                  'أضف الأصناف',
                  'اطبع واعتمد الخصم',
                ]}
                activeIndex={sStep}
                hints={[
                  'اختر الجهة الموردة والمستودع الذي سيخرج منه المرتجع، وتأكد أن التاريخ ليس في المستقبل.',
                  'اكتب مرجع سند التوريد الأصلي وسبب الإرجاع — غير إلزاميين لكنهما يسهّلان التتبع.',
                  'أضف الأصناف وتأكد أن رصيد المستودع يكفي للخصم.',
                  'اكتمل التحقق. الاعتماد يخصم الكميات من الرصيد الحالي.',
                ]}
              />
              <ImdQuickGrid
                cards={[
                  ['الموردون', nf(ctrl.sups.length)],
                  ['المستودعات', nf(ctrl.whs.length)],
                  ['الأصناف', nf(ctrl.items.length)],
                ]}
              />
              <ImdPrintTip text="اعتماد مرتجع المورد يخصم الكميات من الرصيد الحالي، فراجِع المرجع الأصلي والسبب قبل التنفيذ." />
            </div>
          </ImdSoftCard>
        </ImdGuidePanel>
        <div style={{ height: 8 }} />
        <ImdICard title="بيانات مرتجع المورّد" icon="clipboard">
          <ImdCompact>
            <div className="flex flex-col items-stretch">
              <ImdFormGrid>{fields}</ImdFormGrid>
              <div style={{ height: ImdSizes.compactRowGap }} />
              {lab(
                'مرجع سند التوريد الأصلي',
                <ImdFld
                  controller={ctrl.sOrig}
                  hint="مثال: و-000012"
                  onChanged={() => {
                    ctrl.notify();
                  }}
                />,
              )}
              <div style={{ height: ImdSizes.compactRowGap }} />
              <ImdCollapsibleSection title="سبب الإرجاع / ملاحظات">
                <ImdFld
                  controller={ctrl.sNotes}
                  hint="مواصفات غير مطابقة، تلف بالنقل...أو غيره"
                  onChanged={() => {
                    ctrl.notify();
                  }}
                />
              </ImdCollapsibleSection>
            </div>
          </ImdCompact>
        </ImdICard>
        {mobile
          ? ctrl.sRows.map((r, i) => (
              <Fragment key={r.key}>{renderRowView(i + 1, ctrl.sRows, r, 'الرصيد الحالي')}</Fragment>
            ))
          : renderDesktopTable(ctrl.sRows, 'الرصيد الحالي')}
        <ImdValidationBox
          title="فحص سريع قبل اعتماد مرتجع المورد"
          items={ctrl.validateSupplier()}
        />
      </>
    );
  };

  // ───────────────────────── العرض ─────────────────────────
  const head = (
    <>
      <ImdPageTitle
        title="المرتجعات"
        icon="undo"
        subtitle="مرتجعات من الوحدات المستفيدة (فائض/تالف) ومرتجعات إلى الموردين (مواد غير مطابقة)"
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
              new ImdTab('unit', 'مرتجع من وحدة', { icon: 'users' }),
              new ImdTab('supplier', 'مرتجع إلى مورّد', { icon: 'truck' }),
              new ImdTab('hist', 'سجل المرتجعات', { icon: 'file' }),
            ]}
          />,
        ]}
      />
      {ctrl.suspended.length > 0 && (
        <ImdDocTabsBar<ReturnSnapshot>
          activeLabel={ctrl.activeTabLabel()}
          suspended={ctrl.suspended}
          onSelect={(id) => ctrl.switchDocTab(id)}
          onClose={(id) => ctrl.closeDocTab(id)}
        />
      )}
    </>
  );

  if (ctrl.tab === 'hist') {
    return (
      <ImdPage>
        {head}
        <DocLogView kinds={new Set([DocKind.returnDoc])} embedded />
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
  if (!perm.writable('returns')) {
    return (
      <ImdPage>
        {head}
        <ImdICard title="عرض فقط" icon="eye">
          <div style={{ paddingTop: 6, paddingBottom: 6 }}>
            <ImdLdText text="تسجيل المرتجعات متاح لمدير النظام" />
          </div>
        </ImdICard>
      </ImdPage>
    );
  }

  const isUnit = ctrl.tab === 'unit';
  return (
    <ImdStickyPage
      sticky={
        <ImdStickyActions
          caption={
            isUnit
              ? 'لو الحالة «صالحة» الكمية هترجع للمخزون'
              : 'تنبيه: التنفيذ النهائي يخصم الكميات من المخزون فورًا'
          }
        >
          <ImdButtonOutline
            label="+ سطر جديد"
            small
            onPressed={
              ctrl.busy
                ? null
                : () => {
                    const rows = isUnit ? ctrl.uRows : ctrl.sRows;
                    ctrl.autoConsolidate(rows);
                    rows.push(new ReturnRow());
                    ctrl.markDirty();
                    ctrl.notify();
                  }
            }
          />
          <ImdButtonOutline
            label="طباعة سند المرتجع"
            icon="printer"
            small
            onPressed={
              ctrl.busy
                ? null
                : () => {
                    void ctrl.print(isUnit);
                  }
            }
          />
          <ImdButton
            label={
              isUnit
                ? 'اعتماد وتسجيل المرتجع'
                : 'اعتماد وتسجيل المرتجع (خصم من الرصيد)'
            }
            icon="check"
            busy={ctrl.busy}
            onPressed={() => {
              if (isUnit) {
                void ctrl.saveUnit();
              } else {
                void ctrl.saveSupplier();
              }
            }}
          />
        </ImdStickyActions>
      }
    >
      {head}
      {isUnit ? renderUnitForm() : renderSupplierForm()}
    </ImdStickyPage>
  );
}
