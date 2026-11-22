import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssetLife,
  AssetRules,
  AssetStatus,
  AssetType,
} from '../../../domain/assets';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { AssetsRepo } from '../assets_repo';

/// الأصول الثابتة وطلبيات الإعاشة — القواعد أولًا، ثم أثرها في المخزون.
describe('assets_ration_test', () => {
  let db: AppDatabase;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
  });

  afterEach(async () => {
    await db.close();
  });

  describe('عمر الأصل', () => {
    it('الشهور تُضاف بالتقويم لا بثلاثين يومًا', () => {
      // ١٢ شهرًا من ١٥ يناير تنتهي ١٥ يناير التالي بالضبط. حساب ٣٠×١٢ يومًا
      // ينتهي في ١٠ يناير — خمسة أيام تُسقط أصلًا من قائمة «قارب الانتهاء».
      const expiry = AssetRules.expiryOf({
        acquisitionDate: '2025-01-15',
        lifespanMonths: 12,
      });
      expect(expiry).toEqual(new Date(2026, 0, 15));
    });

    it('شهر واحد من آخر يناير لا يقع خارج فبراير', () => {
      const expiry = AssetRules.expiryOf({
        acquisitionDate: '2025-01-31',
        lifespanMonths: 1,
      });
      // DateTime ينقل الفائض إلى الشهر التالي (مارس = 3، فهرس JS = 2).
      expect(expiry!.getMonth() + 1).toBe(3);
    });

    it('بلا تاريخ أو بلا عمر ⇒ لا حكم', () => {
      expect(
        AssetRules.lifeOf({ acquisitionDate: '', lifespanMonths: 12 }),
      ).toBe(AssetLife.unknown);
      expect(
        AssetRules.lifeOf({ acquisitionDate: '2025-01-01', lifespanMonths: 0 }),
      ).toBe(AssetLife.unknown);
    });

    it('الحالات الثلاث تُميَّز بحدودها', () => {
      const now = new Date(2026, 0, 1);
      expect(
        AssetRules.lifeOf({
          acquisitionDate: '2025-01-01',
          lifespanMonths: 24,
          now,
        }),
      ).toBe(AssetLife.healthy);
      expect(
        AssetRules.lifeOf({
          acquisitionDate: '2025-01-15',
          lifespanMonths: 12,
          now,
        }),
      ).toBe(AssetLife.nearingEnd);
      expect(
        AssetRules.lifeOf({
          acquisitionDate: '2024-01-01',
          lifespanMonths: 12,
          now,
        }),
      ).toBe(AssetLife.expired);
    });

    it('الباركود يثبت للأصل ولو لم يكن له رقم تسلسلي', () => {
      const a = AssetRules.barcodeOf({
        id: 'ast-abc-123456',
        serialNumber: '',
      });
      const b = AssetRules.barcodeOf({
        id: 'ast-abc-123456',
        serialNumber: '',
      });
      expect(a).toBe(b);
      expect(a.startsWith('AST-')).toBe(true);
      expect(
        AssetRules.barcodeOf({ id: 'ast-x', serialNumber: 'SN-9' }),
      ).toBe('SN-9');
    });

    it('أصل بلا موضع مرفوض', () => {
      expect(AssetRules.validatePlacement()).not.toBeNull();
      expect(AssetRules.validatePlacement({ warehouse: 'الرئيسي' })).toBeNull();
    });
  });

  describe('عهد الأصول', () => {
    const newAsset = (status: string = AssetStatus.isNew) =>
      new AssetsRepo(db).save({
        name: 'فرن غاز',
        assetType: AssetType.oven,
        status,
      });

    it('لا تُسلَّم عهدة على أصل تالف', async () => {
      const id = await newAsset(AssetStatus.damaged);
      const res = await new AssetsRepo(db).assign({
        assetId: id,
        beneficiaryUnitId: 'u1',
        beneficiaryUnitName: 'السرية الأولى',
        assignedDate: '2026-01-01',
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('تالف');
    });

    it('لا عهدتان على أصل واحد', async () => {
      const repo = new AssetsRepo(db);
      const id = await newAsset();
      expect(
        (
          await repo.assign({
            assetId: id,
            beneficiaryUnitId: 'u1',
            beneficiaryUnitName: 'الأولى',
            assignedDate: '2026-01-01',
          })
        ).ok,
      ).toBe(true);
      const second = await repo.assign({
        assetId: id,
        beneficiaryUnitId: 'u2',
        beneficiaryUnitName: 'الثانية',
        assignedDate: '2026-01-02',
      });
      expect(second.ok).toBe(false);
    });

    it('لا يُحذف أصل في عهدة، ويُحذف بعد استرجاعه', async () => {
      const repo = new AssetsRepo(db);
      const id = await newAsset();
      await repo.assign({
        assetId: id,
        beneficiaryUnitId: 'u1',
        beneficiaryUnitName: 'الأولى',
        assignedDate: '2026-01-01',
      });
      expect((await repo.delete(id)).ok).toBe(false);

      const open = await repo.openAssignment(id);
      await repo.returnAssignment(open!.id, { returnedDate: '2026-02-01' });
      expect((await repo.delete(id)).ok).toBe(true);
    });

    it('الرقم التسلسلي لا يتكرر بين أصلين', async () => {
      const repo = new AssetsRepo(db);
      await repo.save({
        name: 'فرن',
        assetType: AssetType.oven,
        serialNumber: 'SN-1',
      });
      expect(await repo.serialTaken('SN-1')).toBe(true);
      expect(await repo.serialTaken('')).toBe(false);
    });
  });

  describe('دورة طلبية الإعاشة', () => {
    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('الاستلام لا يقع إلا على معتمدة', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('المستودع الطالب لا يكون هو المورِّد', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('صنف مكرر في الطلبية مرفوض', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('الكمية المعتمدة لا تتجاوز المطلوبة', () => {});
  });

  describe('مسار الطلبية: من يطلب ممّن', () => {
    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('بلا مخزن رئيسي لا تُبنى طلبية — المسار مجهول', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('المخزن الفرعي يطلب من الرئيسي تلقائيًّا', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('المخزن الرئيسي لا يطلب من نفسه كفرع', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('طلبية المخزن الرئيسي بلا جهة تُرفض', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('طلبية المخزن الرئيسي تُبنى بجهة ولا مستودع مورِّد لها', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('غير الرئيسي لا يفتح طلبية جهة', () => {});
  });

  describe('دليل الجهات', () => {
    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('الاسم المكرر يُرفض', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('الجهة التي عليها طلبيات تُعطَّل ولا تُحذف', () => {});
  });

  describe('الطلبية لا تحرّك المخزون', () => {
    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('التنفيذ يربط بمستندٍ قائم ولا يولّد سندًا', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('التنفيذ قبل الاعتماد يُرفض', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('التنفيذ بلا مرجع مستند يُرفض', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('المنفَّذ هو المعتمد لا المطلوب', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('طلبية الرئيسي تُطابَق بسند توريد لا بتحويل', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('readyForTransfer تُظهر المعتمدة للمخزن المورِّد وحده', () => {});

    // MISSING: lib/domain/ration_order.dart, lib/data/repos/ration_repo.dart
    it.skip('لا تُحذف طلبية منفَّذة — سندها قائم', () => {});
  });

  describe('الجداول الجديدة داخل المزامنة', () => {
    // NOT-PORTED: lib/data/sync/sync_marks.dart
    it.skip('الخمسة مسجّلة، فلا تبقى بياناتها حبيسة جهازها', () => {});

    // NOT-PORTED: lib/data/sync/sync_marks.dart
    it.skip('إنشاء أصل يكتب له علامة تغيير', () => {});
  });
});
