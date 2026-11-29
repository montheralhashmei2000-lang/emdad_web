import { describe, expect, it } from 'vitest';
import { Entitlement, EntitlementEngine } from '../entitlements';
import {
  OfficialCapCheck,
  OfficialMerge,
  OfficialOrderPlanner,
  OfficialRationCalculator,
  OfficialRationItemSpec,
  OfficialRationLineResult,
  OfficialUnit,
  PackRounding,
  RationCycle,
  RationPlanConfig,
  RationStandard,
  RationVariant,
} from '../official_rations';
import {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdLink,
  StdPlanDay,
  StdPlanKind,
  StdSeasons,
  StdTemplate,
} from '../standard_rations';
import { PackCarry } from '../unit_carry';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// معيارا الاستحقاق الرسميان: أرقام الجداول بالمعادلة الرسمية، والدورات، والدمج
/// على أصناف الجهة، والعبوات والتقريب، ومطابقة خطط الوجبات لسقف المعيار.
describe('official_rations_test', () => {
  const d32 = RationStandard.detailed32;
  const c27 = RationStandard.compact27;
  const s32 = (code: string): OfficialRationItemSpec => d32.specOf(code)!;
  const s27 = (code: string): OfficialRationItemSpec => c27.specOf(code)!;

  describe('المعادلة الرسمية — جدول الـ٣٢ صنفًا (٣١ يومًا)', () => {
    const line = (code: string): OfficialRationLineResult =>
      OfficialRationCalculator.computeLine({
        spec: s32(code),
        headcount: 7000,
        periodRatio: 1,
      });

    it('الفول: ٣٩٬٠٦٠ كجم = ٤٬٠٦٨٫٧٥ كرتون', () => {
      const r = line('legumes');
      expect([r.totalUnitQty, r.totalPacksExact]).toEqual([39060, 4068.75]);
      expect([r.wholePacksFloor, r.wholePacksCeil, r.carryFraction]).toEqual([
        4068, 4069, 0.75,
      ]);
    });

    it('الأرز: ٣٦٬٠٢٢ كجم = ٩٠٠٫٥٥ كيس', () => {
      const r = line('rice');
      expect([r.totalUnitQty, r.totalPacksExact]).toEqual([36022, 900.55]);
    });

    it('الدقيق: ٧٢٬٢٦١ كجم = ١٬٦٠٥٫٨ كيس (٤٥ كجم)', () => {
      const r = line('flour');
      expect([r.totalUnitQty, r.totalPacksExact]).toEqual([72261, 1605.8]);
    });

    it('الدجاج: ٤٢٬٦٢٣ كجم = ٥٬٣٢٧٫٨٧٥ كرتون', () => {
      const r = line('chicken');
      expect([r.totalUnitQty, r.totalPacksExact]).toEqual([42623, 5327.875]);
    });

    it('الليمون بعدد صرف ٢: ١٣٬٩٤٤ كجم', () => {
      const r = line('lemon');
      expect([r.issueMultiplier, r.perPersonQty, r.totalUnitQty]).toEqual([
        2, 1.992, 13944,
      ]);
    });

    it('سعة العبوة المختارة: دقيق ٥٠ كجم ودبة زيت ٢٠ لتر', () => {
      const f = OfficialRationCalculator.computeLine({
        spec: s32('flour'),
        headcount: 7000,
        periodRatio: 1,
        pack: s32('flour').packs[1],
      });
      expectCloseTo(f.totalPacksExact, 72261 / 50, 1e-6);
      expect(s32('oil').packs.map((p) => p.size)).toEqual([17, 20]);
    });
  });

  describe('المعادلة الرسمية — جدول الـ٢٧ صنفًا (٣٠ يومًا)', () => {
    const line = (
      code: string,
      v: RationVariant = RationVariant.primary,
    ): OfficialRationLineResult =>
      OfficialRationCalculator.computeFor({
        spec: s27(code),
        headcount: 8000,
        days: 30,
        variant: v,
      });

    it('البقوليات: ١٠ علب للفرد ⇒ ٣٬٣٣٣٫٣٣ كرتون', () => {
      expectCloseTo(line('legumesCan').totalPacksExact, 3333.33, 0.01);
    });

    it('الأرز ٨٠٠ كيس، والدقيق ١٬٤٤٠ كيس، والدجاج ٣٢٬٠٠٠ كجم', () => {
      expect(line('rice').totalPacksExact).toBe(800);
      expect(line('flour').totalPacksExact).toBe(1440);
      expect(line('chicken').totalUnitQty).toBe(32000);
    });

    it('المعدل البديل («أو» في الجدول)', () => {
      expect(
        line('rice', RationVariant.alternate).totalPacksExact,
        '٤٫٥ كجم للفرد',
      ).toBe(900);
      expect(
        line('flour', RationVariant.alternate).totalPacksExact,
        'لا بديل له',
      ).toBe(1440);
    });
  });

  describe('الدورات', () => {
    it('الجدول التفصيلي: ٣٠ و٣١ من عمودَيه، وما سواهما من معدل الواحد والثلاثين', () => {
      const c = s32('chicken');
      expect(c.perPersonForDays(31)).toBe(6.089);
      expect(c.perPersonForDays(30), 'رقم الجدول كما هو').toBe(5.775);
      expectCloseTo(
        c.perPersonForDays(7),
        1.375,
        0.001,
        'حصة الأسبوع: ٢٧٥ × ٥',
      );
      expectCloseTo(
        c.perPersonForDays(15),
        6.089 / 2,
        1e-9,
        'نصف شهر الجدول',
      );
      expectCloseTo(s32('rice').perPersonForDays(1), 0.166, 1e-6);
    });

    it('الجدول المدمج: ٣٠ يومًا أساسه', () => {
      expect(s27('rice').perPersonForDays(15)).toBe(2);
      expectCloseTo(s27('rice').perPersonForDays(31), (4 / 30) * 31, 1e-9);
      expectCloseTo(
        s27('rice').perPersonForDays(7, { variant: RationVariant.alternate }),
        (4.5 / 30) * 7,
        1e-9,
      );
    });

    it('عمود الواحد والثلاثين = حصة الأسبوع × ٣١ ÷ ٧ في كل سطر (والبامية مصحَّحة)', () => {
      for (const s of d32.specs) {
        if (s.weeklyFrequency === 0) continue;
        const weekly =
          (s.singleServeGramsOrCount * s.weeklyFrequency) / s.stdPerUnit;
        expectCloseTo(
          (s.monthly31! * 7) / 31,
          weekly,
          weekly * 0.005 + 1e-6,
          s.itemName,
        );
      }
      expect(s32('okra').monthly31).toBe(s32('eggplant').monthly31);
    });

    it('نصف شهري وأسبوعي ويومي للقوة', () => {
      const half = OfficialRationCalculator.computeFor({
        spec: s32('rice'),
        headcount: 100,
        days: 15,
      });
      expectCloseTo(half.totalUnitQty, (5.146 / 2) * 100, 0.01);
      const day = OfficialRationCalculator.computeFor({
        spec: s32('water'),
        headcount: 100,
        days: 1,
      });
      expect(day.totalUnitQty, '٩ عبوات للفرد').toBe(900);
      expect(day.totalPacksExact, 'كرتون ٤٠ حبة').toBe(22.5);
    });
  });

  describe('التقريب والعبوات', () => {
    it('ثلاث سياسات', () => {
      expect(PackRounding.exactFraction.apply(4068.75)).toEqual({
        packs: 4068.75,
        carry: 0.0,
      });
      expect(PackRounding.wholeWithCarry.apply(4068.75)).toEqual({
        packs: 4068.0,
        carry: 0.75,
      });
      expect(PackRounding.ceilWholePack.apply(4068.75)).toEqual({
        packs: 4069.0,
        carry: 0.0,
      });
      expect(PackRounding.ceilWholePack.apply(800)).toEqual({
        packs: 800.0,
        carry: 0.0,
      });
    });

    it('المرحَّل يكمل عبوةً فتُصرف', () => {
      expect(PackCarry.split(4068.75, { carryIn: 0.5 })).toEqual({
        whole: 4069,
        carry: 0.25,
      });
      expect(
        PackRounding.wholeWithCarry.apply(0.4, { carryIn: 0.7 }),
      ).toEqual({
        packs: 1.0,
        carry: 0.1,
      });
    });
  });

  describe('الإعدادات', () => {
    it('تُحفظ وتُقرأ، واليدوي هو الافتراضي', () => {
      expect(new RationPlanConfig().isManual).toBe(true);
      const c = new RationPlanConfig({
        standard: RationStandard.compact27,
        cycle: RationCycle.half15,
        variant: RationVariant.alternate,
        rounding: PackRounding.wholeWithCarry,
        packChoice: { 'detailed32.oil': 1, 'detailed32.flour': 1 },
      });
      const r = RationPlanConfig.fromMap(c.toMap());
      expect([r.standard, r.cycle, r.variant, r.rounding]).toEqual([
        c.standard,
        c.cycle,
        c.variant,
        c.rounding,
      ]);
      expect(r.packOf(d32, s32('oil')).label).toBe('دبة ٢٠ لتر');
      expect(r.packOf(d32, s32('flour')).size).toBe(50);
      expect(r.packOf(d32, s32('rice')).size).toBe(40);
    });

    it('قيمٌ تالفة تعود إلى الافتراضي', () => {
      const r = RationPlanConfig.fromMap({
        standard: 'x',
        cycle: 'y',
        packs: { 'detailed32.oil': 9, 'nope.rice': 0, 'detailed32.flour': 1 },
      });
      expect([r.isManual, r.cycle]).toEqual([true, RationCycle.month30]);
      expect(r.packChoice).toEqual({ 'detailed32.flour': 1 });
      expect(RationPlanConfig.fromMap('bad').isManual).toBe(true);
    });

    it('المعدلات البديلة للجدول المدمج وحده', () => {
      const c = new RationPlanConfig({ variant: RationVariant.alternate });
      expect(c.variantFor(d32)).toBe(RationVariant.primary);
      expect(c.variantFor(c27)).toBe(RationVariant.alternate);
    });
  });

  describe('دمج المعيار على أصناف الجهة', () => {
    const map = new StandardMap({
      fava: new StdLink({ itemId: 'i-fava', perBase: 1000 }),
      beans: new StdLink({ itemId: 'i-fava', perBase: 1000 }),
      peas: new StdLink({ itemId: 'i-peas', perBase: 1000 }),
      lemon: new StdLink({ itemId: 'i-lemon', perBase: 1000 }),
      water: new StdLink({ itemId: 'i-water', perBase: 0.33 }),
      chicken: new StdLink({ itemId: 'i-chicken', perBase: 1000 }),
      pasta: new StdLink({ itemId: 'i-pasta', perBase: 1000 }),
    });

    it('لدورة ٣١ يومًا: صرف ٣١ يومًا من المقرر المحفوظ يعطي رقم الجدول', () => {
      const m = OfficialMerge.suggestions({
        standard: d32,
        cycle: RationCycle.month31,
        map,
      });
      const fava = m.byItem['i-fava']!;
      expectCloseTo(fava.monthlyBase, 5.4, 1e-9, '٥٫٥٨ × ٣٠ ÷ ٣١');
      const r = EntitlementEngine.compute({
        entitlement: new Entitlement({
          itemId: 'i-fava',
          qtyPerPerson: fava.monthlyBase,
        }),
        persons: 1,
        days: 31,
      });
      expect(r.totalBaseQty).toBe(5.58);
      expect(m.specsOf['i-fava']).toHaveLength(1);
      expect(
        m.specsOf['i-fava']![0].itemCode,
        'الفول والفاصوليا سطرٌ واحد في الجدول',
      ).toBe('legumes');
    });

    it('لدورة ٣٠ يومًا: رقم عمود الثلاثين كما هو، وعدد الصرف داخلٌ فيه', () => {
      const m = OfficialMerge.suggestions({
        standard: d32,
        cycle: RationCycle.month30,
        map,
      });
      expect(m.byItem['i-chicken']!.monthlyBase).toBe(5.775);
      expect(m.byItem['i-lemon']!.monthlyBase, '٠٫٩ × ٢').toBe(1.8);
      expect(m.byItem['i-water']!.monthlyBase, 'الصنف بالعبوة ٣٣٠ مل').toBe(
        270,
      );
      expect(m.byItem['i-chicken']!.isCritical).toBe(true);
      expect(m.byItem['i-lemon']!.isCritical).toBe(false);
    });

    it('البزالياء المعلبة بديلٌ جزئي للفول وزنًا بوزن، ولا مقرر لها', () => {
      const m = OfficialMerge.suggestions({
        standard: d32,
        cycle: RationCycle.month30,
        map,
      });
      expect([
        m.byItem['i-fava']!.substituteItemId,
        m.byItem['i-fava']!.substituteRatio,
      ]).toEqual(['i-peas', 1.0]);
      expect('i-peas' in m.byItem).toBe(false);
    });

    it('ما لم يُربط يُذكر، والبديل يدخل حين لا يُربط أصله', () => {
      const m = OfficialMerge.suggestions({
        standard: c27,
        cycle: RationCycle.month30,
        map,
      });
      expect(m.byItem['i-pasta']!.monthlyBase, 'الشعيرية غير مربوطة').toBe(0.4);
      expect(m.unlinked.map((s) => s.itemCode)).not.toContain('vermicelli');
      expect(m.unlinked.map((s) => s.itemCode)).toContain('rice');
      const both = OfficialMerge.suggestions({
        standard: c27,
        cycle: RationCycle.month30,
        map: new StandardMap({
          ...map.links,
          vermicelli: new StdLink({ itemId: 'i-verm', perBase: 1000 }),
        }),
      });
      expect('i-pasta' in both.byItem, 'الأصل مربوط').toBe(false);
      expect(both.byItem['i-verm']!.monthlyBase).toBe(0.08);
    });

    it('الجدول المدمج: علبة البقوليات ٤٥٠ جم بوحدة أساس الكيلو', () => {
      const m = OfficialMerge.suggestions({
        standard: c27,
        cycle: RationCycle.month30,
        map,
      });
      expect(m.byItem['i-fava']!.monthlyBase).toBe(4.5);
      const alt = OfficialMerge.suggestions({
        standard: c27,
        cycle: RationCycle.month30,
        variant: RationVariant.alternate,
        map,
      });
      expect(alt.byItem['i-chicken']!.monthlyBase).toBe(4.2);
    });
  });

  describe('طلبية الإعاشة من المعيار', () => {
    const map = new StandardMap({
      chicken: new StdLink({ itemId: 'c', perBase: 1000 }),
      rice: new StdLink({ itemId: 'r', perBase: 1000 }),
    });
    const units = (id: string): readonly OfficialUnit[] =>
      id === 'c'
        ? [
            { name: 'كجم', factor: 1, isBase: true },
            { name: 'كرتون', factor: 8, isBase: false },
          ]
        : [{ name: 'كجم', factor: 1, isBase: true }];

    it('بوحدة العبوة متى وُجدت، وبالكسر المرحَّل بسياسة التقريب', () => {
      const p = OfficialOrderPlanner.plan({
        standard: d32,
        config: new RationPlanConfig({ rounding: PackRounding.wholeWithCarry }),
        headcount: 7000,
        days: 31,
        map,
        unitsOf: units,
      });
      const c = p.lines.find((l) => l.itemId === 'c')!;
      expect([c.unitName, c.qty, c.carry, c.inPacks]).toEqual([
        'كرتون',
        5327.0,
        0.875,
        true,
      ]);
      expect(c.baseQty).toBe(42623);
      const r = p.lines.find((l) => l.itemId === 'r')!;
      expect(
        [r.unitName, r.qty, r.inPacks],
        'لا وحدة كيس ٤٠ للصنف',
      ).toEqual(['كجم', 36022.0, false]);
      expect(p.unlinked.map((s) => s.itemCode)).toContain('flour');
    });
  });

  describe('خطط الوجبات وسقف المعيار', () => {
    const sat = new Date(2026, 0, 3);
    const totals = (d: readonly StdPlanDay[]): Record<string, number> =>
      StandardMealPlan.perPersonTotals(d);
    const group = (
      t: Record<string, number>,
      s: OfficialRationItemSpec,
    ): number => s.allKeys.reduce((a, k) => a + (t[k] ?? 0), 0);

    it('أسبوع القالب القياسي = حصة الأسبوع الرسمية في كل سطر، لا زيادة', () => {
      const t = totals(StandardMealPlan.generate(StdPlanKind.weekly, sat));
      for (const s of d32.specs) {
        if (s.weeklyFrequency === 0) continue;
        expectCloseTo(
          group(t, s),
          s.singleServeGramsOrCount * s.weeklyFrequency,
          1e-6,
          s.itemName,
        );
      }
    });

    it('لا تجاوز في القياسي ورمضان والصيفي، أسبوعًا وشهرًا', () => {
      for (const tpl of [
        StdTemplate.standard,
        StdTemplate.ramadan,
        StdTemplate.summer,
      ]) {
        for (const kind of [StdPlanKind.weekly, StdPlanKind.month31]) {
          const days = StandardMealPlan.generate(kind, sat, {
            template: tpl,
            caps: OfficialCapCheck.capsFor(kind.days),
          });
          expect(
            OfficialCapCheck.check(days),
            `${tpl.name} ${kind.name}`,
          ).toEqual([]);
        }
      }
    });

    it('حارس السقف: أيّ يوم بداية وأيّ دورة طويلة، ولا غداء يفقد بروتينه', () => {
      for (let off = 0; off < 7; off++) {
        const start = new Date(2026, 0, 3 + off);
        for (const tpl of [
          StdTemplate.standard,
          StdTemplate.ramadan,
          StdTemplate.summer,
        ]) {
          for (const kind of [
            StdPlanKind.halfMonth,
            StdPlanKind.monthly,
            StdPlanKind.month31,
          ]) {
            const days = StandardMealPlan.generate(kind, start, {
              template: tpl,
              caps: OfficialCapCheck.capsFor(kind.days),
            });
            const why = `${off} ${tpl.name} ${kind.name}`;
            expect(days).toHaveLength(kind.days);
            expect(OfficialCapCheck.check(days), why).toEqual([]);
            const main =
              tpl === StdTemplate.ramadan
                ? StandardRations.iftar
                : StandardRations.lunch;
            for (const d of days) {
              const keys = new Set(d.meals[main]!.map((l) => l.key));
              expect(
                keys.has('chicken') || keys.has('meat'),
                `${d.date} ${why}`,
              ).toBe(true);
            }
          }
        }
      }
    });

    it('ثلاثون يومًا من السبت: ١٢ عشاء تونة و٢١ غداء دجاج كعمود الثلاثين', () => {
      const days = StandardMealPlan.generate(StdPlanKind.monthly, sat, {
        caps: OfficialCapCheck.capsFor(30),
      });
      const c = (meal: string, k: string): number =>
        StandardMealPlan.countMeals(days, meal, k);
      expect(c(StandardRations.dinner, 'tuna'), '٠٫٦٩٦ كجم ÷ ٥٨ جم').toBe(12);
      expect(c(StandardRations.lunch, 'chicken'), '٥٫٧٧٥ كجم ÷ ٢٧٥ جم').toBe(
        21,
      );
      expect(StandardMealPlan.perPersonTotals(days)['meat']).toBeLessThanOrEqual(
        3000,
      );
      expect(
        StandardMealPlan.countMeals(days, StandardRations.lunch, 'meat'),
        'يسقط لحم عشاء الجمعة لا الغداء',
      ).toBe(9);
      const unguarded = StandardMealPlan.generate(StdPlanKind.monthly, sat);
      expect(
        StandardMealPlan.countMeals(unguarded, StandardRations.dinner, 'tuna'),
        'بلا حارس',
      ).toBe(13);
    });

    it('رمضان بالسقف نفسه: كل سطرٍ كالقياسي، والشوربة من البقوليات', () => {
      const std = totals(StandardMealPlan.generate(StdPlanKind.weekly, sat));
      const ram = totals(
        StandardMealPlan.generate(StdPlanKind.weekly, sat, {
          template: StdTemplate.ramadan,
        }),
      );
      for (const s of d32.specs) {
        expectCloseTo(group(ram, s), group(std, s), 1e-6, s.itemName);
      }
      expect(ram['lentils']).toBe(7 * StdSeasons.soupLentils);
    });

    it('الصيفي: الليمون مضاعف بعدد صرفه، والطماطم كلها ظهرًا', () => {
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        template: StdTemplate.summer,
      });
      const t = totals(days);
      expect(t['lemon']).toBe(2 * 225);
      expect(
        StandardMealPlan.perPersonTotals(days, {
          meal: StandardRations.lunch,
        })['tomato'],
      ).toBe(700);
      expectCloseTo(t['water'], 7 * 2.97, 1e-6);
    });

    it('الميدان: بدائل جافة للطازج، والتونة فوق سقفها ظاهرةٌ في الفحص', () => {
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        template: StdTemplate.field,
      });
      const t = totals(days);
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
      expectCloseTo(t['peas'], 3 * 74 + 6 * 36, 1e-6);
      expect(
        OfficialCapCheck.check(days).map((e) => e.spec.itemCode),
      ).toContain('tuna');
    });

    it('مكوّنٌ خارج الجدول يُذكر', () => {
      const days = StandardMealPlan.generate(StdPlanKind.weekly, sat, {
        template: StdTemplate.ramadan,
      });
      expect(
        OfficialCapCheck.outside(days),
        'العدس من «فول / بقوليات»',
      ).toEqual([]);
      expect(
        OfficialCapCheck.outside(days, { standard: c27 }),
      ).toEqual([]);
    });
  });
});
