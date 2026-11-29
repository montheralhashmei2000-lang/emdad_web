import { describe, expect, it } from 'vitest';
import { StandardScale } from '../entitlements';
import {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdLink,
  StdMeasure,
  StdPlanKind,
  StdUnitGuess,
} from '../standard_rations';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// المعايير القياسية: الوجبات الثلاث، ودورة الأسبوع، والخطة الشهرية وإجمالياتها،
/// وربطها بأصناف الجهة.
describe('standard_rations_test', () => {
  describe('اليوم القياسي (السبت)', () => {
    const generated = StandardMealPlan.generate(
      StdPlanKind.daily,
      new Date(2026, 9, 24),
    );
    const day = generated[0];
    const meal = (m: string): Record<string, number> =>
      Object.fromEntries(day.meals[m]!.map((l) => [l.key, l.qty]));

    it('الإفطار: نصف الخبز والشاي والسكر، والبقوليات ٩٠، والتمر ٥٠', () => {
      expect(generated).toHaveLength(1);
      const b = meal(StandardRations.breakfast);
      expect([b['fava'], b['flour'], b['yeast'], b['dates']]).toEqual([
        90, 166.5, 2, 50,
      ]);
      expect([b['tea'], b['sugar'], b['oil']]).toEqual([10, 18, 8]);
      expect(b['cheeseTri']).toBe(1);
    });

    it('الغداء: الدجاج ٢٧٥ والأرز ١٦٦ ومواد الإيدام وخضار اليوم', () => {
      const l = meal(StandardRations.lunch);
      expect([
        l['chicken'],
        l['rice'],
        l['potato'],
        l['zucchini'],
        l['eggplant'],
      ]).toEqual([275, 166, 100, 74, 36]);
      expect([l['oil'], l['paste'], l['tomato'], l['garlic']]).toEqual([
        12, 10, 60, 35,
      ]);
      expect('flour' in l, 'الدقيق للإفطار والعشاء').toBe(false);
    });

    it('اليوم: زيت ٢٧ وطماطم ١٠٠ وبصل ٤٠ وملح ١٠ وبهارات ١٠ وتسع عبوات ماء', () => {
      const t = StandardMealPlan.perPersonTotals([day]);
      expect([
        t['oil'],
        t['tomato'],
        t['onion'],
        t['salt'],
        t['spices'],
        t['pepper'],
      ]).toEqual([27, 100, 40, 10, 10, 15]);
      expect([t['flour'], t['yeast'], t['tea'], t['sugar']]).toEqual([
        333, 4, 20, 36,
      ]);
      expectCloseTo(t['water'], 9 * 0.33, 1e-9);
      expect(t['fava']! + t['beans']!).toBe(180);
    });
  });

  describe('الدورة الأسبوعية', () => {
    it('تبدأ بيوم الأسبوع لا بيوم البداية: الجمعة تبقى جمعة', () => {
      // ٢٠٢٦-١٠-٢٢ خميس.
      const week = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 9, 22),
      );
      expect(week.length).toBe(7);
      expect(week[0].label).toBe('الخميس');
      const friday = week[1];
      expect(friday.label).toBe('الجمعة');
      const dinner = Object.fromEntries(
        friday.meals[StandardRations.dinner]!.map((l) => [l.key, l.qty]),
      );
      expect(
        [dinner['meat'], dinner['fava']],
        'اللحم الثالث في عشاء الجمعة',
      ).toEqual([250, 90]);
    });

    it('البروتين: ٥ غداء دجاج، ولحمٌ ٣ (غداءان وعشاء)، وتونة ٣ عشاءات', () => {
      const week = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 9, 24),
      );
      const c = (meal: string, k: string): number =>
        StandardMealPlan.countMeals(week, meal, k);
      expect([
        c(StandardRations.lunch, 'chicken'),
        c(StandardRations.lunch, 'meat'),
      ]).toEqual([5, 2]);
      expect([
        c(StandardRations.dinner, 'meat'),
        c(StandardRations.dinner, 'tuna'),
      ]).toEqual([1, 3]);
      expect(
        c(StandardRations.lunch, 'fish'),
        'لا سمك في الجدول التفصيلي',
      ).toBe(0);
    });

    it('تناوب خضار الإيدام بأيامه', () => {
      const week = StandardMealPlan.generate(
        StdPlanKind.weekly,
        new Date(2026, 9, 24),
      );
      const on = (k: string): string[] =>
        week
          .filter((d) =>
            d.meals[StandardRations.lunch]!.some((l) => l.key === k),
          )
          .map((d) => d.label);
      expect(on('zucchini')).toEqual(['السبت', 'الثلاثاء', 'الجمعة']);
      expect(on('okra')).toEqual(['الأحد', 'الأربعاء', 'الخميس']);
      expect(on('eggplant')).toEqual(['السبت', 'الإثنين', 'الأربعاء']);
      expect(on('fruit')).toEqual(['الأحد', 'الثلاثاء', 'الجمعة']);
    });
  });

  describe('الخطط الطويلة', () => {
    it('نصف شهرية ١٥ يومًا، وشهريتان ٣٠ و٣١ تتبعان يوم الأسبوع', () => {
      expect(
        StandardMealPlan.generate(
          StdPlanKind.halfMonth,
          new Date(2026, 0, 3),
        ),
      ).toHaveLength(15);
      const m31 = StandardMealPlan.generate(
        StdPlanKind.month31,
        new Date(2026, 0, 3),
      );
      expect(m31).toHaveLength(31);
      expect(m31[28].label).toBe('السبت');
      expect(StdPlanKind.ofDays(15)).toBe(StdPlanKind.halfMonth);
      expect(StdPlanKind.ofDays(12)).toBe(StdPlanKind.monthly);
    });

    it('الشهر المرجعي: ٢١ غداء دجاج و٩ لحم، وإجماليات الفرد اليومية × ٣٠', () => {
      const month = StandardMealPlan.referenceMonth();
      expect(month.length).toBe(30);
      const c = (k: string): number =>
        StandardMealPlan.countMeals(month, StandardRations.lunch, k);
      expect([c('chicken'), c('meat')]).toEqual([21, 9]);
      const t = StandardMealPlan.perPersonTotals(month);
      expect([t['salt'], t['spices'], t['rice'], t['flour']]).toEqual([
        300, 300, 4980, 9990,
      ]);
    });

    it('المقرر القياسي اليومي = الشهري ÷ ٣٠', () => {
      expect(StandardScale.dailyStd()['salt']).toBe(10);
      expect(StandardScale.monthlyStd()['chicken']).toBe(21 * 275);
    });
  });

  describe('الربط بالأصناف والتوليد', () => {
    const map = new StandardMap({
      chicken: new StdLink({ itemId: 'i-chicken', perBase: 1000 }),
      egg: new StdLink({ itemId: 'i-egg', perBase: 1 }),
      cheeseTri: new StdLink({ itemId: 'i-tri', perBase: 1 }),
      oil: new StdLink({ itemId: 'i-oil', perBase: 1000 }),
      fava: new StdLink({ itemId: 'i-leg', perBase: 1000 }),
      beans: new StdLink({ itemId: 'i-leg', perBase: 1000 }),
    });

    // MISSING: lib/domain/meal_plan.dart (StandardPlanBuilder.build)
    it.skip('الكمية بوحدة أساس الصنف، والبديل القياسي يُكتب في السطر', () => {});

    // MISSING: lib/domain/meal_plan.dart (StandardPlanBuilder.build)
    it.skip('مكوّنان بصنفٍ واحد في وجبة يُدمجان سطرًا واحدًا', () => {});

    // MISSING: lib/domain/meal_plan.dart (StandardScale.monthlyBase -> StandardPlanBuilder.monthlyScale)
    it.skip('المقرر الشهري من الخطة يجمع المكوّنين المربوطين بصنف', () => {});

    it('الربط يُحفظ ويُقرأ، ويُسقط المفتاح المجهول والمعامل غير الموجب', () => {
      const round = StandardMap.fromMap({
        ...map.toMap(),
        unknown: { itemId: 'x', perBase: 1 },
        rice: { itemId: 'i-rice', perBase: 0 },
      });
      expect(round.linkedCount).toBe(map.linkedCount);
      expect(round['oil']!.perBase).toBe(1000);
    });

    it('تخمين المعامل من اسم الوحدة', () => {
      expect(StdUnitGuess.perBase(StdMeasure.gram, 'كجم')).toBe(1000);
      expect(StdUnitGuess.perBase(StdMeasure.gram, 'جرام')).toBe(1);
      expect(StdUnitGuess.perBase(StdMeasure.ml, 'لتر')).toBe(1000);
      expect(StdUnitGuess.perBase(StdMeasure.piece, 'طبق')).toBe(30);
      expect(
        StdUnitGuess.perBase(StdMeasure.gram, 'كرتون'),
        'لا يُخمَّن ما لا يُفهم',
      ).toBeNull();
      const id = StdUnitGuess.matchItem(StandardRations.of('rice')!, [
        { id: 'a', name: 'سكر' },
        { id: 'b', name: 'أرز بسمتي' },
      ]);
      expect(id).toBe('b');
    });
  });
});
