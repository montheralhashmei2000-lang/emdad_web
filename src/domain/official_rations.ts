// MISSING: lib/domain/official_rations.dart (المرحلة 14)
// بديل صوري أدنى لتوقيعات المقررات الرسمية دون اختراع منطق.

import type { StandardMap } from './meal_plan';

export interface OfficialRationItemSpec {
  readonly itemCode: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly hasQuantity: boolean;
  readonly isCritical: boolean;
  readonly allKeys: readonly string[];
}

export class RationStandard {
  readonly id: string;
  readonly label: string;
  readonly specs: readonly OfficialRationItemSpec[];

  private constructor(
    id: string,
    label = id,
    specs: readonly OfficialRationItemSpec[] = [],
  ) {
    this.id = id;
    this.label = label;
    this.specs = specs;
  }

  static readonly detailed32 = new RationStandard('detailed32');
  static readonly compact27 = new RationStandard('compact27');

  // MISSING: lib/domain/official_rations.dart
  specOf(code: string): OfficialRationItemSpec | null {
    return this.specs.find((s) => s.itemCode === code) ?? null;
  }
}

export enum RationCycle {
  month30 = 'month30',
}

export const rationCycleLabel = (cycle: RationCycle): string => cycle;

export enum RationVariant {
  primary = 'primary',
  alternate = 'alternate',
}

// MISSING: lib/domain/official_rations.dart
export class RationSource {
  readonly name: string;
  readonly label: string;
  readonly isTable: boolean;
  readonly standard: RationStandard | null;

  private constructor(
    name: string,
    label: string,
    isTable: boolean,
    standard: RationStandard | null,
  ) {
    this.name = name;
    this.label = label;
    this.isTable = isTable;
    this.standard = standard;
  }

  static readonly manual = new RationSource('manual', '', false, null);
  static readonly standard1 = new RationSource('standard1', '', true, RationStandard.detailed32);
  static readonly standard2 = new RationSource('standard2', '', true, RationStandard.compact27);
  static readonly standard3 = new RationSource('standard3', '', true, RationStandard.compact27);
  static readonly consumption = new RationSource('consumption', '', false, null);

  static readonly values: readonly RationSource[] = [
    RationSource.manual,
    RationSource.standard1,
    RationSource.standard2,
    RationSource.standard3,
    RationSource.consumption,
  ];
}

// MISSING: lib/domain/official_rations.dart
export const kConsumptionWindows: readonly (readonly [number, string])[] = [];

// MISSING: lib/domain/official_rations.dart
export class RationPlanConfig {
  readonly source: RationSource;
  readonly cycle: RationCycle;
  readonly consumptionDays: number;

  constructor({
    source = RationSource.manual,
    cycle = RationCycle.month30,
    consumptionDays = 30,
  }: {
    readonly source?: RationSource;
    readonly cycle?: RationCycle;
    readonly consumptionDays?: number;
  } = {}) {
    this.source = source;
    this.cycle = cycle;
    this.consumptionDays = consumptionDays;
  }

  get cycleLabel(): string {
    return rationCycleLabel(this.cycle);
  }
}

// MISSING: lib/domain/official_rations.dart
export class OfficialOrderLine {
  readonly itemId: string;
  readonly specs: readonly OfficialRationItemSpec[];
  readonly qty: number;
  readonly unitName: string;
  readonly baseQty: number;
  readonly exactPacks: number;
  readonly carry: number;
  readonly packLabel: string;
  readonly inPacks: boolean;

  constructor({
    itemId,
    specs = [],
    qty,
    unitName,
    baseQty,
    exactPacks,
    carry,
    packLabel,
    inPacks,
  }: {
    readonly itemId: string;
    readonly specs?: readonly OfficialRationItemSpec[];
    readonly qty: number;
    readonly unitName: string;
    readonly baseQty: number;
    readonly exactPacks: number;
    readonly carry: number;
    readonly packLabel: string;
    readonly inPacks: boolean;
  }) {
    this.itemId = itemId;
    this.specs = specs;
    this.qty = qty;
    this.unitName = unitName;
    this.baseQty = baseQty;
    this.exactPacks = exactPacks;
    this.carry = carry;
    this.packLabel = packLabel;
    this.inPacks = inPacks;
  }
}

// MISSING: lib/domain/official_rations.dart
export class OfficialOrderPlan {
  readonly lines: readonly OfficialOrderLine[];
  readonly unlinked: readonly OfficialRationItemSpec[];
  readonly shortages: readonly string[];

  constructor({
    lines,
    unlinked = [],
    shortages = [],
  }: {
    readonly lines: readonly OfficialOrderLine[];
    readonly unlinked?: readonly OfficialRationItemSpec[];
    readonly shortages?: readonly string[];
  }) {
    this.lines = lines;
    this.unlinked = unlinked;
    this.shortages = shortages;
  }
}

export interface OfficialOrderUnitInfo {
  readonly name: string;
  readonly factor: number;
  readonly isBase: boolean;
}

// MISSING: lib/domain/official_rations.dart
export class OfficialOrderPlanner {
  private constructor() {}

  // MISSING: lib/domain/official_rations.dart
  static plan(_options: {
    readonly standard: RationStandard;
    readonly config: RationPlanConfig;
    readonly headcount: number;
    readonly days: number;
    readonly map: StandardMap;
    readonly unitsOf: (itemId: string) => readonly OfficialOrderUnitInfo[];
  }): OfficialOrderPlan {
    return new OfficialOrderPlan({ lines: [], unlinked: [], shortages: [] });
  }
}

export class OfficialMerge {
  private constructor() {}

  // MISSING: lib/domain/official_rations.dart
  static per30(
    _spec: OfficialRationItemSpec,
    _cycle: RationCycle,
    _options?: { readonly variant?: RationVariant },
  ): number {
    return 0;
  }
}
