import { describe, expect, it } from 'vitest';
import {
  EntitlementFill,
  EntitlementGroup,
  EntitlementGroups,
  GroupAllocation,
  GroupAllocator,
  GroupMember,
  GroupSplit,
  GroupUnitGuess,
} from '../entitlement_groups';
import { Entitlement } from '../entitlements';

/// مجموعات الاستحقاق: صنفٌ واحد في التفريدة (بقوليات) يُصرف من عدة أصناف في
/// المخزن، فيساوي مجموع المصروف منها — بوحدة المجموعة — مستحقَّه.
describe('entitlement_groups_test', () => {
  function legumes({
    split = GroupSplit.byStock,
    whole = true,
  }: {
    readonly split?: GroupSplit;
    readonly whole?: boolean;
  } = {}): EntitlementGroup {
    return new EntitlementGroup({
      id: 'leg',
      name: 'بقوليات',
      unitName: 'كجم',
      monthlyPerPerson: 5.4,
      split,
      wholeUnits: whole,
      members: [
        new GroupMember({
          itemId: 'fava',
          itemName: 'فول علب ٤٠٠ جم',
          perBase: 0.4,
          share: 50,
        }),
        new GroupMember({
          itemId: 'beans',
          itemName: 'فاصوليا',
          perBase: 1,
          share: 30,
        }),
        new GroupMember({
          itemId: 'lentils',
          itemName: 'عدس',
          perBase: 1,
          share: 20,
        }),
      ],
    });
  }

  const sum = (a: GroupAllocation): number =>
    a.lines.reduce((s, l) => s + l.groupQty, 0);

  const qty = (a: GroupAllocation, id: string): number => {
    const line = a.lines.find((l) => l.itemId === id);
    if (!line) throw new Error(`Missing line for ${id}`);
    return line.baseQty;
  };

  describe('التوزيع', () => {
    it('حسب الرصيد: من كل صنفٍ بنسبة رصيده، والمجموع = المستحق', () => {
      const a = GroupAllocator.allocate(legumes(), 150, {
        stock: { fava: 500, beans: 100, lentils: 0 },
      });
      expect(qty(a, 'fava'), '١٠٠ كجم = ٢٥٠ علبة').toBe(250);
      expect(qty(a, 'beans')).toBe(50);
      expect(a.lines.some((l) => l.itemId === 'lentils')).toBe(false);
      expect([sum(a), a.shortage]).toEqual([150, 0]);
    });

    it('نسبٌ ثابتة: ما لا يكفيه رصيده يُكمَّل من الباقين بنسبهم، وبعلبٍ صحيحة', () => {
      const a = GroupAllocator.allocate(
        legumes({ split: GroupSplit.shares }),
        100,
        { stock: { fava: 1000, beans: 1000, lentils: 10 } },
      );
      expect(qty(a, 'lentils'), 'رصيده كله').toBe(10);
      expect(qty(a, 'fava'), '٥٦٫٢٥ كجم ⇒ ١٤٠ علبة صحيحة').toBe(140);
      expect(qty(a, 'beans')).toBe(34);
      expect(sum(a)).toBe(100);
    });

    it('بالأولوية: الأول حتى ينفد ثم الذي يليه', () => {
      const a = GroupAllocator.allocate(
        legumes({ split: GroupSplit.priority }),
        250,
        { stock: { fava: 500, beans: 100, lentils: 100 } },
      );
      expect([qty(a, 'fava'), qty(a, 'beans')]).toEqual([500, 50]);
      expect(a.lines.length).toBe(2);
    });

    it('رصيدٌ لا يكفي: يُصرف المتاح كله ويُذكر النقص', () => {
      const a = GroupAllocator.allocate(legumes(), 400, {
        stock: { fava: 500, beans: 100, lentils: 0 },
      });
      expect([a.allocated, a.shortage]).toEqual([300, 100]);
    });

    it('بلا رصيدٍ معروف: بالتساوي، وبالكسور إن لم تُطلب الوحدات الصحيحة', () => {
      const a = GroupAllocator.allocate(legumes({ whole: false }), 90);
      expect(a.lines.map((l) => l.groupQty)).toEqual([30, 30, 30]);
      expect(qty(a, 'fava')).toBe(75);
    });

    it('يُحصر في الأصناف الموجودة في السند', () => {
      const a = GroupAllocator.allocate(legumes(), 60, {
        stock: { fava: 500, beans: 100, lentils: 100 },
        only: new Set(['beans', 'lentils']),
      });
      expect([qty(a, 'beans'), qty(a, 'lentils')]).toEqual([30, 30]);
    });
  });

  describe('الاحتساب التلقائي في الصرف والتحويل', () => {
    it('المجموعة تغلب مقرر الصنف العضو، والصنف خارجها بمقرره', () => {
      const r = EntitlementFill.compute({
        entitlements: [
          new Entitlement({
            itemId: 'rice',
            qtyPerPerson: 4.98,
            measureUnitName: 'كجم',
          }),
          new Entitlement({ itemId: 'fava', qtyPerPerson: 99 }),
        ],
        groups: new EntitlementGroups([legumes()]),
        strength: 100,
        days: 30,
        stock: { fava: 2000, beans: 0, lentils: 0 },
        exists: () => true,
      });
      const rice = r.lines.find((l) => l.itemId === 'rice')!;
      expect([rice.qty, rice.unitName]).toEqual([498, 'كجم']);
      const favaList = r.lines.filter((l) => l.itemId === 'fava');
      expect(favaList).toHaveLength(1);
      const fava = favaList[0];
      expect(
        [fava.qty, fava.groupId],
        '٥٫٤ × ١٠٠ = ٥٤٠ كجم = ١٣٥٠ علبة',
      ).toEqual([1350, 'leg']);
      expect(r.shortages).toEqual([]);
    });

    it('النقص يُوصف بالمجموعة', () => {
      const r = EntitlementFill.compute({
        entitlements: [],
        groups: new EntitlementGroups([legumes()]),
        strength: 100,
        days: 30,
        stock: { fava: 100 },
        exists: () => true,
      });
      expect(r.shortages).toHaveLength(1);
      expect(r.shortages[0]).toContain('بقوليات: نقص 500 كجم من 540');
    });
  });

  describe('الحسابات والتخزين', () => {
    const gs = new EntitlementGroups([legumes()]);

    it('تجميع الأعضاء إلى حساب مجموعتهم بوحدتها', () => {
      const p = gs.pool({ fava: 250, beans: 20, rice: 7 });
      expect(p).toEqual({ 'grp:leg': 120, rice: 7 });
      expect(EntitlementGroups.isGroupKey(gs.accountKeyOf('beans'))).toBe(true);
    });

    it('يُحفظ ويُقرأ، والتالف يسقط وحده', () => {
      const r = EntitlementGroups.fromList([
        ...gs.toList(),
        { id: '', name: 'x' },
        'bad',
      ]);
      expect(r.groups).toHaveLength(1);
      expect(r.groups[0].members.length).toBe(3);
      expect(r.groups[0].split).toBe(GroupSplit.byStock);
      expect(EntitlementGroups.fromList('x').isEmpty).toBe(true);
    });

    it('الصنف في مجموعةٍ واحدة وحدها، والنسب مطلوبة لطريقتها', () => {
      const twice = new EntitlementGroups([
        legumes(),
        new EntitlementGroup({
          id: 'g2',
          name: 'أخرى',
          unitName: 'كجم',
          monthlyPerPerson: 1,
          members: [
            new GroupMember({ itemId: 'fava', itemName: 'فول', perBase: 1 }),
          ],
        }),
      ]);
      expect(twice.validate()).toContain('في مجموعتين');
      const noShares = new EntitlementGroup({
        id: 'g',
        name: 'بهارات',
        unitName: 'كجم',
        monthlyPerPerson: 0.31,
        split: GroupSplit.shares,
        members: [new GroupMember({ itemId: 'a', perBase: 1 })],
      });
      expect(noShares.validate()).toContain('نسب');
      expect(gs.validate()).toBeNull();
    });

    it('تخمين المعامل من الوحدة واسم الصنف', () => {
      expect(GroupUnitGuess.perBase('كجم', 'علبة', 'فول مدمس ٤٠٠ جم')).toBe(
        0.4,
      );
      expect(GroupUnitGuess.perBase('كجم', 'كجم', '')).toBe(1);
      expect(GroupUnitGuess.perBase('كجم', 'جرام', '')).toBe(0.001);
      expect(GroupUnitGuess.perBase('لتر', 'علبة', 'حليب 250 مل')).toBe(0.25);
      expect(GroupUnitGuess.perBase('كجم', 'كرتون', 'بهارات')).toBeNull();
    });
  });
});
