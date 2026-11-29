import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssetLife,
  AssetRules,
  AssetStatus,
  AssetType,
} from '../../../domain/assets';
import {
  RationFulfillKind,
  RationKind,
  RationLineDraft,
  RationRules,
  RationStatus,
} from '../../../domain/ration_order';
import { AppDatabase, WarehousesCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { AssetsRepo } from '../assets_repo';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { RationLineInput, RationRepo } from '../ration_repo';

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
    it('الاستلام لا يقع إلا على معتمدة', () => {
      expect(RationRules.canReceive(RationStatus.pending)).toBe(false);
      expect(RationRules.canReceive(RationStatus.approved)).toBe(true);
      expect(RationRules.next(RationStatus.pending, 'receive')).toBeNull();
      expect(RationRules.next(RationStatus.approved, 'receive')).toBe(
        RationStatus.received,
      );
    });

    it('المستودع الطالب لا يكون هو المورِّد', () => {
      expect(
        RationRules.validateWarehouses({ requesting: 'أ', supplying: 'أ' }),
      ).not.toBeNull();
      expect(
        RationRules.validateWarehouses({ requesting: 'أ', supplying: 'ب' }),
      ).toBeNull();
    });

    it('صنف مكرر في الطلبية مرفوض', () => {
      const lines = [
        new RationLineDraft({ itemId: 'i1', requestedQty: 5 }),
        new RationLineDraft({ itemId: 'i1', requestedQty: 3 }),
      ];
      expect(RationRules.validateLines(lines)).toContain('مكرر');
    });

    it('الكمية المعتمدة لا تتجاوز المطلوبة', () => {
      expect(
        RationRules.validateApproved([
          new RationLineDraft({ itemId: 'i1', requestedQty: 5, approvedQty: 7 }),
        ]),
      ).not.toBeNull();
      expect(
        RationRules.validateApproved([
          new RationLineDraft({ itemId: 'i1', requestedQty: 5, approvedQty: 5 }),
        ]),
      ).toBeNull();
    });
  });

  describe('مسار الطلبية: من يطلب ممّن', () => {
    async function warehouses(): Promise<void> {
      await db.into(db.warehouses).insert(
        WarehousesCompanion.insert({
          id: 'wh1',
          name: 'الرئيسي',
          isMain: Value.of(true),
        }),
      );
      await db
        .into(db.warehouses)
        .insert(WarehousesCompanion.insert({ id: 'wh2', name: 'الفرع' }));
    }

    const oneLine = (): RationLineInput[] => [
      new RationLineInput({
        itemId: 'i1',
        itemCode: 'X1',
        itemName: 'دقيق',
        unitName: 'كجم',
        factor: 1,
        requestedQty: 10,
      }),
    ];

    it('بلا مخزن رئيسي لا تُبنى طلبية — المسار مجهول', async () => {
      const res = await new RationRepo(db).save({
        requestingWarehouse: 'الفرع',
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('مخزن رئيسي');
    });

    it('المخزن الفرعي يطلب من الرئيسي تلقائيًّا', async () => {
      await warehouses();
      const res = await new RationRepo(db).save({
        requestingWarehouse: 'الفرع',
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok, res.error).toBe(true);
      const orders = await new RationRepo(db).orders();
      expect(orders).toHaveLength(1);
      const o = orders[0];
      expect(
        o.supplyingWarehouse,
        'المطلوب منه يُملأ عن الفرع لا يُترك لاختياره',
      ).toBe('الرئيسي');
      expect(o.orderKind).toBe(RationKind.branch);
    });

    it('المخزن الرئيسي لا يطلب من نفسه كفرع', async () => {
      await warehouses();
      const res = await new RationRepo(db).save({
        requestingWarehouse: 'الرئيسي',
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('لا يطلب من نفسه');
    });

    it('طلبية المخزن الرئيسي بلا جهة تُرفض', async () => {
      await warehouses();
      const res = await new RationRepo(db).save({
        kind: RationKind.main,
        requestingWarehouse: 'الرئيسي',
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('الجهة');
    });

    it('طلبية المخزن الرئيسي تُبنى بجهة ولا مستودع مورِّد لها', async () => {
      await warehouses();
      const auth = await new RationRepo(db).saveAuthority({
        name: 'ركن إمداد الفرقة',
        title: 'ركن إمداد',
      });
      const res = await new RationRepo(db).save({
        kind: RationKind.main,
        requestingWarehouse: 'الرئيسي',
        authorityId: auth.refNo,
        authorityName: 'ركن إمداد الفرقة',
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok, res.error).toBe(true);
      const orders = await new RationRepo(db).orders();
      expect(orders).toHaveLength(1);
      const o = orders[0];
      expect(o.orderKind).toBe(RationKind.main);
      expect(o.authorityName).toBe('ركن إمداد الفرقة');
      expect(
        o.supplyingWarehouse,
        'الجهة ليست مستودعًا — لا رصيد لها ولا حركة عليها',
      ).toBe('');
    });

    it('غير الرئيسي لا يفتح طلبية جهة', async () => {
      await warehouses();
      const auth = await new RationRepo(db).saveAuthority({
        name: 'قائد الفرقة',
      });
      const res = await new RationRepo(db).save({
        kind: RationKind.main,
        requestingWarehouse: 'الفرع',
        authorityId: auth.refNo,
        date: '2026-01-01',
        lines: oneLine(),
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('يطلبها');
    });
  });

  describe('دليل الجهات', () => {
    it('الاسم المكرر يُرفض', async () => {
      const repo = new RationRepo(db);
      expect((await repo.saveAuthority({ name: 'ركن الإمداد' })).ok).toBe(true);
      const again = await repo.saveAuthority({ name: 'ركن الإمداد' });
      expect(again.ok).toBe(false);
    });

    it('الجهة التي عليها طلبيات تُعطَّل ولا تُحذف', async () => {
      const repo = new RationRepo(db);
      await db.into(db.warehouses).insert(
        WarehousesCompanion.insert({
          id: 'wh1',
          name: 'الرئيسي',
          isMain: Value.of(true),
        }),
      );
      const auth = await repo.saveAuthority({ name: 'رئيس الشعبة' });
      await repo.save({
        kind: RationKind.main,
        requestingWarehouse: 'الرئيسي',
        authorityId: auth.refNo,
        date: '2026-01-01',
        lines: [
          new RationLineInput({
            itemId: 'i1',
            itemCode: 'X1',
            itemName: 'دقيق',
            unitName: 'كجم',
            factor: 1,
            requestedQty: 10,
          }),
        ],
      });
      const res = await repo.deleteAuthority(auth.refNo);
      expect(res.ok).toBe(false);
      expect(res.error).toContain('عطّلها');
    });
  });

  describe('الطلبية لا تحرّك المخزون', () => {
    async function seed(): Promise<string> {
      await new CatalogRepo(db).saveItem({
        code: 'X1',
        name: 'دقيق',
        baseUnit: 'كجم',
        units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
      });
      const items = await new CatalogRepo(db).items();
      expect(items).toHaveLength(1);
      const item = items[0];
      await db.into(db.warehouses).insert(
        WarehousesCompanion.insert({
          id: 'wh1',
          name: 'الرئيسي',
          isMain: Value.of(true),
        }),
      );
      await db
        .into(db.warehouses)
        .insert(WarehousesCompanion.insert({ id: 'wh2', name: 'الفرع' }));
      const res = await new RationRepo(db).save({
        requestingWarehouse: 'الفرع',
        date: '2026-01-01',
        lines: [
          new RationLineInput({
            itemId: item.id,
            itemCode: item.code,
            itemName: item.name,
            unitName: 'كجم',
            factor: 1,
            requestedQty: 100,
          }),
        ],
      });
      expect(res.ok, res.error).toBe(true);
      const orders = await new RationRepo(db).orders();
      expect(orders).toHaveLength(1);
      return orders[0].id;
    }

    it('التنفيذ يربط بمستندٍ قائم ولا يولّد سندًا', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      await repo.submit(id);
      await repo.approve(id);
      const res = await repo.linkTransfer(id, { transferRef: 'ح-000007' });

      expect(res.ok, res.error).toBe(true);
      // هذا هو جوهر التغيير: كان التنفيذ يولّد سند استلام بلا أن يُنقص أحدًا،
      // فيزيد مخزون النظام من العدم كلما حُوِّلت بضاعة بين مستودعين.
      expect(
        await db.select(db.receipts).get(),
        'الطلبية أنشأت حركة مخزنية — وهي طلبٌ لا حركة',
      ).toEqual([]);
      expect(
        await db.select(db.transfers).get(),
        'سند التحويل يُنشئه أمين المخزن لا الطلبية',
      ).toEqual([]);

      const order = (await repo.byId(id))!.order;
      expect(order.status).toBe(RationStatus.received);
      expect(order.fulfillRef).toBe('ح-000007');
      expect(order.fulfillKind).toBe(RationFulfillKind.transfer);
    });

    it('التنفيذ قبل الاعتماد يُرفض', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      await repo.submit(id);
      const res = await repo.linkTransfer(id, { transferRef: 'ح-1' });
      expect(res.ok).toBe(false);
      expect((await repo.byId(id))!.order.fulfillRef).toBe('');
    });

    it('التنفيذ بلا مرجع مستند يُرفض', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      await repo.submit(id);
      await repo.approve(id);
      expect((await repo.linkTransfer(id, { transferRef: '  ' })).ok).toBe(
        false,
      );
    });

    it('المنفَّذ هو المعتمد لا المطلوب', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      await repo.submit(id);
      const lineId = (await repo.byId(id))!.lines[0].id;
      await repo.approve(id, { approved: { [lineId]: 60 } });
      await repo.linkTransfer(id, { transferRef: 'ح-2' });

      const line = (await repo.byId(id))!.lines[0];
      expect(line.receivedQty).toBe(60);
      expect(line.requestedQty, 'المطلوب يبقى ليُعرف حجم العجز').toBe(100);
    });

    it('طلبية الرئيسي تُطابَق بسند توريد لا بتحويل', async () => {
      const repo = new RationRepo(db);
      await new CatalogRepo(db).saveItem({
        code: 'X1',
        name: 'دقيق',
        baseUnit: 'كجم',
        units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
      });
      await db.into(db.warehouses).insert(
        WarehousesCompanion.insert({
          id: 'wh1',
          name: 'الرئيسي',
          isMain: Value.of(true),
        }),
      );
      const auth = await repo.saveAuthority({ name: 'ركن إمداد الفرقة' });
      await repo.save({
        kind: RationKind.main,
        requestingWarehouse: 'الرئيسي',
        authorityId: auth.refNo,
        authorityName: 'ركن إمداد الفرقة',
        date: '2026-01-01',
        lines: [
          new RationLineInput({
            itemId: 'i1',
            itemCode: 'X1',
            itemName: 'دقيق',
            unitName: 'كجم',
            factor: 1,
            requestedQty: 500,
          }),
        ],
      });
      const id = (await repo.orders())[0].id;
      await repo.submit(id);
      expect(
        await repo.awaitingReceiptMatch(),
        'لم تُعتمد بعد',
      ).toEqual([]);
      await repo.approve(id);
      const awaiting = await repo.awaitingReceiptMatch();
      expect(awaiting).toHaveLength(1);
      expect(awaiting[0].id).toBe(id);

      await repo.matchReceipt(id, { receiptRef: 'و-000012' });
      const o = (await repo.byId(id))!.order;
      expect(o.fulfillKind).toBe(RationFulfillKind.receipt);
      expect(
        await db.select(db.receipts).get(),
        'المطابقة ربطٌ بسندٍ قائم لا إنشاءٌ له',
      ).toEqual([]);
    });

    it('readyForTransfer تُظهر المعتمدة للمخزن المورِّد وحده', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      expect(
        await repo.readyForTransfer('الرئيسي'),
        'المسودة ليست جاهزة',
      ).toEqual([]);
      await repo.submit(id);
      expect(
        await repo.readyForTransfer('الرئيسي'),
        'المرسلة لم يأذن بها أحد',
      ).toEqual([]);
      await repo.approve(id);

      const ready = await repo.readyForTransfer('الرئيسي');
      expect(ready).toHaveLength(1);
      expect(ready[0].order.id).toBe(id);
      expect(ready[0].lines).toHaveLength(1);
      expect(ready[0].lines[0].approvedQty).toBe(100);
      expect(
        await repo.readyForTransfer('الفرع'),
        'الفرع ليس مَن يحوّل',
      ).toEqual([]);
    });

    it('لا تُحذف طلبية منفَّذة — سندها قائم', async () => {
      const repo = new RationRepo(db);
      const id = await seed();
      await repo.submit(id);
      await repo.approve(id);
      await repo.linkTransfer(id, { transferRef: 'ح-3' });
      expect((await repo.delete(id)).ok).toBe(false);
    });
  });

  describe('الجداول الجديدة داخل المزامنة', () => {
    // NOT-PORTED: lib/data/sync/sync_marks.dart
    it.skip('الخمسة مسجّلة، فلا تبقى بياناتها حبيسة جهازها', () => {});

    // NOT-PORTED: lib/data/sync/sync_marks.dart
    it.skip('إنشاء أصل يكتب له علامة تغيير', () => {});
  });
});
