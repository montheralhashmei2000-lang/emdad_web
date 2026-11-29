/// قواعد خطط الوجبات وحساب احتياجها.
///
/// **موقعها من نسب الاستحقاق:** النسبة مقرَّر شهري ثابت للفرد من كل صنف، تُجيب
/// عن «كم يستحق اللواء من الأرز هذا الشهر». والخطة قائمة طعام تُجيب عن «كم
/// يلزم مطبخ الأحد غدًا». الأولى للمحاسبة، والثانية للتشغيل — ولا تُغني عن
/// الأخرى (انظر [Entitlement] في `entitlements.dart`).

import { DateSpan } from './date_span';
import { EntitlementGroups } from './entitlement_groups';
import {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdIngredient,
  StdOverrides,
  StdPlanDay,
} from './standard_rations';

export { DateSpan } from './date_span';
export {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdCap,
  StdCapGuard,
  StdIngredient,
  StdLink,
  StdMealLine,
  StdMeasure,
  StdOverrides,
  StdPlanDay,
  StdPlanKind,
  StdSeasons,
  StdSubstitutionRule,
  StdTemplate,
  StdTune,
  StdUnitGuess,
  type StandardIngredient,
} from './standard_rations';

const _dartTryParseRe =
  /^([+-]?\d{4,6})-?(\d{2})-?(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;

function _tryParseDateTime(s: string): Date | null {
  const trimmed = s.trim();
  const m = _dartTryParseRe.exec(trimmed);
  if (m === null) return null;
  if (m[8]) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  const hh = m[4] ? Number.parseInt(m[4], 10) : 0;
  const mm = m[5] ? Number.parseInt(m[5], 10) : 0;
  const ss = m[6] ? Number.parseInt(m[6], 10) : 0;
  const date = new Date(y, mo - 1, d, hh, mm, ss);
  if (y >= 0 && y < 100) {
    date.setFullYear(y, mo - 1, d);
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

function _addDays(d: Date, days: number): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  if (d.getFullYear() >= 0 && d.getFullYear() < 100) {
    out.setFullYear(d.getFullYear(), d.getMonth(), d.getDate() + days);
  }
  return out;
}

function _lastDayOfMonth(d: Date): Date {
  const out = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  if (d.getFullYear() >= 0 && d.getFullYear() < 100) {
    out.setFullYear(d.getFullYear(), d.getMonth() + 1, 0);
  }
  return out;
}

function _dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function _compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function _tryParseDouble(v: string): number | null {
  const s = v.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export class MealType {
  private constructor() {}

  static readonly breakfast = 'BREAKFAST';
  static readonly lunch = 'LUNCH';
  static readonly dinner = 'DINNER';
  static readonly snack = 'SNACK';

  /// وجبتا رمضان: السحور قبل الفجر، والإفطار عند المغرب. خانتان مستقلتان لا
  /// «فطور» و«عشاء» مُعاد تسميتهما — فلا يختلط سحورٌ بفطورٍ عادي في السجل.
  static readonly suhoor = 'SUHOOR';
  static readonly iftar = 'IFTAR';

  /// بترتيب اليوم لا بترتيب الحروف: الجدول يُقرأ كما يُعاش.
  static readonly all: readonly string[] = [
    MealType.suhoor,
    MealType.breakfast,
    MealType.lunch,
    MealType.iftar,
    MealType.dinner,
    MealType.snack,
  ];

  /// ما يُصرف عادةً: الثلاث اليومية ووجبتا رمضان (الخفيفة لا تُصرف وحدها).
  static readonly dispensable: readonly string[] = [
    MealType.breakfast,
    MealType.lunch,
    MealType.dinner,
    MealType.suhoor,
    MealType.iftar,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [MealType.suhoor]: 'السحور',
    [MealType.breakfast]: 'الفطور',
    [MealType.lunch]: 'الغداء',
    [MealType.iftar]: 'إفطار رمضان',
    [MealType.dinner]: 'العشاء',
    [MealType.snack]: 'وجبة خفيفة',
  };

  static label(v: string): string {
    return MealType.labels[v] ?? v;
  }
}

export class MealPlanType {
  private constructor() {}

  static readonly weekly = 'WEEKLY';
  static readonly biweekly = 'BIWEEKLY';
  static readonly monthly = 'MONTHLY';
  static readonly custom = 'CUSTOM';

  static readonly all: readonly string[] = [
    MealPlanType.weekly,
    MealPlanType.biweekly,
    MealPlanType.monthly,
    MealPlanType.custom,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [MealPlanType.weekly]: 'أسبوعية',
    [MealPlanType.biweekly]: 'نصف شهرية',
    [MealPlanType.monthly]: 'شهرية',
    [MealPlanType.custom]: 'مخصصة',
  };

  static label(v: string): string {
    return MealPlanType.labels[v] ?? v;
  }
}

export class MealPlanStatus {
  private constructor() {}

  static readonly draft = 'DRAFT';
  static readonly active = 'ACTIVE';
  static readonly archived = 'ARCHIVED';

  static readonly all: readonly string[] = [
    MealPlanStatus.draft,
    MealPlanStatus.active,
    MealPlanStatus.archived,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [MealPlanStatus.draft]: 'مسودة',
    [MealPlanStatus.active]: 'نشطة',
    [MealPlanStatus.archived]: 'مؤرشفة',
  };

  static label(v: string): string {
    return MealPlanStatus.labels[v] ?? v;
  }
}

export class MealPlanRules {
  private constructor() {}

  /// اختصار لـ[DateSpan.ymd] — أُبقي لأن الشاشات تستدعيه بهذا الاسم.
  static ymd(d: Date): string {
    return DateSpan.ymd(d);
  }

  /// اسم اليوم بالعربية — يُحسب من التقويم لا من جدول لغة، فلا يحتاج تهيئة.
  static readonly weekdayNames: readonly string[] = [
    'الاثنين',
    'الثلاثاء',
    'الأربعاء',
    'الخميس',
    'الجمعة',
    'السبت',
    'الأحد',
  ];

  static weekdayOf(date: string): string {
    const d = _tryParseDateTime(date);
    if (d === null) return '';
    // Dart DateTime.weekday: الاثنين = 1 ... الأحد = 7.
    const weekday = d.getDay() === 0 ? 7 : d.getDay();
    return MealPlanRules.weekdayNames[weekday - 1];
  }

  /// نهاية المدى المحسوبة من نوع الخطة وبدايتها.
  ///
  /// الشهرية تنتهي بآخر يوم في الشهر لا بعد ثلاثين يومًا: خطة فبراير تنتهي
  /// بانتهاء فبراير، وإلا امتدت إلى مارس فاختلطت بخطته.
  static spanOf(
    planType: string,
    startDate: string,
    { customEnd = '' }: { readonly customEnd?: string } = {},
  ): DateSpan {
    const start = _tryParseDateTime(startDate);
    if (start === null) return new DateSpan(startDate, customEnd);
    switch (planType) {
      case MealPlanType.weekly:
        return new DateSpan(startDate, MealPlanRules.ymd(_addDays(start, 6)));
      case MealPlanType.biweekly:
        return new DateSpan(startDate, MealPlanRules.ymd(_addDays(start, 13)));
      case MealPlanType.monthly:
        return new DateSpan(startDate, MealPlanRules.ymd(_lastDayOfMonth(start)));
      default:
        return new DateSpan(startDate, customEnd.length === 0 ? startDate : customEnd);
    }
  }

  // ───────────────────────── التحقق

  static validateName(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return 'اسم الخطة مطلوب';
    if (v.length < 3) return 'اسم الخطة ثلاثة أحرف على الأقل';
    return null;
  }

  static validateSpan(span: DateSpan): string | null {
    if (span.start.trim().length === 0) return 'تاريخ البداية مطلوب';
    if (span.end.trim().length === 0) return 'تاريخ النهاية مطلوب';
    if (_tryParseDateTime(span.start) === null || _tryParseDateTime(span.end) === null) {
      return 'تاريخ غير صالح';
    }
    if (span.days <= 0) return 'تاريخ النهاية قبل البداية';
    if (span.days > 366) return 'مدة الخطة لا تتجاوز سنة';
    return null;
  }

  static validateQtyPerPerson(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return 'الكمية للفرد مطلوبة';
    const d = _tryParseDouble(v);
    if (d === null) return 'الكمية يجب أن تكون رقمًا';
    if (d <= 0) return 'الكمية أكبر من صفر';
    return null;
  }

  /// البديل: ليس الصنف نفسه، وله كمية موجبة. بلا بديل ⇒ لا خطأ.
  static validateSubstitute({
    itemId,
    substituteItemId,
    substituteQtyPerPerson,
  }: {
    readonly itemId: string;
    readonly substituteItemId: string;
    readonly substituteQtyPerPerson: number;
  }): string | null {
    if (substituteItemId.length === 0) return null;
    if (substituteItemId === itemId) return 'البديل لا يكون الصنف نفسه';
    if (Number.isNaN(substituteQtyPerPerson) || substituteQtyPerPerson <= 0) {
      return 'كمية البديل للفرد أكبر من صفر';
    }
    return null;
  }

  /// تاريخ المدخل داخل مدى الخطة — وإلا صار في الجدول يومٌ لا يُعرض.
  static validateEntryDate(date: string, span: DateSpan): string | null {
    if (date.trim().length === 0) return 'تاريخ الوجبة مطلوب';
    if (!span.contains(date)) return 'التاريخ خارج مدى الخطة';
    return null;
  }
}

/// سطر خطة كما تراه الحسابات — بلا ارتباط بجدول.
///
/// السطر مكوّنٌ في قائمة مكوّنات الوجبة (BOM): له درجته ([isCritical]) وبديله
/// القياسي ([substituteItemId] و[substituteQtyPerPerson]). والحقول الجديدة
/// اختيارية بقيمٍ تُبقي الحساب القديم كما هو: أساسيٌّ بلا بديل.
export class MealEntry {
  readonly entryDate: string;
  readonly mealType: string;
  readonly itemId: string;
  readonly qtyPerPerson: number;
  readonly factor: number;
  readonly itemName: string;
  readonly unitName: string;

  /// أساسيٌّ حرج: نقصه بلا بديل يوقف صرف الوجبة. والتكميلي يُصرف منه المتاح.
  readonly isCritical: boolean;

  /// الصنف البديل وكميته للفرد بوحدته — فارغ/صفر ⇒ لا بديل في السطر نفسه.
  readonly substituteItemId: string;
  readonly substituteItemName: string;
  readonly substituteUnitName: string;
  readonly substituteFactor: number;
  readonly substituteQtyPerPerson: number;

  constructor({
    entryDate,
    mealType,
    itemId,
    qtyPerPerson,
    factor = 1,
    itemName = '',
    unitName = '',
    isCritical = true,
    substituteItemId = '',
    substituteItemName = '',
    substituteUnitName = '',
    substituteFactor = 1,
    substituteQtyPerPerson = 0,
  }: {
    readonly entryDate: string;
    readonly mealType: string;
    readonly itemId: string;
    readonly qtyPerPerson: number;
    readonly factor?: number;
    readonly itemName?: string;
    readonly unitName?: string;
    readonly isCritical?: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteUnitName?: string;
    readonly substituteFactor?: number;
    readonly substituteQtyPerPerson?: number;
  }) {
    this.entryDate = entryDate;
    this.mealType = mealType;
    this.itemId = itemId;
    this.qtyPerPerson = qtyPerPerson;
    this.factor = factor;
    this.itemName = itemName;
    this.unitName = unitName;
    this.isCritical = isCritical;
    this.substituteItemId = substituteItemId;
    this.substituteItemName = substituteItemName;
    this.substituteUnitName = substituteUnitName;
    this.substituteFactor = substituteFactor;
    this.substituteQtyPerPerson = substituteQtyPerPerson;
  }

  /// الكمية للفرد بوحدة الأساس — عليها يقع الجمع والمقارنة بالمنصرف.
  get baseQtyPerPerson(): number {
    return this.qtyPerPerson * (this.factor <= 0 ? 1 : this.factor);
  }

  get hasSubstitute(): boolean {
    return this.substituteItemId.length > 0 && this.substituteQtyPerPerson > 0;
  }

  /// كمية البديل للفرد بوحدة أساسه.
  get substituteBaseQtyPerPerson(): number {
    return (
      this.substituteQtyPerPerson *
      (this.substituteFactor <= 0 ? 1 : this.substituteFactor)
    );
  }
}

/// احتياج صنف واحد من خطة على مدى.
export class MealRequirement {
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;

  /// الإجمالي بوحدة الأساس.
  readonly baseQty: number;

  /// عدد الأيام التي ظهر فيها الصنف فعلًا.
  readonly days: number;

  constructor({
    itemId,
    itemName,
    unitName,
    baseQty,
    days,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly baseQty: number;
    readonly days: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unitName = unitName;
    this.baseQty = baseQty;
    this.days = days;
  }
}

/// مرادف التوافق مع المستهلكين القائمين قبل استبدال البديل الصوري.
export type MealPlanRequirement = MealRequirement;

export class MealPlanDiff {
  readonly itemId: string;
  readonly itemName: string;

  /// إجمالي الكمية للفرد في الخطة (أ) و(ب) بوحدة الأساس.
  readonly qtyA: number;
  readonly qtyB: number;

  constructor({
    itemId,
    itemName,
    qtyA,
    qtyB,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly qtyA: number;
    readonly qtyB: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.qtyA = qtyA;
    this.qtyB = qtyB;
  }

  get delta(): number {
    return this.qtyB - this.qtyA;
  }

  /// نسبة التغير من (أ) إلى (ب). صنف جديد كليًا ⇒ ١٠٠٪.
  get pct(): number {
    if (this.qtyA === 0) return this.qtyB === 0 ? 0 : 100;
    return (this.delta / this.qtyA) * 100;
  }

  get onlyInA(): boolean {
    return this.qtyB === 0 && this.qtyA > 0;
  }

  get onlyInB(): boolean {
    return this.qtyA === 0 && this.qtyB > 0;
  }
}

export class MealPlanCalc {
  private constructor() {}

  /// احتياج الخطة من كل صنف: لكل مدخل، الكمية للفرد × قوة ذلك اليوم.
  ///
  /// **القوة تُقرأ ليوم المدخل وحده.** استعمال متوسط الفترة يخطئ حين تتبدّل
  /// القوة — وهي تتبدّل كل يوم في وحدةٍ ميدانية. ويومٌ بلا قوة مسجّلة يُحسب
  /// صفرًا لا يُقدَّر، فيظهر النقص في التقرير بدل أن يُخفيه تقدير.
  static requirements({
    entries,
    personsByDay,
    within = null,
  }: {
    readonly entries: readonly MealEntry[];
    readonly personsByDay: Readonly<Record<string, number>>;
    readonly within?: DateSpan | null;
  }): MealRequirement[] {
    const totals = new Map<string, number>();
    const names = new Map<string, string>();
    const units = new Map<string, string>();
    const daysSeen = new Map<string, Set<string>>();

    for (const e of entries) {
      if (within !== null && !within.contains(e.entryDate)) continue;
      const persons = personsByDay[e.entryDate] ?? 0;
      const qty = e.baseQtyPerPerson * persons;
      totals.set(e.itemId, (totals.get(e.itemId) ?? 0) + qty);
      if (!names.has(e.itemId)) names.set(e.itemId, e.itemName);
      if (!units.has(e.itemId)) units.set(e.itemId, e.unitName);
      let seen = daysSeen.get(e.itemId);
      if (seen === undefined) {
        seen = new Set<string>();
        daysSeen.set(e.itemId, seen);
      }
      seen.add(e.entryDate);
    }

    const out: MealRequirement[] = [];
    for (const id of totals.keys()) {
      out.push(
        new MealRequirement({
          itemId: id,
          itemName: names.get(id) ?? '',
          unitName: units.get(id) ?? '',
          baseQty: MealPlanCalc._round3(totals.get(id)!),
          days: daysSeen.get(id)?.size ?? 0,
        }),
      );
    }
    out.sort((a, b) => b.baseQty - a.baseQty);
    return out;
  }

  /// فرق صنف واحد بين خطتين.
  static compare({
    a,
    b,
  }: {
    readonly a: readonly MealEntry[];
    readonly b: readonly MealEntry[];
  }): MealPlanDiff[] {
    const sum = (es: readonly MealEntry[], id: string): number =>
      es
        .filter((e) => e.itemId === id)
        .reduce((s, e) => s + e.baseQtyPerPerson, 0);

    const names = new Map<string, string>();
    for (const e of [...a, ...b]) {
      if (!names.has(e.itemId)) names.set(e.itemId, e.itemName);
    }

    const out: MealPlanDiff[] = [];
    for (const id of names.keys()) {
      out.push(
        new MealPlanDiff({
          itemId: id,
          itemName: names.get(id) ?? '',
          qtyA: MealPlanCalc._round3(sum(a, id)),
          qtyB: MealPlanCalc._round3(sum(b, id)),
        }),
      );
    }
    // الأكبر فرقًا أولًا: من يقارن خطتين يبحث عمّا تغيّر لا عمّا ثبت.
    out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
    return out;
  }

  /// المتوقَّع استهلاكه من كل صنف في وجبةٍ واحدة من يوم، لعددٍ من الأفراد —
  /// بوحدة الأساس. عليه يُقارن سجل الطهي ما طُبخ فعلًا.
  ///
  /// **البديل متوقَّعٌ أيضًا:** مطبخٌ طبخ التونة يوم نقص السمك لم يُسرف في
  /// التونة؛ فالصنف البديل يُتوقَّع بكمية بديله لا بصفر. ولا يُضاف البديل فوق
  /// صنفٍ مذكورٍ أصلًا في الوجبة: هو مكانُ الأصل لا زيادةٌ عليه.
  static mealExpectation({
    entries,
    date,
    mealType,
    persons,
  }: {
    readonly entries: readonly MealEntry[];
    readonly date: string;
    readonly mealType: string;
    readonly persons: number;
  }): Record<string, number> {
    const out = new Map<string, number>();
    if (persons <= 0) return {};
    for (const e of entries) {
      if (e.entryDate !== date || e.mealType !== mealType) continue;
      out.set(e.itemId, (out.get(e.itemId) ?? 0) + e.baseQtyPerPerson * persons);
    }
    for (const e of entries) {
      if (e.entryDate !== date || e.mealType !== mealType || !e.hasSubstitute) continue;
      if (!out.has(e.substituteItemId)) {
        out.set(e.substituteItemId, e.substituteBaseQtyPerPerson * persons);
      }
    }
    const res: Record<string, number> = {};
    for (const [k, v] of out.entries()) {
      res[k] = MealPlanCalc._round3(v);
    }
    return res;
  }

  /// الحاجة اليومية للفرد من كل صنف في الخطة بوحدة الأساس: مجموع ما للفرد على
  /// أيام المدى ÷ عدد أيامه. منها تُحسب «أيام الكفاية» للمستودع.
  static dailyPerPerson(
    entries: readonly MealEntry[],
    span: DateSpan,
  ): Record<string, number> {
    const days = span.days;
    if (days <= 0) return {};
    const out = new Map<string, number>();
    for (const e of entries) {
      if (!span.contains(e.entryDate)) continue;
      out.set(e.itemId, (out.get(e.itemId) ?? 0) + e.baseQtyPerPerson);
    }
    const res: Record<string, number> = {};
    for (const [k, v] of out.entries()) {
      res[k] = _dartRound((v / days) * 1000000) / 1000000;
    }
    return res;
  }

  private static _round3(v: number): number {
    return _dartRound(v * 1000) / 1000;
  }
}

/// صنفٌ من الكتالوج كما يحتاجه مولّد الخطة القياسية.
export class StdCatalogItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly baseUnit: string;

  constructor({
    id,
    code,
    name,
    baseUnit,
  }: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly baseUnit: string;
  }) {
    this.id = id;
    this.code = code;
    this.name = name;
    this.baseUnit = baseUnit;
  }
}

/// سطر خطة مولَّد من المعيار، جاهزٌ للحفظ.
export class GeneratedEntry {
  readonly entry: MealEntry;
  readonly itemCode: string;

  /// المكوّن القياسي الذي وُلّد منه السطر (أو مكوّناه إن دُمجا) — أثرٌ يُعرف به مصدره.
  readonly stdKey: string;

  constructor({
    entry,
    itemCode,
    stdKey,
  }: {
    readonly entry: MealEntry;
    readonly itemCode: string;
    readonly stdKey: string;
  }) {
    this.entry = entry;
    this.itemCode = itemCode;
    this.stdKey = stdKey;
  }
}

/// نتيجة التوليد: السطور، وما سقط منها لأنه بلا صنف مربوط.
export class GeneratedPlan {
  readonly entries: readonly GeneratedEntry[];

  /// المكوّنات التي ظهرت في الخطة ولم تُربط بصنف — لم يُولَّد لها سطر.
  readonly unlinked: readonly StdIngredient[];
  readonly days: readonly StdPlanDay[];

  constructor({
    entries,
    unlinked,
    days,
  }: {
    readonly entries: readonly GeneratedEntry[];
    readonly unlinked: readonly StdIngredient[];
    readonly days: readonly StdPlanDay[];
  }) {
    this.entries = entries;
    this.unlinked = unlinked;
    this.days = days;
  }
}

export class StandardPlanBuilder {
  private constructor() {}

  /// يحوّل أيام المعيار إلى سطور خطة بأصناف الجهة.
  ///
  /// كل سطرٍ بوحدة أساس صنفه (المعامل ١)، وكميته للفرد = كمية المعيار ÷ معامل
  /// الربط. والبديل القياسي يُكتب في السطر إن رُبط صنفه، بكمية = الأصل × معامل
  /// البديل. والمكوّنان المربوطان بصنفٍ واحد في وجبةٍ واحدة يُدمجان سطرًا واحدًا
  /// (حلاوةٌ ومربى رُبطا بصنفٍ واحد مثلًا)، كما يدمج `addEntry` التكرار.
  ///
  /// [groups] (2026-10-25): مكوّنٌ رُبط بصنفٍ **عضوٍ في مجموعة استحقاق** يُوزَّع على
  /// أصناف مجموعته كلها بحصصها في الخطة ([EntitlementGroup.planShares]) — الدقيق
  /// المربوط بالأبيض يُولَّد أبيضَ ٦٦٪ وأسمرَ ٣٤٪، والبهارات على أصنافها الخمسة عشر.
  static build({
    days,
    map,
    itemOf,
    groups = EntitlementGroups.none,
  }: {
    readonly days: readonly StdPlanDay[];
    readonly map: StandardMap;
    readonly itemOf: (itemId: string) => StdCatalogItem | null | undefined;
    readonly groups?: EntitlementGroups;
  }): GeneratedPlan {
    const unlinked = new Map<string, StdIngredient>();
    const merged = new Map<string, GeneratedEntry>();
    for (const day of days) {
      for (const [mealKey, mealLines] of Object.entries(day.meals)) {
        for (const line of mealLines) {
          const ing = StandardRations.of(line.key);
          if (ing === null) continue;
          const link = map[line.key];
          const item = link === undefined ? null : (itemOf(link.itemId) ?? null);
          if (link === undefined || item === null) {
            unlinked.set(ing.key, ing);
            continue;
          }
          const qty = link.toBase(line.qty);
          if (qty <= 0) continue;
          const group = groups.groupOf(item.id);
          const linked = group === null ? null : group.memberOf(item.id);
          if (group !== null && linked !== null && group.members.length > 1) {
            // بوحدة المجموعة ثم على أصنافها بحصصها (بلا بديلٍ في السطر: المجموعة بديلُ نفسها).
            const groupQty = qty * linked.perBase;
            for (const [memberId, share] of Object.entries(group.planShares)) {
              const m = group.memberOf(memberId);
              const it = itemOf(memberId) ?? null;
              if (m === null || it === null || m.perBase <= 0) continue;
              const q = (groupQty * share) / m.perBase;
              if (q <= 0) continue;
              const key = `${day.date}|${mealKey}|${it.id}`;
              const prev = merged.get(key);
              merged.set(
                key,
                new GeneratedEntry({
                  stdKey: prev === undefined ? ing.key : `${prev.stdKey}+${ing.key}`,
                  itemCode: it.code,
                  entry: new MealEntry({
                    entryDate: day.date,
                    mealType: mealKey,
                    itemId: it.id,
                    itemName: it.name,
                    unitName: it.baseUnit,
                    qtyPerPerson: StandardPlanBuilder._round6(
                      (prev?.entry.qtyPerPerson ?? 0) + q,
                    ),
                    isCritical: (prev?.entry.isCritical ?? false) || ing.critical,
                    substituteItemId: prev?.entry.substituteItemId ?? '',
                    substituteItemName: prev?.entry.substituteItemName ?? '',
                    substituteUnitName: prev?.entry.substituteUnitName ?? '',
                    substituteQtyPerPerson: prev?.entry.substituteQtyPerPerson ?? 0,
                  }),
                }),
              );
            }
            continue;
          }
          let sub: StdCatalogItem | null = null;
          let subQty = 0.0;
          const subKey = ing.substituteKey;
          const subLink = subKey === null ? undefined : map[subKey];
          if (subLink !== undefined) {
            const s = itemOf(subLink.itemId) ?? null;
            if (s !== null && s.id !== item.id) {
              sub = s;
              subQty = subLink.toBase(line.qty * ing.substituteRatio);
            }
          }
          const key = `${day.date}|${mealKey}|${item.id}`;
          const prevGen = merged.get(key);
          const prev = prevGen?.entry;
          const keepPrevSub =
            prev !== undefined && prev.substituteItemId.length > 0;
          merged.set(
            key,
            new GeneratedEntry({
              stdKey:
                prevGen === undefined ? ing.key : `${prevGen.stdKey}+${ing.key}`,
              itemCode: item.code,
              entry: new MealEntry({
                entryDate: day.date,
                mealType: mealKey,
                itemId: item.id,
                itemName: item.name,
                unitName: item.baseUnit,
                qtyPerPerson: StandardPlanBuilder._round6(
                  (prev?.qtyPerPerson ?? 0) + qty,
                ),
                // سطرٌ مدموج حرجٌ إن كان أحد مكوّنَيه حرجًا.
                isCritical: (prev?.isCritical ?? false) || ing.critical,
                substituteItemId: keepPrevSub
                  ? prev.substituteItemId
                  : (sub?.id ?? ''),
                substituteItemName: keepPrevSub
                  ? prev.substituteItemName
                  : (sub?.name ?? ''),
                substituteUnitName: keepPrevSub
                  ? prev.substituteUnitName
                  : (sub?.baseUnit ?? ''),
                substituteQtyPerPerson: keepPrevSub
                  ? StandardPlanBuilder._round6(
                      prev.substituteQtyPerPerson +
                        (sub?.id === prev.substituteItemId ? subQty : 0),
                    )
                  : StandardPlanBuilder._round6(subQty),
              }),
            }),
          );
        }
      }
    }
    return new GeneratedPlan({
      entries: Array.from(merged.values()),
      unlinked: Array.from(unlinked.values()),
      days,
    });
  }

  /// المقرر الشهري للفرد بوحدة أساس كل صنف، من الخطة الشهرية المرجعية.
  ///
  /// مكوّنان مربوطان بصنفٍ واحد يُجمعان فيه.
  static monthlyScale(
    map: StandardMap,
    { overrides = StdOverrides.none }: { readonly overrides?: StdOverrides } = {},
  ): Record<string, number> {
    const totals = StandardMealPlan.perPersonTotals(
      StandardMealPlan.referenceMonth({ overrides }),
    );
    const out = new Map<string, number>();
    for (const [k, v] of Object.entries(totals)) {
      const link = map[k];
      if (link === undefined) continue;
      const q = link.toBase(v);
      out.set(link.itemId, (out.get(link.itemId) ?? 0) + q);
    }
    const res: Record<string, number> = {};
    for (const [k, v] of out.entries()) {
      res[k] = _dartRound(v * 1000) / 1000;
    }
    return res;
  }

  private static _round6(v: number): number {
    return _dartRound(v * 1000000) / 1000000;
  }
}

/// نطاق طباعة قائمة الطعام: وجبة، أو يوم، أو أسبوع، أو الخطة كلها.
export class MealPrintScope {
  static readonly meal = new MealPrintScope('meal', 'وجبة واحدة');
  static readonly day = new MealPrintScope('day', 'يوم واحد');
  static readonly week = new MealPrintScope('week', 'أسبوع (٧ أيام من تاريخ)');
  static readonly plan = new MealPrintScope('plan', 'الخطة كلها');

  static readonly values: readonly MealPrintScope[] = [
    MealPrintScope.meal,
    MealPrintScope.day,
    MealPrintScope.week,
    MealPrintScope.plan,
  ];

  private constructor(
    readonly name: string,
    readonly label: string,
  ) {}

  /// سطور [all] التي يشملها النطاق، مرتّبةً بالتاريخ ثم الوجبة.
  ///
  /// [date] بداية اليوم/الأسبوع، و[meal] للوجبة الواحدة. أسبوعٌ يتجاوز نهاية الخطة
  /// يُقصّ عندها؛ لا يُطبع يومٌ خارج الخطة.
  pick(
    all: readonly MealEntry[],
    { date = '', meal = '' }: { readonly date?: string; readonly meal?: string } = {},
  ): MealEntry[] {
    const start = _tryParseDateTime(date);
    const inScope = (e: MealEntry): boolean => {
      switch (this) {
        case MealPrintScope.plan:
          return true;
        case MealPrintScope.meal:
          return e.entryDate === date && e.mealType === meal;
        case MealPrintScope.day:
          return e.entryDate === date;
        case MealPrintScope.week: {
          if (start === null) return false;
          const end = DateSpan.ymd(_addDays(start, 6));
          return (
            _compareCodeUnits(e.entryDate, date) >= 0 &&
            _compareCodeUnits(e.entryDate, end) <= 0
          );
        }
        default:
          return false;
      }
    };

    const mealRank = (t: string): number => {
      const i = MealType.all.indexOf(t);
      return i < 0 ? MealType.all.length : i;
    };

    const out = all.filter(inScope);
    out.sort((a, b) => {
      const c = _compareCodeUnits(a.entryDate, b.entryDate);
      return c !== 0 ? c : mealRank(a.mealType) - mealRank(b.mealType);
    });
    return out;
  }
}
