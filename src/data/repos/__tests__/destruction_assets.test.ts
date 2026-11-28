import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase, type Item } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { AssetRegisterRepo } from '../asset_register_repo';
import { CatalogRepo } from '../catalog_repo';
import { DestructionBlocked, DestructionsRepo } from '../destructions_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';
import {
  AssetCustodyMove,
  AssetHolderKind,
  assetHoldings,
} from '../../../domain/asset_register';
import { AssetType } from '../../../domain/assets';
import { CommitteeMember, DestructionStatus } from '../../../domain/destruction';

/// محضر الإتلاف، والأصول الثابتة أصنافًا مخزنية بعُهدها لدى الوحدات والمطابخ والأفران.
describe('destruction_assets_test', () => {
  let db: AppDatabase;
  let moves: MovementsRepo;
  let catalog: CatalogRepo;
  let destructions: DestructionsRepo;
  let register: AssetRegisterRepo;
  const wh = 'المخزن الرئيسي';
  const today = '2026-10-20';

  const line = (
    itRow: Item,
    qty: number,
    { unit = 'قطعة', factor = 1 }: { unit?: string; factor?: number } = {},
  ): DocLineInput =>
    new DocLineInput({
      itemId: itRow.id,
      itemCode: itRow.code,
      itemName: itRow.name,
      unitName: unit,
      factor,
      qty,
    });

  async function item(
    id: string,
    name: string,
    { asset = false }: { asset?: boolean } = {},
  ): Promise<Item> {
    await catalog.saveItem({
      id,
      code: id.toUpperCase(),
      name,
      baseUnit: 'قطعة',
      isAsset: asset ? true : null,
      assetType: asset ? AssetType.kitchen : null,
      lifespanMonths: asset ? 60 : null,
      unitValue: asset ? 250 : null,
    });
    return db
      .select(db.items)
      .where((t) => t.id.equals(id))
      .getSingle();
  }

  async function receive(itRow: Item, qty: number): Promise<void> {
    const r = await moves.saveReceipt({
      warehouse: wh,
      supplier: 'المورد',
      date: '2026-10-01',
      lines: [line(itRow, qty)],
      invoiceNo: 'INV-1',
    });
    expect(r.ok, r.error).toBe(true);
  }

  const committee: readonly CommitteeMember[] = [
    new CommitteeMember({ name: 'أحمد', rank: 'نقيب', role: 'رئيس اللجنة' }),
    new CommitteeMember({ name: 'سالم', rank: 'ملازم', role: 'عضو' }),
  ];

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    moves = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
    destructions = new DestructionsRepo(db);
    register = new AssetRegisterRepo(db);
    await catalog.quickAddWarehouse(wh);
  });

  afterEach(async () => {
    await db.close();
  });

  describe('محضر الإتلاف', () => {
    it('المسودة لا تمسّ الرصيد، والاعتماد يخصم، والإلغاء يعيد', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 100);
      const ref = await destructions.nextRef();
      expect(ref.startsWith('إت-')).toBe(true);

      const id = await destructions.save({
        refNo: ref,
        date: today,
        warehouse: wh,
        lines: [line(rice, 30)],
        reason: 'انتهاء الصلاحية',
      });
      expect(
        await moves.balanceOf('rice', { warehouse: wh }),
        'المسودة لا تمسّ الرصيد',
      ).toBe(100);

      await destructions.save({
        id,
        refNo: ref,
        date: today,
        warehouse: wh,
        lines: [line(rice, 30)],
        reason: 'انتهاء الصلاحية',
        committee,
        approve: true,
      });
      expect(await moves.balanceOf('rice', { warehouse: wh })).toBe(70);
      const doc = (await destructions.byId(id))!;
      expect(doc.lines).toHaveLength(1);
      expect([
        doc.head.status,
        doc.lines[0].baseQty,
        doc.lines[0].status,
      ]).toEqual([DestructionStatus.completed, -30, 'COMPLETED']);

      // المعتمد لا يُعدَّل؛ يُلغى فتعود الكمية.
      await expect(
        destructions.save({
          id,
          refNo: ref,
          date: today,
          warehouse: wh,
          lines: [line(rice, 1)],
          committee,
          reason: 'x',
          approve: true,
        }),
      ).rejects.toThrow(DestructionBlocked);
      await expect(
        destructions.cancel(id, { reason: '' }),
      ).rejects.toThrow(DestructionBlocked);
      await destructions.cancel(id, { reason: 'خطأ في الكمية' });
      expect(await moves.balanceOf('rice', { warehouse: wh })).toBe(100);
      expect((await destructions.byId(id))!.head.status).toBe(
        DestructionStatus.cancelled,
      );
    });

    it('لا يُعتمد بلا سببٍ ولجنة، ولا فوق الرصيد، ولا بتاريخٍ قادم', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 10);
      const approve = ({
        reason = 'تلف',
        c = committee,
        qty = 5,
        date = today,
      }: {
        reason?: string;
        c?: readonly CommitteeMember[];
        qty?: number;
        date?: string;
      } = {}) =>
        destructions.save({
          refNo: '',
          date,
          warehouse: wh,
          lines: [line(rice, qty)],
          reason,
          committee: c,
          approve: true,
        });

      await expect(approve({ reason: '' })).rejects.toThrow(DestructionBlocked);
      await expect(
        approve({ c: [new CommitteeMember({ name: 'أحمد' })] }),
      ).rejects.toThrow(DestructionBlocked);
      await expect(approve({ qty: 11 })).rejects.toSatisfy(
        (e: unknown) =>
          e instanceof DestructionBlocked && e.message.includes('لا يكفي'),
      );
      await expect(approve({ date: '2999-01-01' })).rejects.toThrow(
        DestructionBlocked,
      );
      expect(await moves.balanceOf('rice', { warehouse: wh })).toBe(10);
      await approve();
      expect(await moves.balanceOf('rice', { warehouse: wh })).toBe(5);
    });

    // MISSING: lib/core/print/destruction_print.dart, lib/core/print/document_pdf.dart
    it.skip('المحضر يُطبع رسميًّا بلجنته وأصنافه', () => {
      // تعتمد على DestructionPrint.docOf وDocumentPdf.build (المرحلة 18).
    });
  });

  describe('الأصول الثابتة', () => {
    it('توريدٌ ثم صرفٌ لمطبخٍ باسم المستلم ولوحدة، ومرتجعٌ وإتلاف — كلها من السندات', async () => {
      const pot = await item('pot', 'قدر طبخ 750 لتر', { asset: true });
      await item('rice', 'أرز');
      const kitchen = await catalog.saveFacility({
        name: 'مطبخ الثنية',
        fType: 'KITCHEN',
        warehouse: wh,
      });
      const unit = await catalog.saveUnit({ code: 'U1', name: 'معسكر 23' });
      await receive(pot, 10);

      let r = await moves.saveIssue({
        warehouse: wh,
        recipientDisplay: 'مطبخ الثنية (مطبخ)',
        date: '2026-10-02',
        lines: [line(pot, 3)],
        targetType: 1,
        facilityId: kitchen,
        receiverName: 'رقيب علي',
      });
      expect(r.ok, r.error).toBe(true);
      r = await moves.saveIssue({
        warehouse: wh,
        recipientDisplay: 'U1 — معسكر 23',
        date: '2026-10-03',
        lines: [line(pot, 2)],
        targetType: 0,
        unitId: unit,
      });
      expect(r.ok, r.error).toBe(true);
      r = await moves.saveReturn({
        warehouse: wh,
        party: 'معسكر 23',
        date: '2026-10-04',
        lines: [line(pot, 1)],
        beneficiaryUnitId: unit,
        beneficiaryUnitName: 'معسكر 23',
      });
      expect(r.ok, r.error).toBe(true);
      await destructions.save({
        refNo: '',
        date: today,
        warehouse: wh,
        lines: [line(pot, 1)],
        reason: 'عطب',
        committee,
        approve: true,
      });

      const reg = await register.load();
      expect(
        reg.items.map((e) => e.item.id),
        'الأرز صنفٌ مخزني لا أصل',
      ).toEqual(['pot']);
      const row = reg.items[0];
      // 10 − 3 − 2 + 1 − 1 = 5 في المستودع، و3 + (2 − 1) = 4 في العهد، و1 متلف.
      expect([row.inStock, row.inCustody, row.destroyed, row.total]).toEqual([
        5, 4, 1, 9,
      ]);
      expect(row.value).toBe(9 * 250);
      expect(row.firstDate).toBe('2026-10-01');

      const byHolder = Object.fromEntries(
        reg.holdings.map((h) => [h.holderName, h]),
      );
      expect(byHolder['مطبخ الثنية (مطبخ)'].holderKind).toBe(
        AssetHolderKind.facility,
      );
      expect(byHolder['مطبخ الثنية (مطبخ)'].qty).toBe(3);
      expect(byHolder['مطبخ الثنية (مطبخ)'].receivers).toEqual(
        new Set(['رقيب علي']),
      );
      expect([
        byHolder['معسكر 23'].holderKind,
        byHolder['معسكر 23'].qty,
      ]).toEqual([AssetHolderKind.unit, 1]);

      const kinds = (await register.moves({ itemId: 'pot' })).map(
        (m) => m.kind,
      );
      expect(new Set(kinds)).toEqual(
        new Set(['توريد', 'صرف', 'مرتجع من جهة', 'إتلاف']),
      );
    });

    it('المرتجع بلا معرّف الجهة يُنسب إليها باسمها', () => {
      const h = assetHoldings([
        new AssetCustodyMove({
          itemId: 'p',
          holderKind: AssetHolderKind.facility,
          holderId: 'f1',
          holderName: 'فرن 1',
          baseQty: 4,
          date: '2026-10-01',
        }),
        new AssetCustodyMove({
          itemId: 'p',
          holderKind: AssetHolderKind.other,
          holderName: 'فرن 1',
          baseQty: -4,
          date: '2026-10-05',
        }),
      ]);
      expect(h).toEqual([]);
    });

    it('بيانات الأصل في بطاقة الصنف تبقى لمن يحفظ الصنف ولا يعرفها', async () => {
      const pot = await item('pot', 'قدر', { asset: true });
      // حفظٌ من مسارٍ لا يعرف الأصول (استيراد/إضافة سريعة) لا يُسقط الصفة.
      await catalog.saveItem({
        id: pot.id,
        code: pot.code,
        name: 'قدر كبير',
        baseUnit: 'قطعة',
      });
      const again = await db
        .select(db.items)
        .where((t) => t.id.equals('pot'))
        .getSingle();
      expect([
        again.isAsset,
        again.assetType,
        again.lifespanMonths,
        again.unitValue,
      ]).toEqual([true, AssetType.kitchen, 60, 250]);
      await register.markAsset('pot', { isAsset: false });
      expect(await register.assetItems()).toEqual([]);
    });

    it('أنواع الأصول: المضمَّنة ومنها الأدوات المكتبية، والمضافة تُحفظ وتُحذف', async () => {
      expect(AssetType.label(AssetType.office)).toBe('أدوات مكتبية');
      await register.addType('أجهزة اتصال');
      await register.addType('أجهزة اتصال');
      await register.addType('أدوات مكتبية'); // تسميةُ نوعٍ مضمَّن لا تُكرَّر
      expect(await register.customTypes()).toEqual(['أجهزة اتصال']);
      expect(await register.allTypes()).toEqual([
        ...AssetType.all,
        'أجهزة اتصال',
      ]);
      expect(AssetType.label('أجهزة اتصال')).toBe('أجهزة اتصال');
      await register.removeType('أجهزة اتصال');
      expect(await register.customTypes()).toEqual([]);
    });
  });

  // MISSING: lib/core/print/voucher_print.dart
  it.skip('اسم المستلم يُحفظ في سند الصرف ويُطبع', () => {
    // تعتمد على VoucherPrint.render (المرحلة 18).
  });
});
