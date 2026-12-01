import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  FacilitiesCompanion,
  KitchenLogsCompanion,
  StrengthsCompanion,
} from '../../data/db/app_database';
import { NativeDatabase, Value } from '../../data/db/sqlite_driver';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { EntitlementAccountRepo } from '../../data/repos/entitlement_account_repo';
import { RationRepo } from '../../data/repos/ration_repo';
import {
  ConsumptionRecord,
  ConsumptionStandard,
} from '../consumption_standard';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
} from '../entitlement_groups';
import { ClassifierItem, GroupClassifier } from '../group_classifier';
import {
  RationPlanConfig,
  RationSource,
  RationStandard,
  RationVariant,
} from '../official_rations';

/// معيار الاستهلاك، ومصادر المقررات الأربعة، وتصنيف الأصناف إلى مجموعات.
describe('consumption_standard_test', () => {
  describe('معيار الاستهلاك', () => {
    const rec = (
      d: string,
      f: string,
      item: string,
      q: number,
    ): ConsumptionRecord =>
      new ConsumptionRecord({ date: d, facilityId: f, itemId: item, baseQty: q });

    it('استهلاك الفرد = المستهلك ÷ أيام الأفراد، ويُجمع المرفق واليوم مرة واحدة', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k1', 'rice', 100),
          rec('2026-10-01', 'k1', 'oil', 10),
          rec('2026-10-02', 'k1', 'rice', 100),
          rec('2026-10-01', 'k2', 'rice', 50),
        ],
        { strengthOf: (f) => (f === 'k1' ? 100 : 50) },
      );
      // أيام الأفراد: k1 يومان × ١٠٠ + k2 يوم × ٥٠ = ٢٥٠.
      expect(r.personDays).toBe(250);
      expect(Math.abs(r.perPersonDaily['rice'] - 250 / 250)).toBeLessThanOrEqual(
        1e-9,
      );
      expect(Math.abs(r.perPersonDaily['oil'] - 10 / 250)).toBeLessThanOrEqual(
        1e-9,
      );
      expect([r.recordedDays, r.facilities]).toEqual([2, 2]);
      expect(Math.abs(r.monthly['rice'] - 30)).toBeLessThanOrEqual(1e-9);
    });

    it('مرفقٌ بلا قوةٍ في يوم استهلاكه يُسقط ولا يُقسم على صفر', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k1', 'rice', 100),
          rec('2026-10-01', 'k2', 'rice', 999),
        ],
        { strengthOf: (f) => (f === 'k1' ? 100 : 0) },
      );
      expect(r.perPersonDaily['rice']).toBe(1);
      expect(r.missingStrength).toBe(1);
      const none = ConsumptionStandard.compute(
        [rec('2026-10-01', 'k2', 'rice', 5)],
        { strengthOf: () => 0 },
      );
      expect([none.isEmpty, none.personDays]).toEqual([true, 0]);
    });

    it('أعضاء المجموعة يُجمعون بوحدتها، ومقرّرها من استهلاكهم', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k', 'fava', 100),
          rec('2026-10-01', 'k', 'beans', 10),
        ],
        { strengthOf: () => 100 },
      );
      const groups = new EntitlementGroups([
        new EntitlementGroup({
          id: 'g',
          name: 'بقوليات',
          unitName: 'كجم',
          monthlyPerPerson: 5,
          members: [
            new GroupMember({ itemId: 'fava', perBase: 0.4 }),
            new GroupMember({ itemId: 'beans', perBase: 1 }),
          ],
        }),
      ]);
      const c = r.asEntitlements(groups);
      expect(c.entitlements, 'الأعضاء لا مقرر فرديًّا لهم').toEqual([]);
      // (١٠٠ × ٠٫٤ + ١٠) ÷ ١٠٠ فرد = ٠٫٥ كجم/يوم ⇒ ١٥ كجم/شهر.
      expect(c.groups.groups).toHaveLength(1);
      expect(
        Math.abs(c.groups.groups[0].monthlyPerPerson - 15),
      ).toBeLessThanOrEqual(1e-9);
    });
  });

  describe('مصادر المقررات', () => {
    it('معيار 1 و2 و3 والاستهلاك تُحفظ وتُقرأ، واليدوي الافتراضي', () => {
      expect(new RationPlanConfig().source).toBe(RationSource.manual);
      for (const s of RationSource.values) {
        const c = new RationPlanConfig().copyWith({
          source: s,
          consumptionDays: 7,
        });
        const back = RationPlanConfig.fromMap(c.toMap());
        expect(back.source, s.name).toBe(s);
        expect(back.consumptionDays).toBe(7);
      }
      const three = new RationPlanConfig().copyWith({
        source: RationSource.standard3,
      });
      expect([
        three.standard,
        three.variantFor(RationStandard.compact27),
      ]).toEqual([RationStandard.compact27, RationVariant.alternate]);
      expect(RationStandard.detailed32.label).toBe('معيار 1');
      expect(RationSource.consumption.label).toBe('معيار الاستهلاك');
    });

    it('نافذةٌ غير معروفة ترجع إلى ٣٠ يومًا', () => {
      expect(
        RationPlanConfig.fromMap({ consumption: true, consumptionDays: 99 })
          .consumptionDays,
      ).toBe(30);
    });
  });

  describe('تصنيف الأصناف إلى مجموعات', () => {
    let n = 0;
    const id = (): string => `g${n++}`;

    it('البقوليات والبهارات مجموعتان، وصنفٌ وحيد لا يُجمَّع', () => {
      const g = GroupClassifier.propose(
        [
          new ClassifierItem({
            id: '1',
            name: 'فول مدمس ٤٠٠ جم',
            baseUnit: 'علبة',
          }),
          new ClassifierItem({
            id: '2',
            name: 'فاصوليا بيضاء',
            baseUnit: 'كجم',
          }),
          new ClassifierItem({
            id: '3',
            name: 'عدس أحمر',
            baseUnit: 'كجم',
          }),
          new ClassifierItem({ id: '4', name: 'كمون', baseUnit: 'كجم' }),
          new ClassifierItem({ id: '5', name: 'كركم', baseUnit: 'كجم' }),
          new ClassifierItem({ id: '6', name: 'أرز بسمتي', baseUnit: 'كجم' }),
          new ClassifierItem({ id: '7', name: 'دقيق أبيض', baseUnit: 'كجم' }),
          new ClassifierItem({
            id: '8',
            name: 'طاولة',
            baseUnit: 'قطعة',
            isAsset: true,
          }),
        ],
        { newId: id },
      );
      const by: Record<string, EntitlementGroup> = Object.fromEntries(
        g.map((x) => [x.stdCode, x]),
      );
      expect(Object.keys(by)).toEqual(
        expect.arrayContaining(['legumes', 'spices']),
      );
      expect(new Set(by['legumes']!.members.map((m) => m.itemId))).toEqual(
        new Set(['1', '2', '3']),
      );
      expect(
        by['legumes']!.members.find((m) => m.itemId === '1')!.perBase,
        'علبة ٤٠٠ جم',
      ).toBe(0.4);
      expect(new Set(by['spices']!.members.map((m) => m.itemId))).toEqual(
        new Set(['4', '5']),
      );
      expect('rice' in by, 'صنفٌ واحد').toBe(false);
      expect('egg' in by, '«أبيض» ليست «بيض»').toBe(false);
      expect(by['legumes']!.monthlyPerPerson).toBe(5.4);
    });

    it('ما في مجموعةٍ قائمة لا يدخل أخرى، وسطرٌ له مجموعةٌ لا يُقترح ثانيةً', () => {
      const items = [
        new ClassifierItem({ id: '1', name: 'فول', baseUnit: 'كجم' }),
        new ClassifierItem({ id: '2', name: 'عدس', baseUnit: 'كجم' }),
        new ClassifierItem({ id: '3', name: 'فاصوليا', baseUnit: 'كجم' }),
      ];
      expect(
        GroupClassifier.propose(items, {
          existingCodes: new Set(['legumes']),
          newId: id,
        }),
      ).toEqual([]);
      const g = GroupClassifier.propose(items, {
        taken: new Set(['1']),
        newId: id,
      });
      expect(g).toHaveLength(1);
      expect(new Set(g[0].members.map((m) => m.itemId))).toEqual(
        new Set(['2', '3']),
      );
    });
  });

  describe('طلبية من نسب الاستحقاق ومن الاستهلاك', () => {
    let db: AppDatabase;

    beforeEach(async () => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
      await new CatalogRepo(db).saveItem({
        id: 'rice',
        code: 'R',
        name: 'أرز',
        baseUnit: 'كجم',
      });
      await new DailyRepo(db).saveEntitlement({
        itemId: 'rice',
        itemName: 'أرز',
        qtyPerPerson: 3,
        measureUnitName: 'كجم',
        measureFactor: 1,
      });
    });

    afterEach(async () => {
      await db.close();
    });

    it('نسب الاستحقاق المحفوظة: المقرر ÷ ٣٠ × القوة × الأيام', async () => {
      const p = await new RationRepo(db).planFromRates({
        consumption: false,
        headcount: 100,
        days: 10,
      });
      expect(p.lines).toHaveLength(1);
      expect(p.lines[0].qty, '٣ ÷ ٣٠ × ١٠٠ × ١٠').toBe(100);
      expect(p.lines[0].unitName).toBe('كجم');
    });

    it('معيار الاستهلاك: من سجل المطابخ بقوة المرفق، وبلا سجلٍّ يخرج فارغًا', async () => {
      expect(
        (
          await new RationRepo(db).planFromRates({
            consumption: true,
            windowDays: 7,
            headcount: 100,
            days: 10,
          })
        ).lines,
      ).toEqual([]);
      const today = new Date();
      const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      await db
        .into(db.facilities)
        .insert(FacilitiesCompanion.insert({ id: 'k1', name: 'مطبخ' }));
      await db.into(db.beneficiaryUnits).insert(
        BeneficiaryUnitsCompanion.insert({
          id: 'u1',
          name: 'وحدة',
          type: Value.of('unit'),
          facilityId: Value.of('k1'),
        }),
      );
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: 's1',
          unitId: 'u1',
          strengthDate: d,
          total: Value.of(100),
        }),
      );
      await db.into(db.kitchenLogs).insert(
        KitchenLogsCompanion.insert({
          id: 'l1',
          facilityId: 'k1',
          date: d,
          itemId: Value.of('rice'),
          baseQty: Value.of(100),
        }),
      );
      const c = await new EntitlementAccountRepo(db).consumption({ days: 7 });
      expect(
        Math.abs(c.perPersonDaily['rice'] - 1),
        '١٠٠ كجم ÷ ١٠٠ فرد',
      ).toBeLessThanOrEqual(1e-9);
      const p = await new RationRepo(db).planFromRates({
        consumption: true,
        windowDays: 7,
        headcount: 200,
        days: 5,
      });
      expect(p.lines).toHaveLength(1);
      expect(
        Math.abs(p.lines[0].qty - 1000),
        '١ × ٢٠٠ × ٥',
      ).toBeLessThanOrEqual(1e-6);
    });
  });
});
