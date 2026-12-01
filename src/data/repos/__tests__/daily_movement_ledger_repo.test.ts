import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DailyLedgerBuilder } from '../../../domain/daily_movement_ledger';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DailyLedgerRepo } from '../daily_ledger_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// رصيد أول اليوم في كشف الحركة يجب أن يطابق شاشة الأرصدة حرفيًّا: الاستعلام
/// نسخةٌ من `MovementsRepo._balanceRows` بزيادة شرط التاريخ.
describe('daily_movement_ledger_repo_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let catalog: CatalogRepo;
  let repo: DailyLedgerRepo;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
    repo = new DailyLedgerRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  function item(code: string, name: string): Promise<string> {
    return catalog.saveItem({
      code,
      name,
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });
  }

  function line(
    id: string,
    code: string,
    name: string,
    qty: number,
  ): DocLineInput {
    return new DocLineInput({
      itemId: id,
      itemCode: code,
      itemName: name,
      unitName: 'كجم',
      factor: 1,
      qty,
    });
  }

  it('بعد كل الحركات يطابق الرصيدُ شاشةَ الأرصدة (وارد/صرف/مرتجع/تالف/تحويل)', async () => {
    const rice = await item('1', 'أرز');
    const oil = await item('2', 'زيت');
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await catalog.saveWarehouse({ code: 'W2', name: 'الفرع' });

    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'م',
      date: '2026-09-01',
      lines: [line(rice, '1', 'أرز', 100), line(oil, '2', 'زيت', 50)],
    });
    await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'قتال 4',
      date: '2026-09-02',
      lines: [line(rice, '1', 'أرز', 30)],
    });
    await mv.saveReturn({
      warehouse: 'الرئيسي',
      party: 'قتال 4',
      date: '2026-09-03',
      lines: [line(rice, '1', 'أرز', 5)],
    });
    await mv.saveReturn({
      warehouse: 'الرئيسي',
      party: 'قتال 4',
      date: '2026-09-03',
      condition: 'تالفة',
      lines: [line(rice, '1', 'أرز', 7)],
    });
    await mv.saveTransfer({
      fromWarehouse: 'الرئيسي',
      toWarehouse: 'الفرع',
      date: '2026-09-04',
      lines: [line(oil, '2', 'زيت', 20)],
    });

    for (const wh of ['الرئيسي', 'الفرع']) {
      expect(
        await repo.balancesBefore({ day: '2099-01-01', warehouse: wh }),
        wh,
      ).toEqual(await mv.balances({ warehouse: wh }));
    }
  });

  it('الرصيد أول اليوم يستثني حركة اليوم وما بعده، ويشمل ما قبله', async () => {
    const rice = await item('1', 'أرز');
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'م',
      date: '2026-09-01',
      lines: [line(rice, '1', 'أرز', 100)],
    });
    await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'أ',
      date: '2026-09-02',
      lines: [line(rice, '1', 'أرز', 30)],
    });
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'م',
      date: '2026-09-03',
      lines: [line(rice, '1', 'أرز', 9)],
    });

    expect(
      (await repo.balancesBefore({ day: '2026-09-02', warehouse: 'الرئيسي' }))[
        rice
      ],
    ).toBe(100);
    expect(
      (await repo.balancesBefore({ day: '2026-09-03', warehouse: 'الرئيسي' }))[
        rice
      ],
    ).toBe(70);
    expect(
      (await repo.balancesBefore({ day: '2026-09-01', warehouse: 'الرئيسي' }))[
        rice
      ],
    ).toBeUndefined();
  });

  it('كشف يوم: المتبقي السابق + الأثر = المتبقي، وهو رصيد اليوم نفسه', async () => {
    const rice = await item('1', 'أرز');
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'م',
      date: '2026-09-01',
      lines: [line(rice, '1', 'أرز', 100)],
    });
    await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'قتال 4',
      date: '2026-09-02',
      lines: [line(rice, '1', 'أرز', 30)],
    });
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'مورّد',
      date: '2026-09-02',
      lines: [line(rice, '1', 'أرز', 10)],
    });

    const data = await repo.load({ day: '2026-09-02', warehouse: 'الرئيسي' });
    const l = DailyLedgerBuilder.build({
      day: '2026-09-02',
      warehouse: 'الرئيسي',
      lines: data.lines,
      prevBase: data.prevBase,
      items: data.items,
    });
    expect(l.rows.map((r) => r.moveType)).toEqual([
      'وارد من مورّد',
      'منصرف إلى قتال 4',
    ]);
    expect(l.rows[0].prevQty).toBe(100);
    expect(l.rows[l.rows.length - 1].remainQty).toBe(80);
    // آخر متبقٍّ في الكشف = رصيد المستودع بعد حركات اليوم.
    expect((await mv.balances({ warehouse: 'الرئيسي' }))[rice]).toBe(80);
  });
});
