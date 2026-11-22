import { describe, expect, it } from 'vitest';
import { AppDatabase } from '../../data/db/app_database';
import { NativeDatabase } from '../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../data/repos/catalog_repo';
import { DocLineInput, MovementsRepo } from '../../data/repos/movements_repo';
import { Ids } from '../ids';

/// حراسة عيب حقيقي ظهر في الاختبار: المعرّف المبني على الوقت وحده يتكرر
/// حين يُكتب سجلّان في الملّي ثانية نفسها، فيطمس أحدهما الآخر.
describe('ids_test', () => {
  it('عشرة آلاف معرّف متتالٍ بلا تكرار', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 10000; i++) {
      ids.add(Ids.next('x'));
    }
    expect(ids.size).toBe(10000);
  });

  it('سجلّان يُحفظان في اللحظة نفسها يبقيان سجلّين', async () => {
    const db = AppDatabase.forTesting(NativeDatabase.memory());
    try {
      const repo = new CatalogRepo(db);
      const id1 = await repo.saveItem({ code: 'A1', name: 'أرز' });
      const id2 = await repo.saveItem({ code: 'A2', name: 'سكر' });
      expect(id1).not.toBe(id2);
      const all = await repo.items();
      expect(all).toHaveLength(2);
    } finally {
      await db.close();
    }
  });

  it('سند بعدة أصناف يحفظ كل سطوره', async () => {
    const db = AppDatabase.forTesting(NativeDatabase.memory());
    try {
      const catalog = new CatalogRepo(db);
      const moves = new MovementsRepo(db);
      await catalog.saveWarehouse({ code: 'W1', name: 'المخزن الرئيسي' });

      const lines: DocLineInput[] = [];
      for (let i = 1; i <= 25; i++) {
        const id = await catalog.saveItem({
          code: `I${i}`,
          name: `صنف ${i}`,
          baseUnit: 'كجم',
          units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
        });
        lines.push(
          new DocLineInput({
            itemId: id,
            itemCode: `I${i}`,
            itemName: `صنف ${i}`,
            unitName: 'كجم',
            factor: 1,
            qty: i,
          }),
        );
      }

      const res = await moves.saveReceipt({
        warehouse: 'المخزن الرئيسي',
        supplier: 'مورد',
        date: '2026-09-17',
        lines,
      });
      expect(res.ok, res.error).toBe(true);

      const saved = await db.select(db.receipts).get();
      expect(saved.length).toBe(25);
      const balances = await moves.balances({ warehouse: 'المخزن الرئيسي' });
      expect(Object.keys(balances).length).toBe(25);
    } finally {
      await db.close();
    }
  });
});
