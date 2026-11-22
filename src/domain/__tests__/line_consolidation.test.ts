import { describe, expect, it } from 'vitest';
import { consolidateLines, convertQty, LineQty } from '../line_consolidation';

/// تكرار الصنف بوحدات مختلفة كان يبقى سطورًا منفصلة لا تُجمع. هذه الاختبارات
/// تثبت أن الكميات تُردّ إلى الوحدة الأساسية ثم تُوزَّع: الأكبر أولًا والباقي
/// على الأصغر.
describe('line_consolidation_test', () => {
  const line = (item: string, unit: string, factor: number, qty: number): LineQty =>
    new LineQty({ groupKey: item, unitName: unit, factor, qty });

  describe('إعادة التوزيع على الوحدات', () => {
    it('المثال المرجعي: ٥٠ كيس + ٩٠ كجم ⇒ ٥٢ كيس + ١٠ كجم', () => {
      const out = consolidateLines([
        line('rice', 'كيس', 40, 50),
        line('rice', 'كجم', 1, 90),
      ]);

      expect(out.length).toBe(2);
      expect(out[0].unitName).toBe('كيس');
      expect(out[0].qty).toBe(52);
      expect(out[1].unitName).toBe('كجم');
      expect(out[1].qty).toBe(10);
    });

    it('الإجمالي بالوحدة الأساسية لا يتغيّر', () => {
      const input = [
        line('oil', 'كرتون', 12, 7),
        line('oil', 'لتر', 1, 30),
        line('oil', 'كرتون', 12, 2),
      ];
      const before = input.reduce((s, l) => s + l.baseQty, 0);
      const after = consolidateLines(input).reduce((s, l) => s + l.baseQty, 0);

      expect(after).toBe(before);
    });

    it('وحدة واحدة فقط ⇒ جمع بسيط في سطر واحد', () => {
      const out = consolidateLines([
        line('sugar', 'كجم', 1, 5),
        line('sugar', 'كجم', 1, 7.5),
      ]);

      expect(out.length).toBe(1);
      expect(out[0].qty).toBe(12.5);
    });

    it('أقل من الوحدة الكبرى ⇒ لا يظهر سطر بصفر', () => {
      const out = consolidateLines([
        line('rice', 'كيس', 40, 0),
        line('rice', 'كجم', 1, 30),
      ]);

      expect(out.length).toBe(1);
      expect(out[0].unitName).toBe('كجم');
      expect(out[0].qty).toBe(30);
    });

    it('الكمية مضاعفة تمامًا للوحدة الكبرى ⇒ لا بقية', () => {
      const out = consolidateLines([
        line('rice', 'كيس', 40, 3),
        line('rice', 'كجم', 1, 40),
      ]);

      expect(out.length).toBe(1);
      expect(out[0].unitName).toBe('كيس');
      expect(out[0].qty).toBe(4);
    });

    it('ثلاث وحدات تتدرّج من الأكبر إلى الأصغر', () => {
      // ٢ طبلية (٤٨٠) + ١ كرتون (١٢) + ٥ لتر = ٤٩٧ لترًا
      // ⇒ ٢ طبلية (٤٨٠) + ١ كرتون (١٢) + ٥ لتر
      const out = consolidateLines([
        line('oil', 'طبلية', 240, 1),
        line('oil', 'كرتون', 12, 20),
        line('oil', 'لتر', 1, 17),
      ]);

      expect(out.map((l) => l.unitName)).toEqual(['طبلية', 'كرتون', 'لتر']);
      expect(out[0].qty).toBe(2);
      expect(out[1].qty).toBe(1);
      expect(out[2].qty).toBe(5);
      expect(out.reduce((s, l) => s + l.baseQty, 0)).toBe(497);
    });

    it('أصناف مختلفة لا تختلط ويبقى ترتيب ظهورها', () => {
      const out = consolidateLines([
        line('rice', 'كيس', 40, 1),
        line('oil', 'لتر', 1, 5),
        line('rice', 'كجم', 1, 40),
      ]);

      expect(out.map((l) => l.groupKey)).toEqual(['rice', 'oil']);
      expect(out[0].qty).toBe(2);
      expect(out[1].qty).toBe(5);
    });

    it('مفتاح المجموعة يفصل ما لا يصح خلطه (عملية الأسطوانات)', () => {
      const out = consolidateLines([
        line('gas|EXCHANGE', 'أسطوانة', 1, 3),
        line('gas|ISSUE_FULL', 'أسطوانة', 1, 2),
      ]);

      expect(out.length).toBe(2);
      expect(out.map((l) => l.qty)).toEqual([3, 2]);
    });

    it('الكسور العائمة لا تُسقط وحدة كاملة', () => {
      // ٤٩٫٩٩٩٩٩٩٩٩ كيسًا × ٤٠ تقارب ٢٠٠٠ — يجب أن تُقرأ ٥٠ كيسًا لا ٤٩.
      const out = consolidateLines([
        line('rice', 'كيس', 40, 49.9999999999),
        line('rice', 'كجم', 1, 0),
      ]);

      expect(out).toHaveLength(1);
      expect(out[0].unitName).toBe('كيس');
      expect(out[0].qty).toBe(50);
    });

    it('المثال المرجعي للتحويل: ١١٠٠ كجم ⇒ ٢٧٫٥ كيسًا', () => {
      expect(convertQty(1100, 1, 40)).toBe(27.5);
    });

    it('التحويل في الاتجاه المعاكس يعيد الأصل', () => {
      const toBags = convertQty(1100, 1, 40);
      expect(convertQty(toBags, 40, 1)).toBe(1100);
    });

    it('التحويل بين وحدتين كبيرتين', () => {
      // ٣ طبليات (٢٤٠ لترًا لكل واحدة) ⇒ كراتين (١٢ لترًا) = ٦٠ كرتونًا.
      expect(convertQty(3, 240, 12)).toBe(60);
    });

    it('معامل صفري أو سالب يُعامل كواحد فلا تنفجر القسمة', () => {
      expect(convertQty(10, 0, 0)).toBe(10);
      expect(convertQty(10, -5, 1)).toBe(10);
    });

    it('قائمة فارغة تعطي قائمة فارغة', () => {
      expect(consolidateLines([])).toEqual([]);
    });

    it('المجموعة الصفرية تبقى سطرًا واحدًا بالصفر لا تختفي', () => {
      const out = consolidateLines([
        line('rice', 'كيس', 40, 0),
        line('rice', 'كجم', 1, 0),
      ]);

      expect(out.length).toBe(1);
      expect(out[0].qty).toBe(0);
    });
  });
});
