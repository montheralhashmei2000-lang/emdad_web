import { describe, expect, it } from 'vitest';
import { VarianceLevel, VarianceSummary } from '../entitlement_actual';
import {
  MealType,
  StandardMealPlan,
  StandardRations,
  StdPlanDay,
  StdPlanKind,
  StdTemplate,
} from '../meal_plan';
import {
  BomItemEntry,
  DispensePolicy,
  SmartRationDispenserLogic,
} from '../ration_dispenser';
import { MealHeadcount } from '../strength';
import { CarryAlert, CarryPackInfo } from '../unit_carry';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// القوالب الموسمية، وتجميع مؤشر الانحراف، وتنبيه الكسور المتجمّعة، وترك
/// المرحَّل حتى يقرّر الأمين، وقوة وجبتي رمضان.
describe('meal_templates_test', () => {
  const totals = (
    days: readonly StdPlanDay[],
    { meal = null }: { readonly meal?: string | null } = {},
  ): Record<string, number> => StandardMealPlan.perPersonTotals(days, { meal });

  describe('القوالب الموسمية', () => {
    it('القياسي كما كان: generate بلا قالب = القالب القياسي', () => {
      const a = StandardMealPlan.generate(
        StdPlanKind.month31,
        new Date(2026, 0, 3),
      );
      const b = StandardMealPlan.generate(
        StdPlanKind.month31,
        new Date(2026, 0, 3),
        { template: StdTemplate.standard },
      );
      expect(totals(a)).toEqual(totals(b));
    });

    it('رمضان وجبتان فقط: السحور وإفطار رمضان، والماء تسع عبوات', () => {
      const week = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 9, 24),
        { template: StdTemplate.ramadan },
      );
      expect(week).toHaveLength(7);
      for (const d of week) {
        expect(new Set(Object.keys(d.meals))).toEqual(
          new Set([MealType.suhoor, MealType.iftar]),
        );
      }
      expectCloseTo(totals(week)['water'], 7 * 2.97, 1e-9);
      // الإفطار يبدأ بالتمر والشوربة ثم البروتين والأرز، والسحور البقوليات والجبن والتونة.
      const sat = week[0];
      const iftar = Object.fromEntries(
        sat.meals[MealType.iftar]!.map((l) => [l.key, l.qty]),
      );
      expect([
        iftar['dates'],
        iftar['lentils'],
        iftar['chicken'],
        iftar['rice'],
      ]).toEqual([50, 30, 275, 166]);
      const suhoor = Object.fromEntries(
        sat.meals[MealType.suhoor]!.map((l) => [l.key, l.qty]),
      );
      expect([
        suhoor['fava'],
        suhoor['beans'],
        suhoor['cheeseTri'],
        suhoor['tuna'],
      ]).toEqual([90, 60, 1, 58]);
      expect(
        [iftar['flour'], suhoor['flour']],
        'نصف الخبز لكل وجبة',
      ).toEqual([166.5, 166.5]);
    });

    it('الصيفي: الليمون مضاعف والطماطم ظهرًا، والبروتين والماء كما هما', () => {
      const std = StandardMealPlan.generate(
        StdPlanKind.daily,
        new Date(2026, 9, 26),
      );
      const summer = StandardMealPlan.generate(
        StdPlanKind.daily,
        new Date(2026, 9, 26),
        { template: StdTemplate.summer },
      );
      const s = totals(summer);
      expect(s['lemon'], 'الإثنين: ٧٥ × ٢').toBe(150);
      expect(totals(summer, { meal: MealType.lunch })['tomato']).toBe(100);
      expect('tomato' in totals(summer, { meal: MealType.breakfast })).toBe(
        false,
      );
      expect([s['chicken'], s['water']]).toEqual([
        totals(std)['chicken'],
        totals(std)['water'],
      ]);
      expect(summer).toHaveLength(1);
      expect(summer[0].label).toContain('صيفي');
    });

    it('الميدان: لا لحوم ولا خضار طازجة سريعة التلف، وبدائلها المعلّبة', () => {
      const week = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 9, 24),
        { template: StdTemplate.field },
      );
      const t = totals(week);
      for (const fresh of [
        'chicken',
        'meat',
        'zucchini',
        'okra',
        'eggplant',
        'tomato',
      ]) {
        expect(fresh in t, fresh).toBe(false);
      }
      expect(
        StandardMealPlan.countMeals(week, StandardRations.lunch, 'tuna'),
        'علبةٌ مكان كل بروتين',
      ).toBe(7);
      expect(t['dates'], 'التمر ×١٫٥').toBe(7 * 75);
      expect(t['cheeseTri'], 'الجبن المثلث ×٢').toBe(8);
    });

    it('على مدى خطةٍ قائمة: يغطي الأيام كلها بدورة الأسبوع', () => {
      const days = StandardMealPlan.forSpan(
        StdTemplate.ramadan,
        new Date(2026, 9, 24),
        10,
      );
      expect(days).toHaveLength(10);
      expect(days[days.length - 1].date).toBe('2026-11-02');
      expect(days[7].label, 'اليوم الثامن يعود إلى السبت').toBe(days[0].label);
      const month = StandardMealPlan.forSpan(
        StdTemplate.standard,
        new Date(2026, 0, 3),
        31,
      );
      expect(month).toHaveLength(31);
      expect(month[30].label).toBe('الإثنين');
    });

    it('التمر مكوّنٌ قياسي بديله المربى', () => {
      const dates = StandardRations.of('dates')!;
      expect([dates.critical, dates.substituteKey]).toEqual([false, 'jam']);
    });
  });

  describe('تجميع مؤشر الانحراف', () => {
    it('يجمع السجلات لكل صنف ويحكم على المجموع، والسجل بلا معيار يُعدّ وحده', () => {
      const s = VarianceSummary.of([
        {
          itemId: 'rice',
          itemName: 'أرز',
          unitName: 'كجم',
          standard: 50,
          actual: 52,
        },
        {
          itemId: 'rice',
          itemName: 'أرز',
          unitName: 'كجم',
          standard: 50,
          actual: 60,
        },
        {
          itemId: 'oil',
          itemName: 'زيت',
          unitName: 'لتر',
          standard: 10,
          actual: 8,
        },
        {
          itemId: 'salt',
          itemName: 'ملح',
          unitName: 'كجم',
          standard: 2,
          actual: 2,
        },
        {
          itemId: 'x',
          itemName: 'بلا',
          unitName: '',
          standard: 0,
          actual: 5,
        },
      ]);
      expect(s.unjudged).toBe(1);
      expect(
        s.lines.map((l) => l.itemId),
        'الأحمر ثم الأصفر ثم الأخضر',
      ).toEqual(['rice', 'oil', 'salt']);
      const rice = s.lines[0];
      expect([rice.standard, rice.actual, rice.level, rice.records]).toEqual([
        100,
        112,
        VarianceLevel.overIssued,
        2,
      ]);
      expect(s.lines[1].level).toBe(VarianceLevel.underIssued);
      expect(s.counts[VarianceLevel.normal]).toBe(1);
    });

    it('الحدود من السياسة', () => {
      const s = VarianceSummary.of(
        [
          {
            itemId: 'rice',
            itemName: 'أرز',
            unitName: 'كجم',
            standard: 100,
            actual: 108,
          },
        ],
        { tolerance: 10 },
      );
      expect(s.lines).toHaveLength(1);
      expect(s.lines[0].level).toBe(VarianceLevel.normal);
    });
  });

  describe('الكسور المتجمّعة', () => {
    const carton = (_id: string): CarryPackInfo => ({
      name: 'تونة',
      unit: 'علبة',
      factor: 24,
      packUnit: 'كرتون',
    });

    it('التنبيه لما بلغ عبوةً كاملة وحده، بعددها وما يبقى', () => {
      const alerts = CarryAlert.from({ a: 13, b: 50 }, { packOf: carton });
      expect(alerts).toHaveLength(1);
      expect([
        alerts[0].itemId,
        alerts[0].packs,
        alerts[0].remainder,
      ]).toEqual(['b', 2, 2]);
    });

    it('المحرّك يترك المرحَّل ويجمع عليه فرق التقريب حين لا يقرّر الأمين الإضافة', () => {
      const tuna = new BomItemEntry({
        itemId: 'tuna',
        itemName: 'تونة',
        unit: 'علبة',
        qtyPerPerson: 1,
        currentStock: 500,
        carryIn: 13,
        packFactor: 24,
        packUnit: 'كرتون',
      });
      const keep = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [tuna],
        headcount: 37,
        policy: new DispensePolicy({ wholePacks: true }),
        addCarried: false,
      });
      expect(keep.deductions).toHaveLength(1);
      expect([
        keep.deductions[0].actualDeducted,
        keep.deductions[0].carryOut,
      ]).toEqual([24, 26]);
      expect(keep.warnings).toHaveLength(0);
      const add = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [tuna],
        headcount: 37,
        policy: new DispensePolicy({ wholePacks: true }),
      });
      expect(add.deductions).toHaveLength(1);
      expect([
        add.deductions[0].actualDeducted,
        add.deductions[0].carryOut,
      ]).toEqual([48, 2]);
    });
  });

  it('قوة وجبتي رمضان تُحفظ وتُقرأ كبقية الوجبات', () => {
    const m = MealHeadcount.of(300, {
      [MealType.iftar]: 290,
      [MealType.dinner]: 100,
    });
    expect([
      m.forMeal(MealType.iftar),
      m.forMeal(MealType.suhoor),
      m.forMeal(MealType.dinner),
    ]).toEqual([290, 300, 100]);
    expect(m.isExplicit(MealType.iftar)).toBe(true);
    expect(
      MealType.all.indexOf(MealType.suhoor) <
        MealType.all.indexOf(MealType.breakfast),
    ).toBe(true);
    expect(MealType.label(MealType.iftar)).toBe('إفطار رمضان');
  });
});
