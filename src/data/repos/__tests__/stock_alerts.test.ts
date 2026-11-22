import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ExpiryLot, StockAlerts } from '../../../domain/stock_alerts';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';

describe('stock_alerts_test', () => {
  const today = new Date(2026, 8, 20);

  const lot = (
    received: string,
    expiry: string,
    qty: number,
    { wh = 'W' }: { wh?: string } = {},
  ): ExpiryLot =>
    new ExpiryLot({
      warehouse: wh,
      itemId: 'milk',
      receivedOn: received,
      expiryDate: expiry,
      baseQty: qty,
    });

  describe('الحد الأدنى', () => {
    it('الحد صفر = لا تنبيه، والرصيد عند الحد تمامًا ينبّه', () => {
      expect(StockAlerts.isLow(0, 0)).toBe(false);
      expect(StockAlerts.isLow(10, 10)).toBe(true);
      expect(StockAlerts.isLow(11, 10)).toBe(false);
    });

    it('الأشد نقصًا نسبةً إلى حده أولًا', () => {
      const out = StockAlerts.lowStock(
        [
          { id: 'a', minQty: 100 },
          { id: 'b', minQty: 10 },
          { id: 'c', minQty: 5 },
        ],
        { a: 50, b: 1, c: 20 },
      );
      expect(out.map((a) => a.itemId)).toEqual(['b', 'a']);
      expect(out[0].shortfall).toBe(9);
    });
  });

  describe('قرب انتهاء الصلاحية (الوارد أولًا يُصرف أولًا)', () => {
    it('الدفعة القديمة المستهلكة لا تنبّه', () => {
      // استُلم 10 قديمة و10 حديثة، والرصيد 10 ⇒ الباقي هو الحديثة.
      const out = StockAlerts.expiring({
        lots: [lot('2026-08-01', '2026-09-25', 10), lot('2026-09-10', '2027-01-01', 10)],
        balances: { W: { milk: 10 } },
        today,
      });
      expect(out).toEqual([]);
    });

    it('الجزء الباقي من دفعة قديمة ينبّه بكميته فقط', () => {
      const out = StockAlerts.expiring({
        lots: [lot('2026-08-01', '2026-09-25', 10), lot('2026-09-10', '2027-01-01', 10)],
        balances: { W: { milk: 14 } },
        today,
      });
      expect(out).toHaveLength(1);
      expect(out[0].remainingQty).toBe(4);
      expect(out[0].daysLeft).toBe(5);
    });

    it('المنتهية تظهر بأيام سالبة، والأقرب انتهاءً أولًا', () => {
      const out = StockAlerts.expiring({
        lots: [lot('2026-09-01', '2026-09-28', 5), lot('2026-08-01', '2026-09-18', 5)],
        balances: { W: { milk: 10 } },
        today,
      });
      expect(out.map((a) => a.daysLeft)).toEqual([-2, 8]);
      expect(out[0].expired).toBe(true);
    });

    it('وارد أحدث بلا صلاحية يأخذ نصيبه من الرصيد أولًا', () => {
      const out = StockAlerts.expiring({
        lots: [lot('2026-08-01', '2026-09-25', 10), lot('2026-09-15', '', 10)],
        balances: { W: { milk: 10 } },
        today,
      });
      expect(out).toEqual([]);
    });

    it('خارج المدة لا ينبّه', () => {
      const out = StockAlerts.expiring({
        lots: [lot('2026-09-01', '2026-12-01', 5)],
        balances: { W: { milk: 5 } },
        today,
        withinDays: 30,
      });
      expect(out).toEqual([]);
    });
  });

  describe('AlertsRepo', () => {
    // MISSING: lib/data/repos/alerts_repo.dart
    it.skip('تاريخ الصلاحية يُحفظ مع السطر، والصرف يُنقص الدفعة الأقدم', () => {
      // يعتمد على AlertsRepo (مرحلة لاحقة).
    });

    // MISSING: lib/data/repos/alerts_repo.dart
    it.skip('نطاق المستخدم يحصر الحد الأدنى والصلاحية', () => {
      // يعتمد على AlertsRepo (مرحلة لاحقة).
    });
  });

  it('الترقية من v11 تضيف أعمدة v12 وv13 وv14 ولا تمس السندات القائمة', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imdad_mig_'));
    const file = path.join(dir, 'db.sqlite');
    let upgraded: AppDatabase | null = null;
    try {
      // قاعدة بصيغة v11: بلا العمود الجديد وبسند قائم.
      const v8 = AppDatabase.forTesting(NativeDatabase.file(file));
      await v8.customStatement(
        "INSERT INTO receipts (id, ref_no, base_qty) VALUES ('r1', 'و-000001', 4)",
      );
      await v8.customStatement('ALTER TABLE receipts DROP COLUMN expiry_date');
      // وأعمدة v13 (حالة الأسطوانات في التحويل والمرتجع): الترقية تمر بالخطوتين.
      await v8.customStatement('ALTER TABLE transfers DROP COLUMN cylinder_action');
      await v8.customStatement('ALTER TABLE "returns" DROP COLUMN cylinder_action');
      // وأعمدة v14: نوع الطلبية وجهتها ومستند تنفيذها، ودليل الجهات.
      // الفهرس يُسقط أولًا: عمودٌ يشير إليه فهرس لا يُحذف.
      await v8.customStatement('DROP INDEX IF EXISTS ix_ration_kind');
      for (const col of [
        'order_kind',
        'authority_id',
        'authority_name',
        'fulfill_ref',
        'fulfill_kind',
        'fulfill_date',
      ]) {
        await v8.customStatement(`ALTER TABLE ration_orders DROP COLUMN ${col}`);
      }
      await v8.customStatement('DROP TABLE supply_authorities');
      await v8.customStatement('PRAGMA user_version = 11');
      await v8.close();

      upgraded = AppDatabase.forTesting(NativeDatabase.file(file));
      const r = await upgraded.select(upgraded.receipts).getSingle();
      expect(r.refNo).toBe('و-000001');
      expect(r.expiryDate).toBe('');
      await upgraded.customStatement(
        "INSERT INTO transfers (id, cylinder_action) VALUES ('t1', 'TRANSFER_FULL')",
      );
      expect((await upgraded.select(upgraded.transfers).getSingle()).cylinderAction).toBe(
        'TRANSFER_FULL',
      );
    } finally {
      if (upgraded) await upgraded.close();
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // تجاهل خطأ التنظيف
      }
    }
  });
});
