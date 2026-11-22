import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AdjustmentsCompanion,
  AppDatabase,
  OpeningBalancesCompanion,
  ReceiptsCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';
import { StateError } from '../users_repo';

/// حواجز الكميات في القاعدة، وفحص الرصيد داخل معاملة الحفظ.
describe('quantity_guards_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  const line = (id: string, qty: number): DocLineInput =>
    new DocLineInput({
      itemId: id,
      itemCode: 'X1',
      itemName: 'دقيق',
      unitName: 'كجم',
      factor: 1,
      qty,
    });

  const seedItem = (): Promise<string> =>
    new CatalogRepo(db).saveItem({
      code: 'X1',
      name: 'دقيق',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });

  describe('حواجز الكميات', () => {
    it('كمية سالبة في سند وارد تُرفض من القاعدة نفسها', async () => {
      const bad = ReceiptsCompanion.insert({
        id: 'r1',
        qty: Value.of(-5),
        baseQty: Value.of(-5),
      });
      await expect(db.into(db.receipts).insert(bad)).rejects.toThrow();
    });

    it('تعديل كمية موجودة إلى سالبة يُرفض', async () => {
      await db.into(db.receipts).insert(
        ReceiptsCompanion.insert({
          id: 'r1',
          qty: Value.of(5),
          baseQty: Value.of(5),
        }),
      );
      await expect(
        db
          .update(db.receipts)
          .where((t) => t.id.equals('r1'))
          .write(ReceiptsCompanion({ baseQty: Value.of(-1) })),
      ).rejects.toThrow();
    });

    it('رصيد افتتاحي سالب يُرفض، والتسوية السالبة تبقى مسموحة', async () => {
      await expect(
        db.into(db.openingBalances).insert(
          OpeningBalancesCompanion.insert({
            id: 'o1',
            itemId: 'i',
            qty: Value.of(-1),
          }),
        ),
      ).rejects.toThrow();
      await db.into(db.adjustments).insert(
        AdjustmentsCompanion.insert({
          id: 'a1',
          qty: Value.of(-3),
          baseQty: Value.of(-3),
        }),
      );
    });
  });

  describe('فحص الرصيد داخل المعاملة', () => {
    it('صرف يفوق الرصيد يُرفض ولا يُكتب منه شيء', async () => {
      const id = await seedItem();
      await mv.saveReceipt({
        warehouse: 'م1',
        supplier: 's',
        date: '2026-01-01',
        lines: [line(id, 10)],
      });

      const res = await mv.saveIssue({
        warehouse: 'م1',
        recipientDisplay: 'وحدة',
        date: '2026-01-02',
        lines: [line(id, 11)],
      });
      expect(res.ok).toBe(false);
      expect(await db.select(db.issues).get()).toEqual([]);
    });

    it('صرفان متزامنان على رصيد يكفي أحدهما فقط: ينجح واحد ويفشل الآخر', async () => {
      const id = await seedItem();
      await mv.saveReceipt({
        warehouse: 'م1',
        supplier: 's',
        date: '2026-01-01',
        lines: [line(id, 10)],
      });

      const results = await Promise.all([
        forIssue(0),
        forIssue(1),
      ]);
      async function forIssue(i: number) {
        return mv.saveIssue({
          warehouse: 'م1',
          recipientDisplay: `وحدة ${i}`,
          date: '2026-01-02',
          lines: [line(id, 8)],
        });
      }
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect((await mv.ledger()).balanceOf(id, { warehouse: 'م1' })).toBe(2);
    });
  });

  describe('تقريب الكميات إلى ثلاث خانات', () => {
    it('كسر عائم يُقرَّب فور كتابته', async () => {
      await db.into(db.receipts).insert(
        ReceiptsCompanion.insert({
          id: 'r1',
          qty: Value.of(0.1 + 0.2),
          baseQty: Value.of(0.30000000000000004),
        }),
      );
      const row = await db
        .select(db.receipts)
        .where((t) => t.id.equals('r1'))
        .getSingle();
      expect(row.qty).toBe(0.3);
      expect(row.baseQty).toBe(0.3);
    });

    it('التعديل يُقرَّب كذلك، والتسويات تُقرَّب وتبقى سالبة', async () => {
      await db.into(db.adjustments).insert(
        AdjustmentsCompanion.insert({
          id: 'a1',
          qty: Value.of(-1),
          baseQty: Value.of(-1),
        }),
      );
      await db
        .update(db.adjustments)
        .where((t) => t.id.equals('a1'))
        .write(AdjustmentsCompanion({ baseQty: Value.of(-2.00049) }));
      const row = await db
        .select(db.adjustments)
        .where((t) => t.id.equals('a1'))
        .getSingle();
      expect(row.baseQty).toBe(-2.0);
    });

    it('الرصيد المحسوب لا يحمل ضجيج الفاصلة العائمة', async () => {
      const id = await seedItem();
      for (let i = 0; i < 10; i++) {
        await mv.saveReceipt({
          warehouse: 'م1',
          supplier: 's',
          date: '2026-01-01',
          lines: [line(id, 0.1)],
        });
      }
      expect((await mv.ledger()).balanceOf(id, { warehouse: 'م1' })).toBe(1.0);
    });
  });

  describe('حماية الأصناف ذات الحركات', () => {
    it('حذف صنف له حركات يُرفض برسالة واضحة', async () => {
      const id = await seedItem();
      await mv.saveReceipt({
        warehouse: 'م1',
        supplier: 's',
        date: '2026-01-01',
        lines: [line(id, 1)],
      });
      await expect(new CatalogRepo(db).deleteItem(id)).rejects.toBeInstanceOf(StateError);
      expect(await db.select(db.items).get()).toHaveLength(1);
    });

    it('المشغّل يحرس القاعدة حتى لو تجاوز المسارُ المستودع', async () => {
      const id = await seedItem();
      await mv.saveReceipt({
        warehouse: 'م1',
        supplier: 's',
        date: '2026-01-01',
        lines: [line(id, 1)],
      });
      await expect(
        db.customStatement('DELETE FROM items WHERE id = ?', [id]),
      ).rejects.toThrow();
    });

    it('صنف بلا حركات يُحذف عادةً', async () => {
      const id = await seedItem();
      await new CatalogRepo(db).deleteItem(id);
      expect(await db.select(db.items).get()).toEqual([]);
    });
  });

  describe('الاستيراد لا يُجهَض بسجل معيب', () => {
    // MISSING: lib/data/migration/legacy_import.dart
    it.skip('سطر سالب يُتجاوز مع تحذير ويدخل السليم', () => {
      // يعتمد على LegacyImporter (مرحلة لاحقة).
    });
  });
});
