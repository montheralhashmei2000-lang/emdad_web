import { describe, expect, it } from 'vitest';
import { CylAction } from '../cylinders';
import {
  DailyLedger,
  DailyLedgerBuilder,
  LedgerItem,
  LedgerKind,
  LedgerLine,
} from '../daily_movement_ledger';

function l(
  kind: LedgerKind,
  base: number,
  {
    item = 'i1',
    name = 'دقيق',
    unit = 'كيس',
    qty,
    wh = 'الرئيسي',
    dest = '',
    party = '',
    status = 'COMPLETED',
    notes = '',
    action = '',
    damaged = false,
    ref = '',
  }: {
    readonly item?: string;
    readonly name?: string;
    readonly unit?: string;
    readonly qty?: number;
    readonly wh?: string;
    readonly dest?: string;
    readonly party?: string;
    readonly status?: string;
    readonly notes?: string;
    readonly action?: string;
    readonly damaged?: boolean;
    readonly ref?: string;
  } = {},
): LedgerLine {
  return new LedgerLine({
    kind,
    itemId: item,
    itemName: name,
    unitName: unit,
    qty: qty ?? Math.abs(base),
    baseQty: base,
    warehouse: wh,
    destWarehouse: dest,
    party,
    status,
    notes,
    cylinderAction: action,
    damaged,
    refNo: ref,
  });
}

function build(
  lines: readonly LedgerLine[],
  {
    prev = {},
    items = {},
    wh = 'الرئيسي',
    merge = true,
  }: {
    readonly prev?: Readonly<Record<string, number>>;
    readonly items?: Readonly<Record<string, LedgerItem>>;
    readonly wh?: string;
    readonly merge?: boolean;
  } = {},
): DailyLedger {
  return DailyLedgerBuilder.build({
    day: '2026-06-10',
    warehouse: wh,
    lines,
    prevBase: prev,
    items,
    merge,
  });
}

describe('daily_movement_ledger_test', () => {
  describe('الأثر على الرصيد (يطابق حساب الأرصدة)', () => {
    it('وارد يزيد، صادر ينقص، والمتبقي سلسلةٌ لكل صنف', () => {
      const r = build(
        [
          l(LedgerKind.receipt, 100, { party: 'مورّد', ref: '1' }),
          l(LedgerKind.issue, 30, { party: 'قتال 4', ref: '2' }),
        ],
        { prev: { i1: 50 } },
      );
      expect(r.rows).toHaveLength(2);
      // الزيادة قبل النقصان مهما كان ترتيب الإدخال.
      expect(r.rows[0].moveType).toBe('وارد من مورّد');
      expect([r.rows[0].prevQty, r.rows[0].remainQty]).toEqual([50, 150]);
      expect(r.rows[1].moveType).toBe('منصرف إلى قتال 4');
      expect([r.rows[1].prevQty, r.rows[1].remainQty]).toEqual([150, 120]);
    });

    it('تحويل صادر ينقص ولو قيد الاستلام، وبملاحظة', () => {
      const r = build(
        [l(LedgerKind.transfer, 10, { dest: 'الخشعة', status: 'PENDING' })],
        { prev: { i1: 25 } },
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].moveType).toBe('تحويل إلى الخشعة');
      expect(r.rows[0].remainQty).toBe(15);
      expect(r.rows[0].notes).toBe('قيد الاستلام');
    });

    it('تحويل مرفوض أو ملغى لا يظهر', () => {
      for (const s of ['REJECTED', 'CANCELLED']) {
        expect(
          build([l(LedgerKind.transfer, 10, { dest: 'أ', status: s })]).isEmpty,
          s,
        ).toBe(true);
      }
    });

    it('تحويل وارد يزيد باستلامه فقط: «وارد من المخزن الرئيسي»', () => {
      const lines = [
        l(LedgerKind.transfer, 460, {
          wh: 'الرئيسي',
          dest: 'الثنية',
          status: 'RECEIVED',
        }),
        l(LedgerKind.transfer, 9, {
          item: 'i2',
          name: 'أرز',
          wh: 'الرئيسي',
          dest: 'الثنية',
          status: 'PENDING',
        }),
      ];
      const r = build(lines, { wh: 'الثنية', prev: { i1: 10 } });
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].moveType).toBe('وارد من الرئيسي');
      expect(r.rows[0].remainQty).toBe(470);
    });

    it('مرتجع من وحدة يزيد، والتالف لا يزيد ويظهر «تالف من»', () => {
      const r = build(
        [
          l(LedgerKind.returnFromUnit, 5, { party: 'فرن' }),
          l(LedgerKind.returnFromUnit, 2, { party: 'مطبخ', damaged: true }),
        ],
        { prev: { i1: 10 } },
      );
      expect(r.rows[0].moveType).toBe('مرتجع من فرن');
      expect(r.rows[0].remainQty).toBe(15);
      const dmg = r.rows.find((x) => x.moveType === 'تالف من مطبخ')!;
      expect(dmg.deltaBase).toBe(0);
      expect(dmg.prevQty).toBe(dmg.remainQty);
      expect(dmg.moveQty).toBe(2);
    });

    it('مرتجع إلى مورّد ينقص', () => {
      const r = build([l(LedgerKind.returnToSupplier, 4, { party: 'مورّد' })], {
        prev: { i1: 10 },
      });
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].moveType).toBe('مرتجع إلى مورّد');
      expect(r.rows[0].remainQty).toBe(6);
    });

    it('تسوية الجرد بإشارتها: زيادة وعجز', () => {
      const r = build(
        [
          l(LedgerKind.adjustment, 3, { item: 'a', name: 'أ' }),
          l(LedgerKind.adjustment, -2, { item: 'b', name: 'ب' }),
        ],
        { prev: { a: 1, b: 5 } },
      );
      expect(r.rows[0].moveType).toBe('تسوية جرد — زيادة');
      expect(r.rows[0].remainQty).toBe(4);
      expect(r.rows[1].moveType).toBe('تسوية جرد — عجز');
      expect(r.rows[1].moveQty).toBe(2);
      expect(r.rows[1].remainQty).toBe(3);
    });

    it('المسودات وأوامر الصرف والملغاة لا تدخل', () => {
      for (const s of ['DRAFT', 'ORDER', 'CANCELLED', 'REJECTED']) {
        expect(
          build([l(LedgerKind.issue, 1, { party: 'أ', status: s })]).isEmpty,
          s,
        ).toBe(true);
      }
    });

    it('حركة مستودعٍ آخر لا تدخل', () => {
      expect(
        build([l(LedgerKind.issue, 1, { party: 'أ', wh: 'غيره' })]).isEmpty,
      ).toBe(true);
    });
  });

  describe('أسطوانات الغاز', () => {
    it('الاستبدال والإرسال للتعبئة وعودتها لا تغيّر العدد وتظهر بنوعها', () => {
      const r = build(
        [
          l(LedgerKind.issue, 3, { party: 'مطبخ', action: CylAction.exchange }),
          l(LedgerKind.issue, 2, {
            party: 'مورّد الغاز',
            action: CylAction.sendRefill,
          }),
          l(LedgerKind.receipt, 2, {
            party: 'مورّد الغاز',
            action: CylAction.refill,
          }),
        ],
        { prev: { i1: 20 } },
      );
      expect(r.rows).toHaveLength(3);
      expect(r.rows.every((x) => x.deltaBase === 0 && x.remainQty === 20)).toBe(
        true,
      );
      const types = r.rows.map((x) => x.moveType);
      expect(types).toContain('منصرف إلى مطبخ (استبدال)');
      expect(types).toContain('منصرف إلى مورّد الغاز (إرسال للتعبئة)');
      expect(types).toContain('عودة من التعبئة — مورّد الغاز');
    });

    it('تسليم عهدة وشراء جديد ينقصان ويزيدان العدد', () => {
      const r = build(
        [
          l(LedgerKind.receipt, 10, {
            party: 'مورّد',
            action: CylAction.receiveFull,
          }),
          l(LedgerKind.issue, 4, {
            party: 'مطبخ',
            action: CylAction.issueFull,
          }),
        ],
        { prev: { i1: 0 } },
      );
      expect(r.rows[0].moveType).toBe('وارد من مورّد (شراء ممتلئة)');
      expect(r.rows[1].moveType).toBe('منصرف إلى مطبخ (عهدة ممتلئة)');
      expect(r.rows[1].remainQty).toBe(6);
    });

    it('تحويل أسطوانات ممتلئة يحمل حالتها', () => {
      const r = build(
        [l(LedgerKind.transfer, 2, { dest: 'أ', action: CylAction.transferFull })],
        { prev: { i1: 5 } },
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].moveType).toBe('تحويل إلى أ (تحويل ممتلئة)');
    });
  });

  describe('الوحدات والدمج والترتيب', () => {
    it('المتبقي بوحدة العرض، والحركة بوحدة السند', () => {
      const item = new LedgerItem({
        id: 'i1',
        name: 'دقيق',
        baseUnit: 'كجم',
        reportUnit: 'كيس',
        unitFactors: { كجم: 1, كيس: 50 },
      });
      const r = build(
        [l(LedgerKind.issue, 100, { qty: 2, unit: 'كيس', party: 'أ' })],
        { prev: { i1: 500 }, items: { i1: item } },
      );
      expect(r.rows).toHaveLength(1);
      const row = r.rows[0];
      expect([row.prevQty, row.prevUnit]).toEqual([10, 'كيس']);
      expect([row.moveQty, row.moveUnit]).toEqual([2, 'كيس']);
      expect([row.remainQty, row.remainUnit]).toEqual([8, 'كيس']);
    });

    it('وحدة عرض مجهولة تعود إلى الأساسية', () => {
      const item = new LedgerItem({
        id: 'i1',
        name: 'دقيق',
        baseUnit: 'كجم',
        reportUnit: 'طن',
      });
      expect(item.display(5).unit).toBe('كجم');
    });

    it('السطور المتطابقة تُدمج بمجموعها بلا ذيل عشري', () => {
      const r = build(
        [
          l(LedgerKind.issue, 0.1, { party: 'أ' }),
          l(LedgerKind.issue, 0.2, { party: 'أ' }),
          l(LedgerKind.issue, 1, { party: 'ب' }),
        ],
        { prev: { i1: 10 } },
      );
      expect(r.rows).toHaveLength(2);
      expect(r.rows[0].moveQty).toBe(0.3);
      expect(r.rows[r.rows.length - 1].remainQty).toBe(8.7);
    });

    it('merge:false يُبقيها منفصلة', () => {
      const r = build(
        [
          l(LedgerKind.issue, 1, { party: 'أ' }),
          l(LedgerKind.issue, 2, { party: 'أ' }),
        ],
        { prev: { i1: 10 }, merge: false },
      );
      expect(r.rows).toHaveLength(2);
    });

    it('الأصناف بترتيب الاسم والترقيم متصل، وصنفٌ بلا رصيدٍ سابق يبدأ من صفر', () => {
      const r = build([
        l(LedgerKind.receipt, 5, { item: 'b', name: 'ملح', party: 'م' }),
        l(LedgerKind.receipt, 7, { item: 'a', name: 'دقيق', party: 'م' }),
      ]);
      expect(r.rows.map((x) => x.n)).toEqual([1, 2]);
      expect(r.rows[0].itemName).toBe('دقيق');
      expect(r.rows[0].prevQty).toBe(0);
      expect(r.rows[0].remainQty).toBe(7);
    });

    it('إجمالي الأثر = المتبقي الأخير − السابق لكل صنف', () => {
      const r = build(
        [
          l(LedgerKind.receipt, 40, { party: 'م' }),
          l(LedgerKind.issue, 15, { party: 'أ' }),
          l(LedgerKind.transfer, 5, { dest: 'ب' }),
          l(LedgerKind.returnToSupplier, 2, { party: 'م' }),
        ],
        { prev: { i1: 100 } },
      );
      const delta = r.rows.reduce((t, x) => t + x.deltaBase, 0);
      const last = r.rows[r.rows.length - 1];
      expect(last.remainQty).toBe(100 + delta);
      expect(last.remainQty).toBe(118);
    });
  });
});
