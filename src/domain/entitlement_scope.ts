/// نطاق حساب الاستحقاق: لمن يُحسب (القوة)، وما الذي يُعدّ واصلًا إليه (الحركات).
///
/// **مصدرٌ واحد لسجل المعسكر والاستحقاق الفعلي.** كان كلٌّ منهما يحسب بطريقته:
/// الاستحقاق الفعلي يأخذ قوة الجهة كلها ولو رُشّح بوحدةٍ أو مستودع، فيقارن صرفَ
/// وحدةٍ واحدة باستحقاق الجميع؛ وسجل المعسكر يعدّ التحويل إلى مخزن المعسكر **ثم**
/// صرفَ ذلك المخزن لوحدات المعسكر، فيُحسب الواصل مرتين، ويُدخل المسودة والملغى.
///
/// **أربعة نطاقات** ([ScopeKind]):
/// • **الجهة كلها:** المستحق لقوة الجهة، والواصل كل صرفٍ لمستفيد ناقص مرتجعه.
///   التحويل بين المستودعات حركةٌ داخلية لا تسليم.
/// • **معسكر ومخزنه:** مخزن المعسكر = مستودعٌ غير رئيسي لا يغذّي الكل ويغذّي هذا
///   المعسكر. الواصل = المحوَّل إليه أو إلى مخزنه من خارجه + المصروف لوحداته ومطابخه
///   **من خارج مخزنه** − المرتجع منه إلى خارجه. وصرفُ مخزن المعسكر لوحداته يظهر
///   «داخليًّا» ولا يُعدّ ثانيةً.
/// • **وحدة مستفيدة:** قوتها (وما تحتها)، والواصل صرفها ومطابخها ناقص مرتجعها.
/// • **مستودع:** المستحق لقوة المعسكرات التي يغذّيها، والواصل ما خرج منه: صرفه
///   للمستفيدين وتحويله إلى مستودعٍ آخر، ناقص المرتجع إليه.

import { MovementRecord } from './stock_ledger';

export enum ScopeKind {
  all = 'all',
  camp = 'camp',
  unit = 'unit',
  warehouse = 'warehouse',
}

export const scopeKindLabels: Readonly<Record<ScopeKind, string>> = {
  [ScopeKind.all]: 'الجهة كلها',
  [ScopeKind.camp]: 'معسكر ومخزنه',
  [ScopeKind.unit]: 'وحدة مستفيدة',
  [ScopeKind.warehouse]: 'مستودع',
};

export function scopeKindLabel(kind: ScopeKind): string {
  return scopeKindLabels[kind];
}

export function scopeKindByName(v: unknown): ScopeKind {
  for (const k of Object.values(ScopeKind)) {
    if (k === v) return k;
  }
  return ScopeKind.all;
}

/// نطاق سجل الحساب الشهري وتصفيته (قرار المالك 2026-10-25): معسكرٌ ومخزنه، أو
/// وحدةٌ مستفيدة، أو مستودع — بقاعدة [EntitlementScopes] نفسها التي يحسب بها
/// «الاستحقاق الفعلي». و[allCamps] للتصفية وحدها: كل المعسكرات كما كانت.
///
/// **المفتاح في `camp_ledgers.camp_id`:** المعسكر بمعرّفه كما كان (فلا يتغيّر صفٌّ
/// قائم ولا سلسلة ترحيله)، والوحدة `unit:<معرّفها>`، والمستودع `wh:<اسمه>`.
/// ومفتاح التصفية `''` لكل المعسكرات (التصفيات القديمة كلها)، وإلا `<النوع>:<المعرّف>`.
export class LedgerScope {
  readonly kind: ScopeKind;
  readonly id: string;

  constructor(kind: ScopeKind, id: string) {
    this.kind = kind;
    this.id = id;
  }

  /// كل المعسكرات — للتصفية؛ السجل يُعرض لنطاقٍ واحد.
  static readonly allCamps = new LedgerScope(ScopeKind.all, '');

  /// أنواع نطاق السجل.
  static readonly ledgerKinds: readonly ScopeKind[] = [
    ScopeKind.camp,
    ScopeKind.unit,
    ScopeKind.warehouse,
  ];

  static readonly unitPrefix = 'unit:';
  static readonly warehousePrefix = 'wh:';

  get isAllCamps(): boolean {
    return this.kind === ScopeKind.all;
  }

  /// مفتاح صفوف السجل (`camp_id`).
  get rowKey(): string {
    switch (this.kind) {
      case ScopeKind.camp:
        return this.id;
      case ScopeKind.unit:
        return `${LedgerScope.unitPrefix}${this.id}`;
      case ScopeKind.warehouse:
        return `${LedgerScope.warehousePrefix}${this.id}`;
      case ScopeKind.all:
        return '';
    }
  }

  /// مفتاح سجل التصفية (`monthly_settlements.scope_key`).
  get settlementKey(): string {
    return this.isAllCamps ? '' : `${this.kind}:${this.id}`;
  }

  /// صفُّ معسكرٍ (لا وحدة ولا مستودع)؟
  static isCampRow(rowKey: string): boolean {
    return (
      !rowKey.startsWith(LedgerScope.unitPrefix) &&
      !rowKey.startsWith(LedgerScope.warehousePrefix)
    );
  }

  static ofRowKey(rowKey: string): LedgerScope {
    if (rowKey.startsWith(LedgerScope.unitPrefix)) {
      return new LedgerScope(
        ScopeKind.unit,
        rowKey.substring(LedgerScope.unitPrefix.length),
      );
    }
    if (rowKey.startsWith(LedgerScope.warehousePrefix)) {
      return new LedgerScope(
        ScopeKind.warehouse,
        rowKey.substring(LedgerScope.warehousePrefix.length),
      );
    }
    return new LedgerScope(ScopeKind.camp, rowKey);
  }

  equals(other: unknown): boolean {
    return (
      other instanceof LedgerScope &&
      other.kind === this.kind &&
      other.id === this.id
    );
  }

  toString(): string {
    return this.isAllCamps ? 'allCamps' : `${this.kind}:${this.id}`;
  }
}

/// وحدةٌ مستفيدة كما يحتاجها النطاق.
export class ScopeUnit {
  readonly id: string;
  readonly name: string;
  readonly parentId: string;
  readonly facilityIds: readonly string[];

  constructor({
    id,
    name,
    parentId = '',
    facilityIds = [],
  }: {
    readonly id: string;
    readonly name: string;
    readonly parentId?: string;
    readonly facilityIds?: readonly string[];
  }) {
    this.id = id;
    this.name = name;
    this.parentId = parentId;
    this.facilityIds = facilityIds;
  }

  get isCamp(): boolean {
    return this.parentId.length === 0;
  }
}

/// مستودعٌ كما يحتاجه النطاق.
export class ScopeWarehouse {
  readonly name: string;
  readonly isMain: boolean;
  readonly feedsAll: boolean;
  readonly campIds: readonly string[];

  constructor({
    name,
    isMain = false,
    feedsAll = false,
    campIds = [],
  }: {
    readonly name: string;
    readonly isMain?: boolean;
    readonly feedsAll?: boolean;
    readonly campIds?: readonly string[];
  }) {
    this.name = name;
    this.isMain = isMain;
    this.feedsAll = feedsAll;
    this.campIds = campIds;
  }
}

/// سطر تفريدة.
export class ScopeStrength {
  readonly date: string;
  readonly unitId: string;
  readonly campId: string;

  /// سطر «المعسكر» الإجمالي — يُغني عنه تفصيل وحداته في اليوم نفسه.
  readonly campMode: boolean;
  readonly total: number;

  constructor({
    date,
    unitId,
    campId = '',
    campMode = false,
    total,
  }: {
    readonly date: string;
    readonly unitId: string;
    readonly campId?: string;
    readonly campMode?: boolean;
    readonly total: number;
  }) {
    this.date = date;
    this.unitId = unitId;
    this.campId = campId;
    this.campMode = campMode;
    this.total = total;
  }
}

export enum ScopeMoveKind {
  issue = 'issue',
  transfer = 'transfer',
  returnIn = 'returnIn',
}

/// حركةٌ كما يحتاجها النطاق — بوحدة أساس الصنف.
export class ScopeMove {
  readonly kind: ScopeMoveKind;
  readonly itemId: string;
  readonly baseQty: number;
  readonly date: string;
  readonly status: string;

  /// مستودع السند (المصدر في التحويل).
  readonly warehouse: string;
  readonly destWarehouse: string;

  /// الوحدة المستفيدة (المصروف لها أو المرتجع منها).
  readonly unitId: string;
  readonly facilityId: string;

  /// المعسكر المحوَّل له.
  readonly campId: string;

  /// اسم الجهة المرتجِعة في السطور القديمة بلا معرّف.
  readonly party: string;

  constructor({
    kind,
    itemId,
    baseQty,
    date = '',
    status = 'COMPLETED',
    warehouse = '',
    destWarehouse = '',
    unitId = '',
    facilityId = '',
    campId = '',
    party = '',
  }: {
    readonly kind: ScopeMoveKind;
    readonly itemId: string;
    readonly baseQty: number;
    readonly date?: string;
    readonly status?: string;
    readonly warehouse?: string;
    readonly destWarehouse?: string;
    readonly unitId?: string;
    readonly facilityId?: string;
    readonly campId?: string;
    readonly party?: string;
  }) {
    this.kind = kind;
    this.itemId = itemId;
    this.baseQty = baseQty;
    this.date = date;
    this.status = status;
    this.warehouse = warehouse;
    this.destWarehouse = destWarehouse;
    this.unitId = unitId;
    this.facilityId = facilityId;
    this.campId = campId;
    this.party = party;
  }

  get active(): boolean {
    return !MovementRecord.inactiveStatuses.has(this.status);
  }
}

/// النطاق بعد حلّه إلى مجموعاتٍ تُطابَق بها الحركات والقوة.
export class ResolvedScope {
  readonly kind: ScopeKind;

  /// معرّف المعسكر أو الوحدة، أو اسم المستودع.
  readonly id: string;
  readonly label: string;
  readonly unitIds: ReadonlySet<string>;
  readonly unitNames: ReadonlySet<string>;
  readonly facilityIds: ReadonlySet<string>;

  /// المعسكرات التي تُحسب قوتها.
  readonly campIds: ReadonlySet<string>;

  /// مخزن المعسكر (أو المستودع نفسه في نطاق المستودع).
  readonly ownWarehouses: ReadonlySet<string>;

  constructor({
    kind,
    id,
    label,
    unitIds = new Set<string>(),
    unitNames = new Set<string>(),
    facilityIds = new Set<string>(),
    campIds = new Set<string>(),
    ownWarehouses = new Set<string>(),
  }: {
    readonly kind: ScopeKind;
    readonly id: string;
    readonly label: string;
    readonly unitIds?: ReadonlySet<string>;
    readonly unitNames?: ReadonlySet<string>;
    readonly facilityIds?: ReadonlySet<string>;
    readonly campIds?: ReadonlySet<string>;
    readonly ownWarehouses?: ReadonlySet<string>;
  }) {
    this.kind = kind;
    this.id = id;
    this.label = label;
    this.unitIds = unitIds;
    this.unitNames = unitNames;
    this.facilityIds = facilityIds;
    this.campIds = campIds;
    this.ownWarehouses = ownWarehouses;
  }
}

/// ما وصل النطاق من صنفٍ واحد بوحدة أساسه.
export class ScopeFlow {
  transferredIn = 0;
  issuedDirect = 0;
  returned = 0;

  /// صرف مخزن المعسكر لوحداته — داخليٌّ لا يُعدّ في الواصل.
  internalIssued = 0;

  get delivered(): number {
    return this.transferredIn + this.issuedDirect - this.returned;
  }
}

export class EntitlementScopes {
  private constructor() {}

  /// يحلّ النطاق. معرّفٌ مجهول ⇒ نطاقٌ فارغ (لا قوة ولا حركة) لا الجهة كلها.
  static resolve(
    kind: ScopeKind,
    id: string,
    {
      units,
      warehouses,
    }: {
      readonly units: readonly ScopeUnit[];
      readonly warehouses: readonly ScopeWarehouse[];
    },
  ): ResolvedScope {
    const byId = new Map<string, ScopeUnit>();
    for (const u of units) byId.set(u.id, u);

    const subtree = (root: string): Set<string> => {
      const out = new Set<string>([root]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const u of units) {
          if (u.parentId.length > 0 && out.has(u.parentId) && !out.has(u.id)) {
            out.add(u.id);
            grew = true;
          }
        }
      }
      return out;
    };

    const rootOf = (unitId: string): string => {
      let cur = byId.get(unitId);
      for (let i = 0; cur !== undefined && cur.parentId.length > 0 && i < 16; i++) {
        cur = byId.get(cur.parentId) ?? cur;
        if (cur.parentId.length === 0) break;
      }
      return cur?.id ?? unitId;
    };

    const ofUnits = (
      k: ScopeKind,
      scopeId: string,
      label: string,
      ids: Set<string>,
      own: ReadonlySet<string> = new Set<string>(),
    ): ResolvedScope => {
      const unitNames = new Set<string>();
      const facilityIds = new Set<string>();
      const campIds = new Set<string>();
      for (const i of ids) {
        const u = byId.get(i);
        if (u !== undefined) {
          const trimmed = u.name.trim();
          if (trimmed.length > 0) unitNames.add(trimmed);
          for (const fid of u.facilityIds) {
            if (fid.length > 0) facilityIds.add(fid);
          }
          if (u.isCamp) campIds.add(i);
        }
      }
      return new ResolvedScope({
        kind: k,
        id: scopeId,
        label,
        unitIds: ids,
        unitNames,
        facilityIds,
        campIds,
        ownWarehouses: own,
      });
    };

    switch (kind) {
      case ScopeKind.all: {
        const campIds = new Set<string>();
        for (const u of units) {
          if (u.isCamp) campIds.add(u.id);
        }
        return new ResolvedScope({
          kind,
          id: '',
          label: scopeKindLabel(kind),
          campIds,
        });
      }
      case ScopeKind.camp: {
        const camp = byId.get(id);
        if (camp === undefined) {
          return new ResolvedScope({ kind, id, label: id });
        }
        return ofUnits(
          kind,
          id,
          camp.name,
          subtree(id),
          EntitlementScopes.ownStoresOf(id, warehouses),
        );
      }
      case ScopeKind.unit: {
        const u = byId.get(id);
        if (u === undefined) {
          return new ResolvedScope({ kind, id, label: id });
        }
        const ids = subtree(id);
        const r = ofUnits(kind, id, u.name, ids);
        // وحدةٌ فرعية: قوتها من سطورها لا من معسكرها كله.
        return u.isCamp
          ? r
          : new ResolvedScope({
              kind,
              id,
              label: `${u.name} (${byId.get(rootOf(id))?.name ?? ''})`,
              unitIds: r.unitIds,
              unitNames: r.unitNames,
              facilityIds: r.facilityIds,
            });
      }
      case ScopeKind.warehouse: {
        const w = warehouses.find((x) => x.name === id);
        if (w === undefined) {
          return new ResolvedScope({ kind, id, label: id });
        }
        const camps =
          w.feedsAll || w.isMain
            ? new Set(units.filter((u) => u.isCamp).map((u) => u.id))
            : new Set(w.campIds);
        return new ResolvedScope({
          kind,
          id,
          label: w.name,
          campIds: camps,
          ownWarehouses: new Set([w.name]),
        });
      }
    }
  }

  /// مخازن المعسكر: غير رئيسية، لا تغذّي الكل، وتغذّي هذا المعسكر.
  static ownStoresOf(
    campId: string,
    warehouses: readonly ScopeWarehouse[],
  ): Set<string> {
    const out = new Set<string>();
    for (const w of warehouses) {
      if (!w.isMain && !w.feedsAll && w.campIds.includes(campId)) {
        out.add(w.name);
      }
    }
    return out;
  }

  /// قوة النطاق لكل يوم.
  ///
  /// لكل معسكرٍ في كل يوم: تفصيل وحداته إن سُجّل، وإلا سطره الإجمالي — جمعهما
  /// يضاعف القوة. ونطاق الوحدة الفرعية يأخذ سطورها التفصيلية وحدها.
  static personsByDay(
    scope: ResolvedScope,
    rows: readonly ScopeStrength[],
    { units }: { readonly units: readonly ScopeUnit[] },
  ): Record<string, number> {
    const parent = new Map<string, string>();
    for (const u of units) parent.set(u.id, u.parentId);

    const campOf = (s: ScopeStrength): string => {
      if (s.campId.length > 0) return s.campId;
      let id = s.unitId;
      for (let i = 0; i < 16 && (parent.get(id) ?? '').length > 0; i++) {
        id = parent.get(id)!;
      }
      return id;
    };

    const out: Record<string, number> = {};
    if (scope.kind === ScopeKind.unit && scope.campIds.size === 0) {
      for (const s of rows) {
        if (s.campMode || !scope.unitIds.has(s.unitId)) continue;
        out[s.date] = (out[s.date] ?? 0) + s.total;
      }
      return out;
    }

    const detail: Record<string, number> = {};
    const total: Record<string, number> = {};
    for (const s of rows) {
      const camp = campOf(s);
      if (scope.kind !== ScopeKind.all && !scope.campIds.has(camp)) continue;
      const key = `${camp}|${s.date}`;
      const target = s.campMode ? total : detail;
      target[key] = (target[key] ?? 0) + s.total;
    }
    const merged: Record<string, number> = { ...total, ...detail };
    for (const [k, v] of Object.entries(merged)) {
      const date = k.substring(k.indexOf('|') + 1);
      out[date] = (out[date] ?? 0) + v;
    }
    return out;
  }

  /// ما وصل النطاق من كل صنف (بوحدة أساسه) من [moves] النشطة.
  static flows(
    scope: ResolvedScope,
    moves: Iterable<ScopeMove>,
  ): Record<string, ScopeFlow> {
    const out: Record<string, ScopeFlow> = {};
    const f = (id: string): ScopeFlow => {
      let cur = out[id];
      if (cur === undefined) {
        cur = new ScopeFlow();
        out[id] = cur;
      }
      return cur;
    };
    const own = scope.ownWarehouses;
    const targets = (m: ScopeMove): boolean =>
      (m.unitId.length > 0 && scope.unitIds.has(m.unitId)) ||
      (m.facilityId.length > 0 && scope.facilityIds.has(m.facilityId));

    for (const m of moves) {
      if (!m.active || m.baseQty === 0) continue;
      switch (scope.kind) {
        case ScopeKind.all:
          if (m.kind === ScopeMoveKind.issue) f(m.itemId).issuedDirect += m.baseQty;
          if (m.kind === ScopeMoveKind.returnIn) f(m.itemId).returned += m.baseQty;
          break;
        case ScopeKind.camp:
          switch (m.kind) {
            case ScopeMoveKind.transfer: {
              const inbound =
                (scope.campIds.has(m.campId) || own.has(m.destWarehouse)) &&
                !own.has(m.warehouse);
              const outbound =
                own.has(m.warehouse) && !own.has(m.destWarehouse);
              if (inbound) f(m.itemId).transferredIn += m.baseQty;
              if (outbound) f(m.itemId).returned += m.baseQty;
              break;
            }
            case ScopeMoveKind.issue:
              if (!targets(m)) break;
              if (own.has(m.warehouse)) {
                f(m.itemId).internalIssued += m.baseQty;
              } else {
                f(m.itemId).issuedDirect += m.baseQty;
              }
              break;
            case ScopeMoveKind.returnIn: {
              const mine =
                targets(m) ||
                (m.unitId.length === 0 && scope.unitNames.has(m.party.trim()));
              if (mine && !own.has(m.warehouse)) {
                f(m.itemId).returned += m.baseQty;
              }
              break;
            }
          }
          break;
        case ScopeKind.unit:
          if (m.kind === ScopeMoveKind.issue && targets(m)) {
            f(m.itemId).issuedDirect += m.baseQty;
          }
          if (
            m.kind === ScopeMoveKind.returnIn &&
            (targets(m) ||
              (m.unitId.length === 0 && scope.unitNames.has(m.party.trim())))
          ) {
            f(m.itemId).returned += m.baseQty;
          }
          break;
        case ScopeKind.warehouse:
          if (!own.has(m.warehouse)) continue;
          switch (m.kind) {
            case ScopeMoveKind.issue:
              f(m.itemId).issuedDirect += m.baseQty;
              break;
            case ScopeMoveKind.transfer:
              if (!own.has(m.destWarehouse)) {
                f(m.itemId).transferredIn += m.baseQty;
              }
              break;
            case ScopeMoveKind.returnIn:
              f(m.itemId).returned += m.baseQty;
              break;
          }
          break;
      }
    }
    return out;
  }
}
