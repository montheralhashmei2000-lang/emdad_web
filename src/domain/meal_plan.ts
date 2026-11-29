// MISSING: lib/domain/meal_plan.dart (المرحلة 15)
// بديل صوري أدنى لتوقيعات خطة الوجبات دون اختراع منطق.

import type { DateSpan } from './date_span';
export { DateSpan } from './date_span';
export { StandardRations, type StandardIngredient } from './standard_rations';

export interface StdLink {
  readonly itemId: string;
  readonly perBase: number;
}

export type StandardMap = Readonly<Record<string, StdLink>>;

export class StdOverrides {
  static readonly none = new StdOverrides();
}

export interface MealPlanRequirement {
  readonly itemId: string;
  readonly baseQty: number;
}

// MISSING: lib/domain/meal_plan.dart
export class StandardMealPlan {
  private constructor() {}

  // MISSING: lib/domain/meal_plan.dart
  static referenceMonth(_options?: { readonly overrides?: StdOverrides }): readonly unknown[] {
    return [];
  }

  // MISSING: lib/domain/meal_plan.dart
  static perPersonTotals(_entries: readonly unknown[]): Record<string, number> {
    return {};
  }
}

// MISSING: lib/domain/meal_plan.dart
export class StandardPlanBuilder {
  private constructor() {}

  // MISSING: lib/domain/meal_plan.dart
  static monthlyScale(
    _map: StandardMap,
    _options?: { readonly overrides?: StdOverrides },
  ): Record<string, number> {
    return {};
  }
}

// MISSING: lib/domain/meal_plan.dart
export class MealPlanCalc {
  private constructor() {}

  // MISSING: lib/domain/meal_plan.dart
  static requirements(_options: {
    readonly entries: readonly unknown[];
    readonly personsByDay: Readonly<Record<string, number>>;
    readonly within: DateSpan;
  }): MealPlanRequirement[] {
    return [];
  }
}
