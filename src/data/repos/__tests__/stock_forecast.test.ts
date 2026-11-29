import { describe, expect, it } from 'vitest';
import { ForecastInput, StockForecasting } from '../../../domain/stock_forecast';
import {
  StrengthCalculator,
  StrengthRecord,
  UnitNode,
} from '../../../domain/strength';

describe('stock_forecast_test', () => {
  const today = new Date(2026, 8, 20);

  describe('الحساب', () => {
    it('الأيام الباقية وتاريخ النفاد من الصرف الفعلي', () => {
      const out = StockForecasting.forecast(
        [new ForecastInput({ itemId: 'rice', balance: 100, consumed: 300, windowDays: 30 })],
        today,
      );
      expect(out).toHaveLength(1);
      const f = out[0];
      expect(f.actualDaily).toBe(10);
      expect(f.daysLeft).toBe(10);
      expect(f.stockoutDate).toEqual(new Date(2026, 8, 30));
      expect(f.fromPlan).toBe(false);
    });

    it('المقرر الأكبر من الصرف يُعتمد للتحذير المبكر', () => {
      const out = StockForecasting.forecast(
        [
          new ForecastInput({
            itemId: 'rice',
            balance: 100,
            consumed: 30,
            windowDays: 30,
            plannedDaily: 25,
          }),
        ],
        today,
      );
      expect(out).toHaveLength(1);
      const f = out[0];
      expect(f.daily).toBe(25);
      expect(f.fromPlan).toBe(true);
      expect(f.daysLeft).toBe(4);
    });

    it('بلا صرف ولا مقرر لا توقّع، والنافد يظهر أولًا', () => {
      const out = StockForecasting.forecast(
        [
          new ForecastInput({ itemId: 'idle', balance: 50, consumed: 0, windowDays: 30 }),
          new ForecastInput({ itemId: 'slow', balance: 90, consumed: 30, windowDays: 30 }),
          new ForecastInput({ itemId: 'gone', balance: 0, consumed: 30, windowDays: 30 }),
        ],
        today,
      );
      expect(out.map((f) => f.itemId)).toEqual(['gone', 'slow']);
      expect(out[0].daysLeft).toBe(0);
    });

    it('الحاجة المقررة: (الشهري × معامل وحدته) ÷ ٣٠ × القوة', () => {
      // كيس (٥٠ كجم) للفرد شهريًا، ٦٠ فردًا ⇒ ١٠٠ كجم يوميًا.
      expect(
        StockForecasting.plannedDaily({
          monthlyPerPerson: 1,
          measureFactor: 50,
          strength: 60,
        }),
      ).toBe(100);
    });

    it('القوة الحالية = مجموع المعسكرات في آخر يوم حُصر', () => {
      const calc = new StrengthCalculator({
        records: [
          new StrengthRecord({
            unitId: 'c1',
            campId: 'c1',
            date: '2026-09-18',
            total: 100,
            mode: 'camp',
          }),
          new StrengthRecord({
            unitId: 'c1',
            campId: 'c1',
            date: '2026-09-19',
            total: 120,
            mode: 'camp',
          }),
          new StrengthRecord({
            unitId: 'c2',
            campId: 'c2',
            date: '2026-09-19',
            total: 80,
            mode: 'camp',
          }),
          new StrengthRecord({
            unitId: 'c1',
            campId: 'c1',
            date: '2026-09-25',
            total: 999,
            mode: 'camp',
          }),
        ],
        units: [
          new UnitNode({ id: 'c1', isCamp: true }),
          new UnitNode({ id: 'c2', isCamp: true }),
        ],
      });
      expect(
        StockForecasting.currentStrength(calc, '2026-09-20'),
        'يوم المستقبل لا يُحسب',
      ).toBe(200);
    });
  });

  describe('AlertsRepo.forecast', () => {
    // MISSING: lib/data/repos/alerts_repo.dart
    it.skip('المسودات والأوامر وما خارج الفترة لا تُحسب استهلاكًا', () => {
      // يعتمد على AlertsRepo (مرحلة لاحقة).
    });

    // MISSING: lib/data/repos/alerts_repo.dart
    it.skip('نظام حديث: القسمة على عمره لا على الفترة كلها', () => {
      // يعتمد على AlertsRepo (مرحلة لاحقة).
    });

    // MISSING: lib/data/repos/alerts_repo.dart
    it.skip('المقرر مع القوة لمن نطاقه الكل، والصرف الفعلي وحده للنطاق المحدود', () => {
      // يعتمد على AlertsRepo (مرحلة لاحقة).
    });
  });
});
