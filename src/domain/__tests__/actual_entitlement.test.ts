import { describe, expect, it } from 'vitest';
import { DateSpan, PeriodKind } from '../date_span';
import { ActualEntitlement, ConsumptionMove } from '../entitlement_actual';
import { Entitlement } from '../entitlements';

/// حساب الاستحقاق الفعلي: الفترات، وخصم المرتجع، ومصدرا الاستحقاق.
describe('actual_entitlement_test', () => {
  describe('حلّ الفترة', () => {
    it('اليومي يوم واحد', () => {
      expect(PeriodKind.resolve(PeriodKind.daily, '2026-03-15').days).toBe(1);
    });

    it('الأسبوعي يبدأ السبت لا الاثنين', () => {
      // ٢٠٢٦-٠٣-١٥ يوم أحد. أسبوع العمل هنا سبت–جمعة، فبدؤه بالاثنين يقسم
      // الأسبوع الميداني على تقريرين.
      const span = PeriodKind.resolve(PeriodKind.weekly, '2026-03-15');
      const [y, m, d] = span.start.split('-').map(Number);
      // السبت = 6 في JS (Date.prototype.getDay() === 6، موافق لـ DateTime.saturday)
      expect(new Date(y, m - 1, d).getDay()).toBe(6);
      expect(span.days).toBe(7);
      expect(span.contains('2026-03-15')).toBe(true);
    });

    it('السبت نفسه يبدأ أسبوعه لا الذي قبله', () => {
      const span = PeriodKind.resolve(PeriodKind.weekly, '2026-03-14');
      expect(span.start).toBe('2026-03-14');
    });

    it('الشهري يغطي الشهر كاملًا', () => {
      const span = PeriodKind.resolve(PeriodKind.monthly, '2026-02-15');
      expect(span.start).toBe('2026-02-01');
      expect(span.end).toBe('2026-02-28');
      expect(span.days).toBe(28);
    });

    it('المخصص يستعمل التاريخين المعطَيين', () => {
      const span = PeriodKind.resolve(PeriodKind.custom, '2026-03-01', {
        customStart: '2026-03-10',
        customEnd: '2026-03-20',
      });
      expect(span.days).toBe(11);
    });
  });

  describe('المصروف والمرتجع', () => {
    const moves = (
      raw: readonly (readonly [string, string, number])[],
      { active = true }: { readonly active?: boolean } = {},
    ): ConsumptionMove[] =>
      raw.map(
        ([id, type, qty]) =>
          new ConsumptionMove({ itemId: id, type, baseQty: qty, active }),
      );

    it('المرتجع يُخصم من المصروف', () => {
      // وحدة أخذت ١٠٠ وردّت ٣٠: استهلكت ٧٠ لا ١٠٠. حصرُ الحساب في الصرف يحرمها
      // من استحقاقها في الشهر التالي.
      const rows = ActualEntitlement.compute({
        entitled: { i1: 100 },
        moves: moves([
          ['i1', 'OUT', 100],
          ['i1', 'RETURN_IN', 30],
        ]),
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].consumed).toBe(70);
      expect(rows[0].balance).toBe(30);
    });

    it('الوارد والتحويل والافتتاحي ليست استهلاكًا', () => {
      const rows = ActualEntitlement.compute({
        entitled: { i1: 100 },
        moves: moves([
          ['i1', 'IN', 500],
          ['i1', 'TRANSFER', 200],
          ['i1', 'OPENING', 900],
          ['i1', 'OUT', 40],
        ]),
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].consumed, 'حُسبت حركة مستودع استهلاكًا').toBe(40);
    });

    it('السند غير الفعّال لا يدخل الحساب', () => {
      const rows = ActualEntitlement.compute({
        entitled: { i1: 100 },
        moves: moves([['i1', 'OUT', 100]], { active: false }),
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].consumed, 'حُسبت مسودة أو سند ملغى').toBe(0);
    });

    it('صنف صُرف بلا استحقاق يُعلَّم', () => {
      const rows = ActualEntitlement.compute({
        entitled: {},
        moves: moves([['i9', 'OUT', 10]]),
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].unentitled).toBe(true);
      expect(rows[0].ratio, 'قسمة على صفر').toBe(0);
    });

    it('الترتيب بأبعد انحراف لا بأكبر كمية', () => {
      const rows = ActualEntitlement.compute({
        entitled: { كبير: 1000, منحرف: 10 },
        moves: moves([
          ['كبير', 'OUT', 995],
          ['منحرف', 'OUT', 400],
        ]),
      });
      expect(rows[0].itemId).toBe('منحرف');
    });

    it('الإجماليات تجمع الصافي لا المصروف وحده', () => {
      const rows = ActualEntitlement.compute({
        entitled: { i1: 100, i2: 50 },
        moves: moves([
          ['i1', 'OUT', 80],
          ['i1', 'RETURN_IN', 10],
          ['i2', 'OUT', 60],
        ]),
      });
      const t = ActualEntitlement.totals(rows);
      expect(t.entitled).toBe(150);
      expect(t.consumed).toBe(130);
      expect(t.balance).toBe(20);
    });
  });

  describe('المستحق من نسب المقرر', () => {
    const scale = new Entitlement({
      itemId: 'i1',
      qtyPerPerson: 30, // ٣٠ كجم شهريًا للفرد ⇒ ١ كجم يوميًا
      measureFactor: 1,
    });

    it('المعدل اليومي × متوسط القوة × الأيام', () => {
      const out = ActualEntitlement.fromScale({
        scales: [scale],
        personsByDay: { '2026-03-01': 100, '2026-03-02': 100 },
        days: 2,
      });
      expect(out['i1']).toBe(200);
    });

    it('اليوم غير المسجّل لا يخفض المتوسط', () => {
      // يومان مسجّلان بقوة ١٠٠ ويوم ثالث بلا تفريدة: المتوسط ١٠٠ لا ٦٦٫٦.
      // اعتبار اليوم صفرًا يخفض استحقاق الوحدة بسبب إهمال إداري لا بسبب نقص
      // في قوتها.
      const out = ActualEntitlement.fromScale({
        scales: [scale],
        personsByDay: {
          '2026-03-01': 100,
          '2026-03-02': 100,
          '2026-03-03': 0,
        },
        days: 3,
      });
      expect(out['i1']).toBe(300);
    });

    it('بلا تفريدة إطلاقًا ⇒ صفر لا انهيار', () => {
      const out = ActualEntitlement.fromScale({
        scales: [scale],
        personsByDay: {},
        days: 30,
      });
      expect(out['i1']).toBe(0);
    });

    it('وحدة القياس تُحوَّل إلى وحدة الأساس', () => {
      // كيسان شهريًا للفرد، والكيس ٤٠ كجم ⇒ ٨٠ كجم شهريًا.
      const bags = new Entitlement({
        itemId: 'i2',
        qtyPerPerson: 2,
        measureFactor: 40,
      });
      const out = ActualEntitlement.fromScale({
        scales: [bags],
        personsByDay: { '2026-03-01': 30 },
        days: 30,
      });
      expect(Math.abs(out['i2'] - 80 * 30)).toBeLessThanOrEqual(0.01);
    });
  });

  describe('مدى التواريخ', () => {
    it('المقارنة النصية ترتيبها ترتيب الزمن', () => {
      const span = new DateSpan('2026-03-01', '2026-03-31');
      expect(span.contains('2026-03-15')).toBe(true);
      expect(span.contains('2026-04-01')).toBe(false);
      expect(span.contains('2026-02-28')).toBe(false);
    });

    it('المدى المقلوب صفر أيام ولا يرمي', () => {
      const span = new DateSpan('2026-03-10', '2026-03-01');
      expect(span.days).toBe(0);
      expect(span.isValid).toBe(false);
      expect(span.dates).toEqual([]);
    });
  });
});
