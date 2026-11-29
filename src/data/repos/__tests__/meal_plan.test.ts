import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DateSpan,
  MealEntry,
  MealPlanCalc,
  MealPlanRules,
  MealPlanType,
  MealType,
} from '../../../domain/meal_plan';
import { AppDatabase, StrengthsCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { MealPlanRepo } from '../meal_plan_repo';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

/// خطط الوجبات: المدى، والاحتياج من القوة اليومية، والمقارنة.
describe('meal_plan_test', () => {
  let db: AppDatabase;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
  });

  afterEach(async () => {
    await db.close();
  });

  describe('مدى الخطة', () => {
    it('الأسبوعية سبعة أيام لا ثمانية', () => {
      const span = MealPlanRules.spanOf(MealPlanType.weekly, '2026-03-01');
      expect(span.end).toBe('2026-03-07');
      expect(span.days).toBe(7);
    });

    it('نصف الشهرية أربعة عشر يومًا', () => {
      expect(
        MealPlanRules.spanOf(MealPlanType.biweekly, '2026-03-01').days,
      ).toBe(14);
    });

    it('الشهرية تنتهي بآخر الشهر لا بعد ثلاثين يومًا', () => {
      // فبراير ٢٠٢٦ ثمانية وعشرون يومًا: حساب «+٣٠ يومًا» يمتد إلى مارس
      // فيتداخل مع خطته.
      const span = MealPlanRules.spanOf(MealPlanType.monthly, '2026-02-01');
      expect(span.end).toBe('2026-02-28');
      expect(span.days).toBe(28);
    });

    it('المدى المقلوب مرفوض', () => {
      expect(
        MealPlanRules.validateSpan(new DateSpan('2026-03-10', '2026-03-01')),
      ).not.toBeNull();
      expect(
        MealPlanRules.validateSpan(new DateSpan('2026-03-01', '2026-03-07')),
      ).toBeNull();
    });

    it('التقاطع يُكشف في الطرفين', () => {
      const a = new DateSpan('2026-03-01', '2026-03-07');
      expect(a.overlaps(new DateSpan('2026-03-07', '2026-03-14'))).toBe(true);
      expect(a.overlaps(new DateSpan('2026-03-08', '2026-03-14'))).toBe(false);
    });
  });

  describe('حساب الاحتياج', () => {
    it('يُضرب في قوة كل يوم لا في متوسط الفترة', () => {
      // يومان بقوة مختلفة: ١٠٠ ثم ٢٠٠، والكمية ٠٫٥ للفرد.
      // الصواب ٥٠+١٠٠ = ١٥٠. والمتوسط (١٥٠×٠٫٥×٢) يعطي ١٥٠ أيضًا هنا،
      // فيُميَّز بيوم بلا وجبة: الخطة تذكر اليوم الأول وحده.
      const entries = [
        new MealEntry({
          entryDate: '2026-03-01',
          mealType: MealType.lunch,
          itemId: 'i1',
          qtyPerPerson: 0.5,
        }),
      ];
      const needs = MealPlanCalc.requirements({
        entries,
        personsByDay: { '2026-03-01': 100, '2026-03-02': 200 },
      });
      expect(needs).toHaveLength(1);
      expect(needs[0].baseQty, 'حُسبت قوة يوم لا وجبة فيه').toBe(50);
    });

    it('يوم بلا تفريدة يُحسب صفرًا لا يُقدَّر', () => {
      const needs = MealPlanCalc.requirements({
        entries: [
          new MealEntry({
            entryDate: '2026-03-02',
            mealType: MealType.lunch,
            itemId: 'i1',
            qtyPerPerson: 2,
          }),
        ],
        personsByDay: { '2026-03-01': 100 },
      });
      expect(needs).toHaveLength(1);
      expect(needs[0].baseQty, 'قُدِّرت قوة يوم غير مسجّل').toBe(0);
    });

    it('المعامل يحوّل إلى وحدة الأساس', () => {
      const needs = MealPlanCalc.requirements({
        entries: [
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.lunch,
            itemId: 'i1',
            qtyPerPerson: 2,
            factor: 40, // كيسان × ٤٠ كجم
          }),
        ],
        personsByDay: { '2026-03-01': 10 },
      });
      expect(needs).toHaveLength(1);
      expect(needs[0].baseQty).toBe(800);
    });

    it('الأصناف تُجمَّع عبر الوجبات والأيام', () => {
      const needs = MealPlanCalc.requirements({
        entries: [
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.breakfast,
            itemId: 'i1',
            qtyPerPerson: 1,
          }),
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.dinner,
            itemId: 'i1',
            qtyPerPerson: 2,
          }),
          new MealEntry({
            entryDate: '2026-03-02',
            mealType: MealType.lunch,
            itemId: 'i1',
            qtyPerPerson: 1,
          }),
        ],
        personsByDay: { '2026-03-01': 10, '2026-03-02': 10 },
      });
      expect(needs).toHaveLength(1);
      expect(needs[0].baseQty).toBe(40);
      expect(needs[0].days, 'أيام الظهور لا عدد السطور').toBe(2);
    });
  });

  describe('مقارنة خطتين', () => {
    it('تقيس الكمية للفرد لا الإجمالي', () => {
      const diffs = MealPlanCalc.compare({
        a: [
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.lunch,
            itemId: 'رز',
            qtyPerPerson: 0.2,
            itemName: 'رز',
          }),
        ],
        b: [
          new MealEntry({
            entryDate: '2026-04-01',
            mealType: MealType.lunch,
            itemId: 'رز',
            qtyPerPerson: 0.3,
            itemName: 'رز',
          }),
        ],
      });
      const rice = diffs.find((d) => d.itemId === 'رز')!;
      expectCloseTo(rice.delta, 0.1, 0.0001);
      expectCloseTo(rice.pct, 50, 0.01);
    });

    it('الصنف الجديد والصنف المُسقَط يُميَّزان', () => {
      const diffs = MealPlanCalc.compare({
        a: [
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.lunch,
            itemId: 'old',
            qtyPerPerson: 1,
          }),
        ],
        b: [
          new MealEntry({
            entryDate: '2026-03-01',
            mealType: MealType.lunch,
            itemId: 'new',
            qtyPerPerson: 1,
          }),
        ],
      });
      expect(diffs.find((d) => d.itemId === 'old')!.onlyInA).toBe(true);
      expect(diffs.find((d) => d.itemId === 'new')!.onlyInB).toBe(true);
    });
  });

  describe('دورة الخطة', () => {
    const plan = async (start = '2026-03-01'): Promise<string> => {
      const res = await new MealPlanRepo(db).savePlan({
        name: 'خطة الأسبوع',
        planType: MealPlanType.weekly,
        span: MealPlanRules.spanOf(MealPlanType.weekly, start),
      });
      expect(res.ok, res.error).toBe(true);
      return res.planId;
    };

    const addLunch = async (id: string, date: string): Promise<void> => {
      const res = await new MealPlanRepo(db).addEntry({
        planId: id,
        entryDate: date,
        mealType: MealType.lunch,
        itemId: 'i1',
        itemCode: 'X1',
        itemName: 'رز',
        unitName: 'كجم',
        factor: 1,
        qtyPerPerson: 0.25,
      });
      expect(res.ok, res.error).toBe(true);
    };

    it('لا تُنشَّط خطة بلا وجبات', async () => {
      const id = await plan();
      const res = await new MealPlanRepo(db).activate(id);
      expect(res.ok).toBe(false);
      expect(res.error).toContain('بلا وجبات');
    });

    it('لا خطتان نشطتان على المدى نفسه', async () => {
      const repo = new MealPlanRepo(db);
      const a = await plan();
      await addLunch(a, '2026-03-01');
      expect((await repo.activate(a)).ok).toBe(true);

      const b = await plan('2026-03-04');
      await addLunch(b, '2026-03-04');
      const res = await repo.activate(b);
      expect(res.ok, 'نُشّطت خطتان تتقاطعان على المطبخ نفسه').toBe(false);
    });

    it('مدخل خارج المدى مرفوض', async () => {
      const id = await plan();
      const res = await new MealPlanRepo(db).addEntry({
        planId: id,
        entryDate: '2026-04-01',
        mealType: MealType.lunch,
        itemId: 'i1',
        itemCode: '',
        itemName: 'رز',
        unitName: 'كجم',
        factor: 1,
        qtyPerPerson: 1,
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('خارج مدى');
    });

    it('الصنف نفسه في الوجبة نفسها يُجمَّع لا يُكرَّر', async () => {
      const repo = new MealPlanRepo(db);
      const id = await plan();
      await addLunch(id, '2026-03-01');
      await addLunch(id, '2026-03-01');
      const full = await repo.byId(id);
      expect(full!.entries).toHaveLength(1);
      expect(full!.entries[0].qtyPerPerson).toBe(0.5);
    });

    it('تضييق المدى يحذف المدخلات التي خرجت منه', async () => {
      const repo = new MealPlanRepo(db);
      const id = await plan();
      await addLunch(id, '2026-03-06');
      expect((await repo.byId(id))!.entries).toHaveLength(1);

      await repo.savePlan({
        id,
        name: 'خطة الأسبوع',
        planType: MealPlanType.custom,
        span: new DateSpan('2026-03-01', '2026-03-03'),
      });
      expect(
        (await repo.byId(id))!.entries,
        'بقي مدخل في يوم لا تعرضه الشاشة',
      ).toHaveLength(0);
    });

    it('الاستنساخ يزيح التواريخ ويبقي الترتيب', async () => {
      const repo = new MealPlanRepo(db);
      const id = await plan();
      await addLunch(id, '2026-03-01');
      await addLunch(id, '2026-03-03');

      const copy = await repo.duplicate({
        sourceId: id,
        newName: 'نسخة',
        newStart: '2026-03-08',
      });
      expect(copy.ok, copy.error).toBe(true);
      const full = await repo.byId(copy.planId);
      expect(full!.plan.startDate).toBe('2026-03-08');
      expect(full!.entries.map((e) => e.entryDate)).toEqual(
        expect.arrayContaining(['2026-03-08', '2026-03-10']),
      );
    });

    it('لا تُحذف خطة نشطة', async () => {
      const repo = new MealPlanRepo(db);
      const id = await plan();
      await addLunch(id, '2026-03-01');
      await repo.activate(id);
      expect((await repo.delete(id)).ok).toBe(false);
      await repo.archive(id);
      expect((await repo.delete(id)).ok).toBe(true);
    });
  });

  describe('القوة اليومية من التفريدة', () => {
    it('سطور المعسكر لا تُجمع مع تفصيل وحداته', async () => {
      // لو جُمع الاثنان لتضاعف العدد ولتضاعف الاحتياج معه.
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: 's1',
          unitId: 'u1',
          strengthDate: '2026-03-01',
          total: Value.of(60),
          mode: Value.of('detail'),
        }),
      );
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: 's2',
          unitId: 'u2',
          strengthDate: '2026-03-01',
          total: Value.of(40),
          mode: Value.of('detail'),
        }),
      );
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: 's3',
          unitId: 'camp',
          strengthDate: '2026-03-01',
          total: Value.of(100),
          mode: Value.of('camp'),
        }),
      );

      const persons = await new MealPlanRepo(db).personsByDay(
        new DateSpan('2026-03-01', '2026-03-01'),
      );
      expect(persons['2026-03-01'], 'جُمع المعسكر مع تفصيله').toBe(100);
    });

    it('تفريدة بوضع المعسكر وحدها تُقرأ ولا تُهمَل', async () => {
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: 's1',
          unitId: 'camp',
          strengthDate: '2026-03-01',
          total: Value.of(80),
          mode: Value.of('camp'),
        }),
      );
      const persons = await new MealPlanRepo(db).personsByDay(
        new DateSpan('2026-03-01', '2026-03-01'),
      );
      expect(persons['2026-03-01']).toBe(80);
    });
  });

  describe('المزامنة', () => {
    // NOT-PORTED: lib/data/sync/sync_marks.dart
    it.skip('جدولا الخطة مسجّلان', () => {});
  });
});
