import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../data/db/app_database';
import { NativeDatabase } from '../../data/db/sqlite_driver';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { MealPlanRepo } from '../../data/repos/meal_plan_repo';
import { StandardScale } from '../entitlements';
import {
  DateSpan,
  MealEntry,
  MealPlanType,
  MealPrintScope,
  MealType,
  StandardMealPlan,
  StandardRations,
  StdOverrides,
  StdPlanDay,
  StdPlanKind,
  StdTemplate,
  StdTune,
} from '../meal_plan';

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
    let db: AppDatabase;

    beforeEach(() => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
    });

    afterEach(async () => {
      await db.close();
    });

    it('يُحفظ ويُقرأ ويُدقَّق، وإعادة الافتراضي تمحوه', async () => {
      const repo = new MealDispatchRepo(db);
      expect(
        await repo.saveTemplateTune(StdTemplate.standard, new StdTune({ pct: 70 })),
      ).toBeNull();
      expect((await repo.standardOverrides()).of(StdTemplate.standard).pct).toBe(
        70,
      );
      const audit = await db.select(db.auditLogs).get();
      expect(audit.some((a) => a.action === 'ration.template_tune')).toBe(true);
      expect(
        await repo.saveTemplateTune(StdTemplate.standard, StdTune.none),
      ).toBeNull();
      expect((await repo.standardOverrides()).byTemplate).toEqual({});
    });

    it('نسبة خارج المدى تُرفض ولا تُحفظ', async () => {
      const repo = new MealDispatchRepo(db);
      expect(
        await repo.saveTemplateTune(StdTemplate.standard, new StdTune({ pct: 5 })),
      ).not.toBeNull();
      expect((await repo.standardOverrides()).byTemplate).toEqual({});
    });

    it('نسب الاستحقاق: كميةٌ سالبة ومعاملٌ صفري يُصحَّحان', async () => {
      const daily = new DailyRepo(db);
      await daily.saveEntitlement({
        itemId: 'i1',
        itemName: 'أرز',
        qtyPerPerson: -5,
        measureUnitName: 'كجم',
        measureFactor: 0,
      });
      const all = await daily.entitlements();
      expect(all).toHaveLength(1);
      expect(all[0].qtyPerPerson).toBe(0);
      expect(all[0].measureFactor).toBe(1);
    });

    it('الخطة الخاصة بالمرفق تغلب الخطة العامة المتداخلة', async () => {
      const plans = new MealPlanRepo(db);
      const general = await plans.savePlan({
        name: 'عامة',
        planType: MealPlanType.custom,
        span: new DateSpan('2026-10-01', '2026-10-31'),
      });
      const own = await plans.savePlan({
        name: 'خاصة',
        planType: MealPlanType.custom,
        span: new DateSpan('2026-10-01', '2026-10-31'),
        facilityId: 'k1',
        facilityName: 'مطبخ',
      });
      for (const id of [general.planId, own.planId]) {
        await plans.addEntry({
          planId: id,
          entryDate: '2026-10-10',
          mealType: MealType.lunch,
          itemId: 'x',
          itemCode: 'X',
          itemName: 'صنف',
          unitName: 'كجم',
          factor: 1,
          qtyPerPerson: 0.1,
          isCritical: true,
        });
        expect((await plans.activate(id)).ok).toBe(true);
      }
      expect(
        (await plans.activeOn('2026-10-10', { facilityId: 'k1' }))!.plan.id,
      ).toBe(own.planId);
      expect(
        (await plans.activeOn('2026-10-10', { facilityId: 'k2' }))!.plan.id,
      ).toBe(general.planId);
    });
  });

  describe('نطاقات الطباعة', () => {
    const e = (date: string, meal: string): MealEntry =>
      new MealEntry({
        entryDate: date,
        mealType: meal,
        itemId: 'i',
        qtyPerPerson: 1,
      });
    const all = [
      e('2026-10-12', MealType.dinner),
      e('2026-10-10', MealType.lunch),
      e('2026-10-10', MealType.breakfast),
      e('2026-10-11', MealType.lunch),
      e('2026-10-18', MealType.lunch),
    ];

    it('وجبة واحدة', () => {
      const r = MealPrintScope.meal.pick(all, {
        date: '2026-10-10',
        meal: MealType.lunch,
      });
      expect(r).toHaveLength(1);
      expect(r[0].mealType).toBe(MealType.lunch);
    });

    it('يوم واحد مرتّبًا بالوجبة', () => {
      const r = MealPrintScope.day.pick(all, { date: '2026-10-10' });
      expect(r.map((x) => x.mealType)).toEqual([
        MealType.breakfast,
        MealType.lunch,
      ]);
    });

    it('أسبوع: سبعة أيام من التاريخ ولا يتجاوزها', () => {
      const r = MealPrintScope.week.pick(all, { date: '2026-10-10' });
      expect(r.map((x) => x.entryDate)).toEqual([
        '2026-10-10',
        '2026-10-10',
        '2026-10-11',
        '2026-10-12',
      ]);
    });

    it('الخطة كلها', () => {
      expect(MealPrintScope.plan.pick(all)).toHaveLength(5);
    });
  });
});
