// MISSING: lib/domain/entitlement_groups.dart (المرحلة 13/14)
// بديل صوري أدنى لتوقيعات مجموعات الاستحقاق دون اختراع منطق.

export class GroupMember {
  readonly itemId: string;
  readonly itemName: string;
  readonly perBase: number;

  constructor({
    itemId,
    itemName,
    perBase,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly perBase: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.perBase = perBase;
  }
}

export class EntitlementGroup {
  readonly id: string;
  readonly name: string;
  readonly unitName: string;
  readonly monthlyPerPerson: number;
  readonly isCritical: boolean;
  readonly stdCode: string;
  readonly members: readonly GroupMember[];

  constructor({
    id,
    name,
    unitName,
    monthlyPerPerson,
    isCritical,
    stdCode,
    members,
  }: {
    readonly id: string;
    readonly name: string;
    readonly unitName: string;
    readonly monthlyPerPerson: number;
    readonly isCritical: boolean;
    readonly stdCode: string;
    readonly members: readonly GroupMember[];
  }) {
    this.id = id;
    this.name = name;
    this.unitName = unitName;
    this.monthlyPerPerson = monthlyPerPerson;
    this.isCritical = isCritical;
    this.stdCode = stdCode;
    this.members = members;
  }

  // MISSING: lib/domain/entitlement_groups.dart
  memberOf(_itemId: string): GroupMember | null {
    return null;
  }

  // MISSING: lib/domain/entitlement_groups.dart
  dueFor(_strength: number, _days: number): number {
    return 0;
  }
}

// MISSING: lib/domain/entitlement_groups.dart
export class EntitlementGroups {
  static readonly none = new EntitlementGroups();
  readonly groups: readonly EntitlementGroup[];

  constructor(groups: readonly EntitlementGroup[] = []) {
    this.groups = groups;
  }

  // MISSING: lib/domain/entitlement_groups.dart
  groupOf(_itemId: string): EntitlementGroup | null {
    return null;
  }
}

export interface GroupAllocationLine {
  readonly itemId: string;
  readonly baseQty: number;
}

export interface GroupAllocationResult {
  readonly lines: readonly GroupAllocationLine[];
  readonly due: number;
  readonly shortage: number;
}

// MISSING: lib/domain/entitlement_groups.dart
export class GroupAllocator {
  private constructor() {}

  // MISSING: lib/domain/entitlement_groups.dart
  static allocate(
    _group: EntitlementGroup,
    _due: number,
    _opts?: {
      readonly stock?: Record<string, number>;
      readonly only?: ReadonlySet<string>;
    },
  ): GroupAllocationResult {
    return { lines: [], due: 0, shortage: 0 };
  }
}

export class GroupUnitGuess {
  private constructor() {}

  // MISSING: lib/domain/entitlement_groups.dart
  static perBase(
    _groupUnit: string,
    _itemBaseUnit: string,
    _itemName: string,
  ): number | null {
    return null;
  }
}
