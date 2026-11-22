/// قواعد سند الصرف بعيدًا عن الواجهة: التحقق من رأس السند وسطوره، وكفاية الرصيد،
/// واحتساب الكمية من الاستحقاق، وموعد الصرف القادم للوحدة.
///
/// كانت كلها داخل `issue_screen.dart`، وبعضها مكرر بين زر التنفيذ ولوحة التحقق
/// الحية بنصوص متطابقة. هنا تُكتب مرة واحدة وتُختبر دون بناء شاشة.

import { RuleDecision, ruleDecisionMax, ruleDecisionWorst } from './rules_engine';

export { RuleDecision } from './rules_engine';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function tryParseLocalDate(iso: string): Date | null {
  const s = iso.trim();
  if (s.length === 0) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(s);
  if (m) {
    const y = Number.parseInt(m[1], 10);
    const mo = Number.parseInt(m[2], 10);
    const d = Number.parseInt(m[3], 10);
    const dt = new Date(0);
    dt.setFullYear(y, mo - 1, d);
    dt.setHours(0, 0, 0, 0);
    return dt;
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/// أنواع توجيه الصرف بترتيب تبويبات الشاشة.
export enum IssueTarget {
  unit = 0, // وحدة مستفيدة
  facility = 1, // مطبخ أو فرن
  custom = 2, // مستلم باسمه
  // وحدات متعددة (لكل سطر وحدته). حُذف تبويبه من شاشة الصرف، ويبقى لأن
  // سنداتٍ محفوظة بـ`targetType = 3` يقرؤها دفتر المعسكر والأسطوانات وإعادة الطباعة.
  multiUnit = 3,
}

export function issueTargetOf(index: number): IssueTarget {
  const vals = [
    IssueTarget.unit,
    IssueTarget.facility,
    IssueTarget.custom,
    IssueTarget.multiUnit,
  ];
  const clamped = Math.max(0, Math.min(vals.length - 1, Math.trunc(index)));
  return vals[clamped];
}

/// رأس سند الصرف كما أدخله المستخدم.
export class IssueHeader {
  readonly target: IssueTarget;
  readonly warehouse: string;
  readonly date: string;
  readonly unitId: string;
  readonly unitName: string;
  readonly facilityId: string;
  readonly facilityLabel: string;
  readonly customRecipient: string;

  constructor({
    target,
    warehouse,
    date,
    unitId = '',
    unitName = '',
    facilityId = '',
    facilityLabel = '',
    customRecipient = '',
  }: {
    readonly target: IssueTarget;
    readonly warehouse: string;
    readonly date: string;
    readonly unitId?: string;
    readonly unitName?: string;
    readonly facilityId?: string;
    readonly facilityLabel?: string;
    readonly customRecipient?: string;
  }) {
    this.target = target;
    this.warehouse = warehouse;
    this.date = date;
    this.unitId = unitId;
    this.unitName = unitName;
    this.facilityId = facilityId;
    this.facilityLabel = facilityLabel;
    this.customRecipient = customRecipient;
  }

  /// اسم المستلم كما يُحفظ ويُطبع (`recipientDisplay`).
  get recipient(): string {
    switch (this.target) {
      case IssueTarget.unit:
        return this.unitName;
      case IssueTarget.facility:
        return this.facilityLabel;
      case IssueTarget.custom:
        return this.customRecipient.trim();
      case IssueTarget.multiUnit:
        return 'صرف لوحدات متعددة';
    }
  }
}

/// ملاحظة تحقق على السند. كل ملاحظة تمنع التنفيذ عند الضغط على الزر؛ و[isError]
/// يحدد درجتها في لوحة التحقق الحية فقط (خطأ أحمر أو تنبيه).
export class IssueProblem {
  readonly isError: boolean;
  readonly title: string;

  /// نص الرسالة كما يظهر في التنبيه المنبثق (يبدأ بـ ✖).
  readonly message: string;

  constructor(isError: boolean, title: string, message: string) {
    this.isError = isError;
    this.title = title;
    this.message = message;
  }

  /// النص بلا رمز البداية، كما يظهر في لوحة التحقق الحية.
  get detail(): string {
    return this.message.replace(/^✖\s*/, '');
  }
}

/// مدخلات حكم سطر صرف — كلها بوحدة الأساس.
export class IssueLineCheck {
  readonly itemId: string;
  readonly itemName: string;
  readonly issuedBase: number;
  readonly balanceBefore: number;

  /// حدّ إعادة الطلب (الأكبر من الحد الأدنى المضبوط والديناميكي).
  readonly reorderLevel: number;

  /// حدّ الخطر الحرج (أيام الكفاية الحرجة).
  readonly criticalLevel: number;

  /// الاستحقاق اليومي للجهة من الصنف، أو `null` إن لم يكن له مقرر.
  readonly entitledBase: number | null;

  /// ما صُرف للجهة من الصنف في اليوم نفسه قبل هذا السند.
  readonly alreadyIssuedBase: number;

  constructor({
    itemId,
    issuedBase,
    balanceBefore,
    itemName = '',
    reorderLevel = 0,
    criticalLevel = 0,
    entitledBase = null,
    alreadyIssuedBase = 0,
  }: {
    readonly itemId: string;
    readonly issuedBase: number;
    readonly balanceBefore: number;
    readonly itemName?: string;
    readonly reorderLevel?: number;
    readonly criticalLevel?: number;
    readonly entitledBase?: number | null;
    readonly alreadyIssuedBase?: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.issuedBase = issuedBase;
    this.balanceBefore = balanceBefore;
    this.reorderLevel = reorderLevel;
    this.criticalLevel = criticalLevel;
    this.entitledBase = entitledBase;
    this.alreadyIssuedBase = alreadyIssuedBase;
  }
}

export class IssueVerdict {
  readonly itemId: string;
  readonly itemName: string;
  readonly decision: RuleDecision;
  readonly reasons: readonly string[];

  constructor({
    itemId,
    decision,
    reasons,
    itemName = '',
  }: {
    readonly itemId: string;
    readonly decision: RuleDecision;
    readonly reasons: readonly string[];
    readonly itemName?: string;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.decision = decision;
    this.reasons = reasons;
  }
}

export class Shortage {
  readonly itemId: string;
  readonly available: number;
  readonly requested: number;

  constructor(itemId: string, available: number, requested: number) {
    this.itemId = itemId;
    this.available = available;
    this.requested = requested;
  }
}

/// موعد الصرف القادم: [date] و[daysLeft] (سالب = متأخر، صفر = اليوم).
export class NextDue {
  readonly date: Date | null;
  readonly daysLeft: number | null;

  /// هل للوحدة صرف سابق أصلًا؟
  readonly hasHistory: boolean;

  constructor(date: Date | null, daysLeft: number | null, hasHistory = true) {
    this.date = date;
    this.daysLeft = daysLeft;
    this.hasHistory = hasHistory;
  }

  static none(): NextDue {
    return new NextDue(null, null, false);
  }

  static unknown(): NextDue {
    return new NextDue(null, null, true);
  }

  get overdue(): boolean {
    return (this.daysLeft ?? 0) < 0;
  }

  get dueToday(): boolean {
    return this.daysLeft === 0;
  }
}

export class IssueRules {
  private constructor() {}

  /// مشكلات رأس السند بترتيب فحص زر التنفيذ؛ الأولى هي ما يُعرض عند الضغط.
  static headerProblems(
    h: IssueHeader,
    { today }: { readonly today: Date },
  ): IssueProblem[] {
    const out: IssueProblem[] = [];
    if (h.warehouse.length === 0) {
      out.push(new IssueProblem(false, 'المستودع غير محدد', '✖ اختر المستودع'));
    }
    if (h.date.length === 0) {
      out.push(new IssueProblem(true, 'تاريخ غير محدد', '✖ اختر تاريخ الصرف'));
    } else if (IssueRules.isFuture(h.date, today)) {
      out.push(
        new IssueProblem(
          true,
          'تاريخ غير صالح',
          '✖ تاريخ الصرف لا يمكن أن يكون في المستقبل',
        ),
      );
    }
    switch (h.target) {
      case IssueTarget.unit:
        if (h.unitId.length === 0) {
          out.push(
            new IssueProblem(
              false,
              'الوحدة المستفيدة غير محددة',
              '✖ اختر الوحدة المستفيدة',
            ),
          );
        }
        break;
      case IssueTarget.facility:
        if (h.facilityId.length === 0) {
          out.push(
            new IssueProblem(
              false,
              'المطبخ/الفرن غير محدد',
              '✖ اختر المطبخ أو الفرن',
            ),
          );
        }
        break;
      case IssueTarget.custom:
        if (h.customRecipient.trim().length === 0) {
          out.push(
            new IssueProblem(false, 'اسم المستلم ناقص', '✖ اكتب اسم المستلم'),
          );
        }
        break;
      default:
        break;
    }
    return out;
  }

  /// هل التاريخ (yyyy-mm-dd) بعد اليوم؟
  static isFuture(isoDate: string, today: Date): boolean {
    const d = tryParseLocalDate(isoDate);
    if (d == null) return false;
    const dUtc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const tUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return dUtc > tUtc;
  }

  /// أول صنف يتجاوز مجموعُ خصمه رصيدَ المستودع، أو null إن كفى الرصيد للجميع.
  ///
  /// الجمع لكل صنف لا لكل سطر: سطران من الصنف نفسه قد يكفي كل منهما وحده ولا
  /// يكفيان معًا.
  static shortage(
    lines: Iterable<readonly [string, number]>,
    balances: Readonly<Record<string, number>>,
  ): Shortage | null {
    const sum = new Map<string, number>();
    for (const [id, qty] of lines) {
      if (id.length === 0) continue;
      sum.set(id, (sum.get(id) ?? 0) + qty);
    }
    for (const [key, value] of sum.entries()) {
      const have = balances[key] ?? 0;
      if (value > have + 1e-9) return new Shortage(key, have, value);
    }
    return null;
  }

  /// الكمية المستحقة بوحدة السطر: (المقرر الشهري ÷ ٣٠) × القوة × الأيام.
  ///
  /// [monthlyPerPerson] بوحدة القياس المقررة، و[measureFactor] معاملها إلى
  /// الوحدة الأساسية، و[lineFactor] معامل وحدة السطر. null إن لم ينطبق الاحتساب.
  static entitledQty({
    monthlyPerPerson,
    measureFactor,
    strength,
    days,
    lineFactor,
  }: {
    readonly monthlyPerPerson: number;
    readonly measureFactor: number;
    readonly strength: number;
    readonly days: number;
    readonly lineFactor: number;
  }): number | null {
    if (monthlyPerPerson === 0 || strength <= 0) return null;
    const perDayBase = (monthlyPerPerson * measureFactor) / 30.0;
    const totalBase = perDayBase * strength * (days <= 0 ? 1 : days);
    return IssueRules.round3(totalBase / (lineFactor <= 0 ? 1 : lineFactor));
  }

  /// موعد الصرف القادم لوحدة من آخر صرفياتها المعتمدة (الأحدث أولًا).
  ///
  /// كل صرف يغطي `durationDays` يومًا من تاريخه؛ الموعد أبعد نهاية بين آخر عشرة.
  static nextDue(
    recent: readonly { readonly date: string; readonly durationDays: number }[],
    today: Date,
  ): NextDue {
    if (recent.length === 0) return NextDue.none();
    let maxNext: Date | null = null;
    for (const v of recent.slice(0, 10)) {
      const d = tryParseLocalDate(v.date);
      if (d == null) continue;
      const next = new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate() + (v.durationDays <= 0 ? 1 : v.durationDays),
      );
      if (maxNext == null || next.getTime() > maxNext.getTime()) maxNext = next;
    }
    if (maxNext == null) return NextDue.unknown();
    const diffDays = Math.round(
      (Date.UTC(maxNext.getFullYear(), maxNext.getMonth(), maxNext.getDate()) -
        Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) /
        86_400_000,
    );
    return new NextDue(maxNext, diffDays);
  }

  static round3(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }

  /// حكم سطر صرف بثلاث درجات ([RuleDecision]) — الأشدّ يغلب.
  ///
  /// **القفل** (توقيع الآمر): الرصيد بعد الصرف ينزل تحت حدّ الخطر الحرج
  /// (المخزون الاستراتيجي)، أو المصروف اليوم يتجاوز الاستحقاق اليومي فوق
  /// [softExcessPct] — «السقف الأعلى».
  /// **التنبيه** (مبرر): ينزل تحت حدّ إعادة الطلب، أو يتجاوز الاستحقاق تجاوزًا
  /// طفيفًا (حتى [softExcessPct]).
  ///
  /// الحدّ صفرٌ يعني «غير مضبوط» فلا يُحكم به — كما في `WarehouseLimits.statusOf`.
  static judge(
    c: IssueLineCheck,
    { softExcessPct = 10 }: { readonly softExcessPct?: number } = {},
  ): IssueVerdict {
    const reasons: string[] = [];
    let decision = RuleDecision.pass;
    const raise = (d: RuleDecision, why: string): void => {
      decision = ruleDecisionMax(decision, d);
      reasons.push(why);
    };

    const after = IssueRules.round3(c.balanceBefore - c.issuedBase);
    if (c.criticalLevel > 0 && after < c.criticalLevel - 1e-9) {
      raise(
        RuleDecision.hardLockRequiresOwnerSign,
        `يمسّ المخزون الاستراتيجي الحرج: الرصيد بعد الصرف ${IssueRules._fmt(after)} تحت حدّ الخطر ${IssueRules._fmt(c.criticalLevel)}`,
      );
    } else if (c.reorderLevel > 0 && after < c.reorderLevel - 1e-9) {
      raise(
        RuleDecision.softWarningRequiresReason,
        `ينزل تحت حدّ إعادة الطلب: الرصيد بعد الصرف ${IssueRules._fmt(after)} من ${IssueRules._fmt(c.reorderLevel)}`,
      );
    }

    const entitled = c.entitledBase;
    if (entitled != null && entitled > 0) {
      const total = IssueRules.round3(c.alreadyIssuedBase + c.issuedBase);
      const pct = ((total - entitled) / entitled) * 100;
      if (pct > softExcessPct + 1e-9) {
        raise(
          RuleDecision.hardLockRequiresOwnerSign,
          `يتجاوز السقف الأعلى: المصروف اليوم ${IssueRules._fmt(total)} مقابل استحقاق ${IssueRules._fmt(entitled)} (+${IssueRules._fmt(pct)}٪)`,
        );
      } else if (pct > 1e-9) {
        raise(
          RuleDecision.softWarningRequiresReason,
          `يتجاوز الاستحقاق اليومي تجاوزًا طفيفًا (+${IssueRules._fmt(pct)}٪)`,
        );
      }
    }
    return new IssueVerdict({
      itemId: c.itemId,
      itemName: c.itemName,
      decision,
      reasons,
    });
  }

  /// القرار الإجمالي لسطور سند.
  static overall(verdicts: Iterable<IssueVerdict>): RuleDecision {
    return ruleDecisionWorst(Array.from(verdicts, (v) => v.decision));
  }

  private static _fmt(v: number): string {
    const r = dartRound(v * 100) / 100;
    return r === Math.round(r) ? Math.trunc(r).toString() : r.toString();
  }
}
