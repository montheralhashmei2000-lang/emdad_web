import { describe, expect, it } from 'vitest';
import {
  ActualRow,
  VarianceIndicator,
  VarianceLevel,
} from '../entitlement_actual';
import { IssueLineCheck, IssueRules, IssueVerdict } from '../issue_rules';
import {
  BomItemEntry,
  DeductionKind,
  DispensePolicy,
  SmartRationDispenserLogic,
} from '../ration_dispenser';
import {
  RuleDecision,
  ruleDecisionWorst,
  RulesEngine,
} from '../rules_engine';
import { MealHeadcount } from '../strength';
import { FractionCarry } from '../unit_carry';
import { DaysOfSupply, WarehouseLimits } from '../warehouse_limits';

/// محرّك صرف الوجبة، والقرار بثلاث درجات، والحدود بأيام الكفاية، وترحيل الكسور،
/// ومؤشر الانحراف، وقوة الوجبات.
describe('ration_dispenser_test', () => {
  const fish = ({
    stock = 100,
    tuna = 100,
    critical = true,
  }: {
    readonly stock?: number;
    readonly tuna?: number;
    readonly critical?: boolean;
  } = {}): BomItemEntry =>
    new BomItemEntry({
      itemId: 'fish',
      itemName: 'سمك',
      unit: 'كجم',
      qtyPerPerson: 0.25,
      currentStock: stock,
      isCritical: critical,
      substituteItemId: 'tuna',
      substituteItemName: 'تونة',
      substituteUnit: 'كجم',
      substituteQtyPerPerson: 0.15,
      substituteStock: tuna,
    });

  describe('محرّك صرف الوجبة', () => {
    it('الرصيد الكافي يُصرف معياريًا كاملًا', () => {
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [fish()],
        headcount: 200,
      });
      expect(ev.canProceed).toBe(true);
      expect(ev.deductions).toHaveLength(1);
      expect(ev.deductions[0].actualDeducted).toBe(50);
      expect(ev.deductions[0].newStock).toBe(50);
    });

    it('الأصل لا يكفي ⇒ البديل كاملًا (سلوك المرجع)', () => {
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [fish({ stock: 10 })],
        headcount: 200,
      });
      expect(ev.canProceed).toBe(true);
      expect(ev.deductions).toHaveLength(1);
      const d = ev.deductions[0];
      expect([
        d.itemId,
        d.actualDeducted,
        d.isSubstituted,
        d.substituteForId,
      ]).toEqual(['tuna', 30, true, 'fish']);
      expect(d.note).toContain('بديل تلقائي');
      expect(ev.warnings).toHaveLength(1);
      expect(ev.warnings[0]).toContain('تم استبدال');
    });

    it('بالاستكمال: يُصرف المتاح من الأصل ويُستكمل العجز بالبديل', () => {
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [fish({ stock: 40 })],
        headcount: 200,
        policy: new DispensePolicy({ mixSubstitute: true }),
      });
      // الحاجة ٥٠ سمكًا: ٤٠ منه والعشرة الباقية (الخُمس) تونةً = ٣٠ × ٠٫٢ = ٦.
      expect(ev.totalsByItem).toEqual({ fish: 40, tuna: 6 });
      expect(ev.warnings).toHaveLength(1);
      expect(ev.warnings[0]).toContain('استُكمل');
    });

    it('الحرج بلا بديل يكفي يوقف الوجبة', () => {
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [fish({ stock: 10, tuna: 5 })],
        headcount: 200,
      });
      expect(ev.canProceed).toBe(false);
      expect(ev.criticalErrors).toHaveLength(1);
      expect(ev.criticalErrors[0]).toContain('عجز أساسي في (سمك)');
    });

    it('التكميلي الناقص يُصرف منه المتاح ولا يوقف الوجبة', () => {
      const cumin = new BomItemEntry({
        itemId: 'cumin',
        itemName: 'كمون',
        unit: 'كجم',
        qtyPerPerson: 0.001,
        currentStock: 0.05,
        isCritical: false,
      });
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [cumin],
        headcount: 200,
      });
      expect(ev.canProceed).toBe(true);
      expect(ev.deductions).toHaveLength(1);
      expect(ev.deductions[0].actualDeducted).toBe(0.05);
      expect(ev.deductions[0].kind).toBe(DeductionKind.partial);
      expect(ev.warnings).toHaveLength(1);
      expect(ev.warnings[0]).toContain('تكميلي غير حرج');
    });

    it('رصيدٌ جارٍ: سطران للصنف نفسه لا يُعتمدان على الرصيد مرتين', () => {
      const flour = new BomItemEntry({
        itemId: 'flour',
        itemName: 'دقيق',
        unit: 'كجم',
        qtyPerPerson: 0.15,
        currentStock: 40,
      });
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [flour, flour],
        headcount: 200,
      });
      // كلٌّ يحتاج ٣٠ والرصيد ٤٠: الأول يكفي والثاني لا.
      expect(ev.canProceed).toBe(false);
      expect(ev.totalsByItem['flour']).toBe(30);
    });

    it('البديل الذي هو مكوّنٌ آخر لا يُصرف من رصيدٍ مستهلَك', () => {
      const tuna = new BomItemEntry({
        itemId: 'tuna',
        itemName: 'تونة',
        unit: 'كجم',
        qtyPerPerson: 0.1,
        currentStock: 30,
      });
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [tuna, fish({ stock: 0, tuna: 30 })],
        headcount: 200,
      });
      // التونة الأولى تأخذ ٢٠ فيبقى ١٠، والبديل يحتاج ٣٠.
      expect(ev.canProceed).toBe(false);
    });

    it('الهدر يُضاف فوق الحاجة', () => {
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [fish()],
        headcount: 200,
        wastePercentage: 0.1,
      });
      expect(ev.deductions).toHaveLength(1);
      expect(ev.deductions[0].actualDeducted).toBe(55);
    });

    it('بلا مكوّنات يُرفض التقييم', () => {
      expect(() =>
        SmartRationDispenserLogic.evaluateMealBom({
          bomItems: [],
          headcount: 10,
        }),
      ).toThrow(RangeError);
    });

    it('سياسة الصرف تُحفظ وتُقرأ، والقيم المقلوبة تعود إلى الافتراضي', () => {
      const p = new DispensePolicy({
        wastePct: 5,
        wholePacks: true,
        supplyDays: 10,
        criticalDays: 4,
      });
      const back = DispensePolicy.fromMap(p.toMap());
      expect([
        back.wastePct,
        back.wholePacks,
        back.supplyDays,
        back.criticalDays,
      ]).toEqual([5, true, 10, 4]);
      expect(
        DispensePolicy.fromMap({ supplyDays: 3, criticalDays: 5 }).supplyDays,
      ).toBe(7);
    });
  });

  describe('العبوات الكاملة وترحيل الكسور', () => {
    it('٣٧ علبة بكرتون ٢٤ ⇒ كرتون ويُرحَّل ١٣، ثم يكتمل كرتونٌ ثانٍ من المرحَّل', () => {
      const first = FractionCarry.settle({
        need: 37,
        carryIn: 0,
        available: 500,
        packFactor: 24,
        wholePacks: true,
      });
      expect([
        first.issuedBase,
        first.carryOut,
        first.packs,
        first.addedWholeUnit,
      ]).toEqual([24, 13, 1, false]);
      const second = FractionCarry.settle({
        need: 37,
        carryIn: 13,
        available: 500,
        packFactor: 24,
        wholePacks: true,
      });
      expect([
        second.issuedBase,
        second.carryOut,
        second.packs,
        second.addedWholeUnit,
      ]).toEqual([48, 2, 2, true]);
    });

    it('بلا عبوات يُسوّى المرحَّل كله', () => {
      const s = FractionCarry.settle({ need: 10, carryIn: 3, available: 100 });
      expect([s.issuedBase, s.carryOut]).toEqual([13, 0]);
    });

    it('المحرّك يبلّغ إضافة العبوة من المرحَّل', () => {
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
      const ev = SmartRationDispenserLogic.evaluateMealBom({
        bomItems: [tuna],
        headcount: 37,
        policy: new DispensePolicy({ wholePacks: true }),
      });
      expect(ev.deductions).toHaveLength(1);
      const d = ev.deductions[0];
      expect([d.actualDeducted, d.carryOut, d.packs]).toEqual([48, 2, 2]);
      expect(ev.warnings).toHaveLength(1);
      expect(ev.warnings[0]).toContain('عبوةٌ كاملة');
    });

    it('المرحَّل يسقط بإغلاق الشهر وبالجرد المعتمد', () => {
      expect(FractionCarry.window('2026-10-20')).toBe('2026-10-01');
      expect(FractionCarry.alive('2026-09-30', '2026-10-02'), 'شهرٌ سابق').toBe(
        false,
      );
      expect(
        FractionCarry.window('2026-10-20', {
          lastStocktakeClosed: '2026-10-15',
        }),
      ).toBe('2026-10-16');
      expect(
        FractionCarry.alive('2026-10-14', '2026-10-20', {
          lastStocktakeClosed: '2026-10-15',
        }),
      ).toBe(false);
      expect(
        FractionCarry.alive('2026-10-17', '2026-10-20', {
          lastStocktakeClosed: '2026-10-15',
        }),
      ).toBe(true);
      // جردٌ في شهرٍ سابق لا يغيّر نافذة هذا الشهر.
      expect(
        FractionCarry.window('2026-10-20', {
          lastStocktakeClosed: '2026-09-28',
        }),
      ).toBe('2026-10-01');
    });
  });

  describe('القرار بثلاث درجات', () => {
    it('ضمن المقرر والرصيد آمن ⇒ يمر', () => {
      const v = IssueRules.judge(
        new IssueLineCheck({
          itemId: 'rice',
          issuedBase: 40,
          balanceBefore: 1000,
          reorderLevel: 300,
          criticalLevel: 120,
          entitledBase: 50,
        }),
      );
      expect(v.decision).toBe(RuleDecision.pass);
      expect(v.reasons).toEqual([]);
    });

    it('تحت حد إعادة الطلب ⇒ تنبيه بمبرر', () => {
      const v = IssueRules.judge(
        new IssueLineCheck({
          itemId: 'rice',
          issuedBase: 40,
          balanceBefore: 320,
          reorderLevel: 300,
          criticalLevel: 120,
        }),
      );
      expect(v.decision).toBe(RuleDecision.softWarningRequiresReason);
    });

    it('تجاوز الاستحقاق تجاوزًا طفيفًا ⇒ تنبيه، وفوق الهامش ⇒ قفل', () => {
      const j = (already: number): IssueVerdict =>
        IssueRules.judge(
          new IssueLineCheck({
            itemId: 'rice',
            issuedBase: 30,
            balanceBefore: 1000,
            entitledBase: 100,
            alreadyIssuedBase: already,
          }),
        );
      expect(j(70).decision).toBe(RuleDecision.pass);
      expect(j(75).decision).toBe(RuleDecision.softWarningRequiresReason);
      expect(j(90).decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
    });

    it('يمس المخزون الحرج ⇒ قفل بتوقيع الآمر', () => {
      const v = IssueRules.judge(
        new IssueLineCheck({
          itemId: 'rice',
          issuedBase: 40,
          balanceBefore: 150,
          reorderLevel: 300,
          criticalLevel: 120,
        }),
      );
      expect(v.decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
      expect(v.reasons).toHaveLength(1);
      expect(v.reasons[0]).toContain('الاستراتيجي');
    });

    it('الأشدّ يغلب', () => {
      expect(
        ruleDecisionWorst([
          RuleDecision.pass,
          RuleDecision.hardLockRequiresOwnerSign,
          RuleDecision.softWarningRequiresReason,
        ]),
      ).toBe(RuleDecision.hardLockRequiresOwnerSign);
    });

    it('قواعد الجهة: warn تنبيه وlock قفل وblock منع، وnotify كما كان', () => {
      const engine = new RulesEngine();
      const r = engine.run(
        "IF stock('أرز') < 100 THEN warn('الأرز قارب حد الطلب')\n" +
          "IF stock('سكر') < 10 THEN lock('السكر مخزون استراتيجي')\n" +
          "IF qty() > 0 THEN notify('صرف')",
        { stockMap: { أرز: 50, سكر: 5 }, qty: 3 },
      );
      expect(r.warnings).toEqual(['الأرز قارب حد الطلب']);
      expect(r.locks).toEqual(['السكر مخزون استراتيجي']);
      expect(r.notifications).toEqual(['صرف']);
      expect(r.blocked).toBe(false);
      expect(r.decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
    });
  });

  describe('أيام الكفاية', () => {
    it('الحد الديناميكي = حاجة الفرد × القوة × الأيام، والحرج × ٣', () => {
      // ٠٫٢ كجم أرز للفرد يوميًا × ٥٠٠ فرد.
      const l = WarehouseLimits.supplyLevels({
        dailyPerPerson: 0.2,
        strength: 500,
        staticMin: 100,
      });
      expect([
        l.dailyNeed,
        l.dynamicMin,
        l.reorderLevel,
        l.criticalLevel,
      ]).toEqual([100, 700, 700, 300]);
      expect(l.daysOfCover(450)).toBe(4.5);
    });

    it('الحد المضبوط أرضيةٌ لا يُنزل تحتها', () => {
      const l = WarehouseLimits.supplyLevels({
        dailyPerPerson: 0.2,
        strength: 10,
        staticMin: 100,
      });
      expect(l.reorderLevel).toBe(100);
    });

    it('بلا قوة أو حاجة لا حدّ', () => {
      expect(
        WarehouseLimits.dynamicMin({ dailyPerPerson: 0.2, strength: 0 }),
      ).toBe(0);
      expect(DaysOfSupply.none.daysOfCover(10)).toBeNull();
    });
  });

  describe('مؤشر الانحراف التمويني', () => {
    const c = (actual: number): VarianceLevel =>
      VarianceIndicator.classify({ standard: 100, actual });

    it('±٥٪ أخضر، والنقص حتى ١٥٪ يبقى ضمن المعيار', () => {
      expect(c(104)).toBe(VarianceLevel.normal);
      expect(c(96)).toBe(VarianceLevel.normal);
      expect(c(86)).toBe(VarianceLevel.normal);
    });

    it('نقصٌ فوق ١٥٪ أصفر، وزيادةٌ فوق ٥٪ حمراء', () => {
      expect(c(84)).toBe(VarianceLevel.underIssued);
      expect(c(106)).toBe(VarianceLevel.overIssued);
    });

    it('صرفٌ بلا معيار تجاوز', () => {
      expect(VarianceIndicator.classify({ standard: 0, actual: 3 })).toBe(
        VarianceLevel.overIssued,
      );
      expect(VarianceIndicator.classify({ standard: 0, actual: 0 })).toBe(
        VarianceLevel.normal,
      );
      expect(
        VarianceIndicator.deviationPct({ standard: 200, actual: 230 }),
      ).toBe(15);
    });

    it('سطر المقارنة يحمل مستواه', () => {
      const row = new ActualRow({
        itemId: 'r',
        itemName: 'أرز',
        unitName: 'كجم',
        entitled: 100,
        issued: 130,
        returned: 10,
      });
      expect(row.variance).toBe(VarianceLevel.overIssued);
      expect(
        VarianceIndicator.summary([row.variance, VarianceLevel.normal])[
          VarianceLevel.overIssued
        ],
      ).toBe(1);
    });
  });

  describe('قوة الوجبات', () => {
    it('الوجبة بلا عدد تأخذ قوة اليوم', () => {
      const m = new MealHeadcount({ dayTotal: 300, dinnerHeadcount: 240 });
      expect([
        m.forMeal('BREAKFAST'),
        m.forMeal('LUNCH'),
        m.forMeal('DINNER'),
      ]).toEqual([300, 300, 240]);
      expect(m.isExplicit('DINNER')).toBe(true);
      expect(MealHeadcount.validate(-1)).not.toBeNull();
    });
  });
});
