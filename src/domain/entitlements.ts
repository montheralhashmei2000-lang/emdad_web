// MISSING: lib/domain/entitlements.dart (المرحلة 12/15)
// بديل صوري أدنى لنطاق الاستحقاقات وتعبئتها التلقائية دون اختراع منطق.

import type { EntitlementGroups } from './entitlement_groups';

// MISSING: lib/domain/entitlements.dart
export class Entitlement {
  readonly itemId: string;
  readonly qtyPerPerson: number;
  readonly measureUnitName: string;
  readonly measureFactor: number;

  constructor({
    itemId,
    qtyPerPerson,
    measureUnitName = '',
    measureFactor = 1,
  }: {
    readonly itemId: string;
    readonly qtyPerPerson: number;
    readonly measureUnitName?: string;
    readonly measureFactor?: number;
  }) {
    this.itemId = itemId;
    this.qtyPerPerson = qtyPerPerson;
    this.measureUnitName = measureUnitName;
    this.measureFactor = measureFactor;
  }
}

export interface EntitlementFillLine {
  readonly itemId: string;
  readonly unitName: string;
  readonly qty: number;
}

export interface EntitlementFillResult {
  readonly lines: readonly EntitlementFillLine[];
  readonly shortages: readonly string[];
}

// MISSING: lib/domain/entitlements.dart
export class EntitlementFill {
  private constructor() {}

  // MISSING: lib/domain/entitlements.dart
  static compute(_args: {
    readonly entitlements: readonly Entitlement[];
    readonly groups: EntitlementGroups;
    readonly strength: number;
    readonly days: number;
    readonly stock: Record<string, number>;
    readonly exists: (id: string) => boolean;
  }): EntitlementFillResult {
    return { lines: [], shortages: [] };
  }
}
