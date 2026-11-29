// MISSING: lib/domain/meal_plan.dart (المرحلة 15)
// بديل صوري أدنى لتوقيعات خطة الوجبات مع إعادة تصدير الرموز الحقيقية من standard_rations.ts.

import type { DateSpan } from './date_span';
import { StandardRations, StdOverrides, type StandardMap } from './standard_rations';

export { DateSpan } from './date_span';
export {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdCap,
  StdCapGuard,
  StdIngredient,
  StdLink,
  StdMealLine,
  StdMeasure,
  StdOverrides,
  StdPlanDay,
  StdPlanKind,
  StdSeasons,
  StdSubstitutionRule,
  StdTemplate,
  StdTune,
  StdUnitGuess,
  type StandardIngredient,
} from './standard_rations';

export interface MealPlanRequirement {
  readonly itemId: string;
  readonly baseQty: number;
}

// MISSING: lib/domain/meal_plan.dart
export class MealType {
  private constructor() {}

  static readonly breakfast = StandardRations.breakfast;
  static readonly lunch = StandardRations.lunch;
  static readonly dinner = StandardRations.dinner;
  static readonly suhoor = StandardRations.suhoor;
  static readonly iftar = StandardRations.iftar;

  // MISSING: lib/domain/meal_plan.dart
  static label(meal: string): string {
    switch (meal) {
      case MealType.breakfast:
        return 'الإفطار';
      case MealType.lunch:
        return 'الغداء';
      case MealType.dinner:
        return 'العشاء';
      case MealType.suhoor:
        return 'السحور';
      case MealType.iftar:
        return 'إفطار رمضان';
      default:
        return meal;
    }
  }
}

// MISSING: lib/domain/meal_plan.dart
export class MealPlanRules {
  private constructor() {}

  // MISSING: lib/domain/meal_plan.dart
  static ymd(d: Date): string {
    return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
