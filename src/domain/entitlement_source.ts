// MISSING: lib/domain/entitlement_source.dart (المرحلة 15)
// بديل صوري أدنى لمصدر الاستحقاق الفعّال دون اختراع منطق.

import type { EntitlementGroups } from './entitlement_groups';

export type ActiveEntitlementTuple = readonly [
  itemId: string,
  itemName: string,
  qtyPerPerson: number,
];

// MISSING: lib/domain/entitlement_source.dart
export class ActiveEntitlements {
  readonly summary: string;

  constructor(summary = '') {
    this.summary = summary;
  }

  // MISSING: lib/domain/entitlement_source.dart
  static of(
    _entries: readonly ActiveEntitlementTuple[],
    _groups: EntitlementGroups,
  ): ActiveEntitlements {
    return new ActiveEntitlements('');
  }
}
