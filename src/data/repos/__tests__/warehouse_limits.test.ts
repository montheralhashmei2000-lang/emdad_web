import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Ids } from '../../../core/ids';
import { LimitStatus, WarehouseLimits } from '../../../domain/warehouse_limits';
import {
  AppDatabase,
  OpeningBalancesCompanion,
  WarehousesCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { LimitInput, WarehouseLimitsRepo } from '../warehouse_limits_repo';

/// حدود مخزون المستودعات.
///
/// الخطر هنا **وحدتان لرقم واحد**: الرصيد بوحدة الأساس والمستخدم يكتب بوحدة
/// التعامل. فخطأٌ في التحويل لا يُسقط شيئًا — يُظهر مخزونًا كافيًا وهو نافد.
describe('warehouse_limits_test', () => {
  describe('التحويل بين الوحدات', () => {
    it('الإدخال بالكرتون يُخزَّن بالحبة', () => {
      // كرتون = ١٢ حبة، فـ٥ كراتين = ٦٠ حبة.
      expect(WarehouseLimits.toBase(5, 12)).toBe(60);
      expect(WarehouseLimits.fromBase(60, 12)).toBe(5);
    });

    it('معامل غير موجب يُعامَل ١ فلا تُقسم كمية على صفر', () => {
      expect(WarehouseLimits.safeFactor(0)).toBe(1);
      expect(WarehouseLimits.safeFactor(-3)).toBe(1);
      expect(WarehouseLimits.fromBase(60, 0)).toBe(60);
      expect(WarehouseLimits.toBase(5, 0)).toBe(5);
    });

    it('الذهاب والإياب لا يُراكم كسرًا', () => {
      for (const f of [1.0, 2.5, 12.0, 0.5, 33.0]) {
        const base = WarehouseLimits.toBase(7, f);
        expect(WarehouseLimits.fromBase(base, f), `معامل ${f}`).toBe(7);
      }
    });
  });

  describe('الحكم على الرصيد', () => {
    const st = (bal: number, min: number, max: number): LimitStatus =>
      WarehouseLimits.statusOf({ balance: bal, minStock: min, maxStock: max });

    it('بلا حدود لا حكم', () => {
      expect(
        st(0, 0, 0),
        'مستودع بلا حدّ لا يُنبَّه عليه كلما فرغ صنف لا يعني أحدًا',
      ).toBe(LimitStatus.none);
    });

    it('تحت الأدنى', () => expect(st(5, 10, 100)).toBe(LimitStatus.low));
    it('فوق الأعلى', () => expect(st(150, 10, 100)).toBe(LimitStatus.over));
    it('ضمن الحدود', () => expect(st(50, 10, 100)).toBe(LimitStatus.ok));

    it('الحد الأدنى بلا أعلى يحكم وحده', () => {
      expect(st(5, 10, 0)).toBe(LimitStatus.low);
      expect(st(50, 10, 0)).toBe(LimitStatus.ok);
    });

    it('المساواة للأدنى ليست نقصًا', () => {
      expect(st(10, 10, 100)).toBe(LimitStatus.ok);
    });

    it('النقص والفائض يُحسبان', () => {
      expect(WarehouseLimits.shortfall({ balance: 4, minStock: 10 })).toBe(6);
      expect(WarehouseLimits.shortfall({ balance: 40, minStock: 10 })).toBe(0);
      expect(WarehouseLimits.surplus({ balance: 140, maxStock: 100 })).toBe(40);
      expect(WarehouseLimits.surplus({ balance: 40, maxStock: 100 })).toBe(0);
    });

    it('نسبة الامتلاء تتجاوز ١ عند الفائض', () => {
      expect(WarehouseLimits.fillRatio({ balance: 50, maxStock: 100 })).toBe(0.5);
      expect(WarehouseLimits.fillRatio({ balance: 150, maxStock: 100 })).toBe(1.5);
      expect(WarehouseLimits.fillRatio({ balance: 5, maxStock: 0 })).toBeNull();
    });
  });

  describe('التحقق قبل الحفظ', () => {
    it('صنف بلا معرّف يُرفض', () => {
      expect(WarehouseLimits.validate({ itemId: '', min: 1, max: 2 })).toContain(
        'الصنف',
      );
    });

    it('حدّان صفران يُرفضان', () => {
      expect(
        WarehouseLimits.validate({ itemId: 'i1', min: 0, max: 0 }),
      ).toContain('حدًّا واحدًا');
    });

    it('الأعلى دون الأدنى يُرفض', () => {
      expect(
        WarehouseLimits.validate({ itemId: 'i1', min: 50, max: 10 }),
      ).toContain('أقل من الأدنى');
    });

    it('السالب يُرفض', () => {
      expect(
        WarehouseLimits.validate({ itemId: 'i1', min: -1, max: 10 }),
      ).toContain('سالبة');
    });

    it('حدٌّ واحد يكفي', () => {
      expect(
        WarehouseLimits.validate({ itemId: 'i1', min: 10, max: 0 }),
      ).toBeNull();
      expect(
        WarehouseLimits.validate({ itemId: 'i1', min: 0, max: 10 }),
      ).toBeNull();
    });

    it('الصنف المكرر في الدفعة يُرفض', () => {
      const err = WarehouseLimits.validateBatch([
        { itemId: 'i1', min: 5.0, max: 10.0 },
        { itemId: 'i1', min: 7.0, max: 20.0 },
      ]);
      expect(
        err,
        'آخر سطر يدهس ما قبله صامتًا فلا يدري أيّهما بقي',
      ).toContain('مكرر');
    });

    it('دفعة فارغة تُرفض', () => {
      expect(WarehouseLimits.validateBatch([])).toContain('سطرًا');
    });
  });

  describe('اللوحة على قاعدة حقيقية', () => {
    let db: AppDatabase;
    let repo: WarehouseLimitsRepo;

    beforeEach(async () => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
      repo = new WarehouseLimitsRepo(db);
      await db.into(db.warehouses).insert(
        WarehousesCompanion.insert({
          id: 'wh1',
          name: 'الرئيسي',
          isMain: Value.of(true),
        }),
      );
      await new CatalogRepo(db).saveItem({
        code: 'X1',
        name: 'رز',
        baseUnit: 'كجم',
        units: [
          new ItemUnit({ name: 'كجم', factor: 1, isBase: true }),
          new ItemUnit({ name: 'شوال', factor: 50 }),
        ],
      });
    });

    afterEach(async () => {
      await db.close();
    });

    async function itemId(): Promise<string> {
      const all = await new CatalogRepo(db).items();
      expect(all).toHaveLength(1);
      return all[0].id;
    }

    async function opening(qty: number): Promise<void> {
      await db.into(db.openingBalances).insert(
        OpeningBalancesCompanion.insert({
          id: Ids.next('ob'),
          itemId: await itemId(),
          warehouse: Value.of('الرئيسي'),
          qty: Value.of(qty),
          date: Value.of('2026-01-01'),
        }),
      );
    }

    it('الحفظ بالشوال يُخزَّن بالكجم ويُعرض بالشوال', async () => {
      const id = await itemId();
      const res = await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [
          new LimitInput({
            itemId: id,
            itemName: 'رز',
            unitName: 'شوال',
            factor: 50,
            min: 4,
            max: 20,
          }),
        ],
      });
      expect(res.ok, res.error).toBe(true);

      const limits = await repo.limits();
      expect(limits).toHaveLength(1);
      const stored = limits[0];
      expect(stored.minStock, '٤ شوالات = ٢٠٠ كجم').toBe(200);
      expect(stored.maxStock).toBe(1000);

      await opening(300);
      const dash = await repo.dashboard('الرئيسي');
      expect(dash).toHaveLength(1);
      const row = dash[0];
      expect(row.min, 'يُعاد إلى صاحبه بالوحدة التي كتبها').toBe(4);
      expect(row.max).toBe(20);
      expect(row.balance, '٣٠٠ كجم = ٦ شوالات').toBe(6);
      expect(row.status).toBe(LimitStatus.ok);
    });

    it('الرصيد دون الأدنى يظهر تحت الأدنى بالنقص الصحيح', async () => {
      const id = await itemId();
      await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [
          new LimitInput({
            itemId: id,
            itemName: 'رز',
            unitName: 'شوال',
            factor: 50,
            min: 10,
            max: 0,
          }),
        ],
      });
      await opening(100); // شوالان
      const dash = await repo.dashboard('الرئيسي');
      expect(dash).toHaveLength(1);
      const row = dash[0];
      expect(row.status).toBe(LimitStatus.low);
      expect(row.shortfall, 'ينقصه ٨ شوالات لا ٤٠٠ كجم').toBe(8);
    });

    it('الحفظ مرتين يُحدّث ولا يُكرّر', async () => {
      const id = await itemId();
      const row = new LimitInput({
        itemId: id,
        itemName: 'رز',
        unitName: 'كجم',
        factor: 1,
        min: 10,
        max: 50,
      });
      await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [row],
      });
      await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [
          new LimitInput({
            itemId: id,
            itemName: 'رز',
            unitName: 'كجم',
            factor: 1,
            min: 20,
            max: 80,
          }),
        ],
      });
      const all = await repo.limits();
      expect(all, 'ضبط الحد مرتين أنشأ سطرين').toHaveLength(1);
      expect(all[0].minStock).toBe(20);
    });

    it('لوحة مستودع لا حدود فيه فارغة', async () => {
      expect(await repo.dashboard('الرئيسي')).toEqual([]);
    });

    it('الأحرج يُعرض أولًا', async () => {
      // يُلتقط معرّف الرز قبل إضافة صنف ثانٍ.
      const id = await itemId();
      await opening(100); // الرز سليم، والسكر تحت الأدنى (صفر)
      await new CatalogRepo(db).saveItem({
        code: 'X2',
        name: 'سكر',
        baseUnit: 'كجم',
        units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
      });
      const sugar = (await new CatalogRepo(db).items()).find((i) => i.code === 'X2')!;
      await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [
          new LimitInput({
            itemId: id,
            itemName: 'رز',
            unitName: 'كجم',
            factor: 1,
            min: 10,
            max: 0,
          }),
          new LimitInput({
            itemId: sugar.id,
            itemName: 'سكر',
            unitName: 'كجم',
            factor: 1,
            min: 500,
            max: 0,
          }),
        ],
      });
      const rows = await repo.dashboard('الرئيسي');
      expect(rows[0].limit.itemName, 'ما هو تحت الأدنى يُقرأ قبل ما هو سليم').toBe('سكر');
    });

    it('الحذف يزيل الحد وحده', async () => {
      const id = await itemId();
      await repo.saveBatch({
        warehouseId: 'wh1',
        warehouseName: 'الرئيسي',
        rows: [
          new LimitInput({
            itemId: id,
            itemName: 'رز',
            unitName: 'كجم',
            factor: 1,
            min: 10,
            max: 0,
          }),
        ],
      });
      const allLimits = await repo.limits();
      expect(allLimits).toHaveLength(1);
      const limit = allLimits[0];
      expect((await repo.delete(limit.id)).ok).toBe(true);
      expect(await repo.limits()).toEqual([]);
      expect(
        await new CatalogRepo(db).items(),
        'حذف الحد مسّ الصنف نفسه',
      ).toHaveLength(1);
    });
  });
});
