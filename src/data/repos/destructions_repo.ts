import { Ids } from '../../core/ids';
import {
  CommitteeMember,
  DestructionLine,
  DestructionRules,
  DestructionStatus,
} from '../../domain/destruction';
import { MakerChecker } from '../../domain/maker_checker';
import {
  AdjustmentsCompanion,
  AppDatabase,
  DestructionsCompanion,
  type Adjustment,
  type Destruction,
} from '../db/app_database';
import { OrderingTerm, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { DocNumbering } from './doc_numbering';
import { DocLineInput, MovementsRepo } from './movements_repo';

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// منعٌ مقصود في محضر إتلاف (رصيدٌ لا يكفي، محضرٌ معتمد يُعدَّل…). رسالته للمستخدم.
export class DestructionBlocked extends Error {
  override readonly message: string;

  constructor(message: string) {
    super(message);
    this.name = 'DestructionBlocked';
    this.message = message;
    Object.setPrototypeOf(this, DestructionBlocked.prototype);
  }

  override toString(): string {
    return this.message;
  }
}

/// محضر إتلافٍ بأسطره.
export class DestructionDoc {
  constructor(
    readonly head: Destruction,
    readonly lines: Adjustment[],
  ) {}

  get committee(): CommitteeMember[] {
    return CommitteeMember.decode(this.head.committee);
  }
}

/// محاضر الإتلاف: رأسٌ في `destructions`، وأسطرٌ تسوياتٌ سالبة في `adjustments`
/// بحالة الرأس (انظر [Destructions]) — فالأرصدة ودفتر الحركة والمزامنة تأخذها
/// بمساراتها القائمة دون استثناء.
export class DestructionsRepo {
  readonly db: AppDatabase;
  private readonly _moves: MovementsRepo;
  private readonly _numbering: DocNumbering;

  constructor(db: AppDatabase) {
    this.db = db;
    this._moves = new MovementsRepo(db);
    this._numbering = new DocNumbering(db);
  }

  static readonly table = 'destructions';
  static readonly prefix = 'إت-';

  /// المرجع التالي (`إت-<رمز الجهاز>-000001`) دون حجزه.
  nextRef(): Promise<string> {
    return this._numbering.peek(DestructionsRepo.table, DestructionsRepo.prefix);
  }

  /// المحاضر الأحدث أولًا، ضمن نطاق المستودعات [scope] (`null` ⇒ الكل).
  async list({
    scope = null,
  }: {
    readonly scope?: readonly string[] | null;
  } = {}): Promise<Destruction[]> {
    const q = this.db
      .select(this.db.destructions)
      .orderBy([
        (t) => OrderingTerm.desc(t.date),
        (t) => OrderingTerm.desc(t.createdAt),
      ]);
    if (scope !== null) {
      q.where((t) => t.warehouse.isIn(scope));
    }
    return q.get();
  }

  async byId(id: string): Promise<DestructionDoc | null> {
    const head = await this.db
      .select(this.db.destructions)
      .where((t) => t.id.equals(id))
      .getSingleOrNull();
    if (head === null) return null;
    const lines = await this.db
      .select(this.db.adjustments)
      .where((t) => t.sessionId.equals(id))
      .get();
    lines.sort((a, b) => compareCodeUnits(a.id, b.id));
    return new DestructionDoc(head, lines);
  }

  /// معرّف سطر المحضر: ثابتٌ من المحضر وترتيب السطر، فإعادة الحفظ تكتب فوقه لا بجانبه.
  static lineId(destructionId: string, i: number): string {
    return Ids.natural('dst', [destructionId, i]);
  }

  /// يحفظ المحضر مسودةً أو معتمدًا ([approve]). المعتمد لا يُعدَّل (يُلغى ثم يُحرَّر غيره).
  ///
  /// الاعتماد يتحقق داخل المعاملة نفسها من تجميد المستودع بأمر جرد ومن كفاية
  /// رصيد كل صنف — فلا يمرّ بين الفحص والكتابة سندٌ آخر.
  async save({
    id = null,
    refNo,
    date,
    warehouse,
    lines,
    reason = '',
    method = '',
    place = '',
    orderRef = '',
    committee = [],
    notes = '',
    approve = false,
    actor = '',
    exempt = false,
  }: {
    readonly id?: string | null;
    readonly refNo: string;
    readonly date: string;
    readonly warehouse: string;
    readonly lines: readonly DocLineInput[];
    readonly reason?: string;
    readonly method?: string;
    readonly place?: string;
    readonly orderRef?: string;
    readonly committee?: readonly CommitteeMember[];
    readonly notes?: string;
    readonly approve?: boolean;
    readonly actor?: string;
    readonly exempt?: boolean;
  }): Promise<string> {
    const problems = DestructionRules.problems({
      warehouse,
      date,
      reason,
      lines: lines.map(
        (l) =>
          new DestructionLine({
            itemId: l.itemId,
            itemName: l.itemName,
            baseQty: l.baseQty,
          }),
      ),
      committee,
      approve,
      today: new Date(),
    });
    if (problems.length > 0) throw new DestructionBlocked(problems[0]);
    const docId = id ?? Ids.next('dst');
    const status = approve
      ? DestructionStatus.completed
      : DestructionStatus.draft;
    const ref =
      refNo.trim().length > 0 ? refNo.trim() : await this.nextRef();

    await this.db.transaction(async () => {
      const prev =
        id === null
          ? null
          : await this.db
              .select(this.db.destructions)
              .where((t) => t.id.equals(id))
              .getSingleOrNull();
      if (prev !== null && prev.status !== DestructionStatus.draft) {
        throw new DestructionBlocked(
          `المحضر ${prev.refNo} ${DestructionStatus.label(prev.status)} — لا يُعدَّل`,
        );
      }
      // فصل المهام: محرّر المحضر لا يعتمده — ولا يُحرَّر ويُعتمد بضغطةٍ واحدة
      // (المُنشئ حينها هو المعتمِد). [exempt] = مدير أو مالك.
      if (approve) {
        const self = MakerChecker.violation({
          createdBy: prev?.createdBy ?? actor,
          actor,
          exempt,
          doc: `محضر الإتلاف ${ref}`,
        });
        if (self !== null) throw new DestructionBlocked(self);
      }
      const clash = await this.db
        .select(this.db.destructions)
        .where((t) => t.refNo.equals(ref).and(t.id.equals(docId).not()))
        .get();
      if (clash.length > 0) {
        throw new DestructionBlocked(`رقم المحضر «${ref}» مستخدم`);
      }
      if (approve) {
        const frozen = await this._moves.frozenMessage(warehouse);
        if (frozen !== null) throw new DestructionBlocked(frozen);
        const need: Record<string, number> = {};
        for (const l of lines) {
          need[l.itemId] = (need[l.itemId] ?? 0) + l.baseQty;
        }
        // المسودة السابقة للمحضر نفسه لا تُحسب (حالتها DRAFT فلا تمسّ الرصيد أصلًا).
        const check = await this._moves.checkStock(warehouse, need);
        if (!check.ok) {
          const item = lines.find((l) => l.itemId === check.itemId)!;
          throw new DestructionBlocked(
            `رصيد «${item.itemName}» في ${warehouse} لا يكفي: المتاح ${DestructionsRepo._n(check.available)} والمطلوب إتلافه ${DestructionsRepo._n(check.requested)}`,
          );
        }
      }
      await this.db.into(this.db.destructions).insertOnConflictUpdate(
        DestructionsCompanion.insert({
          id: docId,
          refNo: Value.of(ref),
          date: Value.of(date),
          warehouse: Value.of(warehouse),
          reason: Value.of(reason.trim()),
          method: Value.of(method.trim()),
          place: Value.of(place.trim()),
          committee: Value.of(CommitteeMember.encode(committee)),
          orderRef: Value.of(orderRef.trim()),
          status: Value.of(status),
          notes: Value.of(notes.trim()),
          approvedBy: Value.of(approve ? actor : ''),
          createdBy: Value.of(prev?.createdBy ?? actor),
          createdAt: Value.of(prev?.createdAt ?? new Date()),
        }),
      );
      await this.db
        .delete(this.db.adjustments)
        .where((t) => t.sessionId.equals(docId))
        .go();
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        await this.db.into(this.db.adjustments).insert(
          AdjustmentsCompanion.insert({
            id: DestructionsRepo.lineId(docId, i),
            refNo: Value.of(ref),
            date: Value.of(date),
            warehouse: Value.of(warehouse),
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            factor: Value.of(l.factor),
            qty: Value.of(-l.qty),
            baseQty: Value.of(-l.baseQty),
            status: Value.of(status),
            notes: Value.of(l.notes),
            createdBy: Value.of(actor),
            sessionId: Value.of(docId),
            reason: Value.of(
              `إتلاف${reason.trim().length === 0 ? '' : ` — ${reason.trim()}`}`,
            ),
            approvedBy: Value.of(approve ? actor : ''),
          }),
        );
      }
      await this._numbering.claim(
        DestructionsRepo.table,
        DestructionsRepo.prefix,
        ref,
      );
    });
    await new AuditRepo(this.db).log({
      action: approve ? 'destruction.approve' : 'destruction.draft',
      entityType: 'destruction',
      summary: `${approve ? 'اعتماد' : 'حفظ مسودة'} محضر إتلاف ${ref} — ${warehouse} — ${lines.length} صنفًا`,
      details: { ref, warehouse, reason, lines: lines.length },
      risk: approve ? AuditRepo.riskHigh : AuditRepo.riskNormal,
      actorEmail: actor,
    });
    return docId;
  }

  /// إلغاء المحضر: المعتمد تعود كمياته إلى الرصيد، والمسودة تُغلق.
  async cancel(
    id: string,
    {
      reason,
      actor = '',
    }: {
      readonly reason: string;
      readonly actor?: string;
    },
  ): Promise<void> {
    if (reason.trim().length === 0) {
      throw new DestructionBlocked('اكتب سبب الإلغاء');
    }
    let head!: Destruction;
    await this.db.transaction(async () => {
      const h = await this.db
        .select(this.db.destructions)
        .where((t) => t.id.equals(id))
        .getSingleOrNull();
      if (h === null) throw new DestructionBlocked('المحضر غير موجود');
      if (h.status === DestructionStatus.cancelled) {
        throw new DestructionBlocked('المحضر ملغى سلفًا');
      }
      head = h;
      await this.db
        .update(this.db.destructions)
        .where((t) => t.id.equals(id))
        .write(
          DestructionsCompanion({
            status: Value.of(DestructionStatus.cancelled),
            cancelReason: Value.of(reason.trim()),
          }),
        );
      await this.db
        .update(this.db.adjustments)
        .where((t) => t.sessionId.equals(id))
        .write(
          AdjustmentsCompanion({
            status: Value.of(DestructionStatus.cancelled),
            prevStatus: Value.of(h.status),
            cancelReason: Value.of(reason.trim()),
            cancelledBy: Value.of(actor),
          }),
        );
    });
    await new AuditRepo(this.db).log({
      action: 'destruction.cancel',
      entityType: 'destruction',
      summary: `إلغاء محضر الإتلاف ${head.refNo} (${DestructionStatus.label(head.status)}) — ${reason}`,
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
  }

  /// معرّفات المحاضر المعتمدة — يميّز بها سجل الأصول ما أُتلف من تسويات الجرد.
  async completedIds(): Promise<Set<string>> {
    const rows = await this.db
      .select(this.db.destructions)
      .where((t) => t.status.equals(DestructionStatus.completed))
      .get();
    return new Set(rows.map((d) => d.id));
  }

  private static _n(v: number): string {
    return v === Math.round(v) ? Math.trunc(v).toString() : v.toFixed(3);
  }
}
