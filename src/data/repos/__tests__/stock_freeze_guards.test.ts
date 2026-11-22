import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase, type Item, StocktakesCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit, OpeningBlocked } from '../catalog_repo';
import { DocLineInput, MovementsRepo, TransferBlocked } from '../movements_repo';
import { SettingsRepo } from '../settings_repo';

/// فحص العملية المخزنية (2026-10-25): ثلاث ثغراتٍ أُغلقت.
///
/// ١) تثبيت رصيدٍ افتتاحي في مستودعٍ مجمّد بأمر جرد كان يمرّ — وحده من بين الحركات.
/// ٢) رفض تحويلٍ يُعيد الكمية إلى المستودع **المصدر** ولو كان مجمّدًا أثناء العدّ.
/// ٣) اعتماد أمر صرفٍ أو مسودته كان يتخطّى قواعد الجهة (`block`/`lock`) التي يُطبّقها
///    الصرف المباشر.
describe('stock_freeze_guards_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let catalog: CatalogRepo;
  let rice: string;

  const line = (qty: number): DocLineInput =>
    new DocLineInput({
      itemId: rice,
      itemCode: 'R1',
      itemName: 'أرز',
      unitName: 'كجم',
      factor: 1,
      qty,
    });

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await catalog.saveWarehouse({ code: 'W2', name: 'الفرعي' });
    rice = await catalog.saveItem({
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });
    const r = await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'المورد',
      date: '2026-09-20',
      lines: [line(100)],
    });
    expect(r.ok, r.error).toBe(true);
  });

  afterEach(async () => {
    await db.close();
  });

  async function freeze(wh: string): Promise<void> {
    await db.into(db.stocktakes).insert(
      StocktakesCompanion.insert({
        id: `st-${wh}`,
        orderNo: Value.of('ج-000009'),
        warehouse: Value.of(wh),
      }),
    );
  }

  async function item(): Promise<Item> {
    const all = await catalog.items();
    expect(all).toHaveLength(1);
    return all[0];
  }

  it('الرصيد الافتتاحي لا يُثبَّت في مستودعٍ مجمّد، ويُثبَّت بعد رفع التجميد', async () => {
    await freeze('الرئيسي');
    const it = await item();
    await expect(
      catalog.setOpeningBalances('الرئيسي', 'u', [{ item: it, qty: 5 }], {
        date: '2026-09-21',
      }),
    ).rejects.toBeInstanceOf(OpeningBlocked);
    expect(await db.select(db.openingBalances).get()).toEqual([]);
    await catalog.setOpeningBalances('الفرعي', 'u', [{ item: it, qty: 5 }], {
      date: '2026-09-21',
    });
    const rows = await db.select(db.openingBalances).get();
    expect(rows).toHaveLength(1);
    expect(rows[0].warehouse).toBe('الفرعي');
  });

  it('رفض تحويلٍ إلى مصدرٍ مجمّد يُرفض، والتحويل يبقى معلّقًا', async () => {
    const t = await mv.saveTransfer({
      fromWarehouse: 'الرئيسي',
      toWarehouse: 'الفرعي',
      date: '2026-09-21',
      lines: [line(10)],
    });
    expect(t.ok, t.error).toBe(true);
    await freeze('الرئيسي');
    const rows = await db
      .select(db.transfers)
      .where((x) => x.refNo.equals(t.refNo))
      .get();
    await expect(mv.markTransfersRejected(rows, 'خطأ')).rejects.toBeInstanceOf(TransferBlocked);
    const after = await db
      .select(db.transfers)
      .where((x) => x.refNo.equals(t.refNo))
      .get();
    expect(after).toHaveLength(1);
    expect(after[0].status).toBe('PENDING');
  });

  it('اعتماد أمر صرفٍ يمرّ بقواعد الجهة كالصرف المباشر', async () => {
    const order = await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'سرية',
      date: '2026-09-21',
      lines: [line(60)],
      status: 'ORDER',
    });
    expect(order.ok, order.error).toBe(true);
    await new SettingsRepo(db).write('rules', {
      text: "IF stock('أرز') < 50 THEN block('الأرز تحت حد الأمان')",
    });
    const rows = await db
      .select(db.issues)
      .where((x) => x.refNo.equals(order.refNo))
      .get();
    const res = await mv.approveIssues(rows);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('منعت قاعدة');
    const after = await db
      .select(db.issues)
      .where((x) => x.refNo.equals(order.refNo))
      .get();
    expect(after).toHaveLength(1);
    expect(after[0].status).toBe('ORDER');
  });

  it('الصرف المباشر في مستودعٍ مجمّد مرفوض', async () => {
    await freeze('الرئيسي');
    const r = await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'سرية',
      date: '2026-09-21',
      lines: [line(1)],
    });
    expect(r.ok).toBe(false);
  });
});
