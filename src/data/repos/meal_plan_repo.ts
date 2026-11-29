// MISSING: lib/data/repos/meal_plan_repo.dart (المرحلة 15)
// بديل صوري أدنى لمستودع خطة الوجبات دون اختراع منطق.

import type { AppDatabase } from '../db/app_database';

export interface MealPlanFull {
  readonly domainEntries: readonly unknown[];
}

// MISSING: lib/data/repos/meal_plan_repo.dart
export class MealPlanRepo {
  constructor(readonly db: AppDatabase) {}

  // MISSING: lib/data/repos/meal_plan_repo.dart
  async byId(_id: string): Promise<MealPlanFull | null> {
    return null;
  }
}
