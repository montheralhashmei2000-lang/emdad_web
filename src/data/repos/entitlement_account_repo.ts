import {
  ConsumptionRecord,
  ConsumptionResult,
  ConsumptionStandard,
} from '../../domain/consumption_standard';
import {
  ActualRow,
  EntitlementSource,
  StrengthBasis,
  strengthBasisPersonDays,
} from '../../domain/entitlement_actual';
import {
  EntitlementScopes,
  ResolvedScope,
  ScopeFlow,
  ScopeKind,
  ScopeMove,
  ScopeMoveKind,
  ScopeStrength,
  ScopeUnit,
  ScopeWarehouse,
} from '../../domain/entitlement_scope';
import { DateSpan, MealPlanCalc } from '../../domain/meal_plan';
import type { AppDatabase, Item } from '../db/app_database';
import { CatalogRepo, facilityIdsOf, reportUnitOf } from './catalog_repo';
import { DailyRepo } from './daily_repo';
import { MealPlanRepo } from './meal_plan_repo';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function tryParseDate(s: string): Date | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = m[4] ? Number(m[4]) : 0;
    const mm = m[5] ? Number(m[5]) : 0;
    const ss = m[6] ? Number(m[6]) : 0;
    const dt = new Date(0);
    dt.setFullYear(y, mo - 1, d);
    dt.setHours(hh, mm, ss, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(t);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/// حساب الاستحقاق الفعلي لنطاق — نتيجةٌ جاهزة للعرض.
export class ActualAccount {
  readonly scope: ResolvedScope;

  /// صنفًا صنفًا، والأعضاء في مجموعاتهم بوحدتها.
  readonly rows: readonly ActualRow[];
  readonly personsByDay: Readonly<Record<string, number>>;
  readonly days: number;

  /// أيام الأفراد التي حُسب عليها المستحق من المقرر.
  readonly personDays: number;

  constructor({
    scope,
    rows,
    personsByDay,
    days,
    personDays,
  }: {
    readonly scope: ResolvedScope;
    readonly rows: readonly ActualRow[];
    readonly personsByDay: Readonly<Record<string, number>>;
    readonly days: number;
    readonly personDays: number;
  }) {
    this.scope = scope;
    this.rows = rows;
    this.personsByDay = personsByDay;
    this.days = days;
    this.personDays = personDays;
  }

  get recordedDays(): number {
    let n = 0;
    for (const v of Object.values(this.personsByDay)) {
      if (v > 0) n++;
    }
    return n;
  }

  get averageStrength(): number {
    const r = Object.values(this.personsByDay).filter((v) => v > 0);
    if (r.length === 0) return 0;
    return dartRound(r.reduce((a, b) => a + b, 0) / r.length);
  }
}

/// مدخلات النطاق والحركات والقوة — مصدرٌ واحد لسجل المعسكر والاستحقاق الفعلي.
export class EntitlementAccountRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  async scopeInputs(): Promise<{
    readonly units: ScopeUnit[];
    readonly warehouses: ScopeWarehouse[];
  }> {
    const catalog = new CatalogRepo(this.db);
    const units = await catalog.unitsUnsorted();
    const whs = await this.db.select(this.db.warehouses).get();
    return {
      units: units.map(
        (u) =>
          new ScopeUnit({
            id: u.id,
            name: u.name,
            parentId: u.parentId,
            facilityIds: facilityIdsOf(u),
          }),
      ),
      warehouses: whs.map(
        (w) =>
          new ScopeWarehouse({
            name: w.name,
            isMain: w.isMain,
            feedsAll: w.feedsAllCamps,
            campIds: catalog.campsOf(w),
          }),
      ),
    };
  }

  /// حركات المدى: الصرف والتحويل والمرتجع من الوحدات، بحالاتها (النطاق يُسقط غير النشط).
  ///
  /// [scope] نطاق مستودعات المستخدم (`null` ⇒ الكل): سطرٌ لا يمسّ مستودعًا من نطاقه لا يُقرأ.
  async moves(
    span: DateSpan,
    { scope = null }: { readonly scope?: readonly string[] | null } = {},
  ): Promise<ScopeMove[]> {
    const visible = (a: string, b = ''): boolean =>
      scope === null ||
      scope.includes(a) ||
      (b.length > 0 && scope.includes(b));

    const issues = await this.db
      .select(this.db.issues)
      .where((t) => t.date.isBetweenValues(span.start, span.end))
      .get();
    const transfers = await this.db
      .select(this.db.transfers)
      .where((t) => t.date.isBetweenValues(span.start, span.end))
      .get();
    const returns = await this.db
      .select(this.db.returns)
      .where((t) =>
        t.date
          .isBetweenValues(span.start, span.end)
          .and(t.type.equals('FROM_UNIT')),
      )
      .get();

    const out: ScopeMove[] = [];
    for (const r of issues) {
      if (visible(r.warehouse)) {
        out.push(
          new ScopeMove({
            kind: ScopeMoveKind.issue,
            itemId: r.itemId,
            baseQty: r.baseQty,
            date: r.date,
            status: r.status,
            warehouse: r.warehouse,
            unitId:
              r.beneficiaryUnitId.length > 0 ? r.beneficiaryUnitId : r.unitId,
            facilityId: r.facilityId,
          }),
        );
      }
    }
    for (const r of transfers) {
      if (visible(r.warehouse, r.destWarehouse)) {
        out.push(
          new ScopeMove({
            kind: ScopeMoveKind.transfer,
            itemId: r.itemId,
            baseQty: r.baseQty,
            date: r.date,
            status: r.status,
            warehouse: r.warehouse,
            destWarehouse: r.destWarehouse,
            campId: r.campId,
          }),
        );
      }
    }
    for (const r of returns) {
      if (visible(r.warehouse)) {
        out.push(
          new ScopeMove({
            kind: ScopeMoveKind.returnIn,
            itemId: r.itemId,
            baseQty: r.baseQty,
            date: r.date,
            status: r.status,
            warehouse: r.warehouse,
            unitId: r.beneficiaryUnitId,
            party: r.party,
          }),
        );
      }
    }
    return out;
  }

  async strengths(span: DateSpan): Promise<ScopeStrength[]> {
    const rows = await this.db
      .select(this.db.strengths)
      .where((t) => t.strengthDate.isBetweenValues(span.start, span.end))
      .get();
    return rows.map(
      (s) =>
        new ScopeStrength({
          date: s.strengthDate,
          unitId: s.unitId,
          campId: s.campId,
          campMode: s.mode === 'camp',
          total: s.total,
        }),
    );
  }

  /// معيار الاستهلاك: استهلاك الفرد اليومي الفعلي من سجل المطابخ والأفران في آخر
  /// [days] يومًا حتى [end] (اليوم افتراضيًّا)، بقوة كل مرفقٍ في يوم استهلاكه.
  async consumption({
    days,
    end = '',
    facilityId = '',
  }: {
    readonly days: number;
    readonly end?: string;
    readonly facilityId?: string;
  }): Promise<ConsumptionResult> {
    const last = tryParseDate(end) ?? new Date();
    const first = new Date(
      last.getFullYear(),
      last.getMonth(),
      last.getDate() - (days <= 0 ? 0 : days - 1),
    );
    const ymd = (d: Date): string =>
      `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const daily = new DailyRepo(this.db);
    const logs = await daily.kitchenLogsBetween(ymd(first), ymd(last), {
      facilityId,
    });
    const calc = await daily.calculator();
    return ConsumptionStandard.compute(
      logs.map(
        (l) =>
          new ConsumptionRecord({
            date: l.date,
            facilityId: l.facilityId,
            itemId: l.itemId,
            baseQty: l.baseQty,
          }),
      ),
      {
        strengthOf: calc
          ? (fid, date) => calc.facilityStrengthOn(fid, date)
          : () => 0,
      },
    );
  }

  /// المستحق مقابل الواصل لنطاق على مدى.
  ///
  /// المستحق من نسب المقرر (بأساس [basis]) أو من خطة وجبات بقوة النطاق نفسه؛ والواصل
  /// من [EntitlementScopes.flows]. وأعضاء مجموعات الاستحقاق يُجمعون في مجموعتهم.
  async actual({
    kind,
    id = '',
    span,
    source = EntitlementSource.scale,
    planId = '',
    basis = StrengthBasis.average,
    scope = null,
  }: {
    readonly kind: ScopeKind;
    readonly id?: string;
    readonly span: DateSpan;
    readonly source?: string;
    readonly planId?: string;
    readonly basis?: StrengthBasis;
    readonly scope?: readonly string[] | null;
  }): Promise<ActualAccount> {
    const inputs = await this.scopeInputs();
    const resolved = EntitlementScopes.resolve(kind, id, {
      units: inputs.units,
      warehouses: inputs.warehouses,
    });
    const persons = EntitlementScopes.personsByDay(
      resolved,
      await this.strengths(span),
      { units: inputs.units },
    );
    const daily = new DailyRepo(this.db);
    const groups = await daily.entitlementGroups();
    const items = await new CatalogRepo(this.db).items();
    const personDays = strengthBasisPersonDays(basis, persons, span.days);

    let entitled: Record<string, number> = {};
    if (source === EntitlementSource.plan) {
      const full =
        planId.length === 0 ? null : await new MealPlanRepo(this.db).byId(planId);
      if (full !== null) {
        const roundedPersons: Record<string, number> = {};
        for (const [k, v] of Object.entries(persons)) {
          roundedPersons[k] = dartRound(v);
        }
        const reqs = MealPlanCalc.requirements({
          entries: full.domainEntries,
          personsByDay: roundedPersons,
          within: span,
        });
        const reqMap: Record<string, number> = {};
        for (const r of reqs) {
          reqMap[r.itemId] = r.baseQty;
        }
        entitled = groups.pool(reqMap);
      }
    } else {
      const members = groups.memberIds;
      for (const e of await daily.entitlements()) {
        if (e.qtyPerPerson <= 0 || members.has(e.itemId)) continue;
        const f = e.measureFactor <= 0 ? 1.0 : e.measureFactor;
        entitled[e.itemId] = ((e.qtyPerPerson * f) / 30.0) * personDays;
      }
      for (const g of groups.groups) {
        if (g.monthlyPerPerson > 0) {
          entitled[g.key] = g.dailyRate * personDays;
        }
      }
    }

    const flows = EntitlementScopes.flows(
      resolved,
      await this.moves(span, { scope }),
    );
    const field = (pick: (f: ScopeFlow) => number): Record<string, number> => {
      const raw: Record<string, number> = {};
      for (const [k, v] of Object.entries(flows)) {
        raw[k] = pick(v);
      }
      return groups.pool(raw);
    };
    const issued = field((f) => f.issuedDirect);
    const transferred = field((f) => f.transferredIn);
    const returned = field((f) => f.returned);
    const internal = field((f) => f.internalIssued);

    const byId = new Map<string, Item>();
    for (const i of items) byId.set(i.id, i);
    const keys = new Set<string>([
      ...Object.keys(entitled),
      ...Object.keys(issued),
      ...Object.keys(transferred),
      ...Object.keys(returned),
      ...Object.keys(internal),
    ]);

    // الصنف بوحدة تقاريره الافتراضية (الحساب بالأساس ثم يُقسم على معاملها)،
    // والمجموعة بوحدتها.
    const unitOf = (k: string): { readonly factor: number; readonly unit: string } => {
      const g = groups.byKey(k);
      if (g !== null) return { factor: 1.0, unit: g.unitName };
      const it = byId.get(k);
      return it === undefined ? { factor: 1.0, unit: '' } : reportUnitOf(it);
    };

    const r3 = (v: number | undefined, f: number): number =>
      dartRound(((v ?? 0) / f) * 1000) / 1000;

    const rows: ActualRow[] = [];
    for (const k of keys) {
      const u = unitOf(k);
      const f = u.factor;
      if (
        r3(entitled[k], f) === 0 &&
        r3(issued[k], f) === 0 &&
        r3(transferred[k], f) === 0 &&
        r3(returned[k], f) === 0 &&
        r3(internal[k], f) === 0
      ) {
        continue;
      }
      rows.push(
        new ActualRow({
          itemId: k,
          itemName: groups.byKey(k)?.name ?? byId.get(k)?.name ?? '',
          unitName: u.unit,
          entitled: r3(entitled[k], f),
          issued: r3(issued[k], f),
          transferred: r3(transferred[k], f),
          returned: r3(returned[k], f),
          internal: r3(internal[k], f),
        }),
      );
    }
    rows.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
    return new ActualAccount({
      scope: resolved,
      rows,
      personsByDay: persons,
      days: span.days,
      personDays,
    });
  }
}
