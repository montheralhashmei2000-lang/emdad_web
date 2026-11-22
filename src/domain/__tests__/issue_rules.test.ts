import { describe, expect, it } from 'vitest';
import { IssueHeader, IssueRules, IssueTarget } from '../issue_rules';

describe('issue_rules_test', () => {
  const today = new Date(2026, 8, 20);

  const header = ({
    target = IssueTarget.unit,
    warehouse = 'الرئيسي',
    date = '2026-09-20',
    unitId = 'u1',
    facilityId = '',
    custom = '',
  }: {
    target?: IssueTarget;
    warehouse?: string;
    date?: string;
    unitId?: string;
    facilityId?: string;
    custom?: string;
  } = {}): IssueHeader =>
    new IssueHeader({
      target,
      warehouse,
      date,
      unitId,
      unitName: 'السرية الأولى',
      facilityId,
      facilityLabel: 'المطبخ المركزي (مطبخ)',
      customRecipient: custom,
    });

  describe('رأس السند', () => {
    it('سند مكتمل بلا ملاحظات', () => {
      expect(IssueRules.headerProblems(header(), { today })).toEqual([]);
    });

    it('ترتيب الرسائل كما في زر التنفيذ: المستودع ثم التاريخ ثم الجهة', () => {
      const p = IssueRules.headerProblems(
        header({ warehouse: '', date: '2026-09-21', unitId: '' }),
        { today },
      );
      expect(p.map((x) => x.message)).toEqual([
        '✖ اختر المستودع',
        '✖ تاريخ الصرف لا يمكن أن يكون في المستقبل',
        '✖ اختر الوحدة المستفيدة',
      ]);
      expect(p[1].isError).toBe(true);
      expect(p[0].isError, 'تنبيه في لوحة التحقق، لكنه يمنع التنفيذ').toBe(false);
    });

    it('كل نوع توجيه يطلب جهته ويعطي اسم المستلم', () => {
      const facProblems = IssueRules.headerProblems(
        header({ target: IssueTarget.facility }),
        { today },
      );
      expect(facProblems).toHaveLength(1);
      expect(facProblems[0].message).toBe('✖ اختر المطبخ أو الفرن');

      const custProblems = IssueRules.headerProblems(
        header({ target: IssueTarget.custom, custom: '  ' }),
        { today },
      );
      expect(custProblems).toHaveLength(1);
      expect(custProblems[0].message).toBe('✖ اكتب اسم المستلم');

      expect(header({ target: IssueTarget.custom, custom: ' أحمد ' }).recipient).toBe('أحمد');
      expect(header({ target: IssueTarget.facility, facilityId: 'f1' }).recipient).toBe(
        'المطبخ المركزي (مطبخ)',
      );
      expect(header({ target: IssueTarget.multiUnit }).recipient).toBe('صرف لوحدات متعددة');
      expect(
        IssueRules.headerProblems(header({ target: IssueTarget.multiUnit, unitId: '' }), { today }),
      ).toEqual([]);
    });
  });

  describe('كفاية الرصيد', () => {
    it('يُجمع الخصم لكل صنف قبل المقارنة', () => {
      const bal = { rice: 10.0 };
      expect(IssueRules.shortage([['rice', 6]], bal)).toBeNull();
      const s = IssueRules.shortage(
        [
          ['rice', 6],
          ['rice', 6],
        ],
        bal,
      )!;
      expect([s.itemId, s.available, s.requested]).toEqual(['rice', 10.0, 12.0]);
    });

    it('الصنف بلا رصيد في المستودع رصيده صفر', () => {
      expect(IssueRules.shortage([['oil', 1]], {})!.available).toBe(0);
    });
  });

  describe('الاستحقاق', () => {
    it('(المقرر الشهري ÷ ٣٠) × القوة × الأيام بوحدة السطر', () => {
      // ٣ كجم شهريًا للفرد، ١٢٠ فردًا، ٥ أيام = ٦٠ كجم = ١٫٢ كيس (٥٠ كجم)
      expect(
        IssueRules.entitledQty({
          monthlyPerPerson: 3,
          measureFactor: 1,
          strength: 120,
          days: 5,
          lineFactor: 50,
        }),
      ).toBe(1.2);
    });

    it('بلا قوة أو بلا مقرر لا احتساب', () => {
      expect(
        IssueRules.entitledQty({
          monthlyPerPerson: 3,
          measureFactor: 1,
          strength: 0,
          days: 5,
          lineFactor: 1,
        }),
      ).toBeNull();
      expect(
        IssueRules.entitledQty({
          monthlyPerPerson: 0,
          measureFactor: 1,
          strength: 9,
          days: 5,
          lineFactor: 1,
        }),
      ).toBeNull();
    });
  });

  describe('موعد الصرف القادم', () => {
    it('بلا صرف سابق', () => {
      expect(IssueRules.nextDue([], today).hasHistory).toBe(false);
    });

    it('أبعد نهاية تغطية بين الصرفيات', () => {
      const due = IssueRules.nextDue(
        [
          { date: '2026-09-18', durationDays: 3 }, // حتى 21
          { date: '2026-09-10', durationDays: 15 }, // حتى 25
        ],
        today,
      );
      expect(due.date).toEqual(new Date(2026, 8, 25));
      expect(due.daysLeft).toBe(5);
      expect(due.overdue).toBe(false);
    });

    it('متأخر واليوم', () => {
      expect(IssueRules.nextDue([{ date: '2026-09-15', durationDays: 2 }], today).overdue).toBe(
        true,
      );
      expect(IssueRules.nextDue([{ date: '2026-09-19', durationDays: 1 }], today).dueToday).toBe(
        true,
      );
    });
  });
});
