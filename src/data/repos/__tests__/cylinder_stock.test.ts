import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// الأسطوانة أصل ثابت: تدخل جديدة مرة واحدة، وما بعدها تعبئة أو استبدال —
/// الأسطوانة نفسها تخرج فارغة وتعود ممتلئة فلا يتغيّر عددها في المستودع.
///
/// كان دفتر الأرصدة يتجاهل نوع العملية كليًا فيضيف كل توريد إلى الرصيد، فينتفخ
/// عدد الأسطوانات مع كل تعبئة. هذه الاختبارات تحرس القاعدة الجديدة.
describe('cylinder_stock_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let catalog: CatalogRepo;
  let gas: string;
  let rice: string;

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    gas = await catalog.saveItem({
      code: 'G1',
      name: 'أسطوانة غاز',
      baseUnit: 'أسطوانة',
      units: [new ItemUnit({ name: 'أسطوانة', factor: 1, isBase: true })],
      isRefillable: true,
    });
    rice = await catalog.saveItem({
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });
  });

  afterEach(async () => {
    await db.close();
  });

  const line = (
    id: string,
    code: string,
    name: string,
    unit: string,
    qty: number,
    { cy = '' }: { cy?: string } = {},
  ): DocLineInput =>
    new DocLineInput({
      itemId: id,
      itemCode: code,
      itemName: name,
      unitName: unit,
      factor: 1,
      qty,
      cylinderAction: cy,
    });

  const receive = (qty: number, { cy = '' }: { cy?: string } = {}) =>
    mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'شركة الغاز',
      date: '2026-09-20',
      lines: [line(gas, 'G1', 'أسطوانة غاز', 'أسطوانة', qty, { cy })],
    });

  const issue = (qty: number, { cy = '' }: { cy?: string } = {}) =>
    mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'سرية الإسناد',
      date: '2026-09-20',
      lines: [line(gas, 'G1', 'أسطوانة غاز', 'أسطوانة', qty, { cy })],
    });

  const balance = async (): Promise<number> =>
    (await mv.balances({ warehouse: 'الرئيسي' }))[gas] ?? 0;

  describe('الأسطوانات أصول ثابتة', () => {
    it('التوريد الجديد وحده يزيد العدد، والتعبئة لا تزيده', async () => {
      await receive(50, { cy: 'RECEIVE_FULL' });
      expect(await balance()).toBe(50);

      // ثلاث عمليات تعبئة متتالية — العدد يجب أن يبقى ٥٠.
      await receive(20, { cy: 'REFILL' });
      await receive(20, { cy: 'REFILL' });
      await receive(10, { cy: 'REFILL' });

      expect(await balance(), 'التعبئة تُعيد أسطوانات موجودة أصلًا').toBe(50);
    });

    it('توريد أسطوانات فارغة جديدة يزيد العدد', async () => {
      await receive(30, { cy: 'RECEIVE_FULL' });
      await receive(5, { cy: 'RECEIVE_EMPTY' });

      expect(await balance()).toBe(35);
    });

    it('الاستبدال لا ينقص العدد: فارغة تدخل وممتلئة تخرج', async () => {
      await receive(50, { cy: 'RECEIVE_FULL' });
      await issue(12, { cy: 'EXCHANGE' });
      await issue(8, { cy: 'EXCHANGE' });

      expect(await balance()).toBe(50);
    });

    it('الصرف النهائي ينقص العدد فعلًا', async () => {
      await receive(50, { cy: 'RECEIVE_FULL' });
      await issue(6, { cy: 'ISSUE_FULL' });
      await issue(4, { cy: 'ISSUE_EMPTY' });
      await issue(2, { cy: 'CONSUME' });

      expect(await balance()).toBe(38);
    });

    it('دورة حياة كاملة: توريد ثم استبدالات ثم تعبئة ثم صرف نهائي', async () => {
      await receive(100, { cy: 'RECEIVE_FULL' }); // 100
      await issue(40, { cy: 'EXCHANGE' }); //  ثابت
      await receive(40, { cy: 'REFILL' }); //  ثابت
      await issue(10, { cy: 'ISSUE_FULL' }); //  90
      await receive(25, { cy: 'RECEIVE_FULL' }); // 115

      expect(await balance()).toBe(115);
    });

    it('الأصناف العادية لا تتأثر بقاعدة الأسطوانات', async () => {
      // القيمة تُخزَّن فارغة لغير القابل للتعبئة، فيجب أن يُجمع كل توريد.
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-20',
        lines: [line(rice, 'R1', 'أرز', 'كجم', 100)],
      });
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'مؤسسة',
        date: '2026-09-20',
        lines: [line(rice, 'R1', 'أرز', 'كجم', 50)],
      });

      expect((await mv.balances({ warehouse: 'الرئيسي' }))[rice]).toBe(150);
    });

    it('الحساب في القاعدة يطابق الحساب المرجعي في الذاكرة', async () => {
      await receive(60, { cy: 'RECEIVE_FULL' });
      await receive(20, { cy: 'REFILL' });
      await issue(15, { cy: 'EXCHANGE' });
      await issue(5, { cy: 'ISSUE_FULL' });

      const sql = await mv.balances({ warehouse: 'الرئيسي' });
      const memory = (await mv.ledger()).balances({ warehouse: 'الرئيسي' });

      expect(sql).toEqual(memory);
      expect(sql[gas]).toBe(55);
    });
  });
});
