// MISSING: lib/data/repos/daily_repo.dart (المرحلة 12)
// بديل صوري أدنى لمستودع التشغيل اليومي والاستحقاقات دون اختراع منطق.

import type { AppDatabase, KitchenLog } from '../db/app_database';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import type { StrengthCalculator } from '../../domain/strength';

export interface DailyEntitlement {
  readonly itemId: string;
  readonly itemName: string;
  readonly qtyPerPerson: number;
  readonly measureUnitName: string;
  readonly measureFactor: number;
}

// MISSING: lib/data/repos/daily_repo.dart
export class DailyRepo {
  constructor(readonly db: AppDatabase) {}

  // MISSING: lib/data/repos/daily_repo.dart
  async entitlements(): Promise<DailyEntitlement[]> {
    return [];
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async entitlementGroups(): Promise<EntitlementGroups> {
    return EntitlementGroups.none;
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async calculator(): Promise<StrengthCalculator | null> {
    return null;
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async kitchenLogsBetween(
    _start: string,
    _end: string,
    _options?: { readonly facilityId?: string },
  ): Promise<KitchenLog[]> {
    return [];
  }
}
