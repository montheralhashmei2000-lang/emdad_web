import { describe, expect, it } from 'vitest';
import { AccessControl, PermAction, type PermissionMap } from '../access_control';
import { MovementKind, MovementRecord, StockLedger } from '../stock_ledger';

describe('access_stock_test', () => {
  describe('الأدوار ونطاق المستودعات', () => {
    it('قالب أمين المخزن: اعتماد نعم، حذف لا', () => {
      const perms = AccessControl.permissionsForRoles(['storekeeper']);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'receive',
          action: PermAction.approve,
        }),
      ).toBe(true);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'receive',
          action: PermAction.delete,
        }),
      ).toBe(false);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'usersAccess',
        }),
      ).toBe(false);
    });

    it('قالب المطّلع: مشاهدة فقط في المستندات', () => {
      const perms = AccessControl.permissionsForRoles(['viewer']);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'documents',
        }),
      ).toBe(true);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'documents',
          action: PermAction.print,
        }),
      ).toBe(false);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'documents',
          action: PermAction.edit,
        }),
      ).toBe(false);
    });

    it('جمع دورين يوحّد صلاحياتهما', () => {
      const perms = AccessControl.permissionsForRoles(['data_entry', 'supply_officer']);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'issue',
          action: PermAction.create,
        }),
      ).toBe(true);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'issue',
          action: PermAction.approve,
        }),
      ).toBe(true);
      expect(
        AccessControl.can({
          isAdmin: false,
          permissions: perms,
          page: 'ratios',
          action: PermAction.edit,
        }),
      ).toBe(true);
    });

    it('مدير النظام يملك كل شيء بلا نطاق', () => {
      const empty: PermissionMap = {};
      expect(
        AccessControl.can({
          isAdmin: true,
          permissions: empty,
          page: 'usersAccess',
          action: PermAction.edit,
        }),
      ).toBe(true);
      expect(
        AccessControl.canUseWarehouse({
          isAdmin: true,
          scope: ['أ'],
          warehouse: 'ب',
        }),
      ).toBe(true);
    });

    it('نطاق المستودعات يحصر الإدخال والقوائم', () => {
      const scope = ['مخزن المعسكر'];
      expect(
        AccessControl.canUseWarehouse({
          isAdmin: false,
          scope,
          warehouse: 'مخزن المعسكر',
        }),
      ).toBe(true);
      expect(
        AccessControl.canUseWarehouse({
          isAdmin: false,
          scope,
          warehouse: 'المخزن الرئيسي',
        }),
      ).toBe(false);
      expect(
        AccessControl.filterWarehouses({
          isAdmin: false,
          scope,
          all: ['المخزن الرئيسي', 'مخزن المعسكر'],
        }),
      ).toEqual(['مخزن المعسكر']);
      // null ⇒ كل المستودعات
      expect(
        AccessControl.canUseWarehouse({
          isAdmin: false,
          scope: null,
          warehouse: 'أي مخزن',
        }),
      ).toBe(true);
    });

    it('canManage يكشف صلاحيات الإدارة', () => {
      const entry = AccessControl.permissionsForRoles(['data_entry']);
      const viewer = AccessControl.permissionsForRoles(['viewer']);
      expect(
        AccessControl.canManage({
          isAdmin: false,
          permissions: entry,
          page: 'receive',
        }),
      ).toBe(true);
      expect(
        AccessControl.canManage({
          isAdmin: false,
          permissions: viewer,
          page: 'receive',
        }),
      ).toBe(false);
    });
  });

  describe('رصيد كل مستودع على حدة', () => {
    const w1 = 'المخزن الرئيسي';
    const w2 = 'مخزن المعسكر';
    const rice = 'rice';

    const ledger = new StockLedger([
      new MovementRecord({ kind: MovementKind.opening, warehouse: w1, itemId: rice, baseQty: 200 }),
      new MovementRecord({ kind: MovementKind.receipt, warehouse: w1, itemId: rice, baseQty: 100 }),
      new MovementRecord({ kind: MovementKind.receipt, warehouse: w2, itemId: rice, baseQty: 60 }),
      new MovementRecord({
        kind: MovementKind.receipt,
        warehouse: w2,
        itemId: rice,
        baseQty: 999,
        status: 'DRAFT',
      }),
      new MovementRecord({ kind: MovementKind.issue, warehouse: w1, itemId: rice, baseQty: 50 }),
      new MovementRecord({
        kind: MovementKind.transferOut,
        warehouse: w1,
        destWarehouse: w2,
        itemId: rice,
        baseQty: 30,
        status: 'RECEIVED',
      }),
      new MovementRecord({
        kind: MovementKind.transferOut,
        warehouse: w1,
        destWarehouse: w2,
        itemId: rice,
        baseQty: 20,
        status: 'PENDING',
      }),
      new MovementRecord({
        kind: MovementKind.returnFromUnit,
        warehouse: w2,
        itemId: rice,
        baseQty: 10,
      }),
      new MovementRecord({
        kind: MovementKind.returnFromUnit,
        warehouse: w2,
        itemId: rice,
        baseQty: 7,
        condition: 'تالفة',
      }),
    ]);

    it('الرصيد منفصل لكل مستودع، والإجمالي مجموعهما', () => {
      // W1 = 200 + 100 − 50 − 30 − 20 = 200 · W2 = 60 + 30 + 10 = 100
      expect(ledger.balanceOf(rice, { warehouse: w1 })).toBe(200);
      expect(ledger.balanceOf(rice, { warehouse: w2 })).toBe(100);
      expect(ledger.balanceOf(rice)).toBe(300);
    });

    it('المسودات والتالف والتحويل المعلّق لا تُضاف للمستودع المستلم', () => {
      const all = ledger.build();
      expect(all[w2][rice]).toBe(100); // لا 999 ولا 7 ولا 20
    });

    it('الإجمالي يحترم نطاق المستخدم', () => {
      expect(ledger.balances({ scope: [w2] })[rice]).toBe(100);
    });

    it('فحص الكفاية يمنع الصرف فوق رصيد المستودع', () => {
      const bad = ledger.check({ warehouse: w2, requiredBaseQty: { [rice]: 150 } });
      expect(bad.ok).toBe(false);
      expect(bad.available).toBe(100);
      const good = ledger.check({ warehouse: w2, requiredBaseQty: { [rice]: 80 } });
      expect(good.ok).toBe(true);
    });

    it('المرتجع إلى المورد يخصم من المستودع', () => {
      const l = new StockLedger([
        new MovementRecord({ kind: MovementKind.receipt, warehouse: w1, itemId: rice, baseQty: 100 }),
        new MovementRecord({
          kind: MovementKind.returnToSupplier,
          warehouse: w1,
          itemId: rice,
          baseQty: 15,
        }),
      ]);
      expect(l.balanceOf(rice, { warehouse: w1 })).toBe(85);
    });
  });

  describe('تسوية الجرد في دفتر الأرصدة', () => {
    it('الفرق الموجب يزيد رصيد المستودع والسالب ينقصه', () => {
      const ledger = new StockLedger([
        new MovementRecord({
          kind: MovementKind.opening,
          warehouse: 'الرئيسي',
          itemId: 'rice',
          baseQty: 100,
        }),
        new MovementRecord({
          kind: MovementKind.adjustment,
          warehouse: 'الرئيسي',
          itemId: 'rice',
          baseQty: -15,
        }),
        new MovementRecord({
          kind: MovementKind.adjustment,
          warehouse: 'الرئيسي',
          itemId: 'sugar',
          baseQty: 8,
        }),
      ]);
      const balances = ledger.balances({ warehouse: 'الرئيسي' });
      expect(balances['rice']).toBe(85);
      expect(balances['sugar']).toBe(8);
    });

    it('تسوية ملغاة لا تمس الرصيد', () => {
      const ledger = new StockLedger([
        new MovementRecord({
          kind: MovementKind.opening,
          warehouse: 'الرئيسي',
          itemId: 'rice',
          baseQty: 50,
        }),
        new MovementRecord({
          kind: MovementKind.adjustment,
          warehouse: 'الرئيسي',
          itemId: 'rice',
          baseQty: -20,
          status: 'CANCELLED',
        }),
      ]);
      expect(ledger.balances({ warehouse: 'الرئيسي' })['rice']).toBe(50);
    });
  });
});
