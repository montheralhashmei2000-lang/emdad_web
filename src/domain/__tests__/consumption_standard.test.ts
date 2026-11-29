import { describe, expect, it } from 'vitest';
import {
  ConsumptionRecord,
  ConsumptionStandard,
} from '../consumption_standard';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
} from '../entitlement_groups';

/// معيار الاستهلاك، ومصادر المقررات الأربعة، وتصنيف الأصناف إلى مجموعات.
describe('consumption_standard_test', () => {
  describe('معيار الاستهلاك', () => {
    const rec = (
      d: string,
      f: string,
      item: string,
      q: number,
    ): ConsumptionRecord =>
      new ConsumptionRecord({ date: d, facilityId: f, itemId: item, baseQty: q });

    it('استهلاك الفرد = المستهلك ÷ أيام الأفراد، ويُجمع المرفق واليوم مرة واحدة', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k1', 'rice', 100),
          rec('2026-10-01', 'k1', 'oil', 10),
          rec('2026-10-02', 'k1', 'rice', 100),
          rec('2026-10-01', 'k2', 'rice', 50),
        ],
        { strengthOf: (f) => (f === 'k1' ? 100 : 50) },
      );
      // أيام الأفراد: k1 يومان × ١٠٠ + k2 يوم × ٥٠ = ٢٥٠.
      expect(r.personDays).toBe(250);
      expect(Math.abs(r.perPersonDaily['rice'] - 250 / 250)).toBeLessThanOrEqual(
        1e-9,
      );
      expect(Math.abs(r.perPersonDaily['oil'] - 10 / 250)).toBeLessThanOrEqual(
        1e-9,
      );
      expect([r.recordedDays, r.facilities]).toEqual([2, 2]);
      expect(Math.abs(r.monthly['rice'] - 30)).toBeLessThanOrEqual(1e-9);
    });

    it('مرفقٌ بلا قوةٍ في يوم استهلاكه يُسقط ولا يُقسم على صفر', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k1', 'rice', 100),
          rec('2026-10-01', 'k2', 'rice', 999),
        ],
        { strengthOf: (f) => (f === 'k1' ? 100 : 0) },
      );
      expect(r.perPersonDaily['rice']).toBe(1);
      expect(r.missingStrength).toBe(1);
      const none = ConsumptionStandard.compute(
        [rec('2026-10-01', 'k2', 'rice', 5)],
        { strengthOf: () => 0 },
      );
      expect([none.isEmpty, none.personDays]).toEqual([true, 0]);
    });

    it('أعضاء المجموعة يُجمعون بوحدتها، ومقرّرها من استهلاكهم', () => {
      const r = ConsumptionStandard.compute(
        [
          rec('2026-10-01', 'k', 'fava', 100),
          rec('2026-10-01', 'k', 'beans', 10),
        ],
        { strengthOf: () => 100 },
      );
      const groups = new EntitlementGroups([
        new EntitlementGroup({
          id: 'g',
          name: 'بقوليات',
          unitName: 'كجم',
          monthlyPerPerson: 5,
          members: [
            new GroupMember({ itemId: 'fava', perBase: 0.4 }),
            new GroupMember({ itemId: 'beans', perBase: 1 }),
          ],
        }),
      ]);
      const c = r.asEntitlements(groups);
      expect(c.entitlements, 'الأعضاء لا مقرر فرديًّا لهم').toEqual([]);
      // (١٠٠ × ٠٫٤ + ١٠) ÷ ١٠٠ فرد = ٠٫٥ كجم/يوم ⇒ ١٥ كجم/شهر.
      expect(c.groups.groups).toHaveLength(1);
      expect(
        Math.abs(c.groups.groups[0].monthlyPerPerson - 15),
      ).toBeLessThanOrEqual(1e-9);
    });
  });

  describe('مصادر المقررات', () => {
    // MISSING: lib/domain/official_rations.dart
    it.skip('معيار 1 و2 و3 والاستهلاك تُحفظ وتُقرأ، واليدوي الافتراضي', () => {});

    // MISSING: lib/domain/official_rations.dart
    it.skip('نافذةٌ غير معروفة ترجع إلى ٣٠ يومًا', () => {});
  });

  describe('تصنيف الأصناف إلى مجموعات', () => {
    // MISSING: lib/domain/official_rations.dart, lib/domain/standard_rations.dart
    it.skip('البقوليات والبهارات مجموعتان، وصنفٌ وحيد لا يُجمَّع', () => {});

    // MISSING: lib/domain/official_rations.dart, lib/domain/standard_rations.dart
    it.skip('ما في مجموعةٍ قائمة لا يدخل أخرى، وسطرٌ له مجموعةٌ لا يُقترح ثانيةً', () => {});
  });

  describe('طلبية من نسب الاستحقاق ومن الاستهلاك', () => {
    // MISSING: lib/data/repos/daily_repo.dart
    it.skip('نسب الاستحقاق المحفوظة: المقرر ÷ ٣٠ × القوة × الأيام', () => {});

    // MISSING: lib/data/repos/daily_repo.dart
    it.skip('معيار الاستهلاك: من سجل المطابخ بقوة المرفق، وبلا سجلٍّ يخرج فارغًا', () => {});
  });
});
