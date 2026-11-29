import { describe, expect, it } from 'vitest';
import { StandardScale } from '../entitlements';
import {
  StandardMealPlan,
  StandardRations,
  StdOverrides,
  StdPlanDay,
  StdPlanKind,
  StdTemplate,
  StdTune,
} from '../standard_rations';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// تعديل كميات القوالب الجاهزة، ونطاقات طباعة قائمة الطعام، وحراسة نسب الاستحقاق.
describe('standard_tune_test', () => {
  const qtyOf = (
    days: readonly StdPlanDay[],
    meal: string,
    key: string,
  ): number => days[0].meals[meal]!.find((l) => l.key === key)!.qty;

  describe('تعديل القوالب', () => {
    const sat = new Date(2026, 0, 3);

    it('بلا تعديل: الناتج هو الافتراضي حرفيًّا', () => {
      const a = StandardMealPlan.generate(StdPlanKind.weekly, sat);
      const b = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        overrides: StdOverrides.none,
      });
      expect(StandardMealPlan.perPersonTotals(a)).toEqual(
        StandardMealPlan.perPersonTotals(b),
      );
    });

    it('النسبة العامة تضرب كل كمية', () => {
      const o = StdOverrides.none.with_(
        StdTemplate.standard,
        new StdTune({ pct: 50 }),
      );
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        overrides: o,
      });
      expect(qtyOf(days, StandardRations.lunch, 'rice')).toBe(83);
      expect(qtyOf(days, StandardRations.lunch, 'chicken')).toBe(137.5);
    });

    it('الكمية المخصّصة تغلب النسبة العامة وتوحَّد في أيام الأسبوع', () => {
      const o = StdOverrides.none.with_(
        StdTemplate.standard,
        new StdTune({
          pct: 50,
          qty: { [StdTune.key(StandardRations.lunch, 'rice')]: 120 },
        }),
      );
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        overrides: o,
      });
      for (const d of days) {
        expect(
          d.meals[StandardRations.lunch]!.find((l) => l.key === 'rice')!.qty,
        ).toBe(120);
      }
    });

    it('صفرٌ يُسقط السطر', () => {
      const o = StdOverrides.none.with_(
        StdTemplate.standard,
        new StdTune({
          qty: { [StdTune.key(StandardRations.dinner, 'tea')]: 0 },
        }),
      );
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        overrides: o,
      });
      expect(
        days[0].meals[StandardRations.dinner]!.some((l) => l.key === 'tea'),
      ).toBe(false);
    });

    it('الصيفي يتبع تعديل القياسي ثم تُطبَّق معاملاته', () => {
      const o = StdOverrides.none.with_(
        StdTemplate.standard,
        new StdTune({
          qty: { [StdTune.key(StandardRations.lunch, 'lemon')]: 50 },
        }),
      );
      // الإثنين ٢٠٢٦-٠١-٠٥: ليمونه ٥٠ بالتعديل، ثم ×٢ في الصيف.
      const summer = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 0, 5),
        { template: StdTemplate.summer, overrides: o },
      );
      expect(qtyOf(summer, StandardRations.lunch, 'lemon')).toBe(100);
    });

    it('تعديل رمضان لا يمسّ القياسي', () => {
      const o = StdOverrides.none.with_(
        StdTemplate.ramadan,
        new StdTune({ pct: 50 }),
      );
      const std = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        overrides: o,
      });
      const base = StandardMealPlan.generate(StdPlanKind.weekly, sat);
      expect(StandardMealPlan.perPersonTotals(std)).toEqual(
        StandardMealPlan.perPersonTotals(base),
      );
      const ram = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        template: StdTemplate.ramadan,
        overrides: o,
      });
      const ramBase = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        template: StdTemplate.ramadan,
      });
      expectCloseTo(
        StandardMealPlan.perPersonTotals(ram)['rice']! * 2,
        StandardMealPlan.perPersonTotals(ramBase)['rice']!,
        1e-6,
      );
    });

    it('المقرر الشهري المقترح يتبع التعديل', () => {
      const base = StandardScale.monthlyStd()['sugar']!;
      const o = StdOverrides.none.with_(
        StdTemplate.standard,
        new StdTune({ pct: 50 }),
      );
      expectCloseTo(
        StandardScale.monthlyStd({ overrides: o })['sugar']!,
        base / 2,
        1e-6,
      );
    });

    it('قراءة معدَّلٍ تالف تعيد الافتراضي ولا ترمي', () => {
      expect(
        StdOverrides.fromMap({ standard: { pct: 9000 } }).byTemplate,
      ).toEqual({});
      expect(StdOverrides.fromMap({ standard: 'x' }).byTemplate).toEqual({});
      expect(
        StdOverrides.fromMap({
          standard: {
            pct: 80,
            qty: { 'LUNCH|rice': 150, 'LUNCH|nope': 1, bad: 2 },
          },
        }).of(StdTemplate.standard).qty,
      ).toEqual({ 'LUNCH|rice': 150.0 });
    });

    it('الكتالوج يعرض مكوّنات كل وجبة بكمياتها الافتراضية', () => {
      const c = StdOverrides.catalog(StdTemplate.standard);
      expect(
        c[StandardRations.lunch]!.find((l) => l.key === 'rice')!.qty,
      ).toBe(166);
      expect(Object.keys(c)).toEqual(
        expect.arrayContaining([
          StandardRations.breakfast,
          StandardRations.lunch,
          StandardRations.dinner,
        ]),
      );
      expect(Object.keys(StdOverrides.catalog(StdTemplate.ramadan))).toContain(
        StandardRations.iftar,
      );
    });
  });

  describe('حفظ التعديل', () => {
    // MISSING: lib/data/repos/meal_dispatch_repo.dart
    it.skip('يُحفظ ويُقرأ ويُدقَّق، وإعادة الافتراضي تمحوه', () => {});

    // MISSING: lib/data/repos/meal_dispatch_repo.dart
    it.skip('نسبة خارج المدى تُرفض ولا تُحفظ', () => {});

    // MISSING: lib/data/repos/daily_repo.dart
    it.skip('نسب الاستحقاق: كميةٌ سالبة ومعاملٌ صفري يُصحَّحان', () => {});

    // MISSING: lib/data/repos/meal_plan_repo.dart
    it.skip('الخطة الخاصة بالمرفق تغلب الخطة العامة المتداخلة', () => {});
  });

  describe('نطاقات الطباعة', () => {
    // MISSING: lib/domain/meal_plan.dart (MealPrintScope, MealEntry)
    it.skip('وجبة واحدة', () => {});

    // MISSING: lib/domain/meal_plan.dart (MealPrintScope, MealEntry)
    it.skip('يوم واحد مرتّبًا بالوجبة', () => {});

    // MISSING: lib/domain/meal_plan.dart (MealPrintScope, MealEntry)
    it.skip('أسبوع: سبعة أيام من التاريخ ولا يتجاوزها', () => {});

    // MISSING: lib/domain/meal_plan.dart (MealPrintScope, MealEntry)
    it.skip('الخطة كلها', () => {});
  });
});
