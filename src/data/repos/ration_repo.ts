import { Ids } from '../../core/ids';
import { EntitlementFill } from '../../domain/entitlement_groups';
import * as ent from '../../domain/entitlements';
import { MakerChecker } from '../../domain/maker_checker';
import {
  OfficialOrderLine,
  OfficialOrderPlan,
  OfficialOrderPlanner,
  RationPlanConfig,
  RationStandard,
} from '../../domain/official_rations';
import {
  RationFulfillKind,
  RationKind,
  RationLineDraft,
  RationPriority,
  RationRules,
  RationStatus,
} from '../../domain/ration_order';
import {
  AppDatabase,
  RationOrderLinesCompanion,
  RationOrdersCompanion,
  SupplyAuthoritiesCompanion,
  type Item,
  type RationOrder,
  type RationOrderLine,
  type RationOrdersCompanionFields,
  type SupplyAuthority,
} from '../db/app_database';
import { OrderingTerm, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { unitsOfItem } from './catalog_repo';
import { DailyRepo } from './daily_repo';
import { EntitlementAccountRepo } from './entitlement_account_repo';
import { MealDispatchRepo } from './meal_dispatch_repo';
import { MovementsRepo } from './movements_repo';

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// سطر طلبية كما تُدخله الشاشة.
export class RationLineInput {
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly factor: number;
  readonly requestedQty: number;
  readonly approvedQty: number;
  readonly notes: string;

  constructor({
    itemId,
    itemCode,
    itemName,
    unitName,
    factor,
    requestedQty,
    approvedQty = 0,
    notes = '',
  }: {
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly factor: number;
    readonly requestedQty: number;
    readonly approvedQty?: number;
    readonly notes?: string;
  }) {
    this.itemId = itemId;
    this.itemCode = itemCode;
    this.itemName = itemName;
    this.unitName = unitName;
    this.factor = factor;
    this.requestedQty = requestedQty;
    this.approvedQty = approvedQty;
    this.notes = notes;
  }

  get draft(): RationLineDraft {
    return new RationLineDraft({
      itemId: this.itemId,
      requestedQty: this.requestedQty,
      approvedQty: this.approvedQty,
    });
  }
}

/// طلبية مع سطورها — ما تعرضه الشاشة وما تطبعه.
export class RationOrderFull {
  readonly order: RationOrder;
  readonly lines: readonly RationOrderLine[];

  constructor({
    order,
    lines,
  }: {
    readonly order: RationOrder;
    readonly lines: readonly RationOrderLine[];
  }) {
    this.order = order;
    this.lines = lines;
  }

  get totalRequested(): number {
    return this.lines.reduce((s, l) => s + l.requestedQty, 0);
  }

  get totalApproved(): number {
    return this.lines.reduce((s, l) => s + l.approvedQty, 0);
  }
}

export class RationResult {
  readonly ok: boolean;
  readonly error: string;
  readonly refNo: string;

  constructor({
    ok,
    error = '',
    refNo = '',
  }: {
    readonly ok: boolean;
    readonly error?: string;
    readonly refNo?: string;
  }) {
    this.ok = ok;
    this.error = error;
    this.refNo = refNo;
  }
}

export type RationOpResult = RationResult;

/// طلبيات الإعاشة: الطلب والاعتماد والربط بالمستند المنفِّذ.
///
/// **الطلبية لا تحرّك المخزون.** هي طلبٌ وإذنٌ به، لا حركة. ومن يحرّك الرصيد
/// مستندٌ مستقل له فحوصه وتجميده وسجله:
///
/// * **مخزن فرعي** ← سند تحويل من المخزن الرئيسي، يُنشئه أمين المخزن من شاشة
///   التحويل بخيار «سحب من طلبية» بعد أن يأذن ركن الإمداد.
/// * **المخزن الرئيسي** ← سند توريد يأتي بالإعاشة من خارج الفرقة، تُطابَق به
///   الطلبية لاحقًا.
///
/// وكان الاستلام قبلُ يولّد سند استلام في المستودع الطالب بلا أن يُنقص أحدًا،
/// فيزيد مخزون النظام من العدم كلما حُوِّلت بضاعةٌ بين مستودعين. فصار التنفيذ
/// **ربطًا** بمستندٍ قائم عبر [fulfill]، لا توليدًا لحركة.
export class RationRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  // ───────────────────────── الحساب من المعيار الرسمي

  /// سطور طلبيةٍ من معيار الاستحقاق الرسمي لقوةٍ ودورة، بأصناف الجهة المربوطة
  /// بمكوّناته (`standardRationMap`) — بوحدة العبوة متى كان للصنف وحدةٌ بسعتها.
  /// لا يكتب شيئًا: الشاشة تملأ بها الطلبية فتُراجَع وتُحفظ كأي طلبية.
  async planFromStandard({
    standard,
    config,
    headcount,
    days,
  }: {
    readonly standard: RationStandard;
    readonly config: RationPlanConfig;
    readonly headcount: number;
    readonly days: number;
  }): Promise<OfficialOrderPlan> {
    const map = await new MealDispatchRepo(this.db).standardMap();
    const items = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      items.set(i.id, i);
    }
    return OfficialOrderPlanner.plan({
      standard,
      config,
      headcount,
      days,
      map,
      unitsOf: (id) => {
        const it = items.get(id);
        if (it === undefined) return [];
        return unitsOfItem(it).map((u) => ({
          name: u.name,
          factor: u.factor,
          isBase: u.isBase,
        }));
      },
    });
  }

  /// سطور طلبيةٍ من **نسب الاستحقاق المحفوظة** (الافتراضية)، أو من **معيار الاستهلاك**
  /// ([consumption]) لقوةٍ ودورة. مجموعات الاستحقاق تُوزَّع على أصنافها برصيد
  /// [stock] (رصيد المستودع المورِّد)، ويُذكر نقصها في [OfficialOrderPlan.shortages].
  async planFromRates({
    consumption,
    windowDays = 30,
    headcount,
    days,
    stock = null,
  }: {
    readonly consumption: boolean;
    readonly windowDays?: number;
    readonly headcount: number;
    readonly days: number;
    readonly stock?: Readonly<Record<string, number>> | null;
  }): Promise<OfficialOrderPlan> {
    const groups = await new DailyRepo(this.db).entitlementGroups();
    const items = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      items.set(i.id, i);
    }
    let ents: ent.Entitlement[] = [];
    let g = groups;
    if (consumption) {
      const r = (
        await new EntitlementAccountRepo(this.db).consumption({
          days: windowDays,
        })
      ).asEntitlements(groups);
      ents = r.entitlements;
      g = r.groups;
    } else {
      ents = (await new DailyRepo(this.db).entitlements()).map(
        (e) =>
          new ent.Entitlement({
            itemId: e.itemId,
            qtyPerPerson: e.qtyPerPerson,
            measureUnitName: e.measureUnitName,
            measureFactor: e.measureFactor,
          }),
      );
    }
    const fill = EntitlementFill.compute({
      entitlements: ents,
      groups: g,
      strength: headcount,
      days,
      stock,
      exists: (id) => items.has(id),
    });
    const lines: OfficialOrderLine[] = [];
    for (const l of fill.lines) {
      const it = items.get(l.itemId)!;
      const unit = l.unitName.length > 0 ? l.unitName : it.baseUnit;
      const factor =
        unitsOfItem(it).find((u) => u.name === unit)?.factor ?? 1;
      lines.push(
        new OfficialOrderLine({
          itemId: l.itemId,
          specs: [],
          qty: dartRound(l.qty * 1000) / 1000,
          unitName: unit,
          baseQty: dartRound(l.qty * factor * 1000) / 1000,
          exactPacks: 0,
          carry: 0,
          packLabel: '',
          inPacks: false,
        }),
      );
    }
    return new OfficialOrderPlan({
      lines,
      unlinked: [],
      shortages: fill.shortages,
    });
  }

  // ───────────────────────── دليل الجهات

  async authorities({
    onlyActive = false,
  }: { readonly onlyActive?: boolean } = {}): Promise<SupplyAuthority[]> {
    const q = this.db.select(this.db.supplyAuthorities);
    if (onlyActive) q.where((t) => t.active.equals(true));
    const rows = await q.get();
    rows.sort((a, b) => compareStrings(a.name, b.name));
    return rows;
  }

  async saveAuthority({
    id = null,
    name,
    title = '',
    notes = '',
    active = true,
    actor = '',
  }: {
    readonly id?: string | null;
    readonly name: string;
    readonly title?: string;
    readonly notes?: string;
    readonly active?: boolean;
    readonly actor?: string;
  }): Promise<RationResult> {
    if (name.trim().length === 0) {
      return new RationResult({ ok: false, error: '✖ اسم الجهة مطلوب' });
    }
    const all = await this.authorities();
    if (all.some((a) => a.id !== id && a.name.trim() === name.trim())) {
      return new RationResult({ ok: false, error: '✖ توجد جهة بهذا الاسم' });
    }
    const newId = id ?? Ids.next('auth');
    await this.db
      .into(this.db.supplyAuthorities)
      .insertOnConflictUpdate(
        SupplyAuthoritiesCompanion.insert({
          id: newId,
          name: name.trim(),
          title: Value.of(title.trim()),
          notes: Value.of(notes.trim()),
          active: Value.of(active),
        }),
      );
    await new AuditRepo(this.db).log({
      action: id === null ? 'authority.create' : 'authority.update',
      entityType: 'جهة إمداد',
      summary: `${id === null ? 'إضافة' : 'تعديل'} الجهة ${name.trim()}`,
      details: { authorityId: newId },
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: newId });
  }

  /// الجهة لا تُحذف إن عُلّقت بها طلبية: حذفها يترك طلبيةً بلا مَن طُلب منه.
  async deleteAuthority(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<RationResult> {
    const used = await this.db
      .select(this.db.rationOrders)
      .where((t) => t.authorityId.equals(id))
      .limit(1)
      .get();
    if (used.length > 0) {
      return new RationResult({
        ok: false,
        error: '✖ لا تُحذف جهة عليها طلبيات — عطّلها بدل حذفها',
      });
    }
    await this.db
      .delete(this.db.supplyAuthorities)
      .where((t) => t.id.equals(id))
      .go();
    await new AuditRepo(this.db).log({
      action: 'authority.delete',
      entityType: 'جهة إمداد',
      summary: 'حذف جهة إمداد',
      details: { authorityId: id },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return new RationResult({ ok: true });
  }

  // ───────────────────────── قراءة

  /// اسم المخزن الرئيسي، أو فراغ إن لم يُعيَّن.
  async mainWarehouseName(): Promise<string> {
    const rows = await this.db
      .select(this.db.warehouses)
      .where((t) => t.isMain.equals(true))
      .limit(1)
      .get();
    return rows.length === 0 ? '' : rows[0].name;
  }

  /// الطلبيات المعتمدة الجاهزة للتحويل من [warehouse] — ما يسحبه أمين المخزن.
  async readyForTransfer(warehouse: string): Promise<RationOrderFull[]> {
    if (warehouse.trim().length === 0) return [];
    const rows = await this.db
      .select(this.db.rationOrders)
      .where((t) =>
        t.orderKind
          .equals(RationKind.branch)
          .and(t.status.equals(RationStatus.approved))
          .and(t.supplyingWarehouse.equals(warehouse.trim())),
      )
      .orderBy([(t) => OrderingTerm.desc(t.createdAt)])
      .get();
    const out: RationOrderFull[] = [];
    for (const o of rows) {
      out.push(new RationOrderFull({ order: o, lines: await this.lines(o.id) }));
    }
    return out;
  }

  /// طلبيات المخزن الرئيسي المعتمدة التي تنتظر مطابقةً بسند توريد.
  awaitingReceiptMatch(): Promise<RationOrder[]> {
    return this.db
      .select(this.db.rationOrders)
      .where((t) =>
        t.orderKind
          .equals(RationKind.main)
          .and(t.status.equals(RationStatus.approved)),
      )
      .orderBy([(t) => OrderingTerm.desc(t.createdAt)])
      .get();
  }

  async orders({
    status = '',
    scope = null,
  }: {
    readonly status?: string;
    readonly scope?: readonly string[] | null;
  } = {}): Promise<RationOrder[]> {
    const q = this.db.select(this.db.rationOrders);
    if (status.length > 0) q.where((t) => t.status.equals(status));
    if (scope !== null && scope !== undefined) {
      // الفرع يرى ما طلبه وما طُلب منه: طرفا الطلبية كلاهما صاحب شأن.
      q.where((t) =>
        t.requestingWarehouse.isIn(scope).or(t.supplyingWarehouse.isIn(scope)),
      );
    }
    q.orderBy([(t) => OrderingTerm.desc(t.createdAt)]);
    return q.get();
  }

  async byId(id: string): Promise<RationOrderFull | null> {
    const rows = await this.db
      .select(this.db.rationOrders)
      .where((t) => t.id.equals(id))
      .get();
    if (rows.length === 0) return null;
    return new RationOrderFull({
      order: rows[0],
      lines: await this.lines(id),
    });
  }

  lines(orderId: string): Promise<RationOrderLine[]> {
    return this.db
      .select(this.db.rationOrderLines)
      .where((t) => t.orderId.equals(orderId))
      .get();
  }

  /// عدد الطلبيات التي تنتظر إجراءً — تُعرض في لوحة المدير.
  async openCount({
    scope = null,
  }: { readonly scope?: readonly string[] | null } = {}): Promise<number> {
    const rows = await this.orders({ scope });
    return rows.filter((o) => RationStatus.open.includes(o.status)).length;
  }

  // ───────────────────────── كتابة

  /// حفظ مسودة أو تعديلها. السطور تُستبدل كاملةً — الطلبية وحدة واحدة لا
  /// سطور مستقلة، ودمج التعديل سطرًا سطرًا يترك سطورًا يتيمة عند الحذف.
  async save({
    id = null,
    requestingWarehouse,
    supplyingWarehouse = '',
    date,
    lines,
    kind = RationKind.branch,
    authorityId = '',
    authorityName = '',
    requiredDate = '',
    priority = RationPriority.normal,
    notes = '',
    actor = '',
  }: {
    readonly id?: string | null;
    readonly requestingWarehouse: string;
    readonly supplyingWarehouse?: string;
    readonly date: string;
    readonly lines: readonly RationLineInput[];
    readonly kind?: string;
    readonly authorityId?: string;
    readonly authorityName?: string;
    readonly requiredDate?: string;
    readonly priority?: string;
    readonly notes?: string;
    readonly actor?: string;
  }): Promise<RationResult> {
    const main = await this.mainWarehouseName();
    // المخزن الفرعي يطلب من الرئيسي دائمًا، فيُملأ عنه بدل أن يُترك لاختياره.
    const supplying = RationKind.isMain(kind)
      ? ''
      : supplyingWarehouse.trim().length === 0
        ? main
        : supplyingWarehouse.trim();
    const routeError = RationRules.validateRouting({
      kind,
      requesting: requestingWarehouse,
      supplying,
      authorityId,
      mainWarehouse: main,
    });
    if (routeError !== null) {
      return new RationResult({ ok: false, error: `✖ ${routeError}` });
    }

    const dateError = RationRules.validateRequiredDate(date, requiredDate);
    if (dateError !== null) {
      return new RationResult({ ok: false, error: `✖ ${dateError}` });
    }

    const lineError = RationRules.validateLines(lines.map((l) => l.draft));
    if (lineError !== null) {
      return new RationResult({ ok: false, error: `✖ ${lineError}` });
    }

    if (id !== null) {
      const existing = await this.byId(id);
      if (existing === null) {
        return new RationResult({ ok: false, error: '✖ الطلبية غير موجودة' });
      }
      if (!RationRules.canEdit(existing.order.status)) {
        return new RationResult({
          ok: false,
          error: `✖ لا تُعدَّل طلبية ${RationStatus.label(existing.order.status)}`,
        });
      }
    }

    const orderId = id ?? Ids.next('rq');
    const ref =
      id === null
        ? await new MovementsRepo(this.db).nextRef('ration_orders', 'ط-')
        : (await this.byId(orderId))!.order.refNo;

    await this.db.transaction(async () => {
      await this.db
        .into(this.db.rationOrders)
        .insertOnConflictUpdate(
          RationOrdersCompanion.insert({
            id: orderId,
            refNo: Value.of(ref),
            requestingWarehouse: Value.of(requestingWarehouse),
            supplyingWarehouse: Value.of(supplying),
            orderKind: Value.of(kind),
            authorityId: Value.of(RationKind.isMain(kind) ? authorityId : ''),
            authorityName: Value.of(
              RationKind.isMain(kind) ? authorityName : '',
            ),
            date: Value.of(date),
            requiredDate: Value.of(requiredDate),
            status: Value.of(RationStatus.draft),
            priority: Value.of(priority),
            notes: Value.of(notes),
            createdBy: Value.of(actor),
            updatedAt: Value.of(id === null ? null : new Date()),
          }),
        );
      await this.db
        .delete(this.db.rationOrderLines)
        .where((t) => t.orderId.equals(orderId))
        .go();
      for (const l of lines) {
        await this.db.into(this.db.rationOrderLines).insert(
          RationOrderLinesCompanion.insert({
            id: Ids.next('rql'),
            orderId,
            itemId: Value.of(l.itemId),
            itemCode: Value.of(l.itemCode),
            itemName: Value.of(l.itemName),
            unitName: Value.of(l.unitName),
            factor: Value.of(l.factor),
            requestedQty: Value.of(l.requestedQty),
            approvedQty: Value.of(l.approvedQty),
            notes: Value.of(l.notes),
          }),
        );
      }
    });

    await new AuditRepo(this.db).log({
      action: id === null ? 'ration.create' : 'ration.update',
      entityType: 'طلبية إعاشة',
      summary: `${id === null ? 'إنشاء' : 'تعديل'} الطلبية ${ref}`,
      details: { orderId, lines: lines.length },
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: ref });
  }

  submit(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<RationResult> {
    return this._transition(id, 'submit', { actor, summary: 'إرسال' });
  }

  /// الاعتماد قد يقلّص الكميات: [approved] تربط معرّف السطر بالكمية المعتمدة،
  /// وما لم يُذكر فيها يُعتمد بكامل المطلوب.
  async approve(
    id: string,
    {
      approved = {},
      actor = '',
      exempt = false,
    }: {
      readonly approved?: Readonly<Record<string, number>> | ReadonlyMap<string, number>;
      readonly actor?: string;
      readonly exempt?: boolean;
    } = {},
  ): Promise<RationResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new RationResult({ ok: false, error: '✖ الطلبية غير موجودة' });
    }
    // فصل المهام: من رفع الطلبية لا يعتمدها ([exempt] = مدير أو مالك).
    const self = MakerChecker.violation({
      createdBy: full.order.createdBy,
      actor,
      exempt,
      doc: `الطلبية ${full.order.refNo}`,
    });
    if (self !== null) {
      return new RationResult({ ok: false, error: `✖ ${self}` });
    }
    if (!RationRules.canApprove(full.order.status)) {
      return new RationResult({
        ok: false,
        error: `✖ لا تُعتمد طلبية ${RationStatus.label(full.order.status)}`,
      });
    }

    const approvedOf = (lineId: string, fallback: number): number => {
      if (approved instanceof Map) {
        return approved.get(lineId) ?? fallback;
      }
      const rec = approved as Readonly<Record<string, number>>;
      return lineId in rec ? rec[lineId] : fallback;
    };

    const drafts = full.lines.map(
      (l) =>
        new RationLineDraft({
          itemId: l.itemId,
          requestedQty: l.requestedQty,
          approvedQty: approvedOf(l.id, l.requestedQty),
        }),
    );
    const error = RationRules.validateApproved(drafts);
    if (error !== null) {
      return new RationResult({ ok: false, error: `✖ ${error}` });
    }

    await this.db.transaction(async () => {
      for (const l of full.lines) {
        await this.db
          .update(this.db.rationOrderLines)
          .where((t) => t.id.equals(l.id))
          .write(
            RationOrderLinesCompanion({
              approvedQty: Value.of(approvedOf(l.id, l.requestedQty)),
            }),
          );
      }
      await this.db
        .update(this.db.rationOrders)
        .where((t) => t.id.equals(id))
        .write(
          RationOrdersCompanion({
            status: Value.of(RationStatus.approved),
            approvedBy: Value.of(actor),
            updatedAt: Value.of(new Date()),
          }),
        );
    });
    await new AuditRepo(this.db).log({
      action: 'ration.approve',
      entityType: 'طلبية إعاشة',
      summary: `اعتماد الطلبية ${full.order.refNo}`,
      details: { orderId: id },
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: full.order.refNo });
  }

  /// تنفيذ الطلبية: **ربطها بمستندٍ قائم، لا توليدُ حركة**.
  ///
  /// كان هذا `receive` فيُنشئ سند استلام في المستودع الطالب بلا أن يُنقص
  /// المورِّد شيئًا — فيزيد مخزون النظام من العدم كلما حُوِّلت بضاعة بين
  /// مستودعين، ويبقى الصنف في رصيد الاثنين معًا.
  ///
  /// أما الآن فالحركة يصنعها مستندها: سندُ تحويلٍ يخرج من الرئيسي ويدخل
  /// الفرعي، أو سندُ توريدٍ يأتي من خارج الفرقة. وهنا تُربط الطلبية بمرجعه
  /// فيُعرف ما وصل مما طُلب.
  async fulfill(
    id: string,
    {
      ref,
      kind,
      date = '',
      actor = '',
    }: {
      readonly ref: string;
      readonly kind: string;
      readonly date?: string;
      readonly actor?: string;
    },
  ): Promise<RationResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new RationResult({ ok: false, error: '✖ الطلبية غير موجودة' });
    }
    if (!RationRules.canFulfill(full.order.status)) {
      return new RationResult({
        ok: false,
        error:
          `✖ لا تُنفَّذ طلبية ${RationStatus.label(full.order.status)} — ` +
          'تُعتمد أولًا',
      });
    }
    if (ref.trim().length === 0) {
      return new RationResult({ ok: false, error: '✖ مرجع المستند مطلوب' });
    }
    const approved = full.lines.filter((l) => l.approvedQty > 0);
    if (approved.length === 0) {
      return new RationResult({
        ok: false,
        error: '✖ لا سطر معتمَد بكمية — راجع الاعتماد',
      });
    }

    const stamp =
      date.trim().length === 0
        ? new Date().toISOString().substring(0, 10)
        : date.trim();
    await this.db.transaction(async () => {
      for (const l of full.lines) {
        await this.db
          .update(this.db.rationOrderLines)
          .where((t) => t.id.equals(l.id))
          .write(
            RationOrderLinesCompanion({
              receivedQty: Value.of(l.approvedQty),
            }),
          );
      }
      await this.db
        .update(this.db.rationOrders)
        .where((t) => t.id.equals(id))
        .write(
          RationOrdersCompanion({
            status: Value.of(RationStatus.received),
            receivedBy: Value.of(actor),
            fulfillRef: Value.of(ref.trim()),
            fulfillKind: Value.of(kind),
            fulfillDate: Value.of(stamp),
            updatedAt: Value.of(new Date()),
          }),
        );
    });
    await new AuditRepo(this.db).log({
      action: 'ration.fulfill',
      entityType: 'طلبية إعاشة',
      summary:
        `تنفيذ الطلبية ${full.order.refNo} بـ` +
        `${RationFulfillKind.label(kind)} ${ref.trim()}`,
      details: {
        orderId: id,
        ref: ref.trim(),
        kind,
        lines: approved.length,
      },
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: full.order.refNo });
  }

  /// ربط طلبية مخزن فرعي بسند التحويل الذي نفّذها.
  linkTransfer(
    id: string,
    {
      transferRef,
      date = '',
      actor = '',
    }: {
      readonly transferRef: string;
      readonly date?: string;
      readonly actor?: string;
    },
  ): Promise<RationResult> {
    return this.fulfill(id, {
      ref: transferRef,
      kind: RationFulfillKind.transfer,
      date,
      actor,
    });
  }

  /// مطابقة طلبية المخزن الرئيسي بسند التوريد الذي جاء بالإعاشة.
  matchReceipt(
    id: string,
    {
      receiptRef,
      date = '',
      actor = '',
    }: {
      readonly receiptRef: string;
      readonly date?: string;
      readonly actor?: string;
    },
  ): Promise<RationResult> {
    return this.fulfill(id, {
      ref: receiptRef,
      kind: RationFulfillKind.receipt,
      date,
      actor,
    });
  }

  async reject(
    id: string,
    {
      reason,
      actor = '',
    }: {
      readonly reason: string;
      readonly actor?: string;
    },
  ): Promise<RationResult> {
    const error = RationRules.validateRejectReason(reason);
    if (error !== null) {
      return new RationResult({ ok: false, error: `✖ ${error}` });
    }
    return this._transition(id, 'reject', {
      actor,
      summary: 'رفض',
      extra: RationOrdersCompanion({ rejectReason: Value.of(reason.trim()) }),
      risk: AuditRepo.riskHigh,
    });
  }

  async delete(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<RationResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new RationResult({ ok: false, error: '✖ الطلبية غير موجودة' });
    }
    if (!RationRules.canDelete(full.order.status)) {
      return new RationResult({
        ok: false,
        error:
          `✖ لا تُحذف طلبية ${RationStatus.label(full.order.status)} — ` +
          'أثرها المخزني قائم',
      });
    }
    await this.db.transaction(async () => {
      await this.db
        .delete(this.db.rationOrderLines)
        .where((t) => t.orderId.equals(id))
        .go();
      await this.db
        .delete(this.db.rationOrders)
        .where((t) => t.id.equals(id))
        .go();
    });
    await new AuditRepo(this.db).log({
      action: 'ration.delete',
      entityType: 'طلبية إعاشة',
      summary: `حذف الطلبية ${full.order.refNo}`,
      details: { orderId: id },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: full.order.refNo });
  }

  /// انتقال حالة تحكمه [RationRules.next] — لا حالة تُكتب إلا بإذنه.
  private async _transition(
    id: string,
    action: string,
    {
      actor,
      summary,
      extra,
      risk = AuditRepo.riskNormal,
    }: {
      readonly actor: string;
      readonly summary: string;
      readonly extra?: RationOrdersCompanionFields;
      readonly risk?: string;
    },
  ): Promise<RationResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new RationResult({ ok: false, error: '✖ الطلبية غير موجودة' });
    }
    const next = RationRules.next(full.order.status, action);
    if (next === null) {
      return new RationResult({
        ok: false,
        error: `✖ لا يصحّ هذا الإجراء على طلبية ${RationStatus.label(full.order.status)}`,
      });
    }
    await this.db
      .update(this.db.rationOrders)
      .where((t) => t.id.equals(id))
      .write(
        RationOrdersCompanion({
          ...(extra ?? {}),
          status: Value.of(next),
          updatedAt: Value.of(new Date()),
        }),
      );
    await new AuditRepo(this.db).log({
      action: `ration.${action}`,
      entityType: 'طلبية إعاشة',
      summary: `${summary} الطلبية ${full.order.refNo}`,
      details: { orderId: id, to: next },
      risk,
      actorEmail: actor,
    });
    return new RationResult({ ok: true, refNo: full.order.refNo });
  }
}
