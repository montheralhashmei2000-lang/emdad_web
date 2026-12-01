import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
  GroupSplit,
} from '../../../domain/entitlement_groups';
import { ActiveEntitlements } from '../../../domain/entitlement_source';
import {
  DishMealSet,
  DishMenu,
  DishPlanEngine,
  DishPlanResult,
  DishRate,
  MealDish,
} from '../../../domain/meal_dishes';
import {
  StandardMap,
  StandardPlanBuilder,
  StandardRations,
  StdCatalogItem,
  StdLink,
  StdMealLine,
  StdPlanDay,
} from '../../../domain/meal_plan';
import { AppDatabase, MealPlansCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo } from '../catalog_repo';
import { DailyRepo } from '../daily_repo';
import { MealPlanRepo } from '../meal_plan_repo';
import { SettingsRepo } from '../settings_repo';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// الطبق الأساسي لكل يومٍ ووجبة، والكميات من الاستحقاق (قرار المالك 2026-10-25).
describe('meal_dishes_test', () => {
  const item = (id: string): StdCatalogItem =>
    new StdCatalogItem({ id, code: id, name: `صنف ${id}`, baseUnit: 'وحدة' });
  const b = StandardRations.breakfast;
  const l = StandardRations.lunch;
  const d = StandardRations.dinner;
  const dates = Array.from(
    { length: 30 },
    (_, idx) => `2026-11-${String(idx + 1).padStart(2, '0')}`,
  );

  const sumOf = (r: DishPlanResult, itemId: string): number =>
    r.entries
      .filter((e) => e.entry.itemId === itemId)
      .reduce((s, e) => s + e.entry.qtyPerPerson, 0);

  describe('محرّك الأطباق', () => {
    const menu = new DishMenu({
      dishes: [
        new MealDish({
          id: 'cream',
          name: 'قشطة',
          meals: [b],
          components: ['cream'],
        }),
        new MealDish({
          id: 'ch',
          name: 'جبن وحلاوة',
          components: ['cheese', 'halawa'],
        }),
      ],
    });

    it('مكوّن الطبق: مستحق المدة مقسومًا على مرات تقديمه — والمجموع = الاستحقاق', () => {
      const slots: Record<string, string[]> = {};
      for (const day of dates.slice(0, 5)) {
        slots[DishPlanEngine.slotKey(day, b)] = ['cream'];
      }
      const r = DishPlanEngine.build({
        dates,
        set: DishMealSet.standard,
        slots,
        menu,
        rates: [new DishRate({ key: 'cream', name: 'قشطة', monthly: 10 })],
        groups: EntitlementGroups.none,
        map: StandardMap.empty,
        itemOf: item,
      });
      const cream = r.entries.filter((e) => e.entry.itemId === 'cream');
      expect(cream).toHaveLength(5);
      expect(
        cream.every(
          (e) => e.entry.qtyPerPerson === 2 && e.entry.mealType === b,
        ),
      ).toBe(true);
      expect(sumOf(r, 'cream')).toBe(10);
    });

    it('مكوّن طبقٍ له مقرر ولم يُقدَّم يُذكر، ومكوّنٌ بلا مقرر لا يُولَّد', () => {
      const r = DishPlanEngine.build({
        dates,
        set: DishMealSet.standard,
        slots: { [DishPlanEngine.slotKey(dates[0], d)]: ['ch'] },
        menu,
        rates: [
          new DishRate({ key: 'cream', name: 'قشطة', monthly: 10 }),
          new DishRate({ key: 'cheese', name: 'جبن', monthly: 600 }),
        ],
        groups: EntitlementGroups.none,
        map: StandardMap.empty,
        itemOf: item,
      });
      expect(r.unserved).toEqual(['قشطة']);
      expect(sumOf(r, 'cheese'), 'كل الجبن في العشاء الوحيد').toBe(600);
      expect(r.notes).toHaveLength(1);
      expect(r.notes[0]).toContain('بلا مقرر');
    });

    it('التوابع: المقرر اليومي على الوجبات بأوزان أساس القالب للصنف المربوط', () => {
      // الدقيق: ١٦٦٫٥ إفطارًا و١٦٦٫٥ عشاءً في القالب ⇒ مناصفة، ولا غداء.
      const map = new StandardMap({
        flour: new StdLink({ itemId: 'flour', perBase: 1000 }),
      });
      const r = DishPlanEngine.build({
        dates: dates.slice(0, 2),
        set: DishMealSet.standard,
        slots: {},
        menu: DishMenu.empty,
        rates: [new DishRate({ key: 'flour', name: 'دقيق', monthly: 30 })],
        groups: EntitlementGroups.none,
        map,
        itemOf: item,
      });
      const day1 = r.entries.filter((e) => e.entry.entryDate === dates[0]);
      expect(
        Object.fromEntries(
          day1.map((e) => [e.entry.mealType, e.entry.qtyPerPerson]),
        ),
      ).toEqual({ [b]: 0.5, [d]: 0.5 });
      expect(sumOf(r, 'flour')).toBe(2);
    });

    it('أوزان التوابع المعدَّلة تغلب التلقائي، وتابعٌ بلا ربطٍ يُوزَّع بالتساوي', () => {
      const r = DishPlanEngine.build({
        dates: [dates[0]],
        set: DishMealSet.standard,
        slots: {},
        menu: new DishMenu({
          baseWeights: {
            tea: { [b]: 1, [d]: 3 },
          },
        }),
        rates: [
          new DishRate({ key: 'tea', name: 'شاي', monthly: 30 }),
          new DishRate({ key: 'salt', name: 'ملح', monthly: 9 }),
        ],
        groups: EntitlementGroups.none,
        map: StandardMap.empty,
        itemOf: item,
      });
      expect(
        Object.fromEntries(
          r.entries
            .filter((e) => e.entry.itemId === 'tea')
            .map((e) => [e.entry.mealType, e.entry.qtyPerPerson]),
        ),
      ).toEqual({ [b]: 0.25, [d]: 0.75 });
      expect(
        Object.fromEntries(
          r.entries
            .filter((e) => e.entry.itemId === 'salt')
            .map((e) => [e.entry.mealType, e.entry.qtyPerPerson]),
        ),
      ).toEqual({ [b]: 0.1, [l]: 0.1, [d]: 0.1 });
    });

    it('المجموعة على أصنافها بنسبها الثابتة: دقيق أبيض ٦٦٪ وأسمر ٣٤٪', () => {
      const groups = new EntitlementGroups([
        new EntitlementGroup({
          id: 'fl',
          name: 'دقيق',
          unitName: 'كجم',
          monthlyPerPerson: 30,
          split: GroupSplit.shares,
          members: [
            new GroupMember({ itemId: 'white', perBase: 50, share: 66 }),
            new GroupMember({ itemId: 'brown', perBase: 50, share: 34 }),
          ],
        }),
      ]);
      const r = DishPlanEngine.build({
        dates,
        set: DishMealSet.standard,
        slots: {},
        menu: new DishMenu({
          baseWeights: {
            'grp:fl': { [b]: 1 },
          },
        }),
        rates: [new DishRate({ key: 'grp:fl', name: 'دقيق', monthly: 30 })],
        groups,
        map: StandardMap.empty,
        itemOf: item,
      });
      // ٣٠ كجم للفرد في الشهر = ٠٫٦ كيس (٥٠ كجم)، أبيض ٦٦٪ وأسمر ٣٤٪.
      expectCloseTo(sumOf(r, 'white'), 0.396, 1e-6);
      expectCloseTo(sumOf(r, 'brown'), 0.204, 1e-6);
    });

    it('القائمة الأسبوعية تتبع يوم الأسبوع', () => {
      const m = new DishMenu({
        dishes: [new MealDish({ id: 'x', name: 'س', components: ['a'] })],
        weekly: { '0|DINNER': ['x'] },
      });
      // ٢٠٢٦-١٠-٣١ سبت.
      const slots = DishPlanEngine.slotsFromWeekly(
        ['2026-10-30', '2026-10-31', '2026-11-07'],
        DishMealSet.standard.meals,
        m,
      );
      expect(new Set(Object.keys(slots))).toEqual(
        new Set(['2026-10-31|DINNER', '2026-11-07|DINNER']),
      );
    });

    it('الإعداد يُحفظ ويُقرأ، وطبقٌ محذوف يسقط من القائمة الأسبوعية', () => {
      const m = new DishMenu({
        dishes: [
          new MealDish({ id: 'x', name: 'س', meals: [d], components: ['a'] }),
        ],
        weekly: {
          '0|DINNER': ['x', 'gone'],
        },
      });
      const back = DishMenu.fromMap(m.toMap());
      expect(back.dishes).toHaveLength(1);
      expect(back.dishes[0].meals).toEqual([d]);
      expect(back.weekly['0|DINNER']).toEqual(['x']);
    });
  });

  describe('توزيع المكوّن القياسي على مجموعته', () => {
    it('الدقيق المربوط بالأبيض يُولَّد أبيضَ وأسمرَ بحصص المجموعة', () => {
      const groups = new EntitlementGroups([
        new EntitlementGroup({
          id: 'fl',
          name: 'دقيق',
          unitName: 'كجم',
          monthlyPerPerson: 15,
          split: GroupSplit.shares,
          members: [
            new GroupMember({ itemId: 'white', perBase: 50, share: 66 }),
            new GroupMember({ itemId: 'brown', perBase: 50, share: 34 }),
          ],
        }),
      ]);
      const built = StandardPlanBuilder.build({
        days: [
          new StdPlanDay({
            date: '2026-11-01',
            label: '',
            meals: {
              BREAKFAST: [new StdMealLine('flour', 100000)],
            },
          }),
        ],
        map: new StandardMap({
          flour: new StdLink({ itemId: 'white', perBase: 50000 }),
        }),
        itemOf: item,
        groups,
      });
      const q = Object.fromEntries(
        built.entries.map((e) => [e.entry.itemId, e.entry.qtyPerPerson]),
      );
      expect(Object.keys(q).sort()).toEqual(['brown', 'white']);
      expectCloseTo(q['white'], 1.32, 1e-9, 'كيسان: ٦٦٪ و٣٤٪');
      expectCloseTo(q['brown'], 0.68, 1e-9, 'كيسان: ٦٦٪ و٣٤٪');
    });

    it('بلا مجموعة يبقى الصنف المربوط وحده كما كان', () => {
      const built = StandardPlanBuilder.build({
        days: [
          new StdPlanDay({
            date: '2026-11-01',
            label: '',
            meals: {
              BREAKFAST: [new StdMealLine('flour', 100)],
            },
          }),
        ],
        map: new StandardMap({
          flour: new StdLink({ itemId: 'white', perBase: 1000 }),
        }),
        itemOf: item,
      });
      expect(built.entries).toHaveLength(1);
      expect(built.entries[0].entry.itemId).toBe('white');
    });
  });

  it('ملخّص مصدر الاستحقاق: الأصناف والمجموعات، والعضو يُحتسب بمجموعته', () => {
    const groups = new EntitlementGroups([
      new EntitlementGroup({
        id: 'leg',
        name: 'بقوليات',
        unitName: 'كجم',
        monthlyPerPerson: 5,
        members: [new GroupMember({ itemId: 'fava', perBase: 0.4 })],
      }),
    ]);
    const a = ActiveEntitlements.of(
      [
        ['rice', 'أرز', 6],
        ['fava', 'فول', 9],
        ['salt', 'ملح', 0],
      ],
      groups,
    );
    expect(a.itemNames).toEqual(['أرز']);
    expect(a.groupNames).toEqual(['بقوليات']);
    expect(a.summary).toContain('مقررات أصناف (1): أرز');
    expect(a.summary).toContain('مجموعات استحقاق (1): بقوليات');
    expect(ActiveEntitlements.of([], EntitlementGroups.none).summary).toContain(
      'لا مقررات فعّالة',
    );
  });

  describe('خطة الأطباق في القاعدة', () => {
    let db: AppDatabase;
    let repo: MealPlanRepo;

    beforeEach(async () => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
      repo = new MealPlanRepo(db);
      const c = new CatalogRepo(db);
      await c.saveItem({
        id: 'cream',
        code: 'C1',
        name: 'قشطة',
        baseUnit: 'حبة',
      });
      await c.saveItem({
        id: 'tea',
        code: 'T1',
        name: 'شاي',
        baseUnit: 'كجم',
      });
      await new DailyRepo(db).saveEntitlement({
        itemId: 'cream',
        itemName: 'قشطة',
        qtyPerPerson: 10,
        measureUnitName: 'حبة',
        measureFactor: 1,
      });
      await new DailyRepo(db).saveEntitlement({
        itemId: 'tea',
        itemName: 'شاي',
        qtyPerPerson: 0.6,
        measureUnitName: 'كجم',
        measureFactor: 1,
      });
      await repo.saveDishMenu(
        new DishMenu({
          dishes: [
            new MealDish({ id: 'cr', name: 'قشطة', components: ['cream'] }),
          ],
          // السبت والإثنين صبوحًا.
          weekly: {
            '0|BREAKFAST': ['cr'],
            '2|BREAKFAST': ['cr'],
          },
        }),
      );
    });

    afterEach(async () => {
      await db.close();
    });

    const total = async (planId: string, itemId: string): Promise<number> =>
      (await repo.entries(planId))
        .filter((e) => e.itemId === itemId)
        .reduce((s, e) => s + e.qtyPerPerson, 0);

    it('توليد أسبوع، ثم تغيير طبق يومٍ يعيد التوزيع والمجموع ثابت', async () => {
      // ٢٠٢٦-١٠-٣١ سبت ⇒ السبت والإثنين: قشطة.
      const res = await repo.generateFromDishes({
        days: 7,
        set: DishMealSet.standard,
        name: 'أسبوع',
        startDate: '2026-10-31',
      });
      expect(res.result.ok, res.result.error).toBe(true);
      const id = res.result.planId;
      const cream = (await repo.entries(id)).filter((e) => e.itemId === 'cream');
      expect(new Set(cream.map((e) => e.entryDate))).toEqual(
        new Set(['2026-10-31', '2026-11-02']),
      );
      expectCloseTo(await total(id, 'cream'), (10 / 30) * 7, 1e-6);
      expectCloseTo(
        await total(id, 'tea'),
        (0.6 / 30) * 7,
        1e-4,
        'التابع يوميًّا (تقريب ست خانات لكل سطر)',
      );

      const r2 = await repo.setDishSlot({
        planId: id,
        date: '2026-11-04',
        meal: 'BREAKFAST',
        dishIds: ['cr'],
      });
      expect(r2.result.ok, r2.result.error).toBe(true);
      const after = (await repo.entries(id)).filter((e) => e.itemId === 'cream');
      expect(after).toHaveLength(3);
      expectCloseTo(
        await total(id, 'cream'),
        (10 / 30) * 7,
        1e-6,
        'المستحق نفسه على ثلاث مرات',
      );

      await repo.delete(id);
      expect(
        id in (await new SettingsRepo(db).read(MealPlanRepo.dishPlansKey)),
      ).toBe(false);
    });

    it('بلا مقررات فعّالة لا تُولَّد خطة', async () => {
      await db.delete(db.entitlements).go();
      const res = await repo.generateFromDishes({
        days: 7,
        set: DishMealSet.standard,
        name: 'س',
        startDate: '2026-10-31',
      });
      expect(res.result.ok).toBe(false);
      expect(res.result.error).toContain('لا مقررات');
    });

    it('خطة عادية ليست خطة أطباق', async () => {
      await db.into(db.mealPlans).insert(
        MealPlansCompanion.insert({
          id: 'p',
          name: 'ع',
          startDate: Value.of('2026-10-31'),
        }),
      );
      expect(await repo.dishPlan('p')).toBeNull();
    });
  });
});
