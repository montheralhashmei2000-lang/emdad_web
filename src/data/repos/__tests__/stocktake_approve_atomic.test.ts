import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase, ReceiptsCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { MovementsRepo } from '../movements_repo';
import { StocktakeRepo } from '../stocktake_repo';

/// البند M-3 في تدقيق 2026-10-10: اعتماد الجرد كان يكتب كل تسويةٍ وحدها ثم
/// يُغلق الأمر. انقطاعٌ في المنتصف يترك تسوياتٍ جزئية والمستودع مجمَّدًا، وإعادة
/// الاعتماد تفشل لأن معرّف التسوية حتميٌّ والإدراج عادي — فيعلق المستودع.
describe('stocktake_approve_atomic_test', () => {
  let db: AppDatabase;
  let repo: StocktakeRepo;
  let sessionId: string;

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    repo = new StocktakeRepo(db);
    const catalog = new CatalogRepo(db);
    for (const c of ['A', 'B']) {
      await catalog.saveItem({
        code: c,
        name: `صنف ${c}`,
        baseUnit: 'كجم',
        units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
      });
    }
    sessionId = await repo.createOrder({
      warehouse: 'الرئيسي',
      date: '2026-10-01',
    });
    for (const l of await repo.lines(sessionId)) {
      await repo.saveCount({
        lineId: l.id,
        countsByUnit: { كجم: 7 },
        factors: { كجم: 1 },
      });
    }
  });

  afterEach(async () => {
    await db.close();
  });

  async function adjustments(): Promise<number> {
    return (await db.select(db.adjustments).get()).length;
  }

  it('انقطاعٌ في منتصف الاعتماد لا يترك تسويةً جزئية ولا أمرًا معلّقًا، والإعادة تنجح', async () => {
    const lines = await repo.lines(sessionId);
    // يُفشل كتابة التسوية الثانية كما يفشلها انقطاعٌ أو قيدٌ غير متوقَّع.
    await db.customStatement(`
      CREATE TEMP TRIGGER tg_fail_second BEFORE INSERT ON adjustments
      WHEN NEW.id = 'adj-${lines[lines.length - 1].id}'
      BEGIN SELECT RAISE(ABORT, 'انقطاع'); END
    `);
    await expect(repo.approve({ sessionId })).rejects.toThrow();
    expect(await adjustments(), 'بقيت تسويةٌ جزئية').toBe(0);
    expect((await repo.sessionById(sessionId))!.status).not.toBe(
      StocktakeRepo.closed,
    );

    await db.customStatement('DROP TRIGGER tg_fail_second');
    expect(await repo.approve({ sessionId })).toBe(2);
    expect(await adjustments()).toBe(2);
    const s = (await repo.sessionById(sessionId))!;
    expect([s.status, s.freeze]).toEqual([StocktakeRepo.closed, false]);
    const bal = await new MovementsRepo(db).balances({ warehouse: 'الرئيسي' });
    const vals = Object.values(bal);
    expect(vals.length).toBeGreaterThan(0);
    for (const v of vals) {
      expect(v).toBe(7);
    }
  });

  it('الأمر المغلق لا يُعتمد ثانيةً ولا تتكرر تسوياته', async () => {
    expect(await repo.approve({ sessionId })).toBe(2);
    expect(await repo.approve({ sessionId })).toBe(0);
    expect(await adjustments()).toBe(2);
  });

  it('الفرق يُحسب على رصيد الدفاتر عند الاعتماد لا على لقطة فتح الأمر', async () => {
    // سندٌ وقع قبل العدّ على جهازٍ آخر يصل بالمزامنة أثناء الجرد (المستودع مجمَّد
    // هنا، فلا يمرّ من شاشة — يُكتب كما يكتبه الدمج).
    const a = (await repo.lines(sessionId))[0];
    await db.into(db.receipts).insert(
      ReceiptsCompanion.insert({
        id: 'rc-sync',
        refNo: Value.of('و-9'),
        date: Value.of('2026-09-30'),
        warehouse: Value.of('الرئيسي'),
        itemId: Value.of(a.itemId),
        qty: Value.of(10),
        baseQty: Value.of(10),
        status: Value.of('COMPLETED'),
      }),
    );
    await repo.approve({ sessionId });
    const bal = await new MovementsRepo(db).balances({ warehouse: 'الرئيسي' });
    expect(
      bal[a.itemId],
      'التسوية حُسبت على لقطةٍ قديمة فلم يطابق الرصيدُ العدّ',
    ).toBe(7);
    const line = (await repo.lines(sessionId)).find((l) => l.id === a.id)!;
    expect([line.systemQty, line.variance]).toEqual([10, -3]);
  });
});
