import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AppDatabase,
  ReceiptsCompanion,
  StocktakesCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DocNumbering } from '../doc_numbering';
import { DocLineInput, MovementsRepo } from '../movements_repo';
import { StocktakeRepo } from '../stocktake_repo';

/// ترقيم السندات برمز الجهاز وعدّاد مخزَّن.
describe('doc_numbering_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let rice: string;

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    const catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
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

  async function receive({ refNo = '' }: { refNo?: string } = {}): Promise<string> {
    const r = await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'المورد',
      date: '2026-09-20',
      refNo,
      lines: [
        new DocLineInput({
          itemId: rice,
          itemCode: 'R1',
          itemName: 'أرز',
          unitName: 'كجم',
          factor: 1,
          qty: 1,
        }),
      ],
    });
    expect(r.ok, r.error).toBe(true);
    return r.refNo;
  }

  it('المرجع يحمل رمز الجهاز ويبدأ من 1', async () => {
    const code = await new DocNumbering(db).deviceCode();
    expect(code, 'ستة أحرف (L-1)').toMatch(/^[2-9A-Z]{6}$/);
    expect(await mv.nextRef('receipts', 'و-')).toBe(`و-${code}-000001`);
  });

  it('عرض الرقم لا يستهلكه، والحفظ يثبّته', async () => {
    const code = await new DocNumbering(db).deviceCode();
    const shown = await mv.nextRef('receipts', 'و-');
    expect(await mv.nextRef('receipts', 'و-'), 'فتح الشاشة وإغلاقها لا يترك فجوة').toBe(shown);

    expect(await receive({ refNo: shown })).toBe(shown);
    expect(await mv.nextRef('receipts', 'و-')).toBe(`و-${code}-000002`);
    expect(await receive(), 'الحفظ بلا مرجع يأخذ التالي').toBe(`و-${code}-000002`);
    expect(await mv.nextRef('receipts', 'و-')).toBe(`و-${code}-000003`);
  });

  it('التسلسل مستقل لكل نوع سند', async () => {
    const code = await new DocNumbering(db).deviceCode();
    await receive();
    await receive();
    expect(await mv.nextRef('issues', 'ص-')).toBe(`ص-${code}-000001`);
  });

  it('سندات جهاز آخر لا تحرّك عدّاد هذا الجهاز', async () => {
    const code = await new DocNumbering(db).deviceCode();
    const other = code === 'ZZZZ' ? 'YYYY' : 'ZZZZ';
    await receive(); // يبذر العدّاد ويثبت 1
    await receive({ refNo: `و-${other}-000500` }); // وصل بالمزامنة أو أُدخل يدويًا
    expect(await mv.nextRef('receipts', 'و-')).toBe(`و-${code}-000002`);
  });

  it('جهاز فيه سندات بالصيغة القديمة يُكمل من أعلى رقم فيها', async () => {
    await db
      .into(db.receipts)
      .insert(ReceiptsCompanion.insert({ id: 'old-1', refNo: Value.of('و-000041') }));
    const code = await new DocNumbering(db).deviceCode();
    expect(await mv.nextRef('receipts', 'و-')).toBe(`و-${code}-000042`);
  });

  // MISSING: lib/data/sync/sync_marks.dart
  it.skip('العدّاد خارج المزامنة: لا يُسجَّل له أثر في sync_marks', () => {
    // يعتمد على جدول sync_marks (المرحلة 16).
  });

  it('أوامر الجرد تحمل رمز الجهاز وتُكمل من الصيغة القديمة', async () => {
    const year = new Date().getFullYear();
    await db.into(db.stocktakes).insert(
      StocktakesCompanion.insert({
        id: 'st-old',
        orderNo: Value.of(`STK-${year}-007`),
        status: Value.of('CLOSED'),
        warehouse: Value.of('الرئيسي'),
      }),
    );
    const code = await new DocNumbering(db).deviceCode();
    const id = await new StocktakeRepo(db).createOrder({
      warehouse: 'الرئيسي',
      date: '2026-09-20',
    });
    const order = await db
      .select(db.stocktakes)
      .where((t) => t.id.equals(id))
      .getSingle();
    expect(order.orderNo).toBe(`STK-${year}-${code}-008`);
  });
});
