import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// حساب الأرصدة انتقل من الذاكرة إلى SUM/GROUP BY داخل قاعدة البيانات.
/// هذه الاختبارات تقارن المخرجين على البيانات نفسها: أي اختلاف بينهما خطأ،
/// لأن `StockLedger` هو المرجع المنقول حرفيًا عن `stock-ledger.js`.
describe('balances_sql_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let catalog: CatalogRepo;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  const item = (code: string, name: string): Promise<string> =>
    catalog.saveItem({
      code,
      name,
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });

  const line = (id: string, code: string, name: string, qty: number): DocLineInput =>
    new DocLineInput({
      itemId: id,
      itemCode: code,
      itemName: name,
      unitName: 'كجم',
      factor: 1,
      qty,
    });

  /// يقارن الحساب داخل القاعدة بالحساب المرجعي في الذاكرة.
  async function expectSameAsLedger({
    warehouse,
    scope,
  }: {
    warehouse?: string;
    scope?: readonly string[];
  } = {}): Promise<void> {
    const sql = await mv.balances({ warehouse, scope });
    const memory = (await mv.ledger()).balances({ warehouse, scope });
    expect(sql, `مستودع: ${warehouse} — نطاق: ${scope}`).toEqual(memory);
  }

  describe('تكافؤ حساب الأرصدة', () => {
    it('وارد وصادر ومرتجع وتحويل — المستودع والإجمالي والنطاق', async () => {
      const rice = await item('1001', 'أرز');
      const oil = await item('1002', 'زيت');
      await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
      await catalog.saveWarehouse({ code: 'W2', name: 'الفرع' });

      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-01',
        lines: [line(rice, '1001', 'أرز', 100), line(oil, '1002', 'زيت', 50)],
      });
      await mv.saveIssue({
        warehouse: 'الرئيسي',
        recipientDisplay: 'سرية الإسناد',
        date: '2026-09-02',
        lines: [line(rice, '1001', 'أرز', 30)],
      });
      await mv.saveReturn({
        warehouse: 'الرئيسي',
        party: 'سرية الإسناد',
        date: '2026-09-03',
        lines: [line(rice, '1001', 'أرز', 5)],
      });
      await mv.saveTransfer({
        fromWarehouse: 'الرئيسي',
        toWarehouse: 'الفرع',
        date: '2026-09-04',
        lines: [line(oil, '1002', 'زيت', 20)],
      });

      await expectSameAsLedger({ warehouse: 'الرئيسي' });
      await expectSameAsLedger({ warehouse: 'الفرع' });
      await expectSameAsLedger();
      await expectSameAsLedger({ scope: ['الرئيسي'] });
    });

    it('المسودات والأوامر المعلقة لا تدخل الحساب في الطريقتين', async () => {
      const rice = await item('2001', 'طحين');
      await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });

      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-01',
        lines: [line(rice, '2001', 'طحين', 80)],
      });
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-02',
        draft: true,
        lines: [line(rice, '2001', 'طحين', 999)],
      });

      const sql = await mv.balances({ warehouse: 'الرئيسي' });
      expect(sql[rice]).toBe(80);
      await expectSameAsLedger({ warehouse: 'الرئيسي' });
    });

    it('المرتجع التالف لا يزيد الرصيد في الطريقتين', async () => {
      const rice = await item('3001', 'عدس');
      await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });

      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-01',
        lines: [line(rice, '3001', 'عدس', 40)],
      });
      await mv.saveReturn({
        warehouse: 'الرئيسي',
        party: 'سرية',
        date: '2026-09-02',
        condition: 'تالفة',
        lines: [line(rice, '3001', 'عدس', 10)],
      });

      expect((await mv.balances({ warehouse: 'الرئيسي' }))[rice]).toBe(40);
      await expectSameAsLedger({ warehouse: 'الرئيسي' });
    });

    it('قاعدة فارغة تعطي خريطة فارغة في الطريقتين', async () => {
      await expectSameAsLedger();
      await expectSameAsLedger({ warehouse: 'لا يوجد' });
    });

    it('الصنف الذي خرج كل رصيده يبقى بصفر لا يختفي', async () => {
      const sugar = await item('4001', 'سكر');
      await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });

      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-01',
        lines: [line(sugar, '4001', 'سكر', 25)],
      });
      await mv.saveIssue({
        warehouse: 'الرئيسي',
        recipientDisplay: 'سرية الإسناد',
        date: '2026-09-02',
        lines: [line(sugar, '4001', 'سكر', 25)],
      });

      const sql = await mv.balances({ warehouse: 'الرئيسي' });
      expect(sql[sugar]).toBe(0);
      await expectSameAsLedger({ warehouse: 'الرئيسي' });
    });
  });
});
