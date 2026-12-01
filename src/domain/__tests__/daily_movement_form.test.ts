import { describe, expect, it } from 'vitest';
import {
  DailyFormKind,
  DailyFormTableKind,
  DailyFormVars,
  DailyMoveLine,
  DailyMovementFormBuilder,
  DailySign,
} from '../daily_movement_form';
import { DailyMovementFormDocs } from '../../features/reports/daily_movement_form_docs';

function m(
  type: string,
  item: string,
  qty: number,
  {
    wh = 'الرئيسي',
    dest = '',
    party = '',
    status = 'COMPLETED',
    notes = '',
    unit = 'كيس',
    date = '2026-06-10',
  }: {
    readonly wh?: string;
    readonly dest?: string;
    readonly party?: string;
    readonly status?: string;
    readonly notes?: string;
    readonly unit?: string;
    readonly date?: string;
  } = {},
): DailyMoveLine {
  return new DailyMoveLine({
    type,
    date,
    refNo: 'R',
    itemName: item,
    unitName: unit,
    qty,
    warehouse: wh,
    destWarehouse: dest,
    party,
    status,
    notes,
  });
}

describe('daily_movement_form_test', () => {
  const day = '2026-06-10';

  describe('اختيار الشكل', () => {
    it('المخزن المعيَّن رئيسيًّا ⇒ رئيسي، وغيره فرعي', () => {
      expect(
        DailyMovementFormBuilder.kindFor({
          warehouse: 'الرئيسي',
          mainWarehouse: 'الرئيسي',
        }),
      ).toBe(DailyFormKind.main);
      expect(
        DailyMovementFormBuilder.kindFor({
          warehouse: 'الثنية',
          mainWarehouse: 'الرئيسي',
        }),
      ).toBe(DailyFormKind.sub);
    });

    it('لا مخزن رئيسي معيَّن ⇒ فرعي', () => {
      expect(
        DailyMovementFormBuilder.kindFor({
          warehouse: 'أ',
          mainWarehouse: null,
        }),
      ).toBe(DailyFormKind.sub);
      expect(
        DailyMovementFormBuilder.kindFor({
          warehouse: 'أ',
          mainWarehouse: ' ',
        }),
      ).toBe(DailyFormKind.sub);
    });
  });

  describe('المخزن الرئيسي', () => {
    const moves = [
      m('TRANSFER', 'دقيق', 10, { dest: 'قطاع العبر' }),
      m('TRANSFER', 'أرز', 5, { dest: 'الخشعة' }),
      m('OUT', 'سكر', 3, { party: 'قتال 4' }),
      m('IN', 'دجاج', 973, { party: 'مشتريات الفرقة', unit: 'حبة' }),
    ];
    const form = DailyMovementFormBuilder.build({
      day,
      warehouse: 'الرئيسي',
      moves,
      kind: DailyFormKind.main,
    });

    it('ثلاثة أبواب بترتيب: تحويل ← منصرف ← وارد', () => {
      expect(form.tables.map((t) => t.kind)).toEqual([
        DailyFormTableKind.transferOut,
        DailyFormTableKind.issued,
        DailyFormTableKind.received,
      ]);
      expect(form.rowCount).toBe(4);
    });

    it('الأبواب الثلاثة تبقى ولو فرغ بعضها', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        moves: [m('OUT', 'سكر', 1, { party: 'أ' })],
        kind: DailyFormKind.main,
      });
      expect(f.tables).toHaveLength(3);
      expect(f.tables[0].isEmpty).toBe(true);
    });
  });

  describe('المخزن الفرعي', () => {
    it('المنصرف وحده إن لم يكن غيره', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الثنية',
        kind: DailyFormKind.sub,
        moves: [m('OUT', 'دقيق', 19, { wh: 'الثنية', party: 'فرن الثنية' })],
      });
      expect(f.tables.map((t) => t.kind)).toEqual([DailyFormTableKind.issued]);
    });

    it('تحويلٌ مستلَم يظهر واردًا، وغير المستلَم لا يظهر', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الثنية',
        kind: DailyFormKind.sub,
        moves: [
          m('OUT', 'دقيق', 1, { wh: 'الثنية', party: 'أ' }),
          m('TRANSFER', 'دجاج', 460, {
            wh: 'الرئيسي',
            dest: 'الثنية',
            status: 'RECEIVED',
          }),
          m('TRANSFER', 'أرز', 9, {
            wh: 'الرئيسي',
            dest: 'الثنية',
            status: 'PENDING',
          }),
        ],
      });
      const recv = f.tables.find(
        (t) => t.kind === DailyFormTableKind.received,
      )!;
      expect(recv.rows.map((r) => r.itemName)).toEqual(['دجاج']);
      expect(recv.rows[0].party).toBe('الرئيسي');
    });

    it('تحويلٌ صادر قيد الاستلام يظهر بملاحظة', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: [
          m('TRANSFER', 'أرز', 9, {
            dest: 'الثنية',
            status: 'PENDING',
            notes: 'عاجل',
          }),
        ],
      });
      expect(f.tables[0].rows[0].notes).toBe('عاجل — قيد الاستلام');
    });
  });

  describe('التصفية والدمج', () => {
    it('المسودات والملغاة والمرفوضة وأوامر الصرف لا تدخل', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: ['DRAFT', 'CANCELLED', 'REJECTED', 'ORDER'].map((s) =>
          m('OUT', 'سكر', 1, { party: 'أ', status: s }),
        ),
      });
      expect(f.isEmpty).toBe(true);
    });

    it('يوم آخر ومخزن آخر لا يدخلان', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: [
          m('OUT', 'سكر', 1, { party: 'أ', date: '2026-06-09' }),
          m('OUT', 'سكر', 1, { party: 'أ', wh: 'غيره' }),
        ],
      });
      expect(f.isEmpty).toBe(true);
    });

    it('تاريخٌ بوقتٍ بعده يُحسب لليوم نفسه', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: [m('OUT', 'سكر', 1, { party: 'أ', date: '2026-06-10T08:00' })],
      });
      expect(f.rowCount).toBe(1);
    });

    it('السطور المتطابقة تُدمج بمجموع كمياتها بلا ذيل عشري', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: [
          m('OUT', 'سكر', 0.1, { party: 'أ' }),
          m('OUT', 'سكر', 0.2, { party: 'أ' }),
          m('OUT', 'سكر', 1, { party: 'ب' }),
        ],
      });
      const rows = f.tables[1].rows;
      expect(rows).toHaveLength(2);
      expect(rows[0].qty).toBe(0.3);
      expect(rows.map((r) => r.n)).toEqual([1, 2]);
    });

    it('merge:false يُبقي كل سطرٍ على حدة', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        merge: false,
        moves: [
          m('OUT', 'سكر', 1, { party: 'أ' }),
          m('OUT', 'سكر', 2, { party: 'أ' }),
        ],
      });
      expect(f.tables[1].rows).toHaveLength(2);
    });

    it('الجهات تتجمّع متتابعةً بترتيب ظهورها', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الرئيسي',
        kind: DailyFormKind.main,
        moves: [
          m('TRANSFER', 'أ', 1, { dest: 'س' }),
          m('TRANSFER', 'ب', 1, { dest: 'ص' }),
          m('TRANSFER', 'ج', 1, { dest: 'س' }),
        ],
      });
      expect(f.tables[0].rows.map((r) => r.party)).toEqual(['س', 'س', 'ص']);
    });
  });

  describe('المتغيّرات', () => {
    it('تُحفظ وتُقرأ، والتالف يرجع إلى الافتراضي', () => {
      const v = new DailyFormVars({
        cableNo: '12',
        secrecy: 'سري للغاية',
        mainSigns: [new DailySign('أمين', 'نقيب / س')],
      });
      const back = DailyFormVars.fromMap(v.toMap());
      expect(back.cableNo).toBe('12');
      expect(back.secrecy).toBe('سري للغاية');
      expect(back.mainSigns[0].name).toBe('نقيب / س');
      expect(
        DailyFormVars.fromMap({ mainSigns: 'تالف', secrecy: 5 }).secrecy,
      ).toBe('سري');
      expect(DailyFormVars.fromMap({}).mainSigns).toHaveLength(3);
    });

    it('قائمة توقيعٍ محفوظة فارغة تبقى فارغة', () => {
      expect(DailyFormVars.fromMap({ mainSigns: [] }).mainSigns).toHaveLength(
        0,
      );
    });
  });

  describe('الورقة المطبوعة', () => {
    const main = DailyMovementFormBuilder.build({
      day,
      warehouse: 'المخزن الرئيسي',
      kind: DailyFormKind.main,
      moves: [
        m('TRANSFER', 'دقيق', 10, {
          wh: 'المخزن الرئيسي',
          dest: 'قطاع العبر',
          notes: 'تابع استحقاق',
        }),
      ],
    });
    const vars = new DailyFormVars({
      cableNo: '77',
      mainSigns: [
        new DailySign('أمين المخزن', 'نقيب / حمزة'),
        new DailySign('رئيس الشعبة'),
      ],
    });

    it('عنوان الرئيسي والفرعي', () => {
      expect(DailyMovementFormDocs.titleOf(main)).toContain(
        'الحركة اليومية بـالمخزن الرئيسي',
      );
      const sub = DailyMovementFormBuilder.build({
        day,
        warehouse: 'الثنية',
        kind: DailyFormKind.sub,
        moves: [],
      });
      expect(DailyMovementFormDocs.titleOf(sub)).toContain(
        'بالوارد والمنصرف من مخزن الثنية',
      );
    });

    it('الأقسام والأعمدة والتواقيع — بلا عمود ملاحظات ولا أسطر حقول', () => {
      const doc = DailyMovementFormDocs.build(main, vars, {
        number: 'ABC123-000004',
      });
      expect(doc.sections).toHaveLength(3);
      expect(doc.sections[0].title).toContain(
        'التحويل المخزني من المخزن الرئيسي',
      );
      expect(doc.sections[0].headers).toEqual([
        'م',
        'الصنف',
        'الكمية',
        'الوحدة',
        'تحويل إلى',
      ]);
      expect(doc.sections[0].rows[0][4]).toBe('قطاع العبر');
      expect(doc.signatureLines).toEqual([
        'أمين المخزن\nنقيب / حمزة',
        'رئيس الشعبة',
      ]);
      expect([doc.showInfo, doc.compact, doc.docNumber]).toEqual([
        false,
        true,
        'ABC123-000004',
      ]);
    });

    it('تحويلٌ لم يُستلم يبقى ظاهرًا بعد حذف عمود الملاحظات', () => {
      const f = DailyMovementFormBuilder.build({
        day,
        warehouse: 'المخزن الرئيسي',
        kind: DailyFormKind.main,
        moves: [
          m('TRANSFER', 'دقيق', 10, {
            wh: 'المخزن الرئيسي',
            dest: 'قطاع العبر',
            status: 'PENDING',
          }),
        ],
      });
      expect(
        DailyMovementFormDocs.build(f, vars).sections[0].rows[0][4],
      ).toBe('قطاع العبر (قيد الاستلام)');
    });

    it('جميع المخازن: الأبواب مدموجة وعمودٌ للمخزن', () => {
      const a = DailyMovementFormBuilder.build({
        day,
        warehouse: 'أ',
        kind: DailyFormKind.main,
        moves: [m('OUT', 'أرز', 5, { wh: 'أ', party: 'س١' })],
      });
      const b = DailyMovementFormBuilder.build({
        day,
        warehouse: 'ب',
        kind: DailyFormKind.main,
        moves: [m('OUT', 'سكر', 3, { wh: 'ب', party: 'س٢' })],
      });
      const all = DailyMovementFormBuilder.combine(day, [a, b]);
      const doc = DailyMovementFormDocs.build(all, vars, {
        signWarehouse: 'أ',
      });
      expect(doc.title).toContain('لجميع المخازن');
      const issued = doc.sections[1];
      expect(issued.headers).toEqual([
        'م',
        'الصنف',
        'المخزن',
        'الكمية',
        'الوحدة',
        'منصرف إلى',
      ]);
      expect(issued.rows.map((r) => [r[0], r[2]])).toEqual([
        ['1', 'أ'],
        ['2', 'ب'],
      ]);
    });

    it('تواقيع مخزنٍ بعينه تغلب شكله، وخانة «أمين» تأخذ مدير المستودع', () => {
      const v = new DailyFormVars({
        mainSigns: [
          new DailySign('أمين المخزن'),
          new DailySign('ركن الإمداد', 'عقيد / ص'),
        ],
        warehouseSigns: {
          الثنية: [new DailySign('أمين مخزن الثنية')],
        },
      });
      expect(
        DailyMovementFormDocs.signatures(v, DailyFormKind.main, {
          warehouse: 'الرئيسي',
          managers: { الرئيسي: 'ملازم / ح' },
        }),
      ).toEqual(['أمين المخزن\nملازم / ح', 'ركن الإمداد\nعقيد / ص']);
      expect(
        DailyMovementFormDocs.signatures(v, DailyFormKind.sub, {
          warehouse: 'الثنية',
          managers: { الثنية: 'نقيب / ع' },
        }),
      ).toEqual(['أمين مخزن الثنية\nنقيب / ع']);
      const back = DailyFormVars.fromMap(v.toMap());
      expect(back.signsFor('الثنية', DailyFormKind.main)[0].role).toBe(
        'أمين مخزن الثنية',
      );
    });

    // MISSING: lib/domain/print_forms.dart (PrintForms.has — المرحلة 18)
    it.skip('للنموذجين مفتاحان في فهرس المطبوعات', () => {
      // يعتمد على PrintForms.has من المرحلة 18.
    });
  });
});
