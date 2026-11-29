/// من أين يحتسب الصرف والتحويل الاستحقاق — يُقال للمستخدم صراحةً.
///
/// الشكوى (2026-10-25): «المعيار» في نسب الاستحقاق «إدخالٌ يدوي» ولم يُدخَل مقرر،
/// والصرف يحتسب الاستحقاق مع ذلك. والسبب مصدران لا يمسّهما اختيار المعيار:
/// **مقررات الأصناف** المحفوظة (بدمجٍ سابق أو استيراد Excel)، و**مجموعات الاستحقاق**
/// بمقررها الشهري. فهذا الملخّص يُعرض بجوار كل احتسابٍ تلقائي وفي نسب الاستحقاق.

import { EntitlementGroups } from './entitlement_groups';

export type ActiveEntitlementTuple = readonly [string, string, number];

export class ActiveEntitlements {
  /// أصنافٌ لها مقررٌ فرديّ موجب (والعضو في مجموعةٍ لا يُعدّ — مجموعته تغلبه).
  readonly itemNames: readonly string[];

  /// مجموعاتٌ لها مقررٌ شهريّ موجب.
  readonly groupNames: readonly string[];

  constructor({
    itemNames = [],
    groupNames = [],
  }: {
    readonly itemNames?: readonly string[];
    readonly groupNames?: readonly string[];
  } = {}) {
    this.itemNames = itemNames;
    this.groupNames = groupNames;
  }

  get isEmpty(): boolean {
    return this.itemNames.length === 0 && this.groupNames.length === 0;
  }

  /// [rates] (معرّف الصنف، اسمه، مقرره الشهري للفرد).
  static of(
    rates: Iterable<ActiveEntitlementTuple>,
    groups: EntitlementGroups,
  ): ActiveEntitlements {
    const members = groups.memberIds;
    const itemNames: string[] = [];
    for (const [id, name, qty] of rates) {
      if (qty > 0 && !members.has(id)) {
        itemNames.push(name.trim().length === 0 ? id : name.trim());
      }
    }
    const groupNames: string[] = [];
    for (const g of groups.groups) {
      if (g.monthlyPerPerson > 0) groupNames.push(g.name);
    }
    return new ActiveEntitlements({ itemNames, groupNames });
  }

  private static _sample(names: readonly string[]): string {
    return names.length <= 4
      ? names.join('، ')
      : `${names.slice(0, 4).join('، ')} و${names.length - 4} غيرها`;
  }

  /// سطرٌ واحد يقول المصدرين بعدّهما وأمثلةٍ منهما.
  get summary(): string {
    if (this.isEmpty) {
      return 'لا مقررات فعّالة: لا صنف له مقرر في «نسب الاستحقاق» ولا مجموعة استحقاق بمقرر.';
    }
    const parts: string[] = [];
    if (this.itemNames.length > 0) {
      parts.push(
        `مقررات أصناف (${this.itemNames.length}): ${ActiveEntitlements._sample(this.itemNames)}`,
      );
    }
    if (this.groupNames.length > 0) {
      parts.push(
        `مجموعات استحقاق (${this.groupNames.length}): ${ActiveEntitlements._sample(this.groupNames)}`,
      );
    }
    return parts.join(' — ');
  }
}
