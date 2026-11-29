/// مجموعات الاستحقاق: صنفٌ واحد في التفريدة تقابله عدة أصناف في المخزن.
///
/// التفريدة تقول «بقوليات ٥٫٥٨ كجم للفرد»، والمخزن فيه فول علب ٤٠٠ جم وفاصوليا
/// وعدس جاف وبزالياء. فالمقرر للمجموعة **بوحدتها** (كجم)، ولكل صنفٍ عضو معامل:
/// كم من وحدة المجموعة في وحدة أساسه (علبة الفول ⇒ ٠٫٤ كجم). والمستحق يُوزَّع
/// على الأعضاء فيكون مجموعُ ما يُصرف منهم — بوحدة المجموعة — مستحقَّها نفسه.
///
/// **ثلاث طرق للتوزيع** ([GroupSplit]):
/// • **حسب الرصيد المتاح** (الافتراضي): يُصرف من كل صنفٍ بنسبة رصيده، فتنفد الأصناف
///   معًا ولا يبقى صنفٌ راكدًا وآخر نافدًا.
/// • **نسبٌ ثابتة**: الفول ٥٠٪ والفاصوليا ٣٠٪ والعدس ٢٠٪ — وما لا يكفيه رصيده
///   يُكمَّل من الباقين بنسبهم.
/// • **بالأولوية**: من الأول حتى ينفد ثم الذي يليه (الأقرب انتهاءً أولًا مثلًا).
///
/// **المجموعة تغلب مقرر الصنف:** صنفٌ عضوٌ في مجموعة لا يُحتسب بمقرره الفردي في
/// الصرف ولا في الحسابات، وإلا دخل مرتين.

import type { Entitlement } from './entitlements';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// طريقة توزيع مستحق المجموعة على أصنافها.
export enum GroupSplit {
  byStock = 'byStock',
  shares = 'shares',
  priority = 'priority',
}

export const groupSplitLabels: Readonly<Record<GroupSplit, string>> = {
  [GroupSplit.byStock]: 'حسب الرصيد المتاح',
  [GroupSplit.shares]: 'نسبٌ ثابتة',
  [GroupSplit.priority]: 'بالأولوية (الأول حتى ينفد)',
};

export function groupSplitLabel(split: GroupSplit): string {
  return groupSplitLabels[split];
}

export function groupSplitByName(v: unknown): GroupSplit {
  for (const s of Object.values(GroupSplit)) {
    if (s === v) return s;
  }
  return GroupSplit.byStock;
}

/// صنفٌ عضو في مجموعة.
export class GroupMember {
  readonly itemId: string;
  readonly itemName: string;

  /// كم من وحدة المجموعة في وحدة أساس الصنف (علبة ٤٠٠ جم ومجموعةٌ بالكجم ⇒ ٠٫٤).
  readonly perBase: number;

  /// النسبة في طريقة «نسبٌ ثابتة» (أي أرقامٍ موجبة؛ تُطبَّع على مجموعها).
  readonly share: number;

  constructor({
    itemId,
    itemName = '',
    perBase,
    share = 0,
  }: {
    readonly itemId: string;
    readonly itemName?: string;
    readonly perBase: number;
    readonly share?: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.perBase = perBase;
    this.share = share;
  }

  copyWith({
    perBase,
    share,
    itemName,
  }: {
    readonly perBase?: number;
    readonly share?: number;
    readonly itemName?: string;
  }): GroupMember {
    return new GroupMember({
      itemId: this.itemId,
      itemName: itemName ?? this.itemName,
      perBase: perBase ?? this.perBase,
      share: share ?? this.share,
    });
  }

  toMap(): Record<string, unknown> {
    return {
      itemId: this.itemId,
      itemName: this.itemName,
      perBase: this.perBase,
      share: this.share,
    };
  }

  static fromMap(m: unknown): GroupMember | null {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return null;
    const obj = m as Record<string, unknown>;
    const id = `${obj['itemId'] ?? ''}`;
    const per = _num(obj['perBase']);
    if (id.length === 0 || per <= 0) return null;
    const share = _num(obj['share']);
    return new GroupMember({
      itemId: id,
      itemName: `${obj['itemName'] ?? ''}`,
      perBase: per,
      share: share < 0 ? 0 : share,
    });
  }
}

/// صنف التفريدة المجمَّع.
export class EntitlementGroup {
  readonly id: string;
  readonly name: string;

  /// وحدة المجموعة (كجم، لتر، حبة، علبة).
  readonly unitName: string;

  /// استحقاق الفرد بأساس ثلاثين يومًا بوحدة المجموعة — كمقرر الصنف.
  readonly monthlyPerPerson: number;
  readonly isCritical: boolean;
  readonly split: GroupSplit;

  /// يُصرف كل صنفٍ بعددٍ صحيح من وحدة أساسه (علبة، كيس) — الكسر يُقرَّب بأقل خطأ.
  readonly wholeUnits: boolean;
  readonly members: readonly GroupMember[];

  /// سطر المعيار الرسمي المأخوذ منه المقرر (`legumes`…)، إن أُخذ منه.
  readonly stdCode: string;
  readonly notes: string;

  constructor({
    id,
    name,
    unitName,
    monthlyPerPerson,
    isCritical = true,
    split = GroupSplit.byStock,
    wholeUnits = true,
    members = [],
    stdCode = '',
    notes = '',
  }: {
    readonly id: string;
    readonly name: string;
    readonly unitName: string;
    readonly monthlyPerPerson: number;
    readonly isCritical?: boolean;
    readonly split?: GroupSplit;
    readonly wholeUnits?: boolean;
    readonly members?: readonly GroupMember[];
    readonly stdCode?: string;
    readonly notes?: string;
  }) {
    this.id = id;
    this.name = name;
    this.unitName = unitName;
    this.monthlyPerPerson = monthlyPerPerson;
    this.isCritical = isCritical;
    this.split = split;
    this.wholeUnits = wholeUnits;
    this.members = members;
    this.stdCode = stdCode;
    this.notes = notes;
  }

  /// مفتاح المجموعة في الحسابات (سجل المعسكر والاستحقاق الفعلي).
  get key(): string {
    return EntitlementGroups.keyPrefix + this.id;
  }

  get dailyRate(): number {
    return this.monthlyPerPerson / 30.0;
  }

  /// مستحق المجموعة لقوةٍ وأيام بوحدتها.
  dueFor(strength: number, days: number): number {
    return _r6(this.dailyRate * (strength < 0 ? 0 : strength) * (days <= 0 ? 1 : days));
  }

  /// حصة كل صنفٍ من المجموعة في **خطة الوجبات** (مجموعها ١): نسبها الثابتة إن
  /// كانت طريقتها «نسبٌ ثابتة»، والأول وحده في «الأولوية»، وإلا بالتساوي — فالخطة
  /// لا تعرف رصيد يوم الصرف، والصرف نفسه يوزّع برصيده.
  get planShares(): Record<string, number> {
    if (this.members.length === 0) return {};
    if (this.split === GroupSplit.priority) {
      return { [this.members[0].itemId]: 1 };
    }
    const sum = this.members.reduce((a, m) => a + m.share, 0);
    if (this.split === GroupSplit.shares && sum > 0) {
      const out: Record<string, number> = {};
      for (const m of this.members) {
        if (m.share > 0) out[m.itemId] = m.share / sum;
      }
      return out;
    }
    const out: Record<string, number> = {};
    for (const m of this.members) {
      out[m.itemId] = 1 / this.members.length;
    }
    return out;
  }

  memberOf(itemId: string): GroupMember | null {
    for (const m of this.members) {
      if (m.itemId === itemId) return m;
    }
    return null;
  }

  copyWith({
    name,
    unitName,
    monthlyPerPerson,
    isCritical,
    split,
    wholeUnits,
    members,
    stdCode,
    notes,
  }: {
    readonly name?: string;
    readonly unitName?: string;
    readonly monthlyPerPerson?: number;
    readonly isCritical?: boolean;
    readonly split?: GroupSplit;
    readonly wholeUnits?: boolean;
    readonly members?: readonly GroupMember[];
    readonly stdCode?: string;
    readonly notes?: string;
  }): EntitlementGroup {
    return new EntitlementGroup({
      id: this.id,
      name: name ?? this.name,
      unitName: unitName ?? this.unitName,
      monthlyPerPerson: monthlyPerPerson ?? this.monthlyPerPerson,
      isCritical: isCritical ?? this.isCritical,
      split: split ?? this.split,
      wholeUnits: wholeUnits ?? this.wholeUnits,
      members: members ?? this.members,
      stdCode: stdCode ?? this.stdCode,
      notes: notes ?? this.notes,
    });
  }

  toMap(): Record<string, unknown> {
    return {
      id: this.id,
      name: this.name,
      unitName: this.unitName,
      monthlyPerPerson: this.monthlyPerPerson,
      isCritical: this.isCritical,
      split: this.split,
      wholeUnits: this.wholeUnits,
      members: this.members.map((m) => m.toMap()),
      stdCode: this.stdCode,
      notes: this.notes,
    };
  }

  static fromMap(m: unknown): EntitlementGroup | null {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return null;
    const obj = m as Record<string, unknown>;
    const id = `${obj['id'] ?? ''}`;
    const name = `${obj['name'] ?? ''}`.trim();
    if (id.length === 0 || name.length === 0) return null;
    const raw = obj['members'];
    const monthly = _num(obj['monthlyPerPerson']);
    const members: GroupMember[] = [];
    if (Array.isArray(raw)) {
      for (const x of raw) {
        const mm = GroupMember.fromMap(x);
        if (mm !== null) members.push(mm);
      }
    }
    return new EntitlementGroup({
      id,
      name,
      unitName: `${obj['unitName'] ?? ''}`,
      monthlyPerPerson: monthly < 0 ? 0 : monthly,
      isCritical: obj['isCritical'] !== false,
      split: groupSplitByName(obj['split']),
      wholeUnits: obj['wholeUnits'] !== false,
      members,
      stdCode: `${obj['stdCode'] ?? ''}`,
      notes: `${obj['notes'] ?? ''}`,
    });
  }

  /// سببُ رفض المجموعة، أو `null`.
  validate(): string | null {
    if (this.name.trim().length === 0) return 'اسم المجموعة مطلوب';
    if (this.unitName.trim().length === 0) return `وحدة المجموعة مطلوبة («${this.name.trim()}»)`;
    if (Number.isNaN(this.monthlyPerPerson) || this.monthlyPerPerson < 0) {
      return `مقرر «${this.name}» غير صالح`;
    }
    if (this.members.length === 0) return `أضف صنفًا واحدًا على الأقل إلى «${this.name}»`;
    const seen = new Set<string>();
    for (const m of this.members) {
      if (seen.has(m.itemId)) return `صنفٌ مكرر في «${this.name}»: ${m.itemName}`;
      seen.add(m.itemId);
      if (Number.isNaN(m.perBase) || m.perBase <= 0) {
        return `معامل «${m.itemName}» في «${this.name}» رقمٌ موجب`;
      }
    }
    if (this.split === GroupSplit.shares && this.members.every((m) => m.share <= 0)) {
      return `اكتب نسب «${this.name}» أو اختر طريقة توزيعٍ أخرى`;
    }
    return null;
  }
}

/// مجموعات الجهة — إعدادٌ مزامَن (`entitlementGroups`).
export class EntitlementGroups {
  readonly groups: readonly EntitlementGroup[];

  constructor(groups: readonly EntitlementGroup[] = []) {
    this.groups = groups;
  }

  static readonly none = new EntitlementGroups();

  /// بادئة مفتاح المجموعة في الحسابات — لا يشبه معرّف صنف.
  static readonly keyPrefix = 'grp:';

  static isGroupKey(key: string): boolean {
    return key.startsWith(EntitlementGroups.keyPrefix);
  }

  get isEmpty(): boolean {
    return this.groups.length === 0;
  }

  /// المجموعة التي يُحتسب بها الصنف، أو `null`.
  groupOf(itemId: string): EntitlementGroup | null {
    for (const g of this.groups) {
      if (g.memberOf(itemId) !== null) return g;
    }
    return null;
  }

  byKey(key: string): EntitlementGroup | null {
    for (const g of this.groups) {
      if (g.key === key || g.id === key) return g;
    }
    return null;
  }

  get memberIds(): Set<string> {
    const out = new Set<string>();
    for (const g of this.groups) {
      for (const m of g.members) {
        out.add(m.itemId);
      }
    }
    return out;
  }

  /// مفتاح الحساب للصنف: مفتاح مجموعته، وإلا معرّفه.
  accountKeyOf(itemId: string): string {
    return this.groupOf(itemId)?.key ?? itemId;
  }

  /// كمية الصنف بوحدة حسابه: بوحدة مجموعته إن كان عضوًا، وإلا بوحدة أساسه.
  accountQtyOf(itemId: string, baseQty: number): number {
    const g = this.groupOf(itemId);
    if (g === null) return baseQty;
    return baseQty * g.memberOf(itemId)!.perBase;
  }

  /// يجمع كمياتٍ بالأصناف إلى حساباتها (الأعضاء في مجموعاتهم بوحدتها).
  pool(byItem: Readonly<Record<string, number>>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, q] of Object.entries(byItem)) {
      const k = this.accountKeyOf(id);
      const v = this.accountQtyOf(id, q);
      out[k] = (out[k] ?? 0) + v;
    }
    const rounded: Record<string, number> = {};
    for (const [k, v] of Object.entries(out)) {
      rounded[k] = _r6(v);
    }
    return rounded;
  }

  /// سببُ رفض المجموعات، أو `null`: كلٌّ صالحة، وصنفٌ في مجموعةٍ واحدة وحدها.
  validate(): string | null {
    const owner = new Map<string, string>();
    const names = new Set<string>();
    for (const g of this.groups) {
      const e = g.validate();
      if (e !== null) return e;
      const trimmed = g.name.trim();
      if (names.has(trimmed)) return `اسم مجموعةٍ مكرر: ${g.name}`;
      names.add(trimmed);
      for (const m of g.members) {
        const prev = owner.get(m.itemId);
        if (prev !== undefined) return `«${m.itemName}» في مجموعتين: ${prev} و${g.name}`;
        owner.set(m.itemId, g.name);
      }
    }
    return null;
  }

  upsert(g: EntitlementGroup): EntitlementGroups {
    const next = this.groups.map((x) => (x.id === g.id ? g : x));
    if (!this.groups.some((x) => x.id === g.id)) {
      next.push(g);
    }
    return new EntitlementGroups(next);
  }

  remove(id: string): EntitlementGroups {
    return new EntitlementGroups(this.groups.filter((x) => x.id !== id));
  }

  toList(): Record<string, unknown>[] {
    return this.groups.map((g) => g.toMap());
  }

  /// مجموعةٌ تالفة تُسقط وحدها؛ والقائمة كلها بلا شكلٍ صالح ⇒ لا مجموعات.
  static fromList(raw: unknown): EntitlementGroups {
    let source = raw;
    if (
      source !== null &&
      typeof source === 'object' &&
      !Array.isArray(source) &&
      Array.isArray((source as Record<string, unknown>)['groups'])
    ) {
      source = (source as Record<string, unknown>)['groups'];
    }
    if (!Array.isArray(source)) return EntitlementGroups.none;
    const out: EntitlementGroup[] = [];
    for (const x of source) {
      const g = EntitlementGroup.fromMap(x);
      if (g !== null) out.push(g);
    }
    return new EntitlementGroups(out);
  }
}

/// نصيب صنفٍ من مستحق مجموعته.
export class GroupLine {
  readonly itemId: string;

  /// بوحدة أساس الصنف.
  readonly baseQty: number;

  /// بوحدة المجموعة.
  readonly groupQty: number;

  constructor({
    itemId,
    baseQty,
    groupQty,
  }: {
    readonly itemId: string;
    readonly baseQty: number;
    readonly groupQty: number;
  }) {
    this.itemId = itemId;
    this.baseQty = baseQty;
    this.groupQty = groupQty;
  }
}

/// توزيع مستحق مجموعةٍ واحدة.
export class GroupAllocation {
  readonly group: EntitlementGroup;

  /// المستحق بوحدة المجموعة.
  readonly due: number;
  readonly lines: readonly GroupLine[];

  constructor({
    group,
    due,
    lines,
  }: {
    readonly group: EntitlementGroup;
    readonly due: number;
    readonly lines: readonly GroupLine[];
  }) {
    this.group = group;
    this.due = due;
    this.lines = lines;
  }

  get allocated(): number {
    return _r6(this.lines.reduce((s, l) => s + l.groupQty, 0));
  }

  /// ما لم يُغطِّه رصيد الأعضاء.
  get shortage(): number {
    const s = this.due - this.allocated;
    return s > 1e-6 ? _r6(s) : 0;
  }
}

export class GroupAllocator {
  private constructor() {}

  /// يوزّع [due] (بوحدة المجموعة) على أعضاء [group].
  ///
  /// [stock] رصيد كل صنف بوحدة أساسه — لا يُصرف من صنفٍ أكثر من رصيده، والنقص
  /// يُذكر في [GroupAllocation.shortage]. بلا رصيد (`null`) لا سقف.
  /// [only] يحصر التوزيع في أعضاءٍ بعينهم (الموجودين في السند) بترتيب المجموعة.
  static allocate(
    group: EntitlementGroup,
    due: number,
    {
      stock = null,
      only = null,
    }: {
      readonly stock?: Readonly<Record<string, number>> | null;
      readonly only?: ReadonlySet<string> | null;
    } = {},
  ): GroupAllocation {
    const members = group.members.filter(
      (m) => only === null || only.has(m.itemId),
    );
    if (due <= 0 || members.length === 0) {
      return new GroupAllocation({ group, due: due < 0 ? 0 : due, lines: [] });
    }
    const availOf = (m: GroupMember): number => {
      if (stock === null) return Number.POSITIVE_INFINITY;
      const s = stock[m.itemId] ?? 0;
      return (s <= 0 ? 0 : s) * m.perBase;
    };

    const avail = new Map<string, number>();
    const give = new Map<string, number>();
    for (const m of members) {
      avail.set(m.itemId, availOf(m));
      give.set(m.itemId, 0.0);
    }
    let totalAvail = 0;
    for (const v of avail.values()) totalAvail += v;
    const target = totalAvail < due ? totalAvail : due;

    if (group.split === GroupSplit.priority) {
      let rest = target;
      for (const m of members) {
        if (rest <= 1e-12) break;
        const a = avail.get(m.itemId)!;
        const g = a < rest ? a : rest;
        give.set(m.itemId, g);
        rest -= g;
      }
    } else if (group.split === GroupSplit.byStock && stock !== null) {
      if (totalAvail > 0) {
        for (const m of members) {
          give.set(m.itemId, (target * avail.get(m.itemId)!) / totalAvail);
        }
      }
    } else {
      // نسبٌ ثابتة (أو بالتساوي بلا رصيد): ملءٌ بالماء — من لا يكفيه رصيده يأخذ
      // رصيده كله، والباقي يُعاد توزيعه على الآخرين بنسبهم.
      const useShares =
        group.split === GroupSplit.shares && members.some((m) => m.share > 0);
      const w = (m: GroupMember): number => (useShares ? m.share : 1);
      let active = members.filter((m) => avail.get(m.itemId)! > 0 && w(m) > 0);
      let rest = target;
      for (
        let guard = 0;
        guard < members.length + 1 && rest > 1e-12 && active.length > 0;
        guard++
      ) {
        const sw = active.reduce((s, m) => s + w(m), 0);
        const capped: GroupMember[] = [];
        for (const m of active) {
          const want = (rest * w(m)) / sw;
          const room = avail.get(m.itemId)! - give.get(m.itemId)!;
          if (want >= room - 1e-12) capped.push(m);
        }
        if (capped.length === 0) {
          for (const m of active) {
            give.set(m.itemId, give.get(m.itemId)! + (rest * w(m)) / sw);
          }
          rest = 0;
          break;
        }
        for (const m of capped) {
          const room = avail.get(m.itemId)! - give.get(m.itemId)!;
          give.set(m.itemId, give.get(m.itemId)! + room);
          rest -= room;
        }
        active = active.filter((m) => !capped.includes(m));
      }
    }

    // إلى وحدة أساس كل صنف، صحيحةً إن طُلب: الأرضية ثم أكبر الكسور حتى يقترب المجموع.
    const base = new Map<string, number>();
    for (const m of members) {
      base.set(m.itemId, give.get(m.itemId)! / m.perBase);
    }
    if (group.wholeUnits) {
      const floor = new Map<string, number>();
      for (const [k, v] of base.entries()) {
        floor.set(k, Math.floor(v + 1e-9));
      }
      let rest =
        members.reduce((s, m) => s + give.get(m.itemId)!, 0) -
        members.reduce((s, m) => s + floor.get(m.itemId)! * m.perBase, 0);
      const order = [...members].sort(
        (a, b) =>
          base.get(b.itemId)! -
          floor.get(b.itemId)! -
          (base.get(a.itemId)! - floor.get(a.itemId)!),
      );
      for (const m of order) {
        if (rest < m.perBase / 2 - 1e-9) continue;
        const limit = stock === null ? Number.POSITIVE_INFINITY : (stock[m.itemId] ?? 0);
        if (floor.get(m.itemId)! + 1 > limit + 1e-9) continue;
        floor.set(m.itemId, floor.get(m.itemId)! + 1);
        rest -= m.perBase;
      }
      base.clear();
      for (const [k, v] of floor.entries()) base.set(k, v);
    }

    const lines: GroupLine[] = [];
    for (const m of members) {
      const b = base.get(m.itemId)!;
      if (b > 1e-9) {
        lines.push(
          new GroupLine({
            itemId: m.itemId,
            baseQty: _r3(b),
            groupQty: _r6(b * m.perBase),
          }),
        );
      }
    }
    return new GroupAllocation({ group, due: _r6(due), lines });
  }
}

/// سطرٌ يملؤه الاحتساب التلقائي في سند الصرف أو التحويل.
export class EntitlementFillLine {
  readonly itemId: string;

  /// الكمية بوحدة [unitName] — فارغةٌ تعني وحدة أساس الصنف.
  readonly qty: number;
  readonly unitName: string;

  /// المجموعة التي وُزِّع منها السطر، إن كان.
  readonly groupId: string;

  constructor({
    itemId,
    qty,
    unitName = '',
    groupId = '',
  }: {
    readonly itemId: string;
    readonly qty: number;
    readonly unitName?: string;
    readonly groupId?: string;
  }) {
    this.itemId = itemId;
    this.qty = qty;
    this.unitName = unitName;
    this.groupId = groupId;
  }
}

export class EntitlementFillResult {
  readonly lines: readonly EntitlementFillLine[];
  readonly groups: readonly GroupAllocation[];

  constructor({
    lines,
    groups,
  }: {
    readonly lines: readonly EntitlementFillLine[];
    readonly groups: readonly GroupAllocation[];
  }) {
    this.lines = lines;
    this.groups = groups;
  }

  /// وصف النقص لكل مجموعة لم يغطّها رصيدها.
  get shortages(): string[] {
    const out: string[] = [];
    for (const a of this.groups) {
      if (a.shortage > 0) {
        out.push(
          `${a.group.name}: نقص ${_fmt(a.shortage)} ${a.group.unitName} من ${_fmt(a.due)}`,
        );
      }
    }
    return out;
  }
}

/// الاحتساب التلقائي بالاستحقاق: مقرر كل صنفٍ ليس في مجموعة، ومستحق كل مجموعة
/// موزَّعًا على أصنافها بطريقتها ورصيد المستودع.
export class EntitlementFill {
  private constructor() {}

  static compute({
    entitlements,
    groups,
    strength,
    days,
    stock = null,
    exists,
  }: {
    readonly entitlements: readonly Entitlement[];
    readonly groups: EntitlementGroups;
    readonly strength: number;
    readonly days: number;
    readonly stock?: Readonly<Record<string, number>> | null;
    readonly exists: (itemId: string) => boolean;
  }): EntitlementFillResult {
    const d = days <= 0 ? 1 : days;
    const members = groups.memberIds;
    const lines: EntitlementFillLine[] = [];
    for (const e of entitlements) {
      if (e.qtyPerPerson <= 0 || members.has(e.itemId) || !exists(e.itemId)) continue;
      const qty = _r3((e.qtyPerPerson / 30.0) * strength * d);
      if (qty <= 0) continue;
      lines.push(
        new EntitlementFillLine({
          itemId: e.itemId,
          qty,
          unitName: e.measureUnitName,
        }),
      );
    }
    const allocs: GroupAllocation[] = [];
    for (const g of groups.groups) {
      if (g.monthlyPerPerson <= 0) continue;
      const present = new Set<string>();
      for (const m of g.members) {
        if (exists(m.itemId)) present.add(m.itemId);
      }
      const a = GroupAllocator.allocate(g, g.dueFor(strength, d), {
        stock,
        only: present,
      });
      allocs.push(a);
      for (const l of a.lines) {
        lines.push(
          new EntitlementFillLine({
            itemId: l.itemId,
            qty: l.baseQty,
            groupId: g.id,
          }),
        );
      }
    }
    return new EntitlementFillResult({ lines, groups: allocs });
  }
}

/// تخمين معامل العضو من اسم الصنف ووحدته — يُقترح ولا يُفرض.
export class GroupUnitGuess {
  private constructor() {}

  private static readonly _qty =
    /(\d+(?:[.,٫]\d+)?)\s*(كجم|كيلو|كغ|جم|جرام|غرام|غم|لتر|ليتر|مل)/;

  /// كم من [groupUnit] في وحدة أساس الصنف، أو `null`.
  static perBase(
    groupUnit: string,
    baseUnit: string,
    itemName: string,
  ): number | null {
    const g = GroupUnitGuess._kind(groupUnit);
    const b = baseUnit.trim();
    if (b === groupUnit.trim()) return 1;
    const bk = GroupUnitGuess._kind(b);
    if (g !== null && bk !== null && g[0] === bk[0]) return bk[1] / g[1];
    // علبة/كرتون/كيس: الوزن من الاسم («فول ٤٠٠ جم»).
    const m = GroupUnitGuess._qty.exec(GroupUnitGuess._latin(itemName));
    if (m !== null && g !== null) {
      const v = Number(m[1].replace(/[,٫]/g, '.'));
      const k = GroupUnitGuess._kind(m[2]);
      if (Number.isFinite(v) && k !== null && k[0] === g[0]) {
        return (v * k[1]) / g[1];
      }
    }
    return null;
  }

  /// (البُعد، معامل الوحدة الصغرى): كتلة بالجرام، حجم بالمل.
  private static _kind(u: string): readonly [string, number] | null {
    const s = u.trim();
    if (s.includes('كجم') || s.includes('كيلو') || s.includes('كغ')) return ['m', 1000];
    if (s.includes('جم') || s.includes('جرام') || s.includes('غرام') || s === 'غم') {
      return ['m', 1];
    }
    if (s.includes('لتر') || s.includes('ليتر')) return ['v', 1000];
    if (s.includes('مل')) return ['v', 1];
    return null;
  }

  private static _latin(s: string): string {
    const ar = '٠١٢٣٤٥٦٧٨٩';
    let out = '';
    for (const c of s) {
      const i = ar.indexOf(c);
      out += i >= 0 ? `${i}` : c;
    }
    return out;
  }
}

function _num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = `${v ?? ''}`.trim();
  if (s.length === 0) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function _r3(v: number): number {
  return dartRound(v * 1000) / 1000;
}

function _r6(v: number): number {
  return dartRound(v * 1000000) / 1000000;
}

function _fmt(v: number): string {
  const r = _r3(v);
  return r === dartRound(r) ? Math.trunc(r).toString() : r.toString();
}
