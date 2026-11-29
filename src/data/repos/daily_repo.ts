// MISSING: lib/data/repos/daily_repo.dart (المرحلة 12)
// بديل صوري أدنى لمستودع التشغيل اليومي والاستحقاقات دون اختراع منطق.

import type { AppDatabase, KitchenLog } from '../db/app_database';
import type { Entitlement, Strength } from '../db/tables/daily_tables';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import type { StrengthCalculator } from '../../domain/strength';

export type DailyEntitlement = Entitlement;

// MISSING: lib/data/repos/daily_repo.dart
export class StrengthEntry {
  readonly unitId: string;
  readonly unitName: string;
  readonly campName: string;
  readonly soldierCount: number;
  readonly officerCount: number;
  readonly pct: number;
  readonly mode: string;

  constructor({
    unitId,
    unitName = '',
    campName = '',
    soldierCount,
    officerCount = 0,
    pct = 0,
    mode = 'detail',
  }: {
    readonly unitId: string;
    readonly unitName?: string;
    readonly campName?: string;
    readonly soldierCount: number;
    readonly officerCount?: number;
    readonly pct?: number;
    readonly mode?: string;
  }) {
    this.unitId = unitId;
    this.unitName = unitName;
    this.campName = campName;
    this.soldierCount = soldierCount;
    this.officerCount = officerCount;
    this.pct = pct;
    this.mode = mode;
  }
}

// MISSING: lib/data/repos/daily_repo.dart
export class DailyRepo {
  constructor(readonly db: AppDatabase) {}

  // MISSING: lib/data/repos/daily_repo.dart
  async entitlements(): Promise<DailyEntitlement[]> {
    return [];
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async saveEntitlement(_params: {
    readonly itemId: string;
    readonly itemName: string;
    readonly qtyPerPerson: number;
    readonly measureUnitName: string;
    readonly measureFactor: number;
    readonly notes?: string;
    readonly isCritical?: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteRatio?: number;
  }): Promise<void> {}

  // MISSING: lib/data/repos/daily_repo.dart
  async entitlementGroups(): Promise<EntitlementGroups> {
    return EntitlementGroups.none;
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async saveEntitlementGroups(
    _groups: EntitlementGroups,
    _options?: { readonly actor?: string },
  ): Promise<string | null> {
    return null;
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async strengths(_options?: {
    readonly date?: string;
    readonly campId?: string;
  }): Promise<Strength[]> {
    return [];
  }

  // MISSING: lib/data/repos/daily_repo.dart
  async saveCampStrength(_params: {
    readonly campId: string;
    readonly date: string;
    readonly rows: readonly StrengthEntry[];
    readonly createdBy?: string;
  }): Promise<void> {}

  // MISSING: lib/data/repos/daily_repo.dart
  async deleteCampStrength(_params: {
    readonly campId: string;
    readonly date: string;
  }): Promise<void> {}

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
