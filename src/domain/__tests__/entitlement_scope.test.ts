import { describe, expect, it } from 'vitest';
import {
  EntitlementScopes,
  ResolvedScope,
  ScopeKind,
  ScopeMove,
  ScopeMoveKind,
  ScopeStrength,
  ScopeUnit,
  ScopeWarehouse,
} from '../entitlement_scope';

/// نطاق الاستحقاق: قوة النطاق وما وصله — بلا عدٍّ مزدوج لمخزن المعسكر، وبلا
/// مسودةٍ ولا ملغى.
describe('entitlement_scope_test', () => {
  const units = [
    new ScopeUnit({ id: 'A', name: 'المعسكر أ', facilityIds: ['kA'] }),
    new ScopeUnit({ id: 'A1', name: 'الكتيبة ١', parentId: 'A' }),
    new ScopeUnit({ id: 'B', name: 'المعسكر ب' }),
  ];
  const whs = [
    new ScopeWarehouse({ name: 'الرئيسي', isMain: true, feedsAll: true }),
    new ScopeWarehouse({ name: 'مخزن أ', campIds: ['A'] }),
    new ScopeWarehouse({ name: 'مخزن ب', campIds: ['B'] }),
  ];
  const moves = [
    new ScopeMove({
      kind: ScopeMoveKind.transfer,
      itemId: 'rice',
      baseQty: 100,
      warehouse: 'الرئيسي',
      destWarehouse: 'مخزن أ',
      campId: 'A',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.issue,
      itemId: 'rice',
      baseQty: 80,
      warehouse: 'مخزن أ',
      unitId: 'A1',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.issue,
      itemId: 'rice',
      baseQty: 20,
      warehouse: 'الرئيسي',
      unitId: 'A1',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.issue,
      itemId: 'rice',
      baseQty: 7,
      warehouse: 'الرئيسي',
      facilityId: 'kA',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.returnIn,
      itemId: 'rice',
      baseQty: 5,
      warehouse: 'مخزن أ',
      unitId: 'A1',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.returnIn,
      itemId: 'rice',
      baseQty: 3,
      warehouse: 'الرئيسي',
      unitId: 'A1',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.transfer,
      itemId: 'rice',
      baseQty: 10,
      warehouse: 'مخزن أ',
      destWarehouse: 'الرئيسي',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.issue,
      itemId: 'rice',
      baseQty: 50,
      warehouse: 'الرئيسي',
      unitId: 'A1',
      status: 'CANCELLED',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.transfer,
      itemId: 'rice',
      baseQty: 40,
      warehouse: 'الرئيسي',
      destWarehouse: 'مخزن ب',
      campId: 'B',
    }),
    new ScopeMove({
      kind: ScopeMoveKind.issue,
      itemId: 'rice',
      baseQty: 30,
      warehouse: 'مخزن ب',
      unitId: 'B',
    }),
  ];
  const r = (k: ScopeKind, id: string): ResolvedScope =>
    EntitlementScopes.resolve(k, id, { units, warehouses: whs });

  it('مخزن المعسكر: غير رئيسي ويغذّيه وحده', () => {
    expect(EntitlementScopes.ownStoresOf('A', whs)).toEqual(new Set(['مخزن أ']));
  });

  it('المعسكر ومخزنه: المحوَّل إليه + المصروف من خارجه − المرتجع إلى خارجه، والداخلي لا يُعدّ', () => {
    const f = EntitlementScopes.flows(r(ScopeKind.camp, 'A'), moves)['rice'];
    expect(f.transferredIn).toBe(100);
    expect(f.issuedDirect, '٢٠ للكتيبة + ٧ للمطبخ من الرئيسي').toBe(27);
    expect(f.internalIssued, 'صرف مخزن المعسكر لوحدته').toBe(80);
    expect(f.returned, '٣ إلى الرئيسي + ١٠ محوَّلة منه، لا الخمسة إلى مخزنه').toBe(
      13,
    );
    expect(f.delivered).toBe(114);
  });

  it('الجهة كلها: الصرف للمستفيدين ناقص المرتجع، والتحويل داخلي، والملغى لا يدخل', () => {
    const f = EntitlementScopes.flows(r(ScopeKind.all, ''), moves)['rice'];
    expect([f.issuedDirect, f.returned, f.transferredIn]).toEqual([137, 8, 0]);
  });

  it('الوحدة: صرفها من أي مستودع ناقص مرتجعها', () => {
    const f = EntitlementScopes.flows(r(ScopeKind.unit, 'A1'), moves)['rice'];
    expect([f.issuedDirect, f.returned]).toEqual([100, 8]);
  });

  it('المستودع: ما خرج منه صرفًا وتحويلًا، ناقص المرتجع إليه', () => {
    const f = EntitlementScopes.flows(r(ScopeKind.warehouse, 'مخزن أ'), moves)[
      'rice'
    ];
    expect([f.issuedDirect, f.transferredIn, f.returned]).toEqual([80, 10, 5]);
  });

  describe('القوة', () => {
    const rows = [
      new ScopeStrength({
        date: 'd1',
        unitId: 'A',
        campId: 'A',
        campMode: true,
        total: 300,
      }),
      new ScopeStrength({ date: 'd1', unitId: 'A1', campId: 'A', total: 120 }),
      new ScopeStrength({
        date: 'd2',
        unitId: 'A',
        campId: 'A',
        campMode: true,
        total: 310,
      }),
      new ScopeStrength({
        date: 'd1',
        unitId: 'B',
        campId: 'B',
        campMode: true,
        total: 50,
      }),
    ];
    const p = (s: ResolvedScope): Record<string, number> =>
      EntitlementScopes.personsByDay(s, rows, { units });

    it('تفصيل الوحدات يغلب سطر المعسكر في يومه، ولكل معسكرٍ حكمه', () => {
      expect(p(r(ScopeKind.camp, 'A'))).toEqual({ d1: 120, d2: 310 });
      expect(p(r(ScopeKind.all, ''))).toEqual({ d1: 170, d2: 310 });
    });

    it('الوحدة الفرعية سطورها وحدها، والمستودع قوة المعسكرات التي يغذّيها', () => {
      expect(p(r(ScopeKind.unit, 'A1'))).toEqual({ d1: 120 });
      expect(p(r(ScopeKind.warehouse, 'مخزن ب'))).toEqual({ d1: 50 });
      expect(p(r(ScopeKind.warehouse, 'الرئيسي'))).toEqual({
        d1: 170,
        d2: 310,
      });
    });

    it('معرّفٌ مجهول: نطاقٌ فارغ لا الجهة كلها', () => {
      expect(p(r(ScopeKind.camp, 'X'))).toEqual({});
      expect(EntitlementScopes.flows(r(ScopeKind.camp, 'X'), moves)).toEqual(
        {},
      );
    });
  });
});
