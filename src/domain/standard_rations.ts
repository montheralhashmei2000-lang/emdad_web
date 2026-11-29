// MISSING: lib/domain/standard_rations.dart (المرحلة 14)
// بديل صوري أدنى لتوقيعات المكوّنات القياسية دون اختراع منطق.

export interface StandardIngredient {
  readonly key: string;
  readonly aliases: readonly string[];
  readonly critical: boolean;
  readonly substituteKey: string | null;
  readonly substituteRatio: number;
}

export class StandardRations {
  private constructor() {}

  // MISSING: lib/domain/standard_rations.dart
  static readonly ingredients: readonly StandardIngredient[] = [];

  // MISSING: lib/domain/standard_rations.dart
  static of(_key: string): StandardIngredient | null {
    return null;
  }
}
