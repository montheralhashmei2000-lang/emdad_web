import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { DestructionPrint } from '../../core/print/destruction_print';
import { useAuthService, type AuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdLd,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { arDay, isoDay, nf } from '../../core/ui/imd_format';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdBp, type ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdGrid,
  ImdIconButton,
  ImdPage,
  ImdPageTitle,
  ImdSegmented,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  imdConfirm,
  imdPrompt,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Adjustment,
  AppDatabase,
  Destruction,
  Item,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo, displayBalance, type ItemUnit } from '../../data/repos/catalog_repo';
import {
  DestructionBlocked,
  DestructionDoc,
  DestructionsRepo,
} from '../../data/repos/destructions_repo';
import { DocLineInput, MovementsRepo } from '../../data/repos/movements_repo';
import { PermAction } from '../../domain/access_control';
import {
  CommitteeMember,
  DestructionChoices,
  DestructionLine,
  DestructionRules,
  DestructionStatus,
} from '../../domain/destruction';
import { convertQty } from '../../domain/line_consolidation';
import {
  ImdCheck,
  ImdEntryBalanceCell,
  ImdEntryRowGrid,
  ImdEntryTable,
  ImdItemPicker,
  ImdReadonlyField,
  ImdRvRow,
  ImdStickyActions,
  ImdStickyPage,
  ImdUnitPicker,
  ImdValidationBox,
} from './doc_kit';

let _destRowSeq = 1;
let _destMemberSeq = 1;

function _num(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

function _tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/// سطر صنفٍ في المحضر.
class DestructionRow {
  itemId: string;
  unit: string;
  readonly qty: ImdTextController;
  readonly notes: ImdTextController;
  readonly key: string;

  constructor({
    itemId = '',
    unit = '',
    qty = '',
    notes = '',
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly qty?: string;
    readonly notes?: string;
  } = {}) {
    this.itemId = itemId;
    this.unit = unit;
    this.qty = new ImdTextController(qty);
    this.notes = new ImdTextController(notes);
    this.key = `dest_row_${_destRowSeq++}`;
  }

  dispose(): void {
    this.qty.dispose();
    this.notes.dispose();
  }
}

/// عضو لجنة قيد التحرير.
class DestructionMemberRow {
  readonly name: ImdTextController;
  readonly rank: ImdTextController;
  readonly role: ImdTextController;
  readonly key: string;

  constructor(m: CommitteeMember = new CommitteeMember()) {
    this.name = new ImdTextController(m.name);
    this.rank = new ImdTextController(m.rank);
    this.role = new ImdTextController(m.role);
    this.key = `dest_mem_${_destMemberSeq++}`;
  }

  get value(): CommitteeMember {
    return new CommitteeMember({
      name: this.name.text,
      rank: this.rank.text,
      role: this.role.text,
    });
  }

  dispose(): void {
    this.name.dispose();
    this.rank.dispose();
    this.role.dispose();
  }
}

class DestructionController {
  readonly db: AppDatabase;
  readonly catalog: CatalogRepo;
  readonly repo: DestructionsRepo;
  readonly moves: MovementsRepo;

  getAuth: () => AuthService | null;
  getPerm: () => Perm;
  isMounted: () => boolean;
  notify: () => void;
  markDirty: () => void;

  tab = 'form';
  ready = false;
  busy = false;

  items: Item[] = [];
  warehouses: Warehouse[] = [];
  bal: Record<string, number> = {};

  editId: string | null = null;
  ref = '';
  wh = '';
  date: string = isoDay(new Date());
  readonly reason = new ImdTextController();
  readonly method = new ImdTextController();
  readonly place = new ImdTextController();
  readonly order = new ImdTextController();
  readonly notes = new ImdTextController();
  readonly rows: DestructionRow[] = [];
  readonly committee: DestructionMemberRow[] = [];

  log: Destruction[] | null = null;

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
    this.repo = new DestructionsRepo(db);
    this.moves = new MovementsRepo(db);
    this.getAuth = deps.getAuth;
    this.getPerm = deps.getPerm;
    this.isMounted = deps.isMounted;
    this.notify = deps.notify;
    this.markDirty = deps.markDirty;
  }

  dispose(): void {
    for (const c of [this.reason, this.method, this.place, this.order, this.notes]) {
      c.dispose();
    }
    for (const r of this.rows) {
      r.dispose();
    }
    for (const m of this.committee) {
      m.dispose();
    }
  }

  refresh(): Promise<void> {
    return this.tab === 'form' ? this.form({ keep: true }) : this.loadLog();
  }

  /// يهيّئ نموذجًا جديدًا ([keep] ⇒ يبقي ما كُتب ويحدّث القوائم وحدها).
  async form({ keep = false }: { readonly keep?: boolean } = {}): Promise<void> {
    const perm = this.getPerm();
    const items = await this.catalog.items();
    const whs = [...(await this.catalog.warehouses({ scope: perm.scope }))];
    const ref = keep && this.ref.length > 0 ? this.ref : await this.repo.nextRef();
    if (!this.isMounted()) return;
    this.items = items;
    this.warehouses = whs;
    if (!keep) {
      this.editId = null;
      this.ref = ref;
      this.date = isoDay(new Date());
      if (this.wh.length === 0 && whs.length === 1) {
        this.wh = whs[0].name;
      }
      for (const c of [this.reason, this.method, this.place, this.order, this.notes]) {
        imdSetText(c, '');
      }
      for (const r of this.rows) {
        r.dispose();
      }
      this.rows.length = 0;
      this.rows.push(new DestructionRow());
      for (const m of this.committee) {
        m.dispose();
      }
      this.committee.length = 0;
      this.committee.push(
        new DestructionMemberRow(new CommitteeMember({ role: 'رئيس اللجنة' })),
        new DestructionMemberRow(new CommitteeMember({ role: 'عضو' })),
        new DestructionMemberRow(new CommitteeMember({ role: 'عضو' })),
      );
    }
    this.ready = true;
    this.notify();
    await this.loadBalances();
  }

  async loadBalances(): Promise<void> {
    if (this.wh.length === 0) {
      if (this.isMounted()) {
        this.bal = {};
        this.notify();
      }
      return;
    }
    const b = await this.moves.balances({ warehouse: this.wh });
    if (this.isMounted()) {
      this.bal = b;
      this.notify();
    }
  }

  async loadLog(): Promise<void> {
    this.log = null;
    this.notify();
    const rows = await this.repo.list({ scope: this.getPerm().scope });
    if (this.isMounted()) {
      this.log = rows;
      this.notify();
    }
  }

  item(id: string): Item | null {
    return this.items.find((i) => i.id === id) ?? null;
  }

  /// أسطر المحضر للحفظ، أو رسالة خطأ.
  collect(): { readonly lines: DocLineInput[]; readonly err: string } {
    const out: DocLineInput[] = [];
    for (const r of this.rows) {
      const it = this.item(r.itemId);
      if (it === null) continue;
      const q = _tryParseDouble(r.qty.text.trim().replaceAll(',', '')) ?? 0;
      if (q <= 0) {
        return { lines: [], err: `✖ أدخل كمية «${it.name}»` };
      }
      const unit = r.unit.length > 0 ? r.unit : it.baseUnit;
      out.push(
        new DocLineInput({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          unitName: unit,
          factor: this.catalog.factorOf(it, unit),
          qty: q,
          notes: r.notes.text.trim(),
        }),
      );
    }
    return { lines: out, err: '' };
  }

  async save({ approve }: { readonly approve: boolean }): Promise<void> {
    const perm = this.getPerm();
    if (!perm.guard('destruction', approve ? PermAction.approve : PermAction.create)) return;
    if (this.wh.length > 0 && !perm.canWh(this.wh)) {
      showImdToast(Perm.scopeBlock(this.wh));
      return;
    }
    const c = this.collect();
    if (c.err.length > 0) {
      showImdToast(c.err, { error: true });
      return;
    }
    if (
      approve &&
      !(await imdConfirm(
        `اعتماد محضر الإتلاف ${this.ref}؟\nستُخصم الكميات من رصيد «${this.wh}» ولا يُعدَّل المحضر بعد اعتماده.`,
        { ok: 'اعتماد وإتلاف', danger: true },
      ))
    ) {
      return;
    }
    if (!this.isMounted()) return;
    this.busy = true;
    this.notify();
    try {
      const actor = this.getAuth()?.currentUser?.email ?? '';
      const id = await this.repo.save({
        id: this.editId,
        refNo: this.ref,
        date: this.date,
        warehouse: this.wh,
        lines: c.lines,
        reason: this.reason.text,
        method: this.method.text,
        place: this.place.text,
        orderRef: this.order.text,
        committee: this.committee.map((m) => m.value),
        notes: this.notes.text,
        approve,
        actor,
        exempt: perm.admin,
      });
      if (!this.isMounted()) return;
      showImdToast(
        approve ? '✔ اعتُمد المحضر وخُصمت الكميات' : '💾 حُفظت المسودة — لم تمسّ الرصيد',
      );
      if (approve) {
        const doc = await this.repo.byId(id);
        if (doc !== null && this.isMounted() && this.getPerm().has('destruction', PermAction.print)) {
          if (await imdConfirm('طباعة محضر الإتلاف المعتمد الآن؟', { ok: 'طباعة' })) {
            await DestructionPrint.print(this.db, doc);
          }
        }
        await this.form();
      } else {
        this.editId = id;
        this.notify();
      }
    } catch (e) {
      if (e instanceof DestructionBlocked) {
        if (this.isMounted()) showImdToast(`✖ ${e.message}`, { error: true });
      } else {
        throw e;
      }
    } finally {
      if (this.isMounted()) {
        this.busy = false;
        this.notify();
      }
    }
  }

  /// يطبع النموذج الحالي مسودةً (لا يُحفظ).
  async printCurrent(): Promise<void> {
    if (!this.getPerm().guard('destruction', PermAction.print)) return;
    const c = this.collect();
    if (c.lines.length === 0) {
      showImdToast('✖ لا أصناف للطباعة', { error: true });
      return;
    }
    const now = new Date();
    const head: Destruction = {
      id: '',
      refNo: this.ref,
      date: this.date,
      warehouse: this.wh,
      reason: this.reason.text,
      method: this.method.text,
      place: this.place.text,
      committee: CommitteeMember.encode(this.committee.map((m) => m.value)),
      orderRef: this.order.text,
      status: DestructionStatus.draft,
      notes: this.notes.text,
      approvedBy: '',
      cancelReason: '',
      createdBy: '',
      createdAt: now,
    };
    const lines: Adjustment[] = c.lines.map((l, i) => ({
      id: `${i}`,
      refNo: this.ref,
      date: this.date,
      warehouse: this.wh,
      itemId: l.itemId,
      itemCode: l.itemCode,
      itemName: l.itemName,
      unitName: l.unitName,
      factor: l.factor,
      qty: -l.qty,
      baseQty: -l.baseQty,
      status: DestructionStatus.draft,
      notes: l.notes,
      createdBy: '',
      createdAt: now,
      editCount: 0,
      editLog: '[]',
      editedBy: '',
      cancelReason: '',
      cancelledBy: '',
      prevStatus: '',
      sessionId: '',
      reason: '',
      approvedBy: '',
    }));
    await DestructionPrint.print(this.db, new DestructionDoc(head, lines));
  }

  /// يفتح محضرًا من السجل: المسودة للتعديل، وغيرها للطباعة.
  async open(d: Destruction): Promise<void> {
    const doc = await this.repo.byId(d.id);
    if (doc === null || !this.isMounted()) return;
    if (d.status !== DestructionStatus.draft) {
      if (this.getPerm().guard('destruction', PermAction.print)) {
        await DestructionPrint.print(this.db, doc);
      }
      return;
    }
    for (const r of this.rows) {
      r.dispose();
    }
    for (const m of this.committee) {
      m.dispose();
    }
    this.tab = 'form';
    this.editId = d.id;
    this.ref = d.refNo;
    this.wh = d.warehouse;
    this.date = d.date;
    imdSetText(this.reason, d.reason);
    imdSetText(this.method, d.method);
    imdSetText(this.place, d.place);
    imdSetText(this.order, d.orderRef);
    imdSetText(this.notes, d.notes);
    this.rows.length = 0;
    for (const l of doc.lines) {
      this.rows.push(
        new DestructionRow({
          itemId: l.itemId,
          unit: l.unitName,
          qty: _num(-l.qty),
          notes: l.notes,
        }),
      );
    }
    if (this.rows.length === 0) this.rows.push(new DestructionRow());
    this.committee.length = 0;
    for (const m of doc.committee) {
      this.committee.push(new DestructionMemberRow(m));
    }
    if (this.committee.length === 0) {
      this.committee.push(new DestructionMemberRow(new CommitteeMember({ role: 'رئيس اللجنة' })));
    }
    this.notify();
    await this.loadBalances();
  }

  async cancel(d: Destruction): Promise<void> {
    if (!this.getPerm().guard('destruction', PermAction.delete)) return;
    const reason = await imdPrompt(
      `سبب إلغاء المحضر ${d.refNo}${d.status === DestructionStatus.completed ? ' (تعود كمياته إلى الرصيد)' : ''}:`,
    );
    if (reason === null || reason.trim().length === 0 || !this.isMounted()) return;
    try {
      await this.repo.cancel(d.id, {
        reason,
        actor: this.getAuth()?.currentUser?.email ?? '',
      });
      if (this.isMounted()) showImdToast('✔ أُلغي المحضر');
      await this.loadLog();
    } catch (e) {
      if (e instanceof DestructionBlocked) {
        if (this.isMounted()) showImdToast(`✖ ${e.message}`, { error: true });
      } else {
        throw e;
      }
    }
  }
}

/// «الإتلاف»: محضرٌ رسمي يُخرج من رصيد المستودع ما تلف من الأصناف المخزنية
/// والأصول الثابتة، بلجنةٍ وسببٍ وطريقة. المسودة لا تمسّ الرصيد، والاعتماد يتحقق
/// من كفايته ثم يُخرج الكميات، والإلغاء يعيدها. الصلاحية: صفحة `destruction`.
export function DestructionScreen() {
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

  const ctrlRef = useRef<DestructionController | null>(null);
  if (db !== null && (ctrlRef.current === null || ctrlRef.current.db !== db)) {
    ctrlRef.current?.dispose();
    ctrlRef.current = new DestructionController(db, {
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
      onSave: () => ctrl.save({ approve: false }),
      onPrint: () => ctrl.printCurrent(),
      onRefresh: () => ctrl.refresh(),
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

  // ───────────────────────── العرض ─────────────────────────

  const renderMobileRow = (index: number, r: DestructionRow): ReactNode => {
    const it = ctrl.item(r.itemId);
    const units: readonly ItemUnit[] = it === null ? [] : ctrl.catalog.unitsOf(it);
    const shown = it === null ? null : displayBalance(it, ctrl.bal[it.id] ?? 0);
    const picker = (
      <ImdItemPicker
        items={ctrl.items}
        value={r.itemId}
        onChanged={(v) => {
          r.itemId = v;
          const nit = ctrl.item(v);
          r.unit = nit?.baseUnit ?? '';
          ctrl.markDirty();
          ctrl.notify();
        }}
        detailOf={(i) => {
          const b = displayBalance(i, ctrl.bal[i.id] ?? 0);
          return `${i.isAsset ? 'أصل ثابت · ' : ''}رصيد ${nf(b.qty)} ${b.unit}`;
        }}
      />
    );
    const unit = (
      <ImdUnitPicker
        units={units.map((u) => u.name)}
        value={r.unit}
        onChanged={(v) => {
          const q = _tryParseDouble(r.qty.text) ?? 0;
          if (it !== null && q > 0 && r.unit.length > 0 && v.length > 0 && v !== r.unit) {
            imdSetText(
              r.qty,
              _num(convertQty(q, ctrl.catalog.factorOf(it, r.unit), ctrl.catalog.factorOf(it, v))),
            );
          }
          r.unit = v;
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    const qty = (
      <ImdFld
        controller={r.qty}
        number
        onChanged={() => {
          ctrl.notify();
        }}
      />
    );
    const notes = <ImdFld controller={r.notes} hint="حالة التلف" />;
    const del = (
      <ImdIconButton
        icon="x"
        tooltip="حذف السطر"
        kind={ImdBtnKind.danger}
        onPressed={() => {
          const idx = ctrl.rows.indexOf(r);
          if (idx >= 0) ctrl.rows.splice(idx, 1);
          r.dispose();
          if (ctrl.rows.length === 0) ctrl.rows.push(new DestructionRow());
          ctrl.markDirty();
          ctrl.notify();
        }}
      />
    );
    return (
      <ImdRvRow index={index}>
        <ImdEntryRowGrid
          item={picker}
          meta={shown === null ? '' : `رصيد «${ctrl.wh}»: ${nf(shown.qty)} ${shown.unit}`}
          unit={unit}
          qty={qty}
          extras={[['ملاحظات', notes]]}
          actions={[del]}
        />
      </ImdRvRow>
    );
  };

  const renderTable = (): ReactNode => {
    const cell = ImdEntryTable.cell;
    if (mobile) {
      return (
        <div className="flex flex-col items-stretch">
          {ctrl.rows.map((r, i) => (
            <Fragment key={r.key}>{renderMobileRow(i + 1, r)}</Fragment>
          ))}
        </div>
      );
    }
    return (
      <ImdEntryTable
        columns={[
          new ImdCol('الصنف', { flex: 3 }),
          new ImdCol('النوع', { width: 90 }),
          new ImdCol('الرصيد', { width: 96 }),
          new ImdCol('الوحدة', { width: 112 }),
          new ImdCol('الكمية المتلفة', { width: 104 }),
          new ImdCol('الملاحظات', { flex: 2 }),
          new ImdCol('', { width: 56 }),
        ]}
        rowKeys={ctrl.rows.map((r) => r.key)}
        rows={ctrl.rows.map((r) => {
          const it = ctrl.item(r.itemId);
          const shown = it === null ? null : displayBalance(it, ctrl.bal[it.id] ?? 0);
          const units: readonly ItemUnit[] = it === null ? [] : ctrl.catalog.unitsOf(it);
          return [
            cell(
              <ImdItemPicker
                items={ctrl.items}
                value={r.itemId}
                onChanged={(v) => {
                  r.itemId = v;
                  r.unit = ctrl.item(v)?.baseUnit ?? '';
                  ctrl.markDirty();
                  ctrl.notify();
                }}
                detailOf={(i) => {
                  const b = displayBalance(i, ctrl.bal[i.id] ?? 0);
                  return `${i.isAsset ? 'أصل ثابت · ' : ''}رصيد ${nf(b.qty)} ${b.unit}`;
                }}
              />,
            ),
            cell(
              <div className="flex items-center justify-center">
                <span style={{ fontSize: 12 }}>
                  {it === null ? '' : it.isAsset ? 'أصل ثابت' : 'مخزني'}
                </span>
              </div>,
            ),
            cell(
              <ImdEntryBalanceCell
                text={shown === null ? '' : `${nf(shown.qty)} ${shown.unit}`}
              />,
            ),
            cell(
              <ImdUnitPicker
                units={units.map((u) => u.name)}
                value={r.unit}
                onChanged={(v) => {
                  const q = _tryParseDouble(r.qty.text) ?? 0;
                  if (it !== null && q > 0 && r.unit.length > 0 && v.length > 0 && v !== r.unit) {
                    imdSetText(
                      r.qty,
                      _num(
                        convertQty(
                          q,
                          ctrl.catalog.factorOf(it, r.unit),
                          ctrl.catalog.factorOf(it, v),
                        ),
                      ),
                    );
                  }
                  r.unit = v;
                  ctrl.markDirty();
                  ctrl.notify();
                }}
              />,
            ),
            cell(
              <ImdFld
                controller={r.qty}
                number
                onChanged={() => {
                  ctrl.notify();
                }}
              />,
            ),
            cell(<ImdFld controller={r.notes} hint="حالة التلف" />),
            cell(
              <ImdIconButton
                icon="x"
                tooltip="حذف السطر"
                kind={ImdBtnKind.danger}
                onPressed={() => {
                  const idx = ctrl.rows.indexOf(r);
                  if (idx >= 0) ctrl.rows.splice(idx, 1);
                  r.dispose();
                  if (ctrl.rows.length === 0) ctrl.rows.push(new DestructionRow());
                  ctrl.markDirty();
                  ctrl.notify();
                }}
              />,
            ),
          ];
        })}
      />
    );
  };

  const renderCommitteeCard = (): ReactNode => (
    <ImdICard title="لجنة الإتلاف (بترتيب التوقيع)" icon="users">
      <div className="flex flex-col items-stretch">
        {ctrl.committee.map((m) => (
          <div key={m.key} style={{ paddingBottom: 8 }}>
            <ImdGrid columns={4} minItemWidth={150} gap={8}>
              <ImdLabeled label="الصفة">
                <ImdFld controller={m.role} suggestions={DestructionChoices.roles} />
              </ImdLabeled>
              <ImdLabeled label="الرتبة">
                <ImdFld controller={m.rank} />
              </ImdLabeled>
              <ImdLabeled label="الاسم">
                <ImdFld
                  controller={m.name}
                  onChanged={() => {
                    ctrl.notify();
                  }}
                />
              </ImdLabeled>
              <div className="flex items-end justify-start">
                <ImdIconButton
                  icon="trash"
                  tooltip="حذف العضو"
                  kind={ImdBtnKind.danger}
                  onPressed={() => {
                    const idx = ctrl.committee.indexOf(m);
                    if (idx >= 0) ctrl.committee.splice(idx, 1);
                    m.dispose();
                    ctrl.markDirty();
                    ctrl.notify();
                  }}
                />
              </div>
            </ImdGrid>
          </div>
        ))}
        <div className="flex justify-start">
          <ImdButtonOutline
            label="إضافة عضو"
            icon="plus"
            small
            onPressed={() => {
              ctrl.committee.push(new DestructionMemberRow(new CommitteeMember({ role: 'عضو' })));
              ctrl.markDirty();
              ctrl.notify();
            }}
          />
        </div>
      </div>
    </ImdICard>
  );

  const renderFormBody = (): ReactNode => {
    const collected = ctrl.collect();
    const problems = DestructionRules.problems({
      warehouse: ctrl.wh,
      date: ctrl.date,
      reason: ctrl.reason.text,
      lines: collected.lines.map(
        (l) =>
          new DestructionLine({
            itemId: l.itemId,
            itemName: l.itemName,
            baseQty: l.baseQty,
          }),
      ),
      committee: ctrl.committee.map((m) => m.value),
      approve: true,
      today: new Date(),
    });
    const short: string[] = [];
    for (const l of collected.lines) {
      if (l.baseQty > (ctrl.bal[l.itemId] ?? 0) + 1e-9) {
        short.push(l.itemName);
      }
    }
    const validationItems: ImdCheck[] = [
      ...problems.map((p) => new ImdCheck('err', 'لا يُعتمد بعد', p)),
      ...short.map(
        (n) => new ImdCheck('err', 'الرصيد لا يكفي', `كمية «${n}» أكبر من رصيده في ${ctrl.wh}`),
      ),
    ];
    if (problems.length === 0 && short.length === 0) {
      const namedMembers = ctrl.committee.filter((m) => m.name.text.trim().length > 0).length;
      validationItems.push(
        new ImdCheck(
          'ok',
          'جاهز للاعتماد',
          `${nf(collected.lines.length)} صنفًا · لجنة من ${nf(namedMembers)} أعضاء`,
        ),
      );
    }

    return (
      <>
        <ImdICard title="بيانات المحضر" icon="file">
          <ImdGrid columns={4} minItemWidth={190} gap={10}>
            <ImdLabeled label="المستودع *">
              <ImdSelect<string>
                value={ctrl.wh}
                items={[
                  ['', '— اختر المستودع —'],
                  ...ctrl.warehouses.map((w): readonly [string, string] => [w.name, w.name]),
                ]}
                onChanged={(v) => {
                  ctrl.wh = v ?? '';
                  ctrl.notify();
                  void ctrl.loadBalances();
                }}
              />
            </ImdLabeled>
            <ImdLabeled label="تاريخ المحضر">
              <ImdDateField
                value={ctrl.date}
                onChanged={(v) => {
                  ctrl.date = v;
                  ctrl.notify();
                }}
              />
            </ImdLabeled>
            <ImdLabeled label="رقم المحضر">
              <ImdReadonlyField text={ctrl.ref} />
            </ImdLabeled>
            <ImdLabeled label="رقم الأمر / البرقية">
              <ImdFld controller={ctrl.order} />
            </ImdLabeled>
            <ImdLabeled label="سبب الإتلاف *">
              <ImdFld
                controller={ctrl.reason}
                suggestions={DestructionChoices.reasons}
                onChanged={() => {
                  ctrl.notify();
                }}
              />
            </ImdLabeled>
            <ImdLabeled label="طريقة الإتلاف">
              <ImdFld controller={ctrl.method} suggestions={DestructionChoices.methods} />
            </ImdLabeled>
            <ImdLabeled label="مكان الإتلاف">
              <ImdFld controller={ctrl.place} />
            </ImdLabeled>
            <ImdLabeled label="ملاحظات">
              <ImdFld controller={ctrl.notes} />
            </ImdLabeled>
          </ImdGrid>
        </ImdICard>
        <ImdICard title="الأصناف التالفة (مخزنية أو أصول ثابتة)" icon="package">
          <div className="flex flex-col items-stretch">
            {renderTable()}
            <div style={{ height: 8 }} />
            <div className="flex justify-start">
              <ImdButtonOutline
                label="+ سطر جديد"
                small
                onPressed={() => {
                  ctrl.rows.push(new DestructionRow());
                  ctrl.markDirty();
                  ctrl.notify();
                }}
              />
            </div>
          </div>
        </ImdICard>
        {renderCommitteeCard()}
        <ImdValidationBox title="فحص قبل الاعتماد" items={validationItems} />
      </>
    );
  };

  const renderLogView = (colors: ImdColors): ReactNode => {
    const rows = ctrl.log;
    if (rows === null) return <ImdLd text="جارٍ تحميل المحاضر…" />;
    return (
      <ImdTable
        pageSize={50}
        columns={[
          new ImdCol('رقم المحضر'),
          new ImdCol('التاريخ'),
          new ImdCol('المستودع'),
          new ImdCol('السبب', { flex: 2 }),
          new ImdCol('الحالة'),
          new ImdCol(''),
        ]}
        rows={rows.map((d) => [
          <span key="ref" style={{ fontWeight: 700 }}>
            {d.refNo}
          </span>,
          <span key="date">{arDay(d.date)}</span>,
          <span key="wh">{d.warehouse}</span>,
          <span key="reason">{d.reason.length === 0 ? '—' : d.reason}</span>,
          <ImdChip
            key="status"
            label={DestructionStatus.label(d.status)}
            tone={
              d.status === DestructionStatus.completed
                ? ImdTone.ok
                : d.status === DestructionStatus.cancelled
                  ? ImdTone.off
                  : ImdTone.pend
            }
            colors={colors}
          />,
          <div key="actions" className="flex flex-wrap items-center gap-1.5">
            <ImdIconButton
              icon={d.status === DestructionStatus.draft ? 'edit' : 'printer'}
              tooltip={d.status === DestructionStatus.draft ? 'فتح المسودة' : 'طباعة المحضر'}
              onPressed={() => {
                void ctrl.open(d);
              }}
            />
            {d.status !== DestructionStatus.cancelled && perm.canDelete('destruction') && (
              <ImdIconButton
                icon="x"
                tooltip="إلغاء المحضر"
                kind={ImdBtnKind.danger}
                onPressed={() => {
                  void ctrl.cancel(d);
                }}
              />
            )}
          </div>,
        ])}
        empty="لا محاضر إتلاف بعد"
        onRowTap={null}
      />
    );
  };

  const head = (
    <ImdPageTitle
      title="الإتلاف"
      icon="trash"
      subtitle="محاضر إتلاف رسمية للأصناف المخزنية والأصول الثابتة التالفة — تُخصم من الرصيد عند الاعتماد"
      actions={[
        <ImdSegmented<string>
          key="seg"
          value={ctrl.tab}
          onChanged={(v) => {
            ctrl.tab = v;
            ctrl.notify();
            if (v === 'log') void ctrl.loadLog();
          }}
          tabs={[
            new ImdTab('form', 'محضر جديد', { icon: 'file' }),
            new ImdTab('log', 'سجل المحاضر', { icon: 'list' }),
          ]}
        />,
      ]}
    />
  );

  if (ctrl.tab === 'log') {
    return (
      <ImdPage>
        {head}
        {renderLogView(c)}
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

  return (
    <ImdStickyPage
      sticky={
        <ImdStickyActions
          caption={ctrl.editId === null ? 'محضر جديد' : `تعديل مسودة ${ctrl.ref}`}
        >
          <ImdButtonOutline
            label="محضر جديد"
            icon="plus"
            small
            onPressed={
              ctrl.busy
                ? null
                : () => {
                    void ctrl.form();
                  }
            }
          />
          {perm.has('destruction', PermAction.print) && (
            <ImdButtonOutline
              label="طباعة"
              icon="printer"
              small
              onPressed={
                ctrl.busy
                  ? null
                  : () => {
                      void ctrl.printCurrent();
                    }
              }
            />
          )}
          {perm.has('destruction', PermAction.create) && (
            <ImdButtonOutline
              label="حفظ مسودة"
              icon="save"
              small
              busy={ctrl.busy}
              onPressed={() => {
                void ctrl.save({ approve: false });
              }}
            />
          )}
          {perm.has('destruction', PermAction.approve) && (
            <ImdButton
              label="اعتماد وإتلاف"
              icon="check"
              busy={ctrl.busy}
              onPressed={() => {
                void ctrl.save({ approve: true });
              }}
            />
          )}
        </ImdStickyActions>
      }
    >
      {head}
      {renderFormBody()}
    </ImdStickyPage>
  );
}
