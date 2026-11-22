import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CylAction,
  CylMove,
  CylMoveKind,
  CylStock,
  CylinderPosition,
} from '../../../domain/cylinders';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  FacilitiesCompanion,
  ReturnsCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { CylindersRepo } from '../cylinders_repo';
import { DocLineInput, MovementsRepo, type SaveResult } from '../movements_repo';

/// دورة الأسطوانة كاملة كما تجري في الميدان، عبر دوال الحفظ الحقيقية: شراء،
/// تحويل لمستودع فرعي، عهدة لمطبخ ولوحدة، استبدال، إرسال للتعبئة وعودتها،
/// استهلاك داخلي، وإرجاع عهدة. في كل خطوة يجب أن يطابق مجموعُ حالات المستودع
/// رصيدَه في دفتر الأرصدة.
describe('cylinders_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let gas: string;

  const main = 'الرئيسي';
  const branch = 'الفرعي';

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    const catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: main });
    await catalog.saveWarehouse({ code: 'W2', name: branch });
    gas = await catalog.saveItem({
      code: 'G1',
      name: 'أسطوانة غاز',
      baseUnit: 'أسطوانة',
      units: [new ItemUnit({ name: 'أسطوانة', factor: 1, isBase: true })],
      isRefillable: true,
    });
    await db
      .into(db.beneficiaryUnits)
      .insert(BeneficiaryUnitsCompanion.insert({ id: 'u1', name: 'السرية الأولى' }));
    await db
      .into(db.facilities)
      .insert(FacilitiesCompanion.insert({ id: 'k1', name: 'مطبخ الفرعي' }));
  });

  afterEach(async () => {
    await db.close();
  });

  const line = (qty: number, action: string): DocLineInput =>
    new DocLineInput({
      itemId: gas,
      itemCode: 'G1',
      itemName: 'أسطوانة غاز',
      unitName: 'أسطوانة',
      factor: 1,
      qty,
      cylinderAction: action,
    });

  async function ok(f: Promise<SaveResult>): Promise<void> {
    const r = await f;
    expect(r.ok, r.error).toBe(true);
  }

  async function at(wh: string): Promise<CylStock> {
    return (await new CylindersRepo(db).position()).stock[gas]?.[wh] ?? new CylStock();
  }

  async function custody(key: string): Promise<number> {
    return (await new CylindersRepo(db).position()).custody[gas]?.[key]?.count ?? 0;
  }

  /// مجموع الحالات = رصيد دفتر الأرصدة، في كل مستودع.
  async function consistent(): Promise<void> {
    for (const wh of [main, branch]) {
      expect((await at(wh)).total, `مستودع ${wh}`).toBe(
        await mv.balanceOf(gas, { warehouse: wh }),
      );
    }
  }

  it('الدورة الكاملة', async () => {
    // ١) شراء ١٠ ممتلئة و٥ فارغة للرئيسي.
    await ok(
      mv.saveReceipt({
        warehouse: main,
        supplier: 'شركة الغاز',
        date: '2026-09-01',
        lines: [line(10, CylAction.receiveFull), line(5, CylAction.receiveEmpty)],
      }),
    );
    let s = await at(main);
    expect([s.full, s.empty]).toEqual([10, 5]);
    await consistent();

    // ٢) تحويل ٤ ممتلئة للفرعي: معلّقة ثم مستلمة.
    const tr = await mv.saveTransfer({
      fromWarehouse: main,
      toWarehouse: branch,
      date: '2026-09-02',
      lines: [line(4, CylAction.transferFull)],
    });
    expect(tr.ok, tr.error).toBe(true);
    s = await at(main);
    expect([s.full, s.inTransit]).toEqual([6, 4]);
    await mv.receiveTransfer(tr.refNo);
    expect((await at(branch)).full).toBe(4);
    await consistent();

    // ٣) الفرعي يسلّم مطبخه ٢ ممتلئة عهدة.
    await ok(
      mv.saveIssue({
        warehouse: branch,
        recipientDisplay: 'مطبخ الفرعي',
        date: '2026-09-03',
        targetType: 1,
        facilityId: 'k1',
        lines: [line(2, CylAction.issueFull)],
      }),
    );
    expect((await at(branch)).full).toBe(2);
    expect(await custody('facility:k1')).toBe(2);

    // ٤) الرئيسي يسلّم السرية ٣ ممتلئة عهدة.
    await ok(
      mv.saveIssue({
        warehouse: main,
        recipientDisplay: 'السرية الأولى',
        date: '2026-09-03',
        unitId: 'u1',
        lines: [line(3, CylAction.issueFull)],
      }),
    );
    expect(await custody('unit:u1')).toBe(3);
    await consistent();

    // ٥) السرية تستبدل ٢: تعيد فارغتين وتأخذ ممتلئتين — عهدتها لا تتغير.
    await ok(
      mv.saveIssue({
        warehouse: main,
        recipientDisplay: 'السرية الأولى',
        date: '2026-09-10',
        unitId: 'u1',
        lines: [line(2, CylAction.exchange)],
      }),
    );
    s = await at(main);
    expect([s.full, s.empty]).toEqual([1, 7]);
    expect(await custody('unit:u1')).toBe(3);
    await consistent();

    // ٦) إرسال ٦ فارغة للمورد للتعبئة ثم عودتها ممتلئة.
    await ok(
      mv.saveIssue({
        warehouse: main,
        recipientDisplay: 'شركة الغاز',
        date: '2026-09-11',
        targetType: 2,
        lines: [line(6, CylAction.sendRefill)],
      }),
    );
    s = await at(main);
    expect([s.empty, s.atRefill]).toEqual([1, 6]);
    expect(
      await mv.balanceOf(gas, { warehouse: main }),
      'عند المورد وما زالت ملك المستودع',
    ).toBe(8);
    await ok(
      mv.saveReceipt({
        warehouse: main,
        supplier: 'شركة الغاز',
        date: '2026-09-12',
        lines: [line(6, CylAction.refill)],
      }),
    );
    s = await at(main);
    expect([s.full, s.empty, s.atRefill]).toEqual([7, 1, 0]);
    await consistent();

    // ٧) استهلاك داخلي (صرف نهائي): تخرج أسطوانة من الرصيد.
    await ok(
      mv.saveIssue({
        warehouse: main,
        recipientDisplay: 'مطبخ المستودع',
        date: '2026-09-13',
        targetType: 2,
        lines: [line(1, CylAction.consume)],
      }),
    );
    s = await at(main);
    expect([s.full, s.empty]).toEqual([6, 1]);
    expect(await mv.balanceOf(gas, { warehouse: main })).toBe(7);

    // ٨) السرية ترجع أسطوانة فارغة من عهدتها.
    await ok(
      mv.saveReturn({
        warehouse: main,
        party: 'السرية الأولى',
        beneficiaryUnitId: 'u1',
        beneficiaryUnitName: 'السرية الأولى',
        date: '2026-09-14',
        lines: [line(1, CylAction.returnEmpty)],
      }),
    );
    expect((await at(main)).empty).toBe(2);
    expect(await custody('unit:u1')).toBe(2);
    await consistent();

    // الموقف الإجمالي: ٨ + ٢ في المستودعين، و٤ عهدة = ١٥ اشتُريت − ١ استُهلكت.
    const p = await new CylindersRepo(db).position();
    expect(p.totalFor(gas).total + p.custodyTotal(gas)).toBe(14);
  });

  it('الإرجاع التالف يُسقط من العهدة ولا يدخل الرصيد', async () => {
    await ok(
      mv.saveReceipt({
        warehouse: main,
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(3, CylAction.receiveFull)],
      }),
    );
    await ok(
      mv.saveIssue({
        warehouse: main,
        recipientDisplay: 'السرية الأولى',
        date: '2026-09-02',
        unitId: 'u1',
        lines: [line(3, CylAction.issueFull)],
      }),
    );
    await ok(
      mv.saveReturn({
        warehouse: main,
        party: 'السرية الأولى',
        beneficiaryUnitId: 'u1',
        condition: 'تالفة',
        date: '2026-09-03',
        lines: [line(1, CylAction.returnEmpty)],
      }),
    );
    expect(await custody('unit:u1')).toBe(2);
    expect((await at(main)).total).toBe(0);
    await consistent();
  });

  describe('بيانات ما قبل تتبع الحالة', () => {
    it('الافتتاحي بلا حالة، والصرف منه يُؤخذ من غير المسجّلة', () => {
      const p = CylinderPosition.from([
        new CylMove({
          kind: CylMoveKind.opening,
          itemId: 'g',
          warehouse: 'W',
          qty: 10,
        }),
        new CylMove({
          kind: CylMoveKind.receipt,
          itemId: 'g',
          warehouse: 'W',
          qty: 2,
          action: CylAction.receiveFull,
        }),
        new CylMove({
          kind: CylMoveKind.issue,
          itemId: 'g',
          warehouse: 'W',
          qty: 5,
          action: CylAction.issueFull,
        }),
      ]);
      const s = p.stock['g']['W'];
      expect([s.full, s.unknown, s.total]).toEqual([0, 7, 7]);
    });

    it('عودة من التعبئة بلا إرسال مسجّل تحوّل الفارغة', () => {
      const p = CylinderPosition.from([
        new CylMove({
          kind: CylMoveKind.receipt,
          itemId: 'g',
          warehouse: 'W',
          qty: 4,
          action: CylAction.receiveEmpty,
        }),
        new CylMove({
          kind: CylMoveKind.receipt,
          itemId: 'g',
          warehouse: 'W',
          qty: 3,
          action: CylAction.refill,
        }),
      ]);
      const s = p.stock['g']['W'];
      expect([s.full, s.empty, s.total]).toEqual([3, 1, 4]);
    });

    it('المسودات والملغى لا تُحسب', () => {
      const p = CylinderPosition.from([
        new CylMove({
          kind: CylMoveKind.receipt,
          itemId: 'g',
          warehouse: 'W',
          qty: 4,
          action: CylAction.receiveFull,
        }),
        new CylMove({
          kind: CylMoveKind.issue,
          itemId: 'g',
          warehouse: 'W',
          qty: 2,
          action: CylAction.issueFull,
          status: 'DRAFT',
        }),
      ]);
      expect(p.stock['g']['W'].full).toBe(4);
    });
  });

  it('نطاق المستخدم يحصر المستودعات المعروضة', async () => {
    await ok(
      mv.saveReceipt({
        warehouse: main,
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(3, CylAction.receiveFull)],
      }),
    );
    await ok(
      mv.saveReceipt({
        warehouse: branch,
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(2, CylAction.receiveFull)],
      }),
    );
    const p = await new CylindersRepo(db).position({ scope: [branch] });
    expect(Object.keys(p.stock[gas])).toEqual([branch]);
  });

  it('الأعمدة الجديدة تُحفظ في التحويل والمرتجع', async () => {
    await ok(
      mv.saveReceipt({
        warehouse: main,
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(3, CylAction.receiveEmpty)],
      }),
    );
    await ok(
      mv.saveTransfer({
        fromWarehouse: main,
        toWarehouse: branch,
        date: '2026-09-02',
        lines: [line(1, CylAction.transferEmpty)],
      }),
    );
    expect((await db.select(db.transfers).getSingle()).cylinderAction).toBe(
      CylAction.transferEmpty,
    );
    await db
      .into(db.returns)
      .insert(ReturnsCompanion.insert({ id: 'x', cylinderAction: Value.of('RETURN_FULL') }));
    expect((await db.select(db.returns).getSingle()).cylinderAction).toBe('RETURN_FULL');
  });
});
