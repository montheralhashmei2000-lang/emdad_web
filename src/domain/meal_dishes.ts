// MISSING: lib/domain/meal_dishes.dart (المرحلة 15)
// بديل صوري أدنى لتوقيعات أطباق الوجبات وقائمة الأطباق الأسبوعية دون اختراع منطق.

export class MealDish {
  readonly id: string;
  readonly name: string;
  readonly meals: readonly string[];
  readonly components: readonly string[];

  constructor({
    id,
    name,
    meals = [],
    components = [],
  }: {
    readonly id: string;
    readonly name: string;
    readonly meals?: readonly string[];
    readonly components?: readonly string[];
  }) {
    this.id = id;
    this.name = name;
    this.meals = meals;
    this.components = components;
  }
}

export class DishMenu {
  readonly dishes: readonly MealDish[];
  readonly weekly: Readonly<Record<string, readonly string[]>>;
  readonly baseWeights: Readonly<Record<string, Readonly<Record<string, number>>>>;

  constructor({
    dishes = [],
    weekly = {},
    baseWeights = {},
  }: {
    readonly dishes?: readonly MealDish[];
    readonly weekly?: Readonly<Record<string, readonly string[]>>;
    readonly baseWeights?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  } = {}) {
    this.dishes = dishes;
    this.weekly = weekly;
    this.baseWeights = baseWeights;
  }

  static readonly empty = new DishMenu();

  // MISSING: lib/domain/meal_dishes.dart
  static slot(dayIndex: number, meal: string): string {
    return `${dayIndex}|${meal}`;
  }

  // MISSING: lib/domain/meal_dishes.dart
  get componentKeys(): Set<string> {
    const out = new Set<string>();
    for (const d of this.dishes) {
      for (const c of d.components) {
        out.add(c);
      }
    }
    return out;
  }
}
