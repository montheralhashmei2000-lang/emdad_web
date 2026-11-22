import { Ids } from '../../core/ids';
import {
  DocumentContext,
  DocumentType,
  EditCheck,
} from '../../domain/document_edit';
import {
  AppDatabase,
  IssuesCompanion,
  ReceiptsCompanion,
  ReturnsCompanion,
  TransfersCompanion,
  type Issue,
  type MovementRowFields,
  type Receipt,
  type Return,
  type Transfer,
} from '../db/app_database';
import { Value, Variable, type TableInfo } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { MovementsRepo } from './movements_repo';
import { RepoGuard } from './repo_guard';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function round3(v: number): number {
  const r = dartRound(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type AnyMovementRow = Receipt | Issue | Transfer | Return;

/// سجل المستندات المحفوظة: استلام، صرف، تحويل، مرتجعات — مجمّعة برقم السند.
/// يدعم العرض والتعديل والإلغاء وفق قواعد documents-center.js:
/// التعديل يطبّق **فرق الكميات فقط**، والإلغاء يعكس أثر السند كاملًا.
export enum DocKind {
  receipt = 'receipt',
  issue = 'issue',
  transfer = 'transfer',
  returnDoc = 'returnDoc',
}

export const DocKindValues: readonly DocKind[] = [
  DocKind.receipt,
  DocKind.issue,
  DocKind.transfer,
  DocKind.returnDoc,
];

export function docKindLabel(kind: DocKind): string {
  switch (kind) {
    case DocKind.receipt:
      return 'سند استلام';
    case DocKind.issue:
      return 'سند صرف';
    case DocKind.transfer:
      return 'تحويل مخزني';
    case DocKind.returnDoc:
      return 'مرتجع';
  }
}

export function docKindPageId(kind: DocKind): string {
  switch (kind) {
    case DocKind.receipt:
      return 'receive';
    case DocKind.issue:
      return 'issue';
    case DocKind.transfer:
      return 'transfer';
    case DocKind.returnDoc:
      return 'returns';
  }
}

export function docKindDocType(kind: DocKind): DocumentType {
  switch (kind) {
    case DocKind.receipt:
      return DocumentType.receipt;
    case DocKind.issue:
      return DocumentType.issue;
    case DocKind.transfer:
      return DocumentType.transfer;
    case DocKind.returnDoc:
      return DocumentType.returnDoc;
  }
}

export class DocumentLineRow {
  readonly id: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly factor: number;
  qty: number;
  baseQty: number;
  itemCode: string;
  notes: string;
  beneficiaryUnitId: string;
  beneficiaryUnitName: string;
  cylinderAction: string;

  /// تاريخ صلاحية الدفعة (سطر الوارد وحده). كان التعديل يُعيد إنشاء السطور بلا
  /// هذا الحقل فتضيع تنبيهات قرب الانتهاء بصمت (M-8).
  expiryDate: string;

  constructor({
    id,
    itemId,
    itemName,
    unitName,
    factor,
    qty,
    baseQty,
    itemCode = '',
    notes = '',
    beneficiaryUnitId = '',
    beneficiaryUnitName = '',
    cylinderAction = '',
    expiryDate = '',
  }: {
    readonly id: string;
    readonly itemId: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly factor: number;
    readonly qty: number;
    readonly baseQty: number;
    readonly itemCode?: string;
    readonly notes?: string;
    readonly beneficiaryUnitId?: string;
    readonly beneficiaryUnitName?: string;
    readonly cylinderAction?: string;
    readonly expiryDate?: string;
  }) {
    this.id = id;
    this.itemId = itemId;
    this.itemName = itemName;
    this.unitName = unitName;
    this.factor = factor;
    this.qty = qty;
    this.baseQty = baseQty;
    this.itemCode = itemCode;
    this.notes = notes;
    this.beneficiaryUnitId = beneficiaryUnitId;
    this.beneficiaryUnitName = beneficiaryUnitName;
    this.cylinderAction = cylinderAction;
    this.expiryDate = expiryDate;
  }
}

/// سطر واحد في سجل تعديلات السند (`editLog`).
export class DocumentEditEntry {
  readonly at: string;
  readonly by: string;
  readonly summary: string;

  constructor({
    at,
    by,
    summary,
  }: {
    readonly at: string;
    readonly by: string;
    readonly summary: string;
  }) {
    this.at = at;
    this.by = by;
    this.summary = summary;
  }
}

export class DocumentSummary {
  readonly kind: DocKind;
  readonly refNo: string;
  readonly date: string;
  readonly warehouse: string;
  readonly destWarehouse: string;
  readonly status: string;

  /// الجهة: المورد أو المستلم أو المستودع المستلم أو جهة المرتجع.
  readonly party: string;
  readonly linesCount: number;
  readonly returnType: string;
  readonly condition: string;
  readonly createdBy: string;
  readonly editCount: number;
  readonly notes: string;
  readonly editedBy: string;
  readonly cancelReason: string;
  readonly cancelledBy: string;
  readonly prevStatus: string;
  readonly editLog: readonly DocumentEditEntry[];
  readonly totalBaseQty: number;

  constructor({
    kind,
    refNo,
    date,
    warehouse,
    status,
    party,
    linesCount,
    destWarehouse = '',
    returnType = 'FROM_UNIT',
    condition = 'صالحة',
    createdBy = '',
    editCount = 0,
    notes = '',
    editedBy = '',
    cancelReason = '',
    cancelledBy = '',
    prevStatus = '',
    editLog = [],
    totalBaseQty = 0,
  }: {
    readonly kind: DocKind;
    readonly refNo: string;
    readonly date: string;
    readonly warehouse: string;
    readonly status: string;
    readonly party: string;
    readonly linesCount: number;
    readonly destWarehouse?: string;
    readonly returnType?: string;
    readonly condition?: string;
    readonly createdBy?: string;
    readonly editCount?: number;
    readonly notes?: string;
    readonly editedBy?: string;
    readonly cancelReason?: string;
    readonly cancelledBy?: string;
    readonly prevStatus?: string;
    readonly editLog?: readonly DocumentEditEntry[];
    readonly totalBaseQty?: number;
  }) {
    this.kind = kind;
    this.refNo = refNo;
    this.date = date;
    this.warehouse = warehouse;
    this.destWarehouse = destWarehouse;
    this.status = status;
    this.party = party;
    this.linesCount = linesCount;
    this.returnType = returnType;
    this.condition = condition;
    this.createdBy = createdBy;
    this.editCount = editCount;
    this.notes = notes;
    this.editedBy = editedBy;
    this.cancelReason = cancelReason;
    this.cancelledBy = cancelledBy;
    this.prevStatus = prevStatus;
    this.editLog = editLog;
    this.totalBaseQty = totalBaseQty;
  }

  get context(): DocumentContext {
    return new DocumentContext({
      type: docKindDocType(this.kind),
      status: this.status,
      returnType: this.returnType,
      condition: this.condition,
    });
  }

  /// التحويل لا يُعدَّل بعد استلامه، والملغى لا يُعدَّل مطلقًا.
  get editable(): boolean {
    return this.status !== 'CANCELLED' && this.status !== 'REJECTED' && this.context.editable;
  }

  get live(): boolean {
    return this.status !== 'CANCELLED' && this.status !== 'REJECTED' && this.status !== 'DRAFT';
  }
}

export class DocumentsRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  /// كل المستندات مجمّعة برقم السند، الأحدث أولًا.
  async list({
    kinds = null,
    from = null,
    to = null,
    query = '',
    scope = null,
  }: {
    readonly kinds?: Iterable<DocKind> | null;
    readonly from?: string | null;
    readonly to?: string | null;
    readonly query?: string;
    readonly scope?: readonly string[] | null;
  } = {}): Promise<DocumentSummary[]> {
    const wanted = new Set<DocKind>(kinds ?? DocKindValues);
    const out: DocumentSummary[] = [];

    if (wanted.has(DocKind.receipt)) {
      out.push(
        ...this._group(await this._heads(this.db.receipts, from, to), DocKind.receipt, {
          party: (r) => r.supplier,
        }),
      );
    }
    if (wanted.has(DocKind.issue)) {
      out.push(
        ...this._group(await this._heads(this.db.issues, from, to), DocKind.issue, {
          party: (r) => r.recipientDisplay,
        }),
      );
    }
    if (wanted.has(DocKind.transfer)) {
      out.push(
        ...this._group(await this._heads(this.db.transfers, from, to), DocKind.transfer, {
          party: (r) => r.destWarehouse,
          destWarehouse: (r) => r.destWarehouse,
        }),
      );
    }
    if (wanted.has(DocKind.returnDoc)) {
      out.push(
        ...this._group(await this._heads(this.db.returns, from, to), DocKind.returnDoc, {
          party: (r) => r.party,
          returnType: (r) => r.type,
          condition: (r) => r.condition,
        }),
      );
    }

    const q = query.trim().toLowerCase();
    const filtered = out.filter((d) => {
      if (from != null && from.length > 0 && compareCodeUnits(d.date, from) < 0) return false;
      if (to != null && to.length > 0 && compareCodeUnits(d.date, to) > 0) return false;
      if (
        scope != null &&
        !scope.includes(d.warehouse) &&
        !(d.destWarehouse.length > 0 && scope.includes(d.destWarehouse))
      ) {
        return false;
      }
      if (q.length === 0) return true;
      return (
        d.refNo.toLowerCase().includes(q) ||
        d.party.toLowerCase().includes(q) ||
        d.warehouse.toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      const byDate = compareCodeUnits(b.date, a.date);
      return byDate !== 0 ? byDate : compareCodeUnits(b.refNo, a.refNo);
    });
    return filtered;
  }

  /// رأس كل سند (سطره الأول) مع عدد سطوره ومجموع كمياته — **مجمَّعًا في SQL**
  /// (M-23). كان السجل يقرأ كل سطور الحركات الأربع إلى الذاكرة ويجمّعها في
  /// Dart عند كل تحميل وكل تغيير؛ والآن صفٌّ واحد لكل سند، ونطاق التاريخ يُرشَّح
  /// في القاعدة.
  ///
  /// وعدد التعديلات هو **الأكبر** بين السطور لا عددُ السطر الأول: الدمج يجري
  /// سطرًا سطرًا، فقد تحمل السطور أعدادًا مختلفة بعد تعديلين متزامنين — و
  /// [saveEdit] يقارن بالأكبر.
  private async _heads<D extends MovementRowFields>(
    table: TableInfo<D>,
    from: string | null,
    to: string | null,
  ): Promise<[D, number, number, number][]> {
    const name = table.actualTableName;
    const where: string[] = [];
    const variables: Variable<string>[] = [];
    if (from != null && from.length > 0) {
      where.push('date >= ?');
      variables.push(Variable.withString(from));
    }
    if (to != null && to.length > 0) {
      where.push('date <= ?');
      variables.push(Variable.withString(to));
    }
    const rows = await this.db
      .customSelect(
        `SELECT t.*, g.imd_n, g.imd_total, g.imd_edits FROM "${name}" t JOIN (` +
          'SELECT ref_no, MIN(rowid) AS r0, COUNT(*) AS imd_n, COALESCE(SUM(base_qty), 0) AS imd_total, ' +
          'MAX(edit_count) AS imd_edits ' +
          `FROM "${name}" ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} GROUP BY ref_no` +
          ') g ON t.rowid = g.r0',
        {
          variables,
          readsFrom: [table],
        },
      )
      .get();
    return rows.map((r) => [
      table.map(r.data),
      Number(r.read<number>('imd_n')),
      Number(r.read<number>('imd_total')),
      Number(r.read<number>('imd_edits')),
    ]);
  }

  private _group<D extends MovementRowFields>(
    heads: readonly [D, number, number, number][],
    kind: DocKind,
    {
      party,
      destWarehouse,
      returnType,
      condition,
    }: {
      readonly party: (row: D) => string;
      readonly destWarehouse?: (row: D) => string;
      readonly returnType?: (row: D) => string;
      readonly condition?: (row: D) => string;
    },
  ): DocumentSummary[] {
    return heads.map(([first, linesCount, totalBaseQty, editCount]) => {
      return new DocumentSummary({
        kind,
        refNo: first.refNo,
        date: first.date,
        warehouse: first.warehouse,
        destWarehouse: destWarehouse ? destWarehouse(first) : '',
        status: first.status,
        party: party(first),
        linesCount,
        returnType: returnType ? returnType(first) : 'FROM_UNIT',
        condition: condition ? condition(first) : 'صالحة',
        createdBy: first.createdBy,
        editCount,
        notes: first.notes,
        editedBy: first.editedBy,
        cancelReason: first.cancelReason,
        cancelledBy: first.cancelledBy,
        prevStatus: first.prevStatus,
        editLog: DocumentsRepo.decodeEditLog(first.editLog),
        totalBaseQty,
      });
    });
  }

  /// قراءة `editLog` المخزَّن كـ JSON — يتجاهل أي سطر تالف بدل أن يُسقِط الشاشة.
  static decodeEditLog(raw: string): DocumentEditEntry[] {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: DocumentEditEntry[] = [];
      for (const e of parsed) {
        if (e !== null && typeof e === 'object' && !Array.isArray(e)) {
          const obj = e as Record<string, unknown>;
          out.push(
            new DocumentEditEntry({
              at: `${obj['at'] ?? ''}`,
              by: `${obj['by'] ?? ''}`,
              summary: `${obj['summary'] ?? obj['reason'] ?? ''}`,
            }),
          );
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  async lines(kind: DocKind, refNo: string): Promise<DocumentLineRow[]> {
    const rows = await this._rowsOf(kind, refNo);
    return rows.map((r) => {
      const issueRow = kind === DocKind.issue ? (r as Issue) : null;
      const receiptRow = kind === DocKind.receipt ? (r as Receipt) : null;
      return new DocumentLineRow({
        id: r.id,
        itemId: r.itemId,
        itemName: r.itemName,
        unitName: r.unitName,
        factor: Number(r.factor),
        qty: Number(r.qty),
        baseQty: Number(r.baseQty),
        itemCode: r.itemCode,
        notes: r.notes,
        beneficiaryUnitId: issueRow ? issueRow.beneficiaryUnitId : '',
        beneficiaryUnitName: issueRow ? issueRow.beneficiaryUnitName : '',
        cylinderAction: r.cylinderAction,
        expiryDate: receiptRow ? receiptRow.expiryDate : '',
      });
    });
  }

  /// صفوف السند الخام — تُستخدم في نافذة العرض والطباعة لقراءة حقول الرأس الخاصة بكل نوع.
  rawLines(kind: DocKind, refNo: string): Promise<AnyMovementRow[]> {
    return this._rowsOf(kind, refNo);
  }

  private _rowsOf(kind: DocKind, refNo: string): Promise<AnyMovementRow[]> {
    switch (kind) {
      case DocKind.receipt:
        return this.db
          .select(this.db.receipts)
          .where((t) => t.refNo.equals(refNo))
          .get();
      case DocKind.issue:
        return this.db
          .select(this.db.issues)
          .where((t) => t.refNo.equals(refNo))
          .get();
      case DocKind.transfer:
        return this.db
          .select(this.db.transfers)
          .where((t) => t.refNo.equals(refNo))
          .get();
      case DocKind.returnDoc:
        return this.db
          .select(this.db.returns)
          .where((t) => t.refNo.equals(refNo))
          .get();
    }
  }

  /// الحالات التي لا أثر لها على الرصيد — كما في `MovementsRepo._balanceRows`.
  private static readonly _inactive: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);

  /// أثر سطور سندٍ على أرصدة المستودعات: `المستودع|الصنف` ← الكمية بوحدة الأساس.
  ///
  /// **مرآةٌ حرفيّة لـ`MovementsRepo._balanceRows`** — الحالات غير الفاعلة،
  /// واستثناء الأسطوانات، والتحويل يُنقص المصدر ما لم يُرفض أو يُلغَ ويزيد الهدف
  /// إذا استُلم، والمرتجع التالف بلا أثر. كان الفحص بالصنف وحده على رصيد كل
  /// مستودعات النطاق مجموعًا، والتحويل بلا فحص إطلاقًا (H-4).
  static stockEffect({
    kind,
    status,
    warehouse,
    destWarehouse = '',
    returnType = 'FROM_UNIT',
    condition = 'صالحة',
    lines,
  }: {
    readonly kind: DocKind;
    readonly status: string;
    readonly warehouse: string;
    readonly destWarehouse?: string;
    readonly returnType?: string;
    readonly condition?: string;
    readonly lines: Iterable<{
      readonly itemId: string;
      readonly baseQty: number;
      readonly cylinderAction: string;
    }>;
  }): Record<string, number> {
    const out: Record<string, number> = {};
    const add = (wh: string, item: string, q: number): void => {
      if (wh.length === 0 || item.length === 0 || q === 0) return;
      const k = `${wh}|${item}`;
      out[k] = DocumentsRepo._r3((out[k] ?? 0) + q);
    };

    for (const l of lines) {
      switch (kind) {
        case DocKind.receipt:
          if (!DocumentsRepo._inactive.has(status) && l.cylinderAction !== 'REFILL') {
            add(warehouse, l.itemId, l.baseQty);
          }
          break;
        case DocKind.issue:
          if (
            !DocumentsRepo._inactive.has(status) &&
            l.cylinderAction !== 'EXCHANGE' &&
            l.cylinderAction !== 'SEND_REFILL'
          ) {
            add(warehouse, l.itemId, -l.baseQty);
          }
          break;
        case DocKind.transfer:
          if (status !== 'REJECTED' && status !== 'CANCELLED') {
            add(warehouse, l.itemId, -l.baseQty);
          }
          if (status === 'RECEIVED') {
            add(destWarehouse, l.itemId, l.baseQty);
          }
          break;
        case DocKind.returnDoc:
          if (DocumentsRepo._inactive.has(status)) continue;
          if (returnType === 'TO_SUPPLIER') {
            add(warehouse, l.itemId, -l.baseQty);
          } else if (condition !== 'تالفة') {
            add(warehouse, l.itemId, l.baseQty);
          }
          break;
      }
    }
    return out;
  }

  private static _r3(v: number): number {
    return round3(v);
  }

  private static _splitKey(k: string): readonly [string, string] {
    const idx = k.lastIndexOf('|');
    return idx < 0 ? [k, ''] : [k.slice(0, idx), k.slice(idx + 1)];
  }

  /// أثر صفوف السند المحفوظة كما هي في القاعدة.
  private static _effectOfRows(
    kind: DocKind,
    rows: readonly AnyMovementRow[],
  ): Record<string, number> {
    if (rows.length === 0) return {};
    const head = rows[0];
    return DocumentsRepo.stockEffect({
      kind,
      status: head.status,
      warehouse: head.warehouse,
      destWarehouse: kind === DocKind.transfer ? (head as Transfer).destWarehouse : '',
      returnType: kind === DocKind.returnDoc ? (head as Return).type : 'FROM_UNIT',
      condition: kind === DocKind.returnDoc ? (head as Return).condition : 'صالحة',
      lines: rows.map((r) => ({
        itemId: r.itemId,
        baseQty: Number(r.baseQty),
        cylinderAction: r.cylinderAction,
      })),
    });
  }

  /// يفحص انتقال الأرصدة من [before] إلى [after]: لا مستودعَ مجمَّدٌ بأمر جرد
  /// يُمسّ، ولا رصيد (مستودع × صنف) ينزل تحت الصفر. يُستدعى **داخل** معاملة
  /// الكتابة نفسها فلا تفصل بين الفحص والكتابة فجوةٌ يمرّ فيها سندٌ آخر.
  private async _checkTransition(
    before: Readonly<Record<string, number>>,
    after: Readonly<Record<string, number>>,
  ): Promise<EditCheck> {
    const moves = new MovementsRepo(this.db);
    const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
    const warehouses = new Set<string>();
    for (const k of keys) {
      const [wh] = DocumentsRepo._splitKey(k);
      warehouses.add(wh);
    }
    for (const wh of warehouses) {
      const frozen = await moves.frozenMessage(wh);
      if (frozen !== null) {
        return new EditCheck({ ok: false, warehouse: wh, error: frozen });
      }
    }
    const balances: Record<string, Record<string, number>> = {};
    for (const k of keys) {
      const delta = DocumentsRepo._r3((after[k] ?? 0) - (before[k] ?? 0));
      if (delta >= 0) continue;
      const [wh, itemId] = DocumentsRepo._splitKey(k);
      let whBal = balances[wh];
      if (!whBal) {
        whBal = await moves.balances({ warehouse: wh });
        balances[wh] = whBal;
      }
      const have = whBal[itemId] ?? 0;
      if (have + delta < -1e-9) {
        return new EditCheck({
          ok: false,
          itemId,
          warehouse: wh,
          available: have,
          needed: -delta,
        });
      }
    }
    return new EditCheck({ ok: true });
  }

  /// حفظ التعديل الكامل: تُحذف سطور السند وتُكتب
  /// القائمة الجديدة بالكامل ببيانات رأس محدَّثة (التاريخ/المستودع/الجهة)، مع رفع
  /// عدّاد التعديلات وإضافة سطر في سجل التعديلات.
  ///
  /// الرصيد يُفحص بالفرق **لكل مستودع** (ومنه تغيير المستودع نفسه، والتحويل
  /// بمستودعيه)، ويُرفض المستودع المجمَّد بأمر جرد — والفحص والكتابة في معاملة
  /// واحدة على صفوف السند كما هي الآن لا كما عُرضت.
  async saveEdit({
    doc,
    rows,
    reason,
    date,
    warehouse,
    party,
    headNotes = '',
    actor = '',
  }: {
    readonly doc: DocumentSummary;
    readonly rows: readonly DocumentLineRow[];
    readonly reason: string;
    readonly date: string;
    readonly warehouse: string;
    readonly party: string;
    readonly headNotes?: string;
    readonly actor?: string;
  }): Promise<EditCheck> {
    const denied = RepoGuard.check('documents', { warehouses: [doc.warehouse] });
    if (denied !== null) return new EditCheck({ ok: false, error: denied });
    let summary = '';
    const stockDelta: Record<string, number> = {};
    const check = await this.db.transaction<EditCheck>(async () => {
      const old = await this._rowsOf(doc.kind, doc.refNo);
      if (old.length === 0) {
        return new EditCheck({ ok: false, error: '✖ السند غير موجود — حدّث القائمة' });
      }
      const head = old[0];
      const status = head.status;
      const ctx = new DocumentContext({ type: docKindDocType(doc.kind), status });
      if (status === 'CANCELLED' || status === 'REJECTED' || !ctx.editable) {
        return new EditCheck({
          ok: false,
          error: '✖ هذا السند لا يُعدَّل بحالته الحالية — حدّث القائمة',
        });
      }
      // قفلٌ متفائل: عُدِّل السند منذ فُتح (من مستخدمٍ آخر هنا، أو وصل تعديلٌ
      // بالمزامنة) ⇒ لا يُكتب فوقه. كان الأخير يكتب فوق الأول بصمت فيضيع تعديله.
      const current = old.reduce((m, r) => Math.max(m, r.editCount), 0);
      if (current !== doc.editCount) {
        return new EditCheck({
          ok: false,
          error:
            '✖ عُدِّل هذا السند منذ فتحه (على هذا الجهاز أو بالمزامنة) — حدّث القائمة وأعد التعديل',
        });
      }
      const after = DocumentsRepo.stockEffect({
        kind: doc.kind,
        status,
        warehouse,
        destWarehouse: doc.kind === DocKind.transfer ? party : '',
        returnType: doc.kind === DocKind.returnDoc ? (head as Return).type : 'FROM_UNIT',
        condition: doc.kind === DocKind.returnDoc ? (head as Return).condition : 'صالحة',
        lines: rows.map((r) => ({
          itemId: r.itemId,
          baseQty: DocumentsRepo._r3(r.qty * (r.factor <= 0 ? 1 : r.factor)),
          cylinderAction: r.cylinderAction,
        })),
      });
      const before = DocumentsRepo._effectOfRows(doc.kind, old);
      const verdict = await this._checkTransition(before, after);
      if (!verdict.ok) return verdict;
      const delta: Record<string, number> = {};
      const allKeys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
      for (const k of allKeys) {
        const diff = DocumentsRepo._r3((after[k] ?? 0) - (before[k] ?? 0));
        if (diff !== 0) delta[k] = diff;
      }

      const changes: string[] = [];
      if (date !== doc.date) changes.push(`التاريخ ${doc.date} ← ${date}`);
      if (warehouse !== doc.warehouse) changes.push(`المستودع ${doc.warehouse} ← ${warehouse}`);
      if (party !== doc.party) changes.push(`الجهة ${doc.party} ← ${party}`);
      if (rows.length !== old.length) changes.push(`الأصناف ${old.length} ← ${rows.length}`);
      if (Object.keys(delta).length > 0) {
        changes.push(`فروقات رصيد على ${Object.keys(delta).length} صنف`);
      }
      summary = `${changes.length === 0 ? 'تعديل بيانات' : changes.join('، ')} — السبب: ${reason}`;

      const logJson = JSON.stringify([
        ...DocumentsRepo._parseRawEditLog(head.editLog),
        { at: DocumentsRepo._stamp(), by: actor, summary },
      ]);
      const count = current + 1;

      {
        // السطور تُعدَّل **في مكانها بمعرّفاتها** (M-7): كانت تُحذف وتُنشأ بمعرّفاتٍ
        // جديدة، فتعديلان متزامنان على جهازين يُنتجان مجموعتين من السطور يجمعهما
        // الدمج — فتتضاعف الكميات. الآن السطر i يأخذ المعرّف i من سطور السند
        // (مرتّبةً)، والزائد معرّفًا حتميًّا من (السند، رقم التعديل، موضعه) يتطابق
        // على الجهازين — فيحسم الدمجُ كلَّ سطرٍ ولا يكرّره.
        const ids = old.map((l) => l.id).sort(compareCodeUnits);
        const lineId = (i: number, prefix: string): string =>
          i < ids.length ? ids[i] : Ids.natural(prefix, [doc.refNo, count, i]);
        for (let i = rows.length; i < ids.length; i++) {
          await this._deleteLine(doc.kind, ids[i]);
        }
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          const factor = r.factor <= 0 ? 1.0 : r.factor;
          const base = DocumentsRepo._r3(r.qty * factor);
          const notes = r.notes.length > 0 ? r.notes : headNotes;
          switch (doc.kind) {
            case DocKind.receipt: {
              const o = head as Receipt;
              await this.db.into(this.db.receipts).insertOnConflictUpdate(
                ReceiptsCompanion.insert({
                  id: lineId(i, 'rc'),
                  refNo: Value.of(doc.refNo),
                  date: Value.of(date),
                  warehouse: Value.of(warehouse),
                  itemId: Value.of(r.itemId),
                  itemCode: Value.of(r.itemCode),
                  itemName: Value.of(r.itemName),
                  unitName: Value.of(r.unitName),
                  factor: Value.of(factor),
                  qty: Value.of(r.qty),
                  baseQty: Value.of(base),
                  status: Value.of(o.status),
                  notes: Value.of(notes),
                  createdBy: Value.of(o.createdBy),
                  createdAt: Value.of(o.createdAt),
                  editCount: Value.of(count),
                  editLog: Value.of(logJson),
                  editedBy: Value.of(actor),
                  supplier: Value.of(party),
                  invoiceNo: Value.of(o.invoiceNo),
                  committee: Value.of(o.committee),
                  supervision: Value.of(o.supervision),
                  audit: Value.of(o.audit),
                  cylinderAction: Value.of(r.cylinderAction),
                  expiryDate: Value.of(r.expiryDate),
                }),
              );
              break;
            }
            case DocKind.issue: {
              const o = head as Issue;
              await this.db.into(this.db.issues).insertOnConflictUpdate(
                IssuesCompanion.insert({
                  id: lineId(i, 'is'),
                  refNo: Value.of(doc.refNo),
                  date: Value.of(date),
                  warehouse: Value.of(warehouse),
                  itemId: Value.of(r.itemId),
                  itemCode: Value.of(r.itemCode),
                  itemName: Value.of(r.itemName),
                  unitName: Value.of(r.unitName),
                  factor: Value.of(factor),
                  qty: Value.of(r.qty),
                  baseQty: Value.of(base),
                  status: Value.of(o.status),
                  notes: Value.of(notes),
                  createdBy: Value.of(o.createdBy),
                  createdAt: Value.of(o.createdAt),
                  editCount: Value.of(count),
                  editLog: Value.of(logJson),
                  editedBy: Value.of(actor),
                  targetType: Value.of(o.targetType),
                  recipientDisplay: Value.of(party),
                  unitId: Value.of(o.unitId),
                  facilityId: Value.of(o.facilityId),
                  beneficiaryUnitId: Value.of(r.beneficiaryUnitId),
                  beneficiaryUnitName: Value.of(r.beneficiaryUnitName),
                  soldierCount: Value.of(o.soldierCount),
                  officerCount: Value.of(o.officerCount),
                  durationDays: Value.of(o.durationDays),
                  approvedBy: Value.of(o.approvedBy),
                  cylinderAction: Value.of(r.cylinderAction),
                }),
              );
              break;
            }
            case DocKind.transfer: {
              const o = head as Transfer;
              await this.db.into(this.db.transfers).insertOnConflictUpdate(
                TransfersCompanion.insert({
                  id: lineId(i, 'tr'),
                  refNo: Value.of(doc.refNo),
                  date: Value.of(date),
                  warehouse: Value.of(warehouse),
                  itemId: Value.of(r.itemId),
                  itemCode: Value.of(r.itemCode),
                  itemName: Value.of(r.itemName),
                  unitName: Value.of(r.unitName),
                  factor: Value.of(factor),
                  qty: Value.of(r.qty),
                  baseQty: Value.of(base),
                  status: Value.of(o.status),
                  notes: Value.of(notes),
                  createdBy: Value.of(o.createdBy),
                  createdAt: Value.of(o.createdAt),
                  editCount: Value.of(count),
                  editLog: Value.of(logJson),
                  editedBy: Value.of(actor),
                  destWarehouse: Value.of(party),
                  campId: Value.of(o.campId),
                  campName: Value.of(o.campName),
                  strength: Value.of(o.strength),
                  durationDays: Value.of(o.durationDays),
                  cylinderAction: Value.of(r.cylinderAction),
                }),
              );
              break;
            }
            case DocKind.returnDoc: {
              const o = head as Return;
              await this.db.into(this.db.returns).insertOnConflictUpdate(
                ReturnsCompanion.insert({
                  id: lineId(i, 're'),
                  refNo: Value.of(doc.refNo),
                  date: Value.of(date),
                  warehouse: Value.of(warehouse),
                  itemId: Value.of(r.itemId),
                  itemCode: Value.of(r.itemCode),
                  itemName: Value.of(r.itemName),
                  unitName: Value.of(r.unitName),
                  factor: Value.of(factor),
                  qty: Value.of(r.qty),
                  baseQty: Value.of(base),
                  status: Value.of(o.status),
                  notes: Value.of(notes),
                  createdBy: Value.of(o.createdBy),
                  createdAt: Value.of(o.createdAt),
                  editCount: Value.of(count),
                  editLog: Value.of(logJson),
                  editedBy: Value.of(actor),
                  party: Value.of(party),
                  type: Value.of(o.type),
                  condition: Value.of(o.condition),
                  origRef: Value.of(o.origRef),
                  // التعديل يعيد إنشاء السطور: ما لم يُنقل هنا يضيع، ومنه ربط الوحدة (v11).
                  beneficiaryUnitId: Value.of(o.beneficiaryUnitId),
                  beneficiaryUnitName: Value.of(o.beneficiaryUnitName),
                  cylinderAction: Value.of(r.cylinderAction),
                }),
              );
              break;
            }
          }
        }
      }
      // الفرق مُسجَّلٌ بمفتاح «مستودع|صنف» لسجل التدقيق.
      Object.assign(stockDelta, delta);
      return verdict;
    });
    if (!check.ok) return check;

    await new AuditRepo(this.db).write(
      'DOCUMENT_EDITED',
      'document',
      `تعديل ${docKindLabel(doc.kind)} ${doc.refNo}`,
      {
        details: {
          refNo: doc.refNo,
          docType: doc.kind,
          warehouse,
          target: party,
          status: doc.status,
          itemCount: rows.length,
          reason,
          summary,
          stockDelta,
          risk: 'critical',
        },
      },
    );
    return check;
  }

  private static _parseRawEditLog(raw: string): unknown[] {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private static _stamp(): string {
    const d = new Date();
    const y = d.getFullYear().toString().padStart(4, '0');
    const mo = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    const h = d.getHours().toString().padStart(2, '0');
    const m = d.getMinutes().toString().padStart(2, '0');
    return `${y}-${mo}-${day} ${h}:${m}`;
  }

  private async _deleteLine(kind: DocKind, id: string): Promise<void> {
    switch (kind) {
      case DocKind.receipt:
        await this.db
          .delete(this.db.receipts)
          .where((t) => t.id.equals(id))
          .go();
        break;
      case DocKind.issue:
        await this.db
          .delete(this.db.issues)
          .where((t) => t.id.equals(id))
          .go();
        break;
      case DocKind.transfer:
        await this.db
          .delete(this.db.transfers)
          .where((t) => t.id.equals(id))
          .go();
        break;
      case DocKind.returnDoc:
        await this.db
          .delete(this.db.returns)
          .where((t) => t.id.equals(id))
          .go();
        break;
    }
  }

  /// إلغاء السند: يعكس أثره كاملًا لأن دفتر الأرصدة يتجاهل الحالة CANCELLED.
  ///
  /// الرصيد يُفحص لكل مستودع يمسّه الإلغاء — ومنه **مستودع الاستلام** حين يُلغى
  /// تحويلٌ مُستلَم (كان التحويل بلا فحص فيسحب الإلغاء رصيدًا صُرف هناك) —
  /// ويُرفض المستودع المجمَّد بأمر جرد، والفحص والكتابة في معاملة واحدة.
  async cancel({
    doc,
    reason,
    cancelledBy = '',
  }: {
    readonly doc: DocumentSummary;
    readonly reason: string;
    readonly cancelledBy?: string;
  }): Promise<EditCheck> {
    const denied = RepoGuard.check('documents', { warehouses: [doc.warehouse] });
    if (denied !== null) return new EditCheck({ ok: false, error: denied });
    let rowsCount = 0;
    let prev = '';
    let reversal: Record<string, number> = {};
    const check = await this.db.transaction<EditCheck>(async () => {
      const old = await this._rowsOf(doc.kind, doc.refNo);
      if (old.length === 0) {
        return new EditCheck({ ok: false, error: '✖ السند غير موجود — حدّث القائمة' });
      }
      prev = old[0].status;
      if (prev === 'CANCELLED') {
        return new EditCheck({ ok: false, error: '✖ السند ملغى سلفًا' });
      }
      const before = DocumentsRepo._effectOfRows(doc.kind, old);
      const verdict = await this._checkTransition(before, {});
      if (!verdict.ok) return verdict;
      rowsCount = old.length;
      reversal = {};
      for (const [k, v] of Object.entries(before)) {
        reversal[k] = DocumentsRepo._r3(-v);
      }
      const logJson = JSON.stringify([
        ...DocumentsRepo._parseRawEditLog(old[0].editLog),
        {
          at: DocumentsRepo._stamp(),
          by: cancelledBy,
          summary: `إلغاء المستند — السبب: ${reason}`,
        },
      ]);
      switch (doc.kind) {
        case DocKind.receipt:
          await this.db
            .update(this.db.receipts)
            .where((t) => t.refNo.equals(doc.refNo))
            .write(
              ReceiptsCompanion({
                status: Value.of('CANCELLED'),
                prevStatus: Value.of(prev),
                cancelReason: Value.of(reason),
                cancelledBy: Value.of(cancelledBy),
                editLog: Value.of(logJson),
              }),
            );
          break;
        case DocKind.issue:
          await this.db
            .update(this.db.issues)
            .where((t) => t.refNo.equals(doc.refNo))
            .write(
              IssuesCompanion({
                status: Value.of('CANCELLED'),
                prevStatus: Value.of(prev),
                cancelReason: Value.of(reason),
                cancelledBy: Value.of(cancelledBy),
                editLog: Value.of(logJson),
              }),
            );
          break;
        case DocKind.transfer:
          await this.db
            .update(this.db.transfers)
            .where((t) => t.refNo.equals(doc.refNo))
            .write(
              TransfersCompanion({
                status: Value.of('CANCELLED'),
                prevStatus: Value.of(prev),
                cancelReason: Value.of(reason),
                cancelledBy: Value.of(cancelledBy),
                editLog: Value.of(logJson),
              }),
            );
          break;
        case DocKind.returnDoc:
          await this.db
            .update(this.db.returns)
            .where((t) => t.refNo.equals(doc.refNo))
            .write(
              ReturnsCompanion({
                status: Value.of('CANCELLED'),
                prevStatus: Value.of(prev),
                cancelReason: Value.of(reason),
                cancelledBy: Value.of(cancelledBy),
                editLog: Value.of(logJson),
              }),
            );
          break;
      }
      return verdict;
    });
    if (!check.ok) return check;

    await new AuditRepo(this.db).write(
      'DOCUMENT_CANCELLED',
      'document',
      `إلغاء ${docKindLabel(doc.kind)} ${doc.refNo}`,
      {
        details: {
          refNo: doc.refNo,
          docType: doc.kind,
          warehouse: doc.warehouse,
          target: doc.party,
          status: prev,
          itemCount: rowsCount,
          reason,
          reversal,
          risk: 'critical',
        },
      },
    );
    return check;
  }
}
