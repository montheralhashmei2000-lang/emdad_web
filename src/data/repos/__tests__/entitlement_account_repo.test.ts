import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DateSpan } from '../../../domain/date_span';
import { StrengthBasis } from '../../../domain/entitlement_actual';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
} from '../../../domain/entitlement_groups';
import { ScopeKind } from '../../../domain/entitlement_scope';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  IssuesCompanion,
  StrengthsCompanion,
  TransfersCompanion,
  WarehousesCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo } from '../catalog_repo';
import { DailyRepo } from '../daily_repo';
import { EntitlementAccountRepo } from '../entitlement_account_repo';

/// مجموعات الاستحقاق ونطاق المعسكر ومخزنه في سجل المعسكر والاستحقاق الفعلي:
/// القاعدة نفسها في التقريرين، بلا عدٍّ مزدوج ولا مسودة.
describe('entitlement_account_repo_test', () => {
  let db: AppDatabase;
  const span = new DateSpan('2026-10-01', '2026-10-31');

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    const catalog = new CatalogRepo(db);
    await catalog.saveItem({
      id: 'fava',
      code: 'F1',
      name: 'فول علب ٤٠٠ جم',
      baseUnit: 'علبة',
    });
    await catalog.saveItem({
      id: 'beans',
      code: 'B1',
      name: 'فاصوليا',
      baseUnit: 'كجم',
    });
    await catalog.saveItem({
      id: 'rice',
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
    });
    await db.into(db.beneficiaryUnits).insert(
      BeneficiaryUnitsCompanion.insert({
        id: 'A',
        name: 'المعسكر أ',
        type: Value.of('camp'),
        isCamp: Value.of(true),
      }),
    );
    await db.into(db.beneficiaryUnits).insert(
      BeneficiaryUnitsCompanion.insert({
        id: 'A1',
        name: 'الكتيبة ١',
        type: Value.of('unit'),
        parentId: Value.of('A'),
      }),
    );
    await db.into(db.warehouses).insert(
      WarehousesCompanion.insert({
        id: 'w1',
        name: 'الرئيسي',
        isMain: Value.of(true),
      }),
    );
    await db.into(db.warehouses).insert(
      WarehousesCompanion.insert({
        id: 'w2',
        name: 'مخزن أ',
        feedsAllCamps: Value.of(false),
        campIds: Value.of('["A"]'),
      }),
    );
    for (const d of ['2026-10-01', '2026-10-02']) {
      await db.into(db.strengths).insert(
        StrengthsCompanion.insert({
          id: `st${d}`,
          unitId: 'A1',
          campId: Value.of('A'),
          strengthDate: d,
          total: Value.of(100),
        }),
      );
    }
    await new DailyRepo(db).saveEntitlement({
      itemId: 'rice',
      itemName: 'أرز',
      qtyPerPerson: 3,
      measureUnitName: 'كجم',
      measureFactor: 1,
    });
    // للفول مقررٌ فردي قديم — المجموعة تغلبه.
    await new DailyRepo(db).saveEntitlement({
      itemId: 'fava',
      itemName: 'فول',
      qtyPerPerson: 99,
      measureUnitName: 'علبة',
      measureFactor: 1,
    });
    expect(
      await new DailyRepo(db).saveEntitlementGroups(
        new EntitlementGroups([
          new EntitlementGroup({
            id: 'leg',
            name: 'بقوليات',
            unitName: 'كجم',
            monthlyPerPerson: 6,
            members: [
              new GroupMember({ itemId: 'fava', itemName: 'فول', perBase: 0.4 }),
              new GroupMember({
                itemId: 'beans',
                itemName: 'فاصوليا',
                perBase: 1,
              }),
            ],
          }),
        ]),
      ),
    ).toBeNull();
    // تحويلٌ إلى مخزن المعسكر ثم صرفه لوحدته — يُعدّ مرةً واحدة.
    await db.into(db.transfers).insert(
      TransfersCompanion.insert({
        id: 't1',
        date: Value.of('2026-10-01'),
        warehouse: Value.of('الرئيسي'),
        destWarehouse: Value.of('مخزن أ'),
        campId: Value.of('A'),
        itemId: Value.of('fava'),
        baseQty: Value.of(100),
        status: Value.of('RECEIVED'),
      }),
    );
    await db.into(db.issues).insert(
      IssuesCompanion.insert({
        id: 'i1',
        date: Value.of('2026-10-02'),
        warehouse: Value.of('مخزن أ'),
        unitId: Value.of('A1'),
        itemId: Value.of('fava'),
        baseQty: Value.of(80),
      }),
    );
    await db.into(db.issues).insert(
      IssuesCompanion.insert({
        id: 'i2',
        date: Value.of('2026-10-02'),
        warehouse: Value.of('الرئيسي'),
        unitId: Value.of('A1'),
        itemId: Value.of('beans'),
        baseQty: Value.of(10),
      }),
    );
    await db.into(db.issues).insert(
      IssuesCompanion.insert({
        id: 'i3',
        date: Value.of('2026-10-02'),
        warehouse: Value.of('الرئيسي'),
        unitId: Value.of('A1'),
        itemId: Value.of('rice'),
        baseQty: Value.of(500),
        status: Value.of('DRAFT'),
      }),
    );
  });

  afterEach(async () => {
    await db.close();
  });

  it('الاستحقاق الفعلي للمعسكر ومخزنه: المجموعة سطرٌ بوحدتها، والداخلي لا يُعدّ', async () => {
    const acc = await new EntitlementAccountRepo(db).actual({
      kind: ScopeKind.camp,
      id: 'A',
      span,
      basis: StrengthBasis.recorded,
    });
    const leg = acc.rows.find((r) => r.itemId === 'grp:leg')!;
    expect(leg.entitled, '٦ ÷ ٣٠ × ٢٠٠ فرد·يوم').toBe(40);
    expect(
      [leg.transferred, leg.issued, leg.consumed],
      '١٠٠ علبة × ٠٫٤ + ١٠ كجم',
    ).toEqual([40, 10, 50]);
    expect(
      leg.internal,
      '٨٠ علبة من مخزن المعسكر — تظهر ولا تُعدّ',
    ).toBe(32);
    expect(
      acc.rows.some((r) => r.itemId === 'fava'),
      'العضو في مجموعته',
    ).toBe(false);
    const rice = acc.rows.find((r) => r.itemId === 'rice')!;
    expect([rice.entitled, rice.consumed], 'المسودة لا تدخل').toEqual([20, 0]);
    expect(acc.scope.ownWarehouses).toEqual(new Set(['مخزن أ']));
  });

  it('الوحدة: قوتها وصرفها من أي مستودع', async () => {
    const acc = await new EntitlementAccountRepo(db).actual({
      kind: ScopeKind.unit,
      id: 'A1',
      span,
      basis: StrengthBasis.recorded,
    });
    const leg = acc.rows.find((r) => r.itemId === 'grp:leg')!;
    expect(
      [leg.entitled, leg.issued, leg.transferred],
      '٨٠ × ٠٫٤ + ١٠',
    ).toEqual([40, 42, 0]);
  });

  // MISSING: lib/data/repos/camp_ledger_repo.dart
  it.skip('سجل المعسكر بالقاعدة نفسها: سطر المجموعة، ولا سطر للعضو', () => {});

  // MISSING: lib/data/repos/camp_ledger_repo.dart
  it.skip('سطرٌ مفتوح لصنفٍ صار عضوًا في مجموعة يُحذف عند إعادة البناء', () => {});
});
