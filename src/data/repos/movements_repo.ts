import { Ids } from '../../core/ids';
import { nf } from '../../core/ui/imd_format';
import { MainWarehouse, WarehouseRef } from '../../domain/main_warehouse';
import { RulesEngine } from '../../domain/rules_engine';
import {
  MovementKind,
  MovementRecord,
  StockCheck,
  StockLedger,
} from '../../domain/stock_ledger';
import {
  AppDatabase,
  IssuesCompanion,
  ReceiptsCompanion,
  ReturnsCompanion,
  TransfersCompanion,
  type Issue,
  type Item,
  type Receipt,
  type Return,
  type Transfer,
  type User,
} from '../db/app_database';
import { OrderingTerm, sqlFalse, Value, Variable } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { DocNumbering } from './doc_numbering';
import { duplicateIssues, type IssueDuplicate } from './issue_duplicates';
import { RepoGuard } from './repo_guard';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function roundQty3(v: number): number {
  const r = dartRound(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// نتيجة عدّ الاستعمال لكل قيمة نصية في جدول الحركات (مورد/مستودع/جهة).
export interface MovementUsage {
  readonly count: number;
  readonly lastDate: string;
}

/// سطر إدخال في سند (قبل الحفظ).
export class DocLineInput {
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly factor: number;
  readonly qty: number;
  readonly notes: string;
  readonly beneficiaryUnitId: string;
  readonly beneficiaryUnitName: string;

  /// عملية الأصناف القابلة للتعبئة (فارغ لغيرها).
  readonly cylinderAction: string;

  /// تاريخ انتهاء صلاحية الدفعة (سند الوارد فقط)، فارغ إن لم يُحدَّد.
  readonly expiryDate: string;

  constructor({
    itemId,
    itemCode,
    itemName,
    unitName,
    factor,
    qty,
    notes = '',
    beneficiaryUnitId = '',
    beneficiaryUnitName = '',
    cylinderAction = '',
    expiryDate = '',
  }: {
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly factor: number;
    readonly qty: number;
    readonly notes?: string;
    readonly beneficiaryUnitId?: string;
    readonly beneficiaryUnitName?: string;
    readonly cylinderAction?: string;
    readonly expiryDate?: string;
  }) {
    this.itemId = itemId;
    this.itemCode = itemCode;
    this.itemName = itemName;
    this.unitName = unitName;
    this.factor = factor;
    this.qty = qty;
    this.notes = notes;
    this.beneficiaryUnitId = beneficiaryUnitId;
    this.beneficiaryUnitName = beneficiaryUnitName;
    this.cylinderAction = cylinderAction;
    this.expiryDate = expiryDate;
  }

  get baseQty(): number {
    return DocLineInput._round(this.qty * (this.factor <= 0 ? 1 : this.factor));
  }

  private static _round(v: number): number {
    return roundQty3(v);
  }
}

/// رصيد صنف في مستودع نزل تحت الصفر.
export class NegativeBalance {
  readonly warehouse: string;
  readonly itemId: string;
  readonly qty: number;

  constructor({
    warehouse,
    itemId,
    qty,
  }: {
    readonly warehouse: string;
    readonly itemId: string;
    readonly qty: number;
  }) {
    this.warehouse = warehouse;
    this.itemId = itemId;
    this.qty = qty;
  }

  /// مفتاح ثابت للمقارنة بين لقطتين.
  get key(): string {
    return `${this.warehouse}|${this.itemId}`;
  }
}

export class SaveResult {
  readonly ok: boolean;
  readonly refNo: string;
  readonly error: string;

  constructor({
    ok,
    refNo = '',
    error = '',
  }: {
    readonly ok: boolean;
    readonly refNo?: string;
    readonly error?: string;
  }) {
    this.ok = ok;
    this.refNo = refNo;
    this.error = error;
  }
}

class _StaleDocument extends Error {
  constructor() {
    super('StaleDocument');
    this.name = '_StaleDocument';
  }
}

/// حركة تحويلٍ رُفضت لسببٍ يُعرض للمستخدم كما هو.
export class TransferBlocked extends Error {
  readonly message: string;

  constructor(message: string) {
    super(message);
    this.name = 'TransferBlocked';
    this.message = message;
  }

  override toString(): string {
    return this.message;
  }
}

class _LinkAbort extends Error {
  readonly message: string;

  constructor(message: string) {
    super(message);
    this.name = '_LinkAbort';
    this.message = message;
  }
}

/// الحركات المخزنية: الاستلام والصرف والتحويل والمرتجعات + دفتر أرصدة المستودعات.
export class MovementsRepo {
  readonly db: AppDatabase;
  private _numberingInstance: DocNumbering | null = null;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  private get _numbering(): DocNumbering {
    if (this._numberingInstance === null) {
      this._numberingInstance = new DocNumbering(this.db);
    }
    return this._numberingInstance;
  }

  // ───────── قراءات خام للشاشات (كانت `db.select` مباشرة فيها) ─────────
  allReceipts(): Promise<Receipt[]> {
    return this.db.select(this.db.receipts).get();
  }

  allIssues(): Promise<Issue[]> {
    return this.db.select(this.db.issues).get();
  }

  allTransfers(): Promise<Transfer[]> {
    return this.db.select(this.db.transfers).get();
  }

  allReturns(): Promise<Return[]> {
    return this.db.select(this.db.returns).get();
  }

  // نوافذ محدودة للوحات الرقابة: ما ينتظر إجراءً (أي تاريخ) + ما بعد [since] (`YYYY-MM-DD`).
  // بدل قراءة الجداول كاملة (`all*`) فتنمو الذاكرة مع عمر النظام.
  // [createdSince]: يضمّ أيضًا ما أُنشئ بعده مهما كان تاريخ سنده (سندٌ بتاريخ قديم أُدخل اليوم).
  receiptsPendingOrSince(
    since: string,
    { createdSince = null }: { readonly createdSince?: Date | null } = {},
  ): Promise<Receipt[]> {
    return this.db
      .select(this.db.receipts)
      .where((t) =>
        t.status
          .equals('DRAFT')
          .or(t.date.isBiggerOrEqualValue(since))
          .or(createdSince == null ? sqlFalse() : t.createdAt.isBiggerOrEqualValue(createdSince)),
      )
      .get();
  }

  issuesPendingOrSince(
    since: string,
    { createdSince = null }: { readonly createdSince?: Date | null } = {},
  ): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) =>
        t.status
          .equals('ORDER')
          .or(t.date.isBiggerOrEqualValue(since))
          .or(createdSince == null ? sqlFalse() : t.createdAt.isBiggerOrEqualValue(createdSince)),
      )
      .get();
  }

  /// [alsoStatuses]: حالات تُقرأ بأي تاريخ إضافةً إلى `PENDING` (لوحة التحكم تعدّ `REJECTED` كلها).
  transfersPendingOrSince(
    since: string,
    {
      createdSince = null,
      alsoStatuses = [],
    }: {
      readonly createdSince?: Date | null;
      readonly alsoStatuses?: readonly string[];
    } = {},
  ): Promise<Transfer[]> {
    return this.db
      .select(this.db.transfers)
      .where((t) =>
        t.status
          .isIn(['PENDING', ...alsoStatuses])
          .or(t.date.isBiggerOrEqualValue(since))
          .or(createdSince == null ? sqlFalse() : t.createdAt.isBiggerOrEqualValue(createdSince)),
      )
      .get();
  }

  returnsSince(
    since: string,
    { createdSince = null }: { readonly createdSince?: Date | null } = {},
  ): Promise<Return[]> {
    return this.db
      .select(this.db.returns)
      .where((t) =>
        t.date
          .isBiggerOrEqualValue(since)
          .or(createdSince == null ? sqlFalse() : t.createdAt.isBiggerOrEqualValue(createdSince)),
      )
      .get();
  }

  /// عدّ استعمال قيمةٍ نصية (مورد/مستودع/جهة) في جدولٍ + آخر تاريخ — تجميعٌ في SQL
  /// بدل قراءة الجدول كاملًا إلى الذاكرة. [table] و[column] ثابتان من الكود لا من المستخدم.
  /// المفتاح مقصوصٌ كما في عدّ الشاشات القديم، والفارغ مُهمَل.
  async usageOf(
    table: string,
    column: string,
    { where = '' }: { readonly where?: string } = {},
  ): Promise<Record<string, MovementUsage>> {
    const tables = new Set(['receipts', 'issues', 'transfers', 'returns']);
    const columns = new Set(['supplier', 'warehouse', 'dest_warehouse', 'party']);
    if (!tables.has(table) || !columns.has(column)) return {};
    const rows = await this.db
      .customSelect(
        `SELECT TRIM(${column}) AS k, COUNT(*) AS c, MAX(date) AS d FROM "${table}" ` +
          `WHERE TRIM(${column}) <> ''${where.length === 0 ? '' : ` AND ${where}`} GROUP BY TRIM(${column})`,
      )
      .get();
    const out: Record<string, MovementUsage> = {};
    for (const r of rows) {
      out[r.read<string>('k')] = {
        count: Number(r.read<number>('c')),
        lastDate: r.readNullable<string>('d') ?? '',
      };
    }
    return out;
  }

  /// صرف وحدةٍ غير المسودات (مطابقةٌ بالمعرّف أو الاسم) — الفلترة في SQL.
  issuesOfUnit(unitId: string, unitName: string): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((r) =>
        r.status
          .equals('DRAFT')
          .not()
          .and(
            r.unitId
              .equals(unitId)
              .or(r.beneficiaryUnitId.equals(unitId))
              .or(r.beneficiaryUnitName.equals(unitName))
              .or(r.recipientDisplay.equals(unitName)),
          ),
      )
      .get();
  }

  /// عدد السندات (مراجع مميّزة) لا الأسطر — تجميعٌ في SQL.
  async distinctDocCount(table: string): Promise<number> {
    if (table !== 'receipts' && table !== 'issues') {
      throw new Error(`Unsupported table for distinctDocCount: ${table}`);
    }
    const r = await this.db
      .customSelect(`SELECT COUNT(DISTINCT ref_no) AS c FROM "${table}"`)
      .getSingle();
    return Number(r.read<number>('c'));
  }

  /// أحدث أسطر الوارد بتاريخ السند (للمطابقة مع طلبيات الإعاشة).
  recentReceipts({ limit = 400 }: { readonly limit?: number } = {}): Promise<Receipt[]> {
    return this.db
      .select(this.db.receipts)
      .orderBy([(t) => OrderingTerm.desc(t.date)])
      .limit(limit)
      .get();
  }

  approvableIssues(): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.status.isIn(MovementsRepo.approvableIssueStatuses))
      .get();
  }

  /// حذف أسطر مسودة صرف نهائيًا في معاملةٍ واحدة.
  deleteIssueRows(ids: Iterable<string>): Promise<void> {
    return this.db.transaction(async () => {
      for (const id of ids) {
        await this.db
          .delete(this.db.issues)
          .where((t) => t.id.equals(id))
          .go();
      }
    });
  }

  orderIssues(): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.status.equals('ORDER'))
      .get();
  }

  /// رفض أسطر أمر صرف معلَّق في معاملةٍ واحدة.
  rejectIssueRows(
    rows: Iterable<Issue>,
    { reason, by }: { readonly reason: string; readonly by: string },
  ): Promise<void> {
    return this.db.transaction(async () => {
      for (const d of rows) {
        await this.db
          .update(this.db.issues)
          .where((t) => t.id.equals(d.id))
          .write(
            IssuesCompanion({
              status: Value.of('REJECTED'),
              rejectReason: Value.of(reason.trim()),
              rejectedBy: Value.of(by),
            }),
          );
      }
    });
  }

  draftReceipts(): Promise<Receipt[]> {
    return this.db
      .select(this.db.receipts)
      .where((t) => t.status.equals('DRAFT'))
      .get();
  }

  pendingTransfers(): Promise<Transfer[]> {
    return this.db
      .select(this.db.transfers)
      .where((t) => t.status.equals('PENDING'))
      .get();
  }

  /// حذف أسطر مسودة وارد نهائيًا في معاملةٍ واحدة.
  deleteReceiptRows(ids: Iterable<string>): Promise<void> {
    return this.db.transaction(async () => {
      for (const id of ids) {
        await this.db
          .delete(this.db.receipts)
          .where((t) => t.id.equals(id))
          .go();
      }
    });
  }

  /// تأكيد استلام أسطر تحويل (تُحفظ ملاحظة كل سطرٍ كما هي).
  ///
  /// كله في معاملةٍ واحدة مع فحوصه (M-9): تجميد المستودع الهدف بأمر جرد كان يُفحص
  /// في الشاشة قبل التأكيد (فأمرُ جردٍ يُفتح بينهما لا يُرى)، والاستلام كان يكتب
  /// بالمعرّف وحده فيُستلم تحويلٌ أُلغي أو رُفض للتوّ. الآن لا يُستلم إلا المعلَّق،
  /// وأيُّ سطرٍ تغيّرت حالته يُبطل الاستلام كله.
  markTransfersReceived(rows: Iterable<Transfer>): Promise<void> {
    return this.db.transaction(async () => {
      const list = Array.from(rows);
      if (list.length === 0) return;
      const denied = RepoGuard.check('transfer', { warehouses: [list[0].destWarehouse] });
      if (denied !== null) throw new TransferBlocked(denied);
      const frozen = await this.frozenMessage(list[0].destWarehouse);
      if (frozen !== null) throw new TransferBlocked(frozen);
      for (const d of list) {
        const n = await this.db
          .update(this.db.transfers)
          .where((t) => t.id.equals(d.id).and(t.status.equals('PENDING')))
          .write(
            TransfersCompanion({
              status: Value.of('RECEIVED'),
              notes: Value.of(d.notes),
            }),
          );
        if (n !== 1) throw new TransferBlocked(MovementsRepo._transferChanged);
      }
    });
  }

  markTransfersRejected(rows: Iterable<Transfer>, reason: string): Promise<void> {
    return this.db.transaction(async () => {
      const list = Array.from(rows);
      if (list.length === 0) return;
      const denied = RepoGuard.check('transfer', { warehouses: [list[0].destWarehouse] });
      if (denied !== null) throw new TransferBlocked(denied);
      // الرفض يُعيد الكمية إلى المستودع **المصدر**: مستودعٌ مجمّدٌ بأمر جرد لا يتغيّر
      // رصيده أثناء العدّ (كان الرفض يمرّ فيُفسد الفرق بين الدفتري والفعلي).
      const frozen = await this.frozenMessage(list[0].warehouse);
      if (frozen !== null) throw new TransferBlocked(frozen);
      for (const d of list) {
        const n = await this.db
          .update(this.db.transfers)
          .where((t) => t.id.equals(d.id).and(t.status.equals('PENDING')))
          .write(
            TransfersCompanion({
              status: Value.of('REJECTED'),
              rejectReason: Value.of(reason.trim()),
            }),
          );
        if (n !== 1) throw new TransferBlocked(MovementsRepo._transferChanged);
      }
    });
  }

  private static readonly _transferChanged =
    '✖ تغيّرت حالة التحويل منذ عرضه (استُلم أو رُفض أو أُلغي) — حدّث القائمة';

  /// أسطر صرف وحدةٍ مكتملة (لحساب موعد الاستحقاق التالي).
  completedIssuesOfUnit(unitId: string): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.unitId.equals(unitId).and(t.status.equals('COMPLETED')))
      .get();
  }

  completedIssues(): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.status.equals('COMPLETED'))
      .get();
  }

  issueRowsByRef(refNo: string): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.refNo.equals(refNo))
      .get();
  }

  /// تعديل عدد القوة ومدة سندٍ كامل في معاملةٍ واحدة.
  updateIssueStrength(
    rows: Iterable<Issue>,
    {
      soldiers,
      officers,
      days,
    }: {
      readonly soldiers: number;
      readonly officers: number;
      readonly days: number;
    },
  ): Promise<void> {
    return this.db.transaction(async () => {
      for (const d of rows) {
        await this.db
          .update(this.db.issues)
          .where((t) => t.id.equals(d.id))
          .write(
            IssuesCompanion({
              soldierCount: Value.of(soldiers),
              officerCount: Value.of(officers),
              durationDays: Value.of(days <= 0 ? 1 : days),
            }),
          );
      }
    });
  }

  receiptsOfItem(itemId: string): Promise<Receipt[]> {
    return this.db
      .select(this.db.receipts)
      .where((t) => t.itemId.equals(itemId))
      .get();
  }

  issuesOfItem(itemId: string): Promise<Issue[]> {
    return this.db
      .select(this.db.issues)
      .where((t) => t.itemId.equals(itemId))
      .get();
  }

  // ───────── دفتر الأرصدة ─────────
  /// يبني دفتر الأرصدة من كل الحركات المحفوظة (نفس قواعد stock-ledger.js).
  async ledger(): Promise<StockLedger> {
    const receipts = await this.db.select(this.db.receipts).get();
    const issues = await this.db.select(this.db.issues).get();
    const transfers = await this.db.select(this.db.transfers).get();
    const returns = await this.db.select(this.db.returns).get();
    const opening = await this.db.select(this.db.openingBalances).get();
    const adjustments = await this.db.select(this.db.adjustments).get();

    const moves: MovementRecord[] = [
      ...adjustments.map(
        (a) =>
          new MovementRecord({
            kind: MovementKind.adjustment,
            warehouse: a.warehouse,
            itemId: a.itemId,
            baseQty: a.baseQty,
            status: a.status,
            date: a.date,
          }),
      ),
      ...opening.map(
        (o) =>
          new MovementRecord({
            kind: MovementKind.opening,
            warehouse: o.warehouse,
            itemId: o.itemId,
            baseQty: o.qty,
            date: o.date,
          }),
      ),
      ...receipts.map(
        (r) =>
          new MovementRecord({
            kind: MovementKind.receipt,
            warehouse: r.warehouse,
            itemId: r.itemId,
            baseQty: r.baseQty,
            status: r.status,
            date: r.date,
            cylinderAction: r.cylinderAction,
          }),
      ),
      ...issues.map(
        (i) =>
          new MovementRecord({
            kind: MovementKind.issue,
            warehouse: i.warehouse,
            itemId: i.itemId,
            baseQty: i.baseQty,
            status: i.status,
            date: i.date,
            cylinderAction: i.cylinderAction,
          }),
      ),
      ...transfers.map(
        (t) =>
          new MovementRecord({
            kind: MovementKind.transferOut,
            warehouse: t.warehouse,
            destWarehouse: t.destWarehouse,
            itemId: t.itemId,
            baseQty: t.baseQty,
            status: t.status,
            date: t.date,
          }),
      ),
      ...returns.map(
        (r) =>
          new MovementRecord({
            kind:
              r.type === 'TO_SUPPLIER'
                ? MovementKind.returnToSupplier
                : MovementKind.returnFromUnit,
            warehouse: r.warehouse,
            itemId: r.itemId,
            baseQty: r.baseQty,
            status: r.status,
            condition: r.condition,
            date: r.date,
          }),
      ),
    ];
    return new StockLedger(moves);
  }

  /// الأرصدة محسوبة داخل قاعدة البيانات بـ SUM/GROUP BY بدل تحميل كل الحركات
  /// إلى الذاكرة كما يفعل [ledger]. القواعد نفسها حرفيًا (انظر `StockLedger`)،
  /// ويثبت التطابق اختبار تكافؤ يقارن المخرجين على البيانات نفسها.
  ///
  /// الفرق يظهر مع كبر البيانات: فحص رصيد صنف واحد كان يقرأ كل سندات النظام.
  async balances({
    warehouse = null,
    scope = null,
  }: {
    readonly warehouse?: string | null;
    readonly scope?: readonly string[] | null;
  } = {}): Promise<Record<string, number>> {
    const rows = await this._balanceRows({ warehouse, scope });
    const out: Record<string, number> = {};
    for (const [, item, qty] of rows) {
      out[item] = MovementsRepo._roundQty((out[item] ?? 0) + qty);
    }
    return out;
  }

  /// أرصدة كل المستودعات دفعة واحدة: المستودع ← (الصنف ← الرصيد).
  async balancesByWarehouse({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<Record<string, Record<string, number>>> {
    const out: Record<string, Record<string, number>> = {};
    for (const [wh, item, qty] of await this._balanceRows({ scope })) {
      let byItem = out[wh];
      if (!byItem) {
        byItem = {};
        out[wh] = byItem;
      }
      byItem[item] = qty;
    }
    return out;
  }

  /// الشكلان معًا — الإجمالي لكل صنف والمفصَّل بالمستودع — من **تجميعٍ واحد**.
  ///
  /// شاشةٌ تحتاج الشكلين (التنبيهات: الحد الأدنى والتوقّع على الإجمالي،
  /// وانتهاء الصلاحية على المفصَّل) كانت تنادي [balances] و[balancesByWarehouse]
  /// كلًّا على حدة، فيُجمَع تاريخُ الحركات كلُّه ثلاث مرات لتحميلٍ واحد.
  async balanceViews({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<{
    readonly total: Record<string, number>;
    readonly byWarehouse: Record<string, Record<string, number>>;
  }> {
    const total: Record<string, number> = {};
    const byWarehouse: Record<string, Record<string, number>> = {};
    for (const [wh, item, qty] of await this._balanceRows({ scope })) {
      total[item] = MovementsRepo._roundQty((total[item] ?? 0) + qty);
      let byItem = byWarehouse[wh];
      if (!byItem) {
        byItem = {};
        byWarehouse[wh] = byItem;
      }
      byItem[item] = qty;
    }
    return { total, byWarehouse };
  }

  /// الأرصدة السالبة الآن (مستودع × صنف)، مرتَّبة بالأشدّ عجزًا أولًا. [scope] يحصرها
  /// بمستودعات المستخدم (`null` = الكل). السالب لا ينشأ من حفظ سند (فحص الرصيد يمنعه)
  /// بل من دمج جهازين صرف كلٌّ منهما الرصيد نفسه قبل أن يتزامنا.
  async negativeBalances({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<NegativeBalance[]> {
    const out: NegativeBalance[] = [];
    for (const [wh, item, qty] of await this._balanceRows({ scope })) {
      if (qty < 0 && wh.length > 0 && item.length > 0) {
        out.push(new NegativeBalance({ warehouse: wh, itemId: item, qty }));
      }
    }
    out.sort((a, b) => a.qty - b.qty);
    return out;
  }

  /// رصيد صنفٍ واحد — يُجمَع في القاعدة على ذلك الصنف وحده لا على كل الأصناف.
  async balanceOf(
    itemId: string,
    { warehouse = null }: { readonly warehouse?: string | null } = {},
  ): Promise<number> {
    let total = 0.0;
    for (const [, , qty] of await this._balanceRows({ warehouse, itemId })) {
      total += qty;
    }
    return MovementsRepo._roundQty(total);
  }

  /// فحص كفاية رصيد مستودع واحد — قواعد `StockLedger.check` نفسها، لكن على
  /// أرصدة [balances] المحسوبة في قاعدة البيانات بدل تحميل كل الحركات.
  async checkStock(
    warehouse: string,
    requiredBaseQty: Readonly<Record<string, number>>,
  ): Promise<StockCheck> {
    const bal = await this.balances({ warehouse });
    for (const [key, value] of Object.entries(requiredBaseQty)) {
      const have = bal[key] ?? 0;
      if (value > have + 1e-9) {
        return new StockCheck({
          ok: false,
          itemId: key,
          available: have,
          requested: value,
        });
      }
    }
    return new StockCheck({ ok: true });
  }

  /// (المستودع، الصنف، الرصيد) لكل تركيبة لها حركة.
  ///
  /// [warehouse] و[scope] و[itemId] تُدفَع إلى SQL لا تُصفّى في Dart: طلبُ رصيد
  /// صنفٍ واحد في مستودعٍ واحد كان يجمع تاريخَ الحركات كلَّه ثم يُهمل كلَّ شيءٍ
  /// إلا سطرًا. والتصفية على الاسم المستعار `wh` سليمة: هو العمودُ المناسب في كل
  /// فرعٍ من `UNION ALL` (في التحويل يكون `warehouse` للصادر و`dest_warehouse`
  /// للوارد)، فشرطٌ واحدٌ عليه يصحّ على الفروع كلها.
  private async _balanceRows({
    warehouse = null,
    scope = null,
    itemId = null,
  }: {
    readonly warehouse?: string | null;
    readonly scope?: readonly string[] | null;
    readonly itemId?: string | null;
  } = {}): Promise<[string, string, number][]> {
    const inactive = "('DRAFT','ORDER','CANCELLED','REJECTED')";
    const vars: Variable<string>[] = [];
    let extra = '';
    // المستودع المحدَّد يُقدَّم على النطاق — كما في [balances] حرفيًّا.
    if (warehouse != null && warehouse.length > 0) {
      extra += ' AND wh = ?';
      vars.push(Variable.withString(warehouse));
    } else if (scope != null) {
      if (scope.length === 0) return []; // نطاقٌ فارغ = لا شيء (فشلٌ مغلق)
      extra += ` AND wh IN (${scope.map(() => '?').join(', ')})`;
      for (const w of scope) {
        vars.push(Variable.withString(w));
      }
    }
    if (itemId != null && itemId.length > 0) {
      extra += ' AND item = ?';
      vars.push(Variable.withString(itemId));
    }
    const sql = `
      SELECT wh, item, ROUND(SUM(q), 3) AS total FROM (
        SELECT warehouse AS wh, item_id AS item, qty AS q FROM opening_balances
        UNION ALL
        -- توريد التعبئة لا يزيد عدد الأسطوانات (انظر \`MovementRecord.changesCount\`).
        SELECT warehouse, item_id, base_qty FROM receipts
          WHERE status NOT IN ${inactive} AND cylinder_action <> 'REFILL'
        UNION ALL
        -- الاستبدال والإرسال للتعبئة لا ينقصان العدد: الأسطوانة باقية ملك المستودع.
        SELECT warehouse, item_id, -base_qty FROM issues
          WHERE status NOT IN ${inactive} AND cylinder_action NOT IN ('EXCHANGE','SEND_REFILL')
        UNION ALL
        SELECT warehouse, item_id, base_qty FROM adjustments
          WHERE status NOT IN ${inactive}
        UNION ALL
        SELECT warehouse, item_id, base_qty FROM "returns"
          WHERE type <> 'TO_SUPPLIER' AND condition <> 'تالفة' AND status NOT IN ${inactive}
        UNION ALL
        SELECT warehouse, item_id, -base_qty FROM "returns"
          WHERE type = 'TO_SUPPLIER' AND status NOT IN ${inactive}
        UNION ALL
        SELECT warehouse, item_id, -base_qty FROM transfers
          WHERE status NOT IN ('REJECTED','CANCELLED')
        UNION ALL
        SELECT dest_warehouse, item_id, base_qty FROM transfers
          WHERE status = 'RECEIVED'
      )
      -- الحركة الصفرية تُتجاهل قبل الجمع، تمامًا كما يتجاهلها \`StockLedger.add\`،
      -- وإلا ظهر صنف لم تمسّه حركة حقيقية برصيد صفر.
      WHERE wh <> '' AND item <> '' AND q <> 0${extra}
      GROUP BY wh, item
    `;
    const rows = await this.db.customSelect(sql, { variables: vars }).get();
    return rows.map((r) => [
      r.read<string>('wh'),
      r.read<string>('item'),
      MovementsRepo._roundQty(Number(r.read<number>('total'))),
    ]);
  }

  private static _roundQty(v: number): number {
    return roundQty3(v);
  }

  /// رقم أمر الجرد المجمِّد المفتوح على المستودع، أو null إن لم يوجد.
  async frozenOrder(warehouse: string): Promise<string | null> {
    if (warehouse.length === 0) return null;
    const rows = await this.db
      .select(this.db.stocktakes)
      .where((t) =>
        t.warehouse
          .equals(warehouse)
          .and(t.freeze.equals(true))
          .and(t.status.isNotIn(['CLOSED', 'CANCELLED'])),
      )
      .get();
    return rows.length === 0 ? null : rows[0].orderNo;
  }

  /// رسالة منع الحركة على مستودع مجمّد — نص `wrapGuards` في stocktake-center.js، أو null إن لم يكن مجمّدًا.
  async frozenMessage(warehouse: string): Promise<string | null> {
    const no = await this.frozenOrder(warehouse);
    if (no == null) return null;
    return `✖ المستودع «${warehouse}» مجمّد بسبب أمر الجرد ${no} — لا يمكن تنفيذ الحركة حتى اعتماد الجرد أو إلغائه`;
  }

  // ───────── حفظ السندات ─────────
  /// `rcSave(draft)` — الحفظ كمسودة أو الاعتماد النهائي. عند إعادة حفظ مسودة محمّلة
  /// (`replaceDraft`) تُحذف سطور المسودة القديمة بنفس المرجع أولًا.
  async saveReceipt({
    warehouse,
    supplier,
    date,
    lines,
    refNo = '',
    invoiceNo = '',
    committee = '',
    supervision = '',
    audit = '',
    notes = '',
    draft = false,
    replaceDraft = false,
    createdBy = '',
    actor = null,
  }: {
    readonly warehouse: string;
    readonly supplier: string;
    readonly date: string;
    readonly lines: readonly DocLineInput[];
    readonly refNo?: string;
    readonly invoiceNo?: string;
    readonly committee?: string;
    readonly supervision?: string;
    readonly audit?: string;
    readonly notes?: string;
    readonly draft?: boolean;
    readonly replaceDraft?: boolean;
    readonly createdBy?: string;
    readonly actor?: User | null;
  }): Promise<SaveResult> {
    const denied = RepoGuard.check('receive', { warehouses: [warehouse] });
    if (denied !== null) return new SaveResult({ ok: false, error: denied });
    if (lines.length === 0) {
      return new SaveResult({ ok: false, error: '✖ القائمة فارغة — أضف صنفًا واحدًا على الأقل' });
    }
    if (warehouse.length === 0) {
      return new SaveResult({ ok: false, error: '✖ اختر المستودع (أو أضف واحدًا بزر ➕)' });
    }
    const frozen = await this.frozenMessage(warehouse);
    if (frozen !== null) return new SaveResult({ ok: false, error: frozen });
    const ref = refNo.length > 0 ? refNo : await this.nextRef('receipts', 'و-');
    await this.db.transaction(async () => {
      if (replaceDraft) {
        await this.db
          .delete(this.db.receipts)
          .where((t) => t.refNo.equals(ref).and(t.status.equals('DRAFT')))
          .go();
      }
      await this._numbering.claim('receipts', 'و-', ref);
      for (const l of lines) {
        await this.db.into(this.db.receipts).insert(
          ReceiptsCompanion.insert({
            id: MovementsRepo._newId('rc'),
            refNo: Value.of(ref),
            date: Value.of(date),
            warehouse: Value.of(warehouse),
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            factor: Value.of(l.factor),
            qty: Value.of(l.qty),
            baseQty: Value.of(l.baseQty),
            status: Value.of(draft ? 'DRAFT' : 'COMPLETED'),
            notes: Value.of(l.notes.length === 0 ? notes : l.notes),
            createdBy: Value.of(createdBy),
            supplier: Value.of(supplier),
            invoiceNo: Value.of(invoiceNo),
            committee: Value.of(committee),
            supervision: Value.of(supervision),
            audit: Value.of(audit),
            cylinderAction: Value.of(l.cylinderAction),
            expiryDate: Value.of(l.expiryDate),
          }),
        );
      }
    });
    await this._auditSave({
      action: draft ? 'RECEIPT_DRAFT_SAVED' : 'RECEIPT_COMPLETED',
      entityType: 'receipt',
      summary: draft ? 'حفظ مسودة سند وارد' : 'اعتماد سند وارد',
      refNo: ref,
      warehouse,
      target: supplier,
      status: draft ? 'DRAFT' : 'COMPLETED',
      lines,
      actorEmail: createdBy,
      actor,
    });
    return new SaveResult({ ok: true, refNo: ref });
  }

  /// `stockErrorFromMap` بعد تغليف stock-ledger.js: رسالة عدم كفاية رصيد المستودع.
  static stockError(
    item: Item | null,
    warehouse: string,
    have: number,
    need: number,
  ): string {
    return (
      `✖ رصيد «${item?.name ?? ''}» في مستودع «${warehouse}» لا يكفي ` +
      `(${MovementsRepo._nfPlain(have)} ${item?.baseUnit ?? ''} متاح، المطلوب ${MovementsRepo._nfPlain(need)})`
    );
  }

  private static _nfPlain(v: number): string {
    return nf(roundQty3(v));
  }

  /// `hasRefConflict(col, ref, excludeStatus)` — يوجد مستند بنفس المرجع بحالة غير المستثناة.
  async hasRefConflict(
    table: string,
    ref: string,
    excludeStatus: string,
  ): Promise<boolean> {
    const rows = await this.db
      .customSelect(`SELECT status FROM ${table} WHERE ref_no = ? LIMIT 20`, {
        variables: [Variable.withString(ref)],
      })
      .get();
    return rows.some(
      (r) => excludeStatus.length === 0 || r.data['status'] !== excludeStatus,
    );
  }

  /// كتابة حدث الحفظ في سجل التدقيق.
  private _auditSave({
    action,
    entityType,
    summary,
    refNo,
    warehouse,
    target,
    status,
    lines,
    risk = 'normal',
    actorEmail = '',
    actor = null,
    extra = {},
  }: {
    readonly action: string;
    readonly entityType: string;
    readonly summary: string;
    readonly refNo: string;
    readonly warehouse: string;
    readonly target: string;
    readonly status: string;
    readonly lines: readonly DocLineInput[];
    readonly risk?: string;
    readonly actorEmail?: string;
    readonly actor?: User | null;
    readonly extra?: Readonly<Record<string, unknown>>;
  }): Promise<void> {
    return new AuditRepo(this.db).write(action, entityType, summary, {
      actor,
      actorEmail,
      details: {
        refNo,
        warehouse,
        target,
        status,
        itemCount: lines.length,
        totalBaseQty: lines.reduce((a, l) => a + l.baseQty, 0),
        risk,
        ...extra,
      },
    });
  }

  /// سندات صرفٍ نافذة مطابقة (الجهة والمستودع والتاريخ والأصناف والكميات) — للتنبيه من التكرار.
  duplicateIssueRefs({
    warehouse,
    date,
    lines,
    facilityId = '',
    unitId = '',
    recipientDisplay = '',
    excludeRef = '',
  }: {
    readonly warehouse: string;
    readonly date: string;
    readonly lines: readonly DocLineInput[];
    readonly facilityId?: string;
    readonly unitId?: string;
    readonly recipientDisplay?: string;
    readonly excludeRef?: string;
  }): Promise<IssueDuplicate[]> {
    return duplicateIssues(this.db, {
      warehouse,
      date,
      baseTotals: MovementsRepo._sumByItem(lines),
      facilityId,
      unitId,
      recipientDisplay,
      excludeRef,
    });
  }

  async saveIssue({
    warehouse,
    recipientDisplay,
    date,
    lines,
    targetType = 0,
    unitId = '',
    facilityId = '',
    soldierCount = 0,
    durationDays = 1,
    refNo = '',
    notes = '',
    receiverName = '',
    status = 'COMPLETED',
    createdBy = '',
    actor = null,
    // صرف الوجبات وحده يمرّره، بعد توقيع الآمر على تجاوز القفل ([ruleBlock]).
    allowRuleLocks = false,
  }: {
    readonly warehouse: string;
    readonly recipientDisplay: string;
    readonly date: string;
    readonly lines: readonly DocLineInput[];
    readonly targetType?: number;
    readonly unitId?: string;
    readonly facilityId?: string;
    readonly soldierCount?: number;
    readonly durationDays?: number;
    readonly refNo?: string;
    readonly notes?: string;
    readonly receiverName?: string;
    readonly status?: string;
    readonly createdBy?: string;
    readonly actor?: User | null;
    readonly allowRuleLocks?: boolean;
  }): Promise<SaveResult> {
    const denied = RepoGuard.check('issue', { warehouses: [warehouse] });
    if (denied !== null) return new SaveResult({ ok: false, error: denied });
    if (lines.length === 0) {
      return new SaveResult({ ok: false, error: '✖ أضف صنفًا واحدًا على الأقل' });
    }
    if (warehouse.length === 0) {
      return new SaveResult({ ok: false, error: '✖ اختر المستودع' });
    }
    const frozenMsg = await this.frozenMessage(warehouse);
    if (frozenMsg !== null) return new SaveResult({ ok: false, error: frozenMsg });

    const ref = refNo.length > 0 ? refNo : await this.nextRef('issues', 'ص-');
    // فحص الرصيد داخل المعاملة نفسها: خارجها تفصله عن الإدخال فجوةٌ يمرّ فيها سندٌ آخر.
    const stockFailure = await this.db.transaction<SaveResult | null>(async () => {
      // التجميد داخل المعاملة أيضًا (كما في التحويل): أمرُ جردٍ يُفتح بين الفحص والحفظ لا يمرّ.
      const frozenNow = await this.frozenMessage(warehouse);
      if (frozenNow !== null) return new SaveResult({ ok: false, error: frozenNow });
      if (status === 'COMPLETED') {
        const check = await this.checkStock(warehouse, MovementsRepo._sumByItem(lines));
        if (!check.ok) {
          const item = await this.db
            .select(this.db.items)
            .where((t) => t.id.equals(check.itemId))
            .getSingleOrNull();
          return new SaveResult({
            ok: false,
            error: MovementsRepo.stockError(
              item,
              warehouse,
              check.available,
              check.requested,
            ),
          });
        }
        const blocked = await this.ruleBlock(warehouse, lines, {
          allowLocks: allowRuleLocks,
        });
        if (blocked !== null) return new SaveResult({ ok: false, error: blocked });
      }
      await this._numbering.claim('issues', 'ص-', ref);
      for (const l of lines) {
        await this.db.into(this.db.issues).insert(
          IssuesCompanion.insert({
            id: MovementsRepo._newId('is'),
            refNo: Value.of(ref),
            date: Value.of(date),
            warehouse: Value.of(warehouse),
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            factor: Value.of(l.factor),
            qty: Value.of(l.qty),
            baseQty: Value.of(l.baseQty),
            status: Value.of(status),
            notes: Value.of(l.notes.length === 0 ? notes : l.notes),
            createdBy: Value.of(createdBy),
            targetType: Value.of(targetType),
            recipientDisplay: Value.of(recipientDisplay),
            unitId: Value.of(unitId),
            facilityId: Value.of(facilityId),
            beneficiaryUnitId: Value.of(l.beneficiaryUnitId),
            beneficiaryUnitName: Value.of(l.beneficiaryUnitName),
            soldierCount: Value.of(soldierCount),
            durationDays: Value.of(durationDays),
            receiverName: Value.of(receiverName.trim()),
            cylinderAction: Value.of(l.cylinderAction),
          }),
        );
      }
      return null;
    });
    if (stockFailure !== null) return stockFailure;
    await this._auditSave({
      action:
        status === 'COMPLETED'
          ? 'ISSUE_COMPLETED'
          : status === 'ORDER'
            ? 'ISSUE_ORDER_CREATED'
            : 'ISSUE_DRAFT_SAVED',
      entityType: 'issue',
      summary:
        status === 'COMPLETED'
          ? 'اعتماد سند صرف وخصم الرصيد'
          : status === 'ORDER'
            ? 'إرسال أمر صرف للمستودع'
            : 'حفظ مسودة صرف',
      refNo: ref,
      warehouse,
      target: recipientDisplay,
      status,
      lines,
      actorEmail: createdBy,
      actor,
      risk: status === 'COMPLETED' || status === 'ORDER' ? 'sensitive' : 'normal',
    });
    return new SaveResult({ ok: true, refNo: ref });
  }

  async saveTransfer({
    fromWarehouse,
    toWarehouse,
    date,
    lines,
    campId = '',
    campName = '',
    strength = 0,
    durationDays = 1,
    refNo = '',
    notes = '',
    createdBy = '',
    actor = null,
    linked,
  }: {
    readonly fromWarehouse: string;
    readonly toWarehouse: string;
    readonly date: string;
    readonly lines: readonly DocLineInput[];
    readonly campId?: string;
    readonly campName?: string;
    readonly strength?: number;
    readonly durationDays?: number;
    readonly refNo?: string;
    readonly notes?: string;
    readonly createdBy?: string;
    readonly actor?: User | null;
    readonly linked?: (refNo: string) => Promise<string | null>;
  }): Promise<SaveResult> {
    // الوجهة قد تكون خارج النطاق (الإرسال إلى معسكرٍ آخر)؛ المصدر لا.
    const denied = RepoGuard.check('transfer', { warehouses: [fromWarehouse] });
    if (denied !== null) return new SaveResult({ ok: false, error: denied });
    if (lines.length === 0) {
      return new SaveResult({ ok: false, error: 'لا توجد أصناف في السند' });
    }
    if (fromWarehouse.length === 0 || toWarehouse.length === 0) {
      return new SaveResult({ ok: false, error: 'اختر المستودع المصدر والهدف' });
    }
    if (fromWarehouse === toWarehouse) {
      return new SaveResult({ ok: false, error: 'لا يمكن التحويل إلى نفس المستودع' });
    }

    // قيد تغذية المعسكرات: من المخزن الرئيسي وحده. يُفحص هنا لا في الشاشة —
    // إخفاء الخيار من القائمة تجميل، والمنع عند الحفظ هو الحماية.
    //
    // والوجهة تُعدّ معسكرًا بأمرين: وسمُ السند بمعسكر، **أو** مطابقة اسم
    // المستودع لاسم معسكر. الاكتفاء بالوسم يترك ثغرة: سندٌ يُحفظ بلا وسم
    // يمرّ من معسكر إلى معسكر بلا مانع.
    {
      const warehouses = await this.db.select(this.db.warehouses).get();
      const campNames = new Set<string>();
      for (const u of await this.db.select(this.db.beneficiaryUnits).get()) {
        if (u.isCamp || u.type === 'camp') {
          const trimmed = u.name.trim();
          if (trimmed.length > 0) campNames.add(trimmed);
        }
      }
      const refs = warehouses.map(
        (w) => new WarehouseRef({ id: w.id, name: w.name, isMain: w.isMain }),
      );
      const toCamp = campId.length > 0 || campNames.has(toWarehouse.trim());
      const fromCamp = campNames.has(fromWarehouse.trim());

      const error = MainWarehouse.validate({
        fromWarehouse,
        destWarehouse: toWarehouse,
        toCamp,
        fromCamp,
        warehouses: refs,
      });
      if (error !== null) return new SaveResult({ ok: false, error: `✖ ${error}` });
    }

    const frozen = await this.frozenOrder(fromWarehouse);
    if (frozen !== null) {
      return new SaveResult({
        ok: false,
        error: `المستودع مجمّد بأمر الجرد ${frozen} — لا تُقبل أي حركة حتى اعتماده`,
      });
    }
    const ref = refNo.length > 0 ? refNo : await this.nextRef('transfers', 'ح-');
    // فحص الرصيد داخل المعاملة نفسها (انظر saveIssue).
    let stockFailure: SaveResult | null;
    try {
      stockFailure = await this.db.transaction<SaveResult | null>(async () => {
        // التجميد داخل المعاملة أيضًا: أمرُ جردٍ يُفتح بين الفحص والحفظ لا يمرّ.
        const frozenNow = await this.frozenOrder(fromWarehouse);
        if (frozenNow !== null) {
          return new SaveResult({
            ok: false,
            error: `المستودع مجمّد بأمر الجرد ${frozenNow} — لا تُقبل أي حركة حتى اعتماده`,
          });
        }
        const check = await this.checkStock(fromWarehouse, MovementsRepo._sumByItem(lines));
        const blocked = await this.ruleBlock(fromWarehouse, lines);
        if (blocked !== null) return new SaveResult({ ok: false, error: blocked });
        if (!check.ok) {
          return new SaveResult({
            ok: false,
            error: `رصيد المستودع «${fromWarehouse}» لا يكفي (${MovementsRepo._fmt(check.available)} متاح)`,
          });
        }
        await this._numbering.claim('transfers', 'ح-', ref);
        for (const l of lines) {
          await this.db.into(this.db.transfers).insert(
            TransfersCompanion.insert({
              id: MovementsRepo._newId('tr'),
              refNo: Value.of(ref),
              date: Value.of(date),
              warehouse: Value.of(fromWarehouse),
              itemId: Value.of(l.itemId),
              itemCode: Value.of(l.itemCode),
              itemName: Value.of(l.itemName),
              unitName: Value.of(l.unitName),
              factor: Value.of(l.factor),
              qty: Value.of(l.qty),
              baseQty: Value.of(l.baseQty),
              status: Value.of('PENDING'),
              notes: Value.of(l.notes.length === 0 ? notes : l.notes),
              createdBy: Value.of(createdBy),
              destWarehouse: Value.of(toWarehouse),
              cylinderAction: Value.of(l.cylinderAction),
              campId: Value.of(campId),
              campName: Value.of(campName),
              strength: Value.of(strength),
              durationDays: Value.of(durationDays),
            }),
          );
        }
        // ما يُربط بالتحويل (طلبية الإعاشة) في المعاملة نفسها (M-10): كان الربط
        // خطوةً بعد الحفظ، فتعثّرُها أو انقطاعٌ بينهما يُبقي الطلبية «جاهزة»
        // والتحويلُ مُرسَل — فتُحوَّل مرةً ثانية. الآن ينجحان معًا أو لا يُحفظ شيء.
        if (linked !== undefined) {
          const error = await linked(ref);
          if (error !== null) throw new _LinkAbort(error);
        }
        return null;
      });
    } catch (e) {
      if (e instanceof _LinkAbort) {
        return new SaveResult({
          ok: false,
          error: `✖ لم يُرسل التحويل: تعذّر ربط الطلبية — ${e.message}`,
        });
      }
      throw e;
    }
    if (stockFailure !== null) return stockFailure;
    await this._auditSave({
      action: 'TRANSFER_SENT',
      entityType: 'transfer',
      summary: 'إرسال تحويل مخزني معلق',
      refNo: ref,
      warehouse: fromWarehouse,
      target: toWarehouse,
      status: 'PENDING',
      lines,
      actorEmail: createdBy,
      actor,
      risk: 'sensitive',
    });
    return new SaveResult({ ok: true, refNo: ref });
  }

  /// استلام تحويل معلّق في المستودع الهدف (يضيف الرصيد هناك).
  async receiveTransfer(
    refNo: string,
    { receivedBy = '' }: { readonly receivedBy?: string } = {},
  ): Promise<void> {
    const rows = await this.db.transaction(async () => {
      const found = await this.db
        .select(this.db.transfers)
        .where((t) => t.refNo.equals(refNo))
        .get();
      if (found.length === 0) return found;
      const frozen = await this.frozenMessage(found[0].destWarehouse);
      if (frozen !== null) throw new TransferBlocked(frozen);
      await this.db
        .update(this.db.transfers)
        .where((t) => t.refNo.equals(refNo).and(t.status.equals('PENDING')))
        .write(TransfersCompanion({ status: Value.of('RECEIVED') }));
      return found;
    });
    if (rows.length > 0) {
      await new AuditRepo(this.db).log({
        action: 'transfer.receive',
        entityType: 'تحويل مخزني',
        summary: `استلام التحويل ${refNo} في مستودع ${rows[0].destWarehouse}`,
        details: {
          refNo,
          from: rows[0].warehouse,
          to: rows[0].destWarehouse,
        },
        actorEmail: receivedBy,
      });
    }
  }

  async rejectTransfer(
    refNo: string,
    reason: string,
    { rejectedBy = '' }: { readonly rejectedBy?: string } = {},
  ): Promise<void> {
    const denied = RepoGuard.check('transfer');
    if (denied !== null) throw new TransferBlocked(denied);
    await this.db
      .update(this.db.transfers)
      .where((t) => t.refNo.equals(refNo).and(t.status.equals('PENDING')))
      .write(
        TransfersCompanion({
          status: Value.of('REJECTED'),
          rejectReason: Value.of(reason),
        }),
      );
    await new AuditRepo(this.db).log({
      action: 'transfer.reject',
      entityType: 'تحويل مخزني',
      summary: `رفض التحويل ${refNo} — ${reason}`,
      details: { refNo, reason },
      risk: AuditRepo.riskHigh,
      actorEmail: rejectedBy,
    });
  }

  /// التحويلات المعلّقة الواردة إلى مستودعات المستخدم (بانتظار الاستلام).
  async pendingIncoming({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<Transfer[]> {
    const rows = await this.db
      .select(this.db.transfers)
      .where((t) => t.status.equals('PENDING'))
      .get();
    const filtered =
      scope == null ? [...rows] : rows.filter((t) => scope.includes(t.destWarehouse));
    filtered.sort((a, b) => compareCodeUnits(b.date, a.date));
    return filtered;
  }

  /// أوامر الصرف التي تنتظر الاعتماد (لا أثر لها على الرصيد قبل اعتمادها).
  async issueOrders({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<Issue[]> {
    const rows = await this.db
      .select(this.db.issues)
      .where((t) => t.status.equals('ORDER'))
      .get();
    const filtered =
      scope == null ? [...rows] : rows.filter((i) => scope.includes(i.warehouse));
    filtered.sort((a, b) => compareCodeUnits(b.date, a.date));
    return filtered;
  }

  /// اعتماد أمر صرف بمرجعه: يتحول إلى سند منصرف بعد التأكد من كفاية رصيد المستودع.
  async approveIssueOrder(
    refNo: string,
    {
      approvedBy = '',
      actor = null,
    }: {
      readonly approvedBy?: string;
      readonly actor?: User | null;
    } = {},
  ): Promise<SaveResult> {
    const rows = await this.db
      .select(this.db.issues)
      .where((t) =>
        t.refNo.equals(refNo).and(t.status.isIn(MovementsRepo.approvableIssueStatuses)),
      )
      .get();
    if (rows.length === 0) {
      return new SaveResult({ ok: false, error: 'أمر الصرف غير موجود' });
    }
    return this.approveIssues(rows, {
      approvedBy,
      actor,
      action: 'ISSUE_DRAFT_APPROVED',
      summary: 'اعتماد أمر/مسودة صرف وخصم الرصيد',
    });
  }

  /// حالات الصرف التي تنتظر الاعتماد ولا أثر لها على الرصيد قبله.
  static readonly approvableIssueStatuses: readonly string[] = ['ORDER', 'DRAFT'];

  /// اعتماد سطور أمر صرف أو مسودة صرف (مجموعة سند واحد) وخصمها من الرصيد.
  ///
  /// الطريق الوحيد للاعتماد من الشاشات: يرفض المستودع المجمّد بأمر جرد، ويفحص
  /// كفاية رصيد **مستودع السند نفسه** (لا الرصيد الإجمالي لكل المستودعات)،
  /// ويعيد الفحص والتحديث داخل معاملة واحدة حتى لا يُعتمد سندان على الرصيد نفسه.
  /// السطور التي تغيّرت حالتها منذ عرضها (اعتُمدت أو رُفضت من جهاز آخر) لا تُمس.
  async approveIssues(
    rows: readonly Issue[],
    {
      approvedBy = '',
      actor = null,
      action = 'ISSUE_DRAFT_APPROVED',
      summary = 'اعتماد أمر/مسودة صرف وخصم الرصيد',
    }: {
      readonly approvedBy?: string;
      readonly actor?: User | null;
      readonly action?: string;
      readonly summary?: string;
    } = {},
  ): Promise<SaveResult> {
    if (rows.length === 0) {
      return new SaveResult({ ok: false, error: 'أمر الصرف غير موجود' });
    }
    const warehouse = rows[0].warehouse;
    const refNo = rows[0].refNo;
    if (rows.some((r) => r.warehouse !== warehouse)) {
      return new SaveResult({
        ok: false,
        error: '✖ سطور السند موزعة على أكثر من مستودع — راجع السند قبل اعتماده',
      });
    }
    const frozen = await this.frozenMessage(warehouse);
    if (frozen !== null) return new SaveResult({ ok: false, error: frozen });

    const required: Record<string, number> = {};
    for (const r of rows) {
      required[r.itemId] = MovementsRepo._round((required[r.itemId] ?? 0) + r.baseQty);
    }
    const by = approvedBy.length > 0 ? approvedBy : (actor?.email ?? '');
    let error: string | null = null;
    try {
      error = await this.db.transaction<string | null>(async () => {
        const check = await this.checkStock(warehouse, required);
        if (!check.ok) {
          const item = await this.db
            .select(this.db.items)
            .where((t) => t.id.equals(check.itemId))
            .getSingleOrNull();
          return MovementsRepo.stockError(item, warehouse, check.available, check.requested);
        }
        // قواعد الجهة (`block`/`lock`) كما في الصرف المباشر: أمرُ صرفٍ يُحفظ ثم يُعتمد
        // كان يتخطّاها، والاعتماد هو لحظة خروج الكمية.
        const blocked = await this.ruleBlock(
          warehouse,
          rows.map(
            (r) =>
              new DocLineInput({
                itemId: r.itemId,
                itemCode: r.itemCode,
                itemName: r.itemName,
                unitName: r.unitName,
                factor: r.factor,
                qty: r.qty,
              }),
          ),
        );
        if (blocked !== null) return blocked;
        const changed = await this.db
          .update(this.db.issues)
          .where((t) =>
            t.id
              .isIn(rows.map((r) => r.id))
              .and(t.status.isIn(MovementsRepo.approvableIssueStatuses)),
          )
          .write(
            IssuesCompanion({
              status: Value.of('COMPLETED'),
              approvedBy: Value.of(by),
            }),
          );
        // تغيّر السند منذ عرضه ⇒ لا اعتماد جزئي: الاستثناء يُرجع المعاملة كلها.
        if (changed !== rows.length) throw new _StaleDocument();
        return null;
      });
    } catch (e) {
      if (e instanceof _StaleDocument) {
        error = '✖ تغيّر السند منذ فتحه (اعتُمد أو رُفض) — حدّث القائمة وأعد المحاولة';
      } else {
        throw e;
      }
    }
    if (error !== null) return new SaveResult({ ok: false, error });

    await new AuditRepo(this.db).write(action, 'issue', summary, {
      actor,
      actorEmail: by,
      details: {
        refNo,
        warehouse,
        target: rows[0].recipientDisplay,
        status: 'COMPLETED',
        itemCount: rows.length,
        totalBaseQty: rows.reduce((a, b) => a + b.baseQty, 0),
        risk: 'sensitive',
      },
    });
    return new SaveResult({ ok: true, refNo });
  }

  /// اعتماد مسودة وارد (مجموعة سند واحد) وإضافة كمياتها إلى الرصيد.
  /// يرفض المستودع المجمّد بأمر جرد، كما يرفضه الحفظ المباشر.
  async approveReceiptDraft(
    rows: readonly Receipt[],
    { actor = null }: { readonly actor?: User | null } = {},
  ): Promise<SaveResult> {
    if (rows.length === 0) {
      return new SaveResult({ ok: false, error: 'المسودة غير موجودة' });
    }
    const warehouse = rows[0].warehouse;
    const frozen = await this.frozenMessage(warehouse);
    if (frozen !== null) return new SaveResult({ ok: false, error: frozen });
    await this.db.transaction(async () => {
      await this.db
        .update(this.db.receipts)
        .where((t) => t.id.isIn(rows.map((r) => r.id)).and(t.status.equals('DRAFT')))
        .write(ReceiptsCompanion({ status: Value.of('COMPLETED') }));
    });
    await new AuditRepo(this.db).write(
      'RECEIPT_DRAFT_APPROVED',
      'receipt',
      'اعتماد مسودة وارد وإضافة الرصيد',
      {
        actor,
        details: {
          refNo: rows[0].refNo,
          warehouse,
          target: rows[0].supplier,
          status: 'COMPLETED',
          itemCount: rows.length,
          totalBaseQty: rows.reduce((a, b) => a + b.baseQty, 0),
          risk: 'sensitive',
        },
      },
    );
    return new SaveResult({ ok: true, refNo: rows[0].refNo });
  }

  async cancelIssueOrder(
    refNo: string,
    reason: string,
    { cancelledBy = '' }: { readonly cancelledBy?: string } = {},
  ): Promise<void> {
    await this.db
      .update(this.db.issues)
      .where((t) => t.refNo.equals(refNo).and(t.status.equals('ORDER')))
      .write(
        IssuesCompanion({
          status: Value.of('CANCELLED'),
          notes: Value.of(`ملغى: ${reason}`),
        }),
      );
    await new AuditRepo(this.db).log({
      action: 'issue.cancelOrder',
      entityType: 'أمر صرف',
      summary: `إلغاء أمر الصرف ${refNo} — ${reason}`,
      details: { refNo, reason },
      risk: AuditRepo.riskHigh,
      actorEmail: cancelledBy,
    });
  }

  async saveReturn({
    warehouse,
    party,
    date,
    lines,
    type = 'FROM_UNIT', // FROM_UNIT | TO_SUPPLIER
    beneficiaryUnitId = '',
    beneficiaryUnitName = '',
    condition = 'صالحة',
    origRef = '',
    refNo = '',
    notes = '',
    createdBy = '',
    actor = null,
  }: {
    readonly warehouse: string;
    readonly party: string;
    readonly date: string;
    readonly lines: readonly DocLineInput[];
    readonly type?: string;
    readonly beneficiaryUnitId?: string;
    readonly beneficiaryUnitName?: string;
    readonly condition?: string;
    readonly origRef?: string;
    readonly refNo?: string;
    readonly notes?: string;
    readonly createdBy?: string;
    readonly actor?: User | null;
  }): Promise<SaveResult> {
    const denied = RepoGuard.check('returns', { warehouses: [warehouse] });
    if (denied !== null) return new SaveResult({ ok: false, error: denied });
    if (lines.length === 0) {
      return new SaveResult({ ok: false, error: '✖ أضف صنفًا واحدًا على الأقل' });
    }
    if (warehouse.length === 0) {
      return new SaveResult({ ok: false, error: '✖ اختر المستودع' });
    }
    const frozenMsg = await this.frozenMessage(warehouse);
    if (frozenMsg !== null) return new SaveResult({ ok: false, error: frozenMsg });

    const ref = refNo.length > 0 ? refNo : await this.nextRef('returns', 'رد-');
    // فحص الرصيد داخل المعاملة نفسها (انظر saveIssue).
    const stockFailure = await this.db.transaction<SaveResult | null>(async () => {
      if (type === 'TO_SUPPLIER') {
        const check = await this.checkStock(warehouse, MovementsRepo._sumByItem(lines));
        if (!check.ok) {
          const item = await this.db
            .select(this.db.items)
            .where((t) => t.id.equals(check.itemId))
            .getSingleOrNull();
          return new SaveResult({
            ok: false,
            error:
              `✖ الرصيد المتاح من «${item?.name ?? ''}» لا يكفي لإرجاعه للمورّد ` +
              `(${MovementsRepo._fmt(check.available)} ${item?.baseUnit ?? ''})`,
          });
        }
      }
      await this._numbering.claim('returns', 'رد-', ref);
      for (const l of lines) {
        await this.db.into(this.db.returns).insert(
          ReturnsCompanion.insert({
            id: MovementsRepo._newId('re'),
            refNo: Value.of(ref),
            date: Value.of(date),
            warehouse: Value.of(warehouse),
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            factor: Value.of(l.factor),
            qty: Value.of(l.qty),
            baseQty: Value.of(l.baseQty),
            notes: Value.of(l.notes.length === 0 ? notes : l.notes),
            createdBy: Value.of(createdBy),
            party: Value.of(party),
            type: Value.of(type),
            beneficiaryUnitId: Value.of(beneficiaryUnitId),
            beneficiaryUnitName: Value.of(
              beneficiaryUnitName.length === 0 ? party : beneficiaryUnitName,
            ),
            condition: Value.of(condition),
            origRef: Value.of(origRef),
            cylinderAction: Value.of(l.cylinderAction),
          }),
        );
      }
      return null;
    });
    if (stockFailure !== null) return stockFailure;
    const toSupplier = type === 'TO_SUPPLIER';
    const good = condition !== 'تالفة';
    await this._auditSave({
      action: toSupplier ? 'RETURN_TO_SUPPLIER' : 'RETURN_FROM_UNIT',
      entityType: 'return',
      summary: toSupplier
        ? 'تسجيل مرتجع إلى المورد وخصم الرصيد'
        : good
          ? 'تسجيل مرتجع من وحدة وإضافة الرصيد'
          : 'تسجيل مرتجع من وحدة كتالف',
      refNo: ref,
      warehouse,
      target: party,
      status: toSupplier ? 'TO_SUPPLIER' : good ? 'GOOD' : 'DAMAGED',
      lines,
      risk: toSupplier || !good ? 'sensitive' : 'normal',
      actorEmail: createdBy,
      actor,
      extra: toSupplier ? { origRef } : {},
    });
    return new SaveResult({ ok: true, refNo: ref });
  }

  /// رقم المرجع التالي لهذا الجهاز («و-K7QX-000001») دون حجزه — انظر [DocNumbering].
  nextRef(table: string, prefix: string): Promise<string> {
    return this._numbering.peek(table, prefix);
  }

  /// قواعد الجهة (الإعدادات ← القوانين) على حركةٍ تُخرج من [warehouse] — L-7.
  ///
  /// كان إجراء `block` يُحسب في «تشغيل تجريبي» ولا يُطبَّق في أي حفظ، فقاعدةٌ
  /// كتبها المدير لمنع الصرف تحت حدٍّ ما لا تمنع شيئًا. الآن تُقيَّم لكل سطر على
  /// الرصيد **بعد** الحركة: `stock(...)` بمعرّف الصنف أو رمزه أو اسمه، و`qty(...)`
  /// كمية السطر بوحدة الأساس. قاعدةٌ تُطلق `block` تمنع الحفظ برسالتها (`notify`).
  /// يعيد سبب المنع، أو `null`.
  ///
  /// و`lock(...)` (القفل الذي يلزمه توقيع الآمر) يمنع هنا كـ`block` ما لم يُمرَّر
  /// [allowLocks]: لا يمرّره إلا صرف الوجبات بعد توقيع الآمر الإلكتروني على
  /// التجاوز — فلا تفتح شاشةٌ بلا توقيعٍ ما أقفلته قاعدة.
  async ruleBlock(
    warehouse: string,
    lines: readonly DocLineInput[],
    { allowLocks = false }: { readonly allowLocks?: boolean } = {},
  ): Promise<string | null> {
    const check = await this.ruleCheck(warehouse, lines);
    if (check.blocked !== null) return check.blocked;
    if (!allowLocks && check.locks.length > 0) {
      return `✖ قفلت قاعدةٌ من قواعد الجهة الحفظ ويلزمه توقيع الآمر: ${check.locks.join(' • ')}`;
    }
    return null;
  }

  /// قواعد الجهة بدرجاتها الثلاث على حركةٍ تُخرج من [warehouse]: المنع المطلق
  /// (`block`) برسالته، والأقفال (`lock`) والتنبيهات (`warn`) بنصوصها.
  async ruleCheck(
    warehouse: string,
    lines: readonly DocLineInput[],
  ): Promise<{
    readonly blocked: string | null;
    readonly locks: string[];
    readonly warnings: string[];
  }> {
    const none = { blocked: null, locks: [] as string[], warnings: [] as string[] };
    const row = await this.db
      .select(this.db.appSettings)
      .where((t) => t.key.equals('rules'))
      .getSingleOrNull();
    if (row == null) return none;
    let text: string;
    try {
      const decoded: unknown = JSON.parse(row.value);
      text =
        decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)
          ? `${(decoded as Record<string, unknown>)['text'] ?? ''}`
          : '';
    } catch {
      return none;
    }
    const engine = new RulesEngine();
    const rules = engine.parse(text);
    if (rules.length === 0) return none;
    const balances = await this.balances({ warehouse });
    const out = MovementsRepo._sumByItem(lines);
    const allItems = await this.db.select(this.db.items).get();
    const items = new Map<string, Item>(allItems.map((i) => [i.id, i]));
    const stockMap: Record<string, number> = {};
    for (const [id, item] of items.entries()) {
      const after = MovementsRepo._roundQty((balances[id] ?? 0) - (out[id] ?? 0));
      stockMap[id] = after;
      if (item.code.length > 0) stockMap[item.code] = after;
      if (item.name.length > 0) stockMap[item.name] = after;
    }
    const locks: string[] = [];
    const warnings: string[] = [];
    for (const l of lines) {
      const res = engine.runRules(rules, {
        stockMap,
        qty: l.baseQty,
        warehouse,
      });
      const name = items.get(l.itemId)?.name ?? l.itemName;
      if (res.blocked) {
        const why =
          res.notifications.length === 0
            ? 'قاعدةٌ من قواعد الجهة'
            : res.notifications.join(' • ');
        return {
          blocked: `✖ منعت قاعدة الحفظ («${name}» في ${warehouse}): ${why}`,
          locks,
          warnings,
        };
      }
      for (const m of res.locks) {
        const entry = `${name}: ${m}`;
        if (!locks.includes(entry)) locks.push(entry);
      }
      for (const m of res.warnings) {
        const entry = `${name}: ${m}`;
        if (!warnings.includes(entry)) warnings.push(entry);
      }
    }
    return { blocked: null, locks, warnings };
  }

  private static _sumByItem(lines: readonly DocLineInput[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const l of lines) {
      if (l.itemId.length === 0) continue;
      out[l.itemId] = (out[l.itemId] ?? 0) + l.baseQty;
    }
    return out;
  }

  private static _round(v: number): number {
    return roundQty3(v);
  }

  private static _fmt(v: number): string {
    return v === dartRound(v) ? Math.trunc(v).toString() : v.toFixed(2);
  }

  private static _newId(prefix: string): string {
    return Ids.next(prefix);
  }
}
