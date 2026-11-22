import { Ids } from '../../core/ids';
import {
  AssetDraft,
  AssetLife,
  AssetRules,
  AssetStatus,
} from '../../domain/assets';
import {
  AppDatabase,
  AssetAssignmentsCompanion,
  AssetsCompanion,
  type Asset,
  type AssetAssignment,
} from '../db/app_database';
import { OrderingTerm, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';

export interface AssetBatchResult {
  readonly ok: boolean;
  readonly error: string;
  readonly saved: number;
}

export interface AssetOpResult {
  readonly ok: boolean;
  readonly error: string;
}

export interface AssetSummary {
  readonly total: number;
  readonly inService: number;
  readonly nearingEnd: number;
  readonly expired: number;
  readonly value: number;
}

/// الأصول الثابتة وعهدها.
///
/// مستودع مستقل لا إضافة إلى [CatalogRepo]: الأصول ليست أصنافًا تُصرف، ولها
/// دورة حياة خاصة (اقتناء، عهدة، صيانة، استهلاك). خلطها بالأصناف يجعل كل
/// استعلام كتالوج يحمل شرطًا لاستبعادها.
export class AssetsRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  // ───────────────────────── قراءة

  /// [scope] نطاق مستودعات المستخدم: `null` ⇒ كل المستودعات.
  ///
  /// الترشيح هنا لا في الشاشة: شاشةٌ تجلب كل شيء ثم تخفي بعضه تسرّب البيانات
  /// إلى أي تصدير أو طباعة تُبنى من المصدر نفسه.
  async assets(options?: {
    readonly query?: string;
    readonly type?: string;
    readonly status?: string;
    readonly scope?: readonly string[] | null;
  }): Promise<Asset[]> {
    const query = options?.query ?? '';
    const type = options?.type ?? '';
    const status = options?.status ?? '';
    const scope = options?.scope ?? null;

    const q = this.db.select(this.db.assets);
    if (type.length > 0) q.where((t) => t.assetType.equals(type));
    if (status.length > 0) q.where((t) => t.status.equals(status));
    if (scope !== null) {
      // مستودع فارغ يعني أصلًا غير مربوط بمستودع: يبقى ظاهرًا للجميع، وإخفاؤه
      // يجعله أصلًا لا يراه أحد فلا يُجرد أبدًا.
      q.where((t) => t.warehouse.isIn(scope).or(t.warehouse.equals('')));
    }
    q.orderBy([(t) => OrderingTerm.desc(t.createdAt)]);
    const rows = await q.get();

    const s = query.trim().toLowerCase();
    if (s.length === 0) return rows;
    return rows.filter(
      (a) =>
        a.name.toLowerCase().includes(s) ||
        a.serialNumber.toLowerCase().includes(s) ||
        a.beneficiaryUnitName.toLowerCase().includes(s) ||
        a.facilityName.toLowerCase().includes(s),
    );
  }

  async byId(id: string): Promise<Asset | null> {
    return this.db
      .select(this.db.assets)
      .where((t) => t.id.equals(id))
      .getSingleOrNull();
  }

  /// بحث بالباركود: الرقم التسلسلي أولًا، ثم الرمز المشتقّ من المعرّف.
  async byBarcode(code: string): Promise<Asset | null> {
    const c = code.trim();
    if (c.length === 0) return null;
    const bySerial = await this.db
      .select(this.db.assets)
      .where((t) => t.serialNumber.equals(c))
      .get();
    if (bySerial.length > 0) return bySerial[0];
    const all = await this.db.select(this.db.assets).get();
    const upper = c.toUpperCase();
    for (const a of all) {
      if (AssetRules.barcodeOf({ id: a.id, serialNumber: a.serialNumber }) === upper) {
        return a;
      }
    }
    return null;
  }

  /// هل الرقم التسلسلي مستعمل في أصل آخر؟ الفراغ لا يُعدّ تكرارًا.
  async serialTaken(
    serial: string,
    options?: { readonly exceptId?: string },
  ): Promise<boolean> {
    const exceptId = options?.exceptId ?? '';
    const s = serial.trim();
    if (s.length === 0) return false;
    const rows = await this.db
      .select(this.db.assets)
      .where((t) => t.serialNumber.equals(s))
      .get();
    return rows.some((a) => a.id !== exceptId);
  }

  // ───────────────────────── كتابة

  /// حفظ دفعة أصول تتشارك بياناتها العامة وتختلف في الاسم والكمية.
  ///
  /// أكثر ما يُدخَل من الأصول يأتي دفعةً واحدة: فاتورةٌ واحدة، ومورّدٌ واحد،
  /// وتاريخُ اقتناءٍ واحد، ومستودعٌ واحد — ويختلف السطور في الاسم والعدد.
  /// فتُفصل البيانات المشتركة عن المتغيّرة بدل إعادة كتابتها في كل سطر.
  ///
  /// والدفعة تُحفظ كلّها أو لا شيء: نصفُ دفعةٍ محفوظ يترك المستخدم لا يدري
  /// أيّ سطرٍ وصل، فيعيد إدخال الكل ويُضاعف ما حُفظ.
  async saveBatch(options: {
    readonly rows: readonly AssetDraft[];
    readonly assetType: string;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly beneficiaryUnitId?: string;
    readonly beneficiaryUnitName?: string;
    readonly warehouse?: string;
    readonly status?: string;
    readonly acquisitionDate?: string;
    readonly supplierId?: string;
    readonly supplierName?: string;
    readonly invoiceNumber?: string;
    readonly notes?: string;
    readonly actor?: string;
  }): Promise<AssetBatchResult> {
    const {
      rows,
      assetType,
      facilityId = '',
      facilityName = '',
      beneficiaryUnitId = '',
      beneficiaryUnitName = '',
      warehouse = '',
      status = AssetStatus.isNew,
      acquisitionDate = '',
      supplierId = '',
      supplierName = '',
      invoiceNumber = '',
      notes = '',
      actor = '',
    } = options;

    const error = AssetRules.validateBatch(rows);
    if (error !== null) return { ok: false, error: `✖ ${error}`, saved: 0 };

    // الرقم التسلسلي يعرّف قطعة بعينها في النظام كلّه لا في الدفعة وحدها.
    const serials = rows.map((r) => r.serial.trim()).filter((s) => s.length > 0);
    if (serials.length > 0) {
      const clash = await this.db
        .select(this.db.assets)
        .where((t) => t.serialNumber.isIn(serials))
        .limit(1)
        .getSingleOrNull();
      if (clash !== null) {
        return {
          ok: false,
          error: `✖ الرقم التسلسلي «${clash.serialNumber}» مسجَّل سلفًا للأصل «${clash.name}»`,
          saved: 0,
        };
      }
    }

    const now = new Date();
    await this.db.transaction(async () => {
      for (const r of rows) {
        await this.db.into(this.db.assets).insert(
          AssetsCompanion.insert({
            id: Ids.next('ast'),
            name: r.name.trim(),
            quantity: Value.of(r.quantity),
            assetType: Value.of(assetType),
            serialNumber: Value.of(r.serial.trim()),
            facilityId: Value.of(facilityId),
            facilityName: Value.of(facilityName),
            beneficiaryUnitId: Value.of(beneficiaryUnitId),
            beneficiaryUnitName: Value.of(beneficiaryUnitName),
            warehouse: Value.of(warehouse),
            status: Value.of(status),
            acquisitionDate: Value.of(acquisitionDate),
            value: Value.of(r.value),
            lifespanMonths: Value.of(r.lifespanMonths),
            supplierId: Value.of(supplierId),
            supplierName: Value.of(supplierName),
            invoiceNumber: Value.of(invoiceNumber),
            notes: Value.of(notes),
            createdBy: Value.of(actor),
            createdAt: Value.of(now),
          }),
        );
      }
    });

    await new AuditRepo(this.db).log({
      action: 'asset.createBatch',
      entityType: 'أصل ثابت',
      summary: `إضافة ${rows.length} أصلًا (${Math.trunc(AssetRules.totalPieces(rows))} قطعة) دفعةً واحدة`,
      details: {
        rows: rows.length,
        pieces: AssetRules.totalPieces(rows),
        value: AssetRules.totalValue(rows),
        type: assetType,
      },
      actorEmail: actor,
    });
    return { ok: true, error: '', saved: rows.length };
  }

  async save(options: {
    readonly id?: string | null;
    readonly name: string;
    readonly quantity?: number;
    readonly assetType: string;
    readonly serialNumber?: string;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly beneficiaryUnitId?: string;
    readonly beneficiaryUnitName?: string;
    readonly warehouse?: string;
    readonly status?: string;
    readonly acquisitionDate?: string;
    readonly value?: number;
    readonly lifespanMonths?: number;
    readonly supplierId?: string;
    readonly supplierName?: string;
    readonly invoiceNumber?: string;
    readonly notes?: string;
    readonly actor?: string;
  }): Promise<string> {
    const {
      id = null,
      name,
      quantity = 1,
      assetType,
      serialNumber = '',
      facilityId = '',
      facilityName = '',
      beneficiaryUnitId = '',
      beneficiaryUnitName = '',
      warehouse = '',
      status = AssetStatus.isNew,
      acquisitionDate = '',
      value = 0,
      lifespanMonths = 0,
      supplierId = '',
      supplierName = '',
      invoiceNumber = '',
      notes = '',
      actor = '',
    } = options;

    const assetId = id ?? Ids.next('ast');
    const now = new Date();
    await this.db.into(this.db.assets).insertOnConflictUpdate(
      AssetsCompanion.insert({
        id: assetId,
        name: name.trim(),
        quantity: Value.of(quantity),
        assetType: Value.of(assetType),
        serialNumber: Value.of(serialNumber.trim()),
        facilityId: Value.of(facilityId),
        facilityName: Value.of(facilityName),
        beneficiaryUnitId: Value.of(beneficiaryUnitId),
        beneficiaryUnitName: Value.of(beneficiaryUnitName),
        warehouse: Value.of(warehouse),
        status: Value.of(status),
        acquisitionDate: Value.of(acquisitionDate),
        value: Value.of(value),
        lifespanMonths: Value.of(lifespanMonths),
        supplierId: Value.of(supplierId),
        supplierName: Value.of(supplierName),
        invoiceNumber: Value.of(invoiceNumber),
        notes: Value.of(notes),
        createdBy: Value.of(actor),
        updatedAt: Value.of(id === null ? null : now),
      }),
    );
    await new AuditRepo(this.db).log({
      action: id === null ? 'asset.create' : 'asset.update',
      entityType: 'أصل ثابت',
      summary: `${id === null ? 'إضافة' : 'تعديل'} الأصل «${name.trim()}»`,
      details: { assetId, type: assetType, status },
      actorEmail: actor,
    });
    return assetId;
  }

  /// كل العهد القائمة (لم تُرجَع بعد) دفعةً واحدة — استعلامٌ لكل صفٍّ يجعل قائمة المئة أصل مئة رحلة.
  async openAssignments(): Promise<AssetAssignment[]> {
    return this.db
      .select(this.db.assetAssignments)
      .where((t) => t.returnedDate.equals(''))
      .get();
  }

  /// الحذف يُمنع ما دامت عليه عهدة قائمة: أصلٌ يُحذف وهو بيد وحدةٍ يضيع أثره
  /// ولا يُسأل عنه أحد.
  async delete(id: string, options?: { readonly actor?: string }): Promise<AssetOpResult> {
    const actor = options?.actor ?? '';
    const open = await this.db
      .select(this.db.assetAssignments)
      .where((t) => t.assetId.equals(id).and(t.returnedDate.equals('')))
      .get();
    if (open.length > 0) {
      const who = open[0].beneficiaryUnitName;
      return {
        ok: false,
        error: `الأصل في عهدة ${who.length === 0 ? 'وحدة' : who} — سلّمه أولًا ثم احذفه`,
      };
    }
    const asset = await this.byId(id);
    await this.db.transaction(async () => {
      await this.db
        .delete(this.db.assetAssignments)
        .where((t) => t.assetId.equals(id))
        .go();
      await this.db
        .delete(this.db.assets)
        .where((t) => t.id.equals(id))
        .go();
    });
    await new AuditRepo(this.db).log({
      action: 'asset.delete',
      entityType: 'أصل ثابت',
      summary: `حذف الأصل «${asset?.name ?? id}»`,
      details: { assetId: id },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return { ok: true, error: '' };
  }

  // ───────────────────────── العهد

  async assignments(assetId: string): Promise<AssetAssignment[]> {
    return this.db
      .select(this.db.assetAssignments)
      .where((t) => t.assetId.equals(assetId))
      .orderBy([(t) => OrderingTerm.desc(t.assignedDate)])
      .get();
  }

  /// العهدة القائمة على أصل، إن وُجدت.
  async openAssignment(assetId: string): Promise<AssetAssignment | null> {
    const rows = await this.db
      .select(this.db.assetAssignments)
      .where((t) => t.assetId.equals(assetId).and(t.returnedDate.equals('')))
      .get();
    return rows.length === 0 ? null : rows[0];
  }

  /// تسليم عهدة. يُرفض إن كان الأصل خارج الخدمة أو في عهدة قائمة.
  async assign(options: {
    readonly assetId: string;
    readonly beneficiaryUnitId: string;
    readonly beneficiaryUnitName: string;
    readonly assignedDate: string;
    readonly assignedTo?: string;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly notes?: string;
    readonly actor?: string;
  }): Promise<AssetOpResult> {
    const {
      assetId,
      beneficiaryUnitId,
      beneficiaryUnitName,
      assignedDate,
      assignedTo = '',
      facilityId = '',
      facilityName = '',
      notes = '',
      actor = '',
    } = options;

    const asset = await this.byId(assetId);
    if (asset === null) return { ok: false, error: 'الأصل غير موجود' };
    if (AssetStatus.outOfService.includes(asset.status)) {
      return {
        ok: false,
        error: `الأصل «${AssetStatus.label(asset.status)}» — لا يُسلَّم عهدةً`,
      };
    }
    if ((await this.openAssignment(assetId)) !== null) {
      return { ok: false, error: 'الأصل في عهدة قائمة — استرجعه أولًا' };
    }
    await this.db.into(this.db.assetAssignments).insert(
      AssetAssignmentsCompanion.insert({
        id: Ids.next('asg'),
        assetId,
        assetName: Value.of(asset.name),
        beneficiaryUnitId: Value.of(beneficiaryUnitId),
        beneficiaryUnitName: Value.of(beneficiaryUnitName),
        assignedDate: Value.of(assignedDate),
        assignedTo: Value.of(assignedTo),
        facilityId: Value.of(facilityId),
        facilityName: Value.of(facilityName),
        notes: Value.of(notes),
        createdBy: Value.of(actor),
      }),
    );
    const who = facilityName.length > 0 ? facilityName : beneficiaryUnitName;
    await new AuditRepo(this.db).log({
      action: 'asset.assign',
      entityType: 'عهدة أصل',
      summary: `تسليم «${asset.name}» عهدةً إلى ${who}${assignedTo.length === 0 ? '' : ` (المستلم: ${assignedTo})`}`,
      details: { assetId, unit: beneficiaryUnitName, facility: facilityName },
      actorEmail: actor,
    });
    return { ok: true, error: '' };
  }

  async returnAssignment(
    assignmentId: string,
    options: {
      readonly returnedDate: string;
      readonly actor?: string;
    },
  ): Promise<void> {
    const { returnedDate, actor = '' } = options;
    const rows = await this.db
      .select(this.db.assetAssignments)
      .where((t) => t.id.equals(assignmentId))
      .get();
    if (rows.length === 0) return;
    await this.db
      .update(this.db.assetAssignments)
      .where((t) => t.id.equals(assignmentId))
      .write(AssetAssignmentsCompanion({ returnedDate: Value.of(returnedDate) }));
    await new AuditRepo(this.db).log({
      action: 'asset.return',
      entityType: 'عهدة أصل',
      summary: `استرجاع «${rows[0].assetName}» من ${rows[0].beneficiaryUnitName}`,
      details: { assetId: rows[0].assetId },
      actorEmail: actor,
    });
  }

  // ───────────────────────── مؤشرات

  /// عدّادات لوحة الأصول: الإجمالي، وما خرج من الخدمة، وما قارب عمره الانقضاء.
  async summary(options?: { readonly scope?: readonly string[] | null }): Promise<AssetSummary> {
    const rows = await this.assets({ scope: options?.scope ?? null });
    let inService = 0;
    let nearing = 0;
    let expired = 0;
    let value = 0.0;
    for (const a of rows) {
      value += a.value;
      if (!AssetStatus.outOfService.includes(a.status)) inService++;
      switch (
        AssetRules.lifeOf({
          acquisitionDate: a.acquisitionDate,
          lifespanMonths: a.lifespanMonths,
        })
      ) {
        case AssetLife.nearingEnd:
          nearing++;
          break;
        case AssetLife.expired:
          expired++;
          break;
        case AssetLife.healthy:
        case AssetLife.unknown:
          break;
      }
    }
    return {
      total: rows.length,
      inService,
      nearingEnd: nearing,
      expired,
      value,
    };
  }
}
