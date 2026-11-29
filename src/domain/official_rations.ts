/// معيارا الاستحقاق الرسميان: جدول الـ٣٢ صنفًا التفصيلي (أساسه ٣١ يومًا) وجدول
/// الـ٢٧ صنفًا المدمج (أساسه ٣٠ يومًا)، ومحرّك حساب التفريدة والعبوات.
///
/// **الأرقام منقولة من الجداول كما هي** ولا تُحسب: عمودا الثلاثين والواحد والثلاثين
/// في الجدول التفصيلي ليسا دائمًا مضاعفًا واحدًا لحصة الأسبوع (الدجاج ٥٫٧٧٥ لثلاثين
/// يومًا = الأسبوع × ٤٫٢، واللحم ٣٫٠٠٠ = الأسبوع × ٤)، فالجدول هو المرجع. وما ليس في
/// الجدول من دورات: نصف الشهر نصفُ شهر الجدول، والأسبوع واليوم من المعدل اليومي
/// لعمود الأساس — عمود الواحد والثلاثين ÷ ٣١ في التفصيلي، وهو بالضبط حصة الأسبوع
/// × ٣١ ÷ ٧ — وعمود الثلاثين ÷ ٣٠ في المدمج.
///
/// **تصحيحٌ واحد:** البامية في عمود الواحد والثلاثين كُتبت ٠٫٣٤٥ وهي أقل من عمود
/// الثلاثين (٠٫٤٣٢)؛ حصتها ومراتها كالباذنجان (٣٦ جم × ٣) فأُخذت ٠٫٤٧٨ مثله.
///
/// **صنف الجدول ليس صنف الكتالوج.** كل سطرٍ يُربط بمكوّنٍ قياسي ([StdIngredient])
/// عبر [OfficialRationItemSpec.keys]، والمكوّن مربوطٌ بصنف الجهة في [StandardMap]
/// الذي تستعمله خطط الوجبات نفسها — ربطٌ واحد يخدم الخطة والاستحقاق والطلبية.
///
/// **المقرر في النظام بأساس ثلاثين يومًا** (`Entitlement.dailyBaseRate` = الشهري
/// ÷ ٣٠). فدمج المعيار يكتب ما يجعل صرفَ دورته يخرج رقمَ الجدول: لدورة ٣١ يومًا
/// يُحفظ رقم الواحد والثلاثين × ٣٠ ÷ ٣١، فيعطي صرفُ ٣١ يومًا رقمَ الجدول حرفيًّا.

import { ScaleSuggestion } from './entitlements';
import {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdCap,
  type StdIngredient,
  type StdPlanDay,
} from './standard_rations';
import { PackCarry } from './unit_carry';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function _r6(v: number): number {
  return dartRound(v * 1000000) / 1000000;
}

function tryParseInt(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : null;
  const s = `${v ?? ''}`.trim();
  if (!/^-?\d+$/.test(s)) return null;
  return Number.parseInt(s, 10);
}

/// المعيار الرسمي المعتمد.
export class RationStandard {
  readonly name: string;
  readonly id: string;
  readonly label: string;
  readonly description: string;

  /// أيام الشهر الذي كُتب عليه الجدول.
  readonly baseDays: number;

  private constructor(name: string, label: string, description: string, baseDays: number) {
    this.name = name;
    this.id = name;
    this.label = label;
    this.description = description;
    this.baseDays = baseDays;
  }

  static readonly detailed32 = new RationStandard(
    'detailed32',
    'معيار 1',
    'جدولٌ بحصة الوجبة ومرات الصرف في الأسبوع، أساسه ٣١ يومًا.',
    31,
  );

  static readonly compact27 = new RationStandard(
    'compact27',
    'معيار 2',
    'معدلات استحقاق الفرد الصافية لثلاثين يومًا كاملة.',
    30,
  );

  static readonly values: readonly RationStandard[] = [
    RationStandard.detailed32,
    RationStandard.compact27,
  ];

  get specs(): readonly OfficialRationItemSpec[] {
    return this === RationStandard.detailed32
      ? OfficialStandards.detailed32
      : OfficialStandards.compact27;
  }

  specOf(code: string): OfficialRationItemSpec | null {
    for (const s of this.specs) {
      if (s.itemCode === code) return s;
    }
    return null;
  }

  static byName(v: unknown): RationStandard | null {
    for (const s of RationStandard.values) {
      if (s.name === v) return s;
    }
    return null;
  }
}

/// دورة الصرف.
export class RationCycle {
  readonly name: string;
  readonly label: string;
  readonly days: number;

  private constructor(name: string, label: string, days: number) {
    this.name = name;
    this.label = label;
    this.days = days;
  }

  static readonly month31 = new RationCycle('month31', '٣١ يومًا', 31);
  static readonly month30 = new RationCycle('month30', '٣٠ يومًا', 30);
  static readonly half15 = new RationCycle('half15', '١٥ يومًا (نصف شهري)', 15);
  static readonly week7 = new RationCycle('week7', '٧ أيام (أسبوعي)', 7);
  static readonly day1 = new RationCycle('day1', 'يوم واحد (يومي)', 1);

  static readonly values: readonly RationCycle[] = [
    RationCycle.month31,
    RationCycle.month30,
    RationCycle.half15,
    RationCycle.week7,
    RationCycle.day1,
  ];

  static byName(v: unknown, fallback: RationCycle = RationCycle.month30): RationCycle {
    for (const c of RationCycle.values) {
      if (c.name === v) return c;
    }
    return fallback;
  }
}

export const rationCycleLabel = (cycle: RationCycle): string => cycle.label;

/// المعدلات: الجدول المدمج يذكر لبعض أصنافه معدلًا ثانيًا («أو …»).
export class RationVariant {
  readonly name: string;
  readonly label: string;

  private constructor(name: string, label: string) {
    this.name = name;
    this.label = label;
  }

  static readonly primary = new RationVariant('primary', 'المعدلات الأساسية');
  static readonly alternate = new RationVariant('alternate', 'المعدلات البديلة («أو» في الجدول)');

  static readonly values: readonly RationVariant[] = [
    RationVariant.primary,
    RationVariant.alternate,
  ];
}

/// مصدر المقررات المختار في «نسب الاستحقاق» وطلبية الإعاشة: يدوي، أو أحد المعايير
/// الأربعة. «معيار 3» هو الجدول المدمج بمعدلاته الثانية («أو» في الجدول)، و«معيار
/// الاستهلاك» يُحسب من سجل المطابخ والأفران ([ConsumptionStandard]).
export class RationSource {
  readonly name: string;
  readonly label: string;
  readonly standard: RationStandard | null;
  readonly variant: RationVariant;

  private constructor(
    name: string,
    label: string,
    standard: RationStandard | null,
    variant: RationVariant,
  ) {
    this.name = name;
    this.label = label;
    this.standard = standard;
    this.variant = variant;
  }

  static readonly manual = new RationSource(
    'manual',
    'إدخال يدوي (الافتراضي)',
    null,
    RationVariant.primary,
  );
  static readonly standard1 = new RationSource(
    'standard1',
    'معيار 1',
    RationStandard.detailed32,
    RationVariant.primary,
  );
  static readonly standard2 = new RationSource(
    'standard2',
    'معيار 2',
    RationStandard.compact27,
    RationVariant.primary,
  );
  static readonly standard3 = new RationSource(
    'standard3',
    'معيار 3',
    RationStandard.compact27,
    RationVariant.alternate,
  );

  /// الدليل التمويني (`supply_guide.ts`): مقرراتٌ بأكواد أصناف الجهة ومجموعاتٌ وأطباق.
  static readonly standard4 = new RationSource(
    'standard4',
    'معيار 4 — الدليل التمويني',
    null,
    RationVariant.primary,
  );
  static readonly consumption = new RationSource(
    'consumption',
    'معيار الاستهلاك',
    null,
    RationVariant.primary,
  );

  static readonly values: readonly RationSource[] = [
    RationSource.manual,
    RationSource.standard1,
    RationSource.standard2,
    RationSource.standard3,
    RationSource.standard4,
    RationSource.consumption,
  ];

  get isTable(): boolean {
    return this.standard !== null;
  }

  static byName(v: unknown): RationSource {
    for (const s of RationSource.values) {
      if (s.name === v) return s;
    }
    return RationSource.manual;
  }
}

/// نوافذ المتوسط في معيار الاستهلاك: يوم، أسبوع، ١٠ أيام، ١٥ يومًا، شهر.
export const kConsumptionWindows: readonly (readonly [number, string])[] = [
  [1, 'يوم'],
  [7, 'أسبوع'],
  [10, '١٠ أيام'],
  [15, '١٥ يومًا'],
  [30, 'شهر'],
];

/// سياسة تقريب العبوات الكبرى (الكرتون، الكيس، الدبة…).
export class PackRounding {
  readonly name: string;
  readonly label: string;

  private constructor(name: string, label: string) {
    this.name = name;
    this.label = label;
  }

  static readonly exactFraction = new PackRounding(
    'exactFraction',
    'الكسور الدقيقة كما في الجدول',
  );
  static readonly wholeWithCarry = new PackRounding(
    'wholeWithCarry',
    'عبوات صحيحة وترحيل الكسر',
  );
  static readonly ceilWholePack = new PackRounding(
    'ceilWholePack',
    'تقريب للأعلى (عبوات مغلقة)',
  );

  static readonly values: readonly PackRounding[] = [
    PackRounding.exactFraction,
    PackRounding.wholeWithCarry,
    PackRounding.ceilWholePack,
  ];

  /// العبوات المصروفة من [exact] (ومعه [carryIn] مرحَّلٌ من دفعةٍ سابقة)، والكسر
  /// المرحَّل بعدها.
  apply(
    exact: number,
    { carryIn = 0 }: { readonly carryIn?: number } = {},
  ): { readonly packs: number; readonly carry: number } {
    if (this === PackRounding.exactFraction) {
      return { packs: _r6(exact), carry: 0 };
    }
    if (this === PackRounding.wholeWithCarry) {
      const s = PackCarry.split(exact, { carryIn });
      return { packs: s.whole, carry: s.carry };
    }
    const c = Math.ceil(exact - 1e-9);
    return { packs: c < 0 ? 0 : c === 0 ? 0 : c, carry: 0 };
  }

  static byName(v: unknown): PackRounding {
    for (const p of PackRounding.values) {
      if (p.name === v) return p;
    }
    return PackRounding.exactFraction;
  }
}

/// عبوة كبرى: وصفها وسعتها بوحدة سطر الجدول.
export class OfficialPack {
  readonly label: string;
  readonly size: number;

  constructor(label: string, size: number) {
    this.label = label;
    this.size = size;
  }
}

/// سطرٌ من جدول الاستحقاق الرسمي.
export class OfficialRationItemSpec {
  /// مفتاح السطر في جدوله (`rice`، `legumes`…).
  readonly itemCode: string;
  readonly itemName: string;

  /// المكوّنات القياسية التي يُربط بها السطر — أول مربوطٍ منها يأخذ الاستحقاق
  /// («فول / بقوليات» = فول أو فاصوليا أو عدس).
  readonly keys: readonly string[];

  /// مكوّناتٌ أخرى تُحسب على السطر في فحص سقف الخطة وحده («خضار منوع» = الكوسة
  /// والبامية والجزر…) — لا يُربط بها استحقاق.
  readonly capKeys: readonly string[];

  /// وحدة السطر في الجدول (كجم، لتر، حبة، عبوة ٣٣٠ مل…).
  readonly unitName: string;

  /// كم وحدةَ معيارٍ (جم، مل، حبة، لتر — [StdMeasure] لمكوّنه) في وحدة السطر.
  readonly stdPerUnit: number;

  /// حصة المرة الواحدة بوحدة معيار المكوّن (جم، مل، حبة، لتر — الماء ٩ عبوات
  /// ٣٣٠ مل = ٢٫٩٧ لتر)، ومرات الصرف في الأسبوع — في الجدول التفصيلي.
  readonly singleServeGramsOrCount: number;
  readonly weeklyFrequency: number;

  /// استحقاق الفرد لثلاثين يومًا ولواحدٍ وثلاثين بوحدة السطر، كما في الجدول.
  readonly monthly30: number;
  readonly monthly31: number | null;

  /// المعدل الثاني («أو …») في الجدول المدمج.
  readonly altMonthly30: number | null;

  /// عدد الصرف — الليمون ×٢ في الجدول التفصيلي.
  readonly issueMultiplier: number;

  /// العبوات الكبرى الممكنة، أولها الافتراضية.
  readonly packs: readonly OfficialPack[];

  /// اختياريٌّ في الجدول (حلبة، شطة).
  readonly optional: boolean;

  /// بديلٌ عن سطرٍ آخر («مكرونة» عن «شعيرية»): يُستعمل حين لا يُربط ذاك.
  readonly alternativeTo: string | null;

  /// بديلٌ جزئيٌّ لسطرٍ آخر في الاستلام (بزالياء عن الفول): لا استحقاق له بذاته،
  /// ويُكتب بديلًا في مقرر ذلك السطر.
  readonly substituteFor: string | null;

  constructor({
    itemCode,
    itemName,
    keys,
    unitName,
    stdPerUnit,
    singleServeGramsOrCount = 0,
    weeklyFrequency = 0,
    monthly30,
    monthly31 = null,
    altMonthly30 = null,
    issueMultiplier = 1,
    packs,
    optional = false,
    alternativeTo = null,
    substituteFor = null,
    capKeys = [],
  }: {
    readonly itemCode: string;
    readonly itemName: string;
    readonly keys: readonly string[];
    readonly unitName: string;
    readonly stdPerUnit: number;
    readonly singleServeGramsOrCount?: number;
    readonly weeklyFrequency?: number;
    readonly monthly30: number;
    readonly monthly31?: number | null;
    readonly altMonthly30?: number | null;
    readonly issueMultiplier?: number;
    readonly packs: readonly OfficialPack[];
    readonly optional?: boolean;
    readonly alternativeTo?: string | null;
    readonly substituteFor?: string | null;
    readonly capKeys?: readonly string[];
  }) {
    this.itemCode = itemCode;
    this.itemName = itemName;
    this.keys = keys;
    this.unitName = unitName;
    this.stdPerUnit = stdPerUnit;
    this.singleServeGramsOrCount = singleServeGramsOrCount;
    this.weeklyFrequency = weeklyFrequency;
    this.monthly30 = monthly30;
    this.monthly31 = monthly31;
    this.altMonthly30 = altMonthly30;
    this.issueMultiplier = issueMultiplier;
    this.packs = packs;
    this.optional = optional;
    this.alternativeTo = alternativeTo;
    this.substituteFor = substituteFor;
    this.capKeys = capKeys;
  }

  get allKeys(): string[] {
    return [...this.keys, ...this.capKeys];
  }

  get ingredientKey(): string {
    return this.keys[0];
  }

  get packSize(): number {
    return this.packs[0].size;
  }

  get packLabel(): string {
    return this.packs[0].label;
  }

  /// أساسيٌّ حرج كما في مكوّنه القياسي.
  get isCritical(): boolean {
    return StandardRations.of(this.ingredientKey)?.critical ?? false;
  }

  get hasQuantity(): boolean {
    return this.monthly30 > 0 || (this.monthly31 ?? 0) > 0;
  }

  /// استحقاق الفرد لشهر الجدول ([RationStandard.baseDays]).
  get monthlyPerPersonQty(): number {
    return this.monthly31 ?? this.monthly30;
  }

  monthlyFor(v: RationVariant): number {
    return v === RationVariant.alternate && this.altMonthly30 !== null
      ? this.altMonthly30
      : this.monthlyPerPersonQty;
  }

  /// استحقاق الفرد لـ[days] يومًا بوحدة السطر، قبل عدد الصرف.
  ///
  /// ٣٠ و٣١ يومًا من عمودَي الجدول، و١٥ يومًا نصفُ شهر الجدول، وغيرها (أسبوع،
  /// يوم، مدة خطةٍ قائمة) من المعدل اليومي لعمود الأساس.
  perPersonForDays(
    days: number,
    { variant = RationVariant.primary }: { readonly variant?: RationVariant } = {},
  ): number {
    if (days <= 0) return 0;
    const m30 =
      variant === RationVariant.alternate && this.altMonthly30 !== null
        ? this.altMonthly30
        : this.monthly30;
    const m31 =
      variant === RationVariant.alternate && this.altMonthly30 !== null ? null : this.monthly31;
    if (days === 31 && m31 !== null) return m31;
    if (days === 30) return m30;
    // نصف الشهر نصفُ شهر الجدول (كشف الاستلام النصف شهري).
    if (days === 15) return (m31 ?? m30) / 2;
    const daily = m31 !== null ? m31 / 31 : m30 / 30;
    return daily * days;
  }

  /// نسبة [days] يومًا إلى شهر الجدول — `periodRatio` في [OfficialRationCalculator].
  periodRatioFor(
    days: number,
    { variant = RationVariant.primary }: { readonly variant?: RationVariant } = {},
  ): number {
    const base = this.monthlyFor(variant);
    return base <= 0 ? 0 : this.perPersonForDays(days, { variant }) / base;
  }
}

/// نتيجة سطر التفريدة.
export class OfficialRationLineResult {
  readonly itemCode: string;
  readonly itemName: string;
  readonly headcount: number;

  /// استحقاق الفرد للفترة بوحدة السطر، بعد عدد الصرف.
  readonly perPersonQty: number;
  readonly issueMultiplier: number;
  readonly packSize: number;
  readonly packLabel: string;

  /// إجمالي القوة بوحدة السطر (كجم، لتر، حبة).
  readonly totalUnitQty: number;

  /// إجمالي العبوات الكبرى بكسرها.
  readonly totalPacksExact: number;
  readonly wholePacksFloor: number;
  readonly wholePacksCeil: number;
  readonly carryFraction: number;

  constructor({
    itemCode,
    itemName,
    headcount,
    perPersonQty,
    issueMultiplier,
    packSize,
    packLabel,
    totalUnitQty,
    totalPacksExact,
    wholePacksFloor,
    wholePacksCeil,
    carryFraction,
  }: {
    readonly itemCode: string;
    readonly itemName: string;
    readonly headcount: number;
    readonly perPersonQty: number;
    readonly issueMultiplier: number;
    readonly packSize: number;
    readonly packLabel: string;
    readonly totalUnitQty: number;
    readonly totalPacksExact: number;
    readonly wholePacksFloor: number;
    readonly wholePacksCeil: number;
    readonly carryFraction: number;
  }) {
    this.itemCode = itemCode;
    this.itemName = itemName;
    this.headcount = headcount;
    this.perPersonQty = perPersonQty;
    this.issueMultiplier = issueMultiplier;
    this.packSize = packSize;
    this.packLabel = packLabel;
    this.totalUnitQty = totalUnitQty;
    this.totalPacksExact = totalPacksExact;
    this.wholePacksFloor = wholePacksFloor;
    this.wholePacksCeil = wholePacksCeil;
    this.carryFraction = carryFraction;
  }
}

/// المعادلة المعتمدة في جداول الإعاشة:
/// ١. استحقاق الفرد للفترة = استحقاق شهر الجدول × نسبة الفترة × عدد الصرف.
/// ٢. إجمالي القوة بوحدة السطر = استحقاق الفرد للفترة × القوة.
/// ٣. العبوات الكبرى = الإجمالي ÷ سعة العبوة.
export class OfficialRationCalculator {
  private constructor() {}

  static computeLine({
    spec,
    headcount,
    periodRatio,
    pack = null,
    variant = RationVariant.primary,
  }: {
    readonly spec: OfficialRationItemSpec;
    readonly headcount: number;
    readonly periodRatio: number;
    readonly pack?: OfficialPack | null;
    readonly variant?: RationVariant;
  }): OfficialRationLineResult {
    const p = pack ?? spec.packs[0];
    const perPersonPeriodQty = spec.monthlyFor(variant) * periodRatio * spec.issueMultiplier;
    const totalUnitQty = perPersonPeriodQty * (headcount < 0 ? 0 : headcount);
    const totalPacksExact = p.size > 0 ? totalUnitQty / p.size : totalUnitQty;
    const exact = OfficialRationCalculator._round6(totalPacksExact);
    const floor = Math.floor(exact + 1e-9);
    const ceilRaw = Math.ceil(exact - 1e-9);
    const ceil = ceilRaw === 0 ? 0 : ceilRaw;
    return new OfficialRationLineResult({
      itemCode: spec.itemCode,
      itemName: spec.itemName,
      headcount,
      perPersonQty: OfficialRationCalculator._round3(perPersonPeriodQty),
      issueMultiplier: spec.issueMultiplier,
      packSize: p.size,
      packLabel: p.label,
      totalUnitQty: OfficialRationCalculator._round2(totalUnitQty),
      totalPacksExact: exact,
      wholePacksFloor: floor,
      wholePacksCeil: ceil,
      carryFraction: OfficialRationCalculator._round4(exact - floor),
    });
  }

  /// سطرٌ لدورةٍ بالأيام (٣١، ٣٠، ١٥، ٧، ١).
  static computeFor({
    spec,
    headcount,
    days,
    pack = null,
    variant = RationVariant.primary,
  }: {
    readonly spec: OfficialRationItemSpec;
    readonly headcount: number;
    readonly days: number;
    readonly pack?: OfficialPack | null;
    readonly variant?: RationVariant;
  }): OfficialRationLineResult {
    return OfficialRationCalculator.computeLine({
      spec,
      headcount,
      periodRatio: spec.periodRatioFor(days, { variant }),
      pack,
      variant,
    });
  }

  /// كشف التفريدة كاملًا لقوةٍ ودورة، بعبوات [config]. البديل الجزئي بلا كمية لا يُدرج.
  static sheet({
    standard,
    headcount,
    days,
    config = new RationPlanConfig(),
  }: {
    readonly standard: RationStandard;
    readonly headcount: number;
    readonly days: number;
    readonly config?: RationPlanConfig;
  }): OfficialRationLineResult[] {
    const out: OfficialRationLineResult[] = [];
    for (const s of standard.specs) {
      if (!s.hasQuantity) continue;
      out.push(
        OfficialRationCalculator.computeFor({
          spec: s,
          headcount,
          days,
          pack: config.packOf(standard, s),
          variant: config.variantFor(standard),
        }),
      );
    }
    return out;
  }

  private static _round2(v: number): number {
    return dartRound(v * 100) / 100;
  }

  private static _round3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }

  private static _round4(v: number): number {
    return dartRound(v * 10000) / 10000;
  }

  private static _round6(v: number): number {
    return dartRound(v * 1000000) / 1000000;
  }
}

/// إعدادات المعيار — إعدادٌ مزامَن (`rationPlanConfig`).
///
/// [standard] فارغٌ ⇒ **يدوي**: المقررات كما أدخلتها الجهة (الافتراضي)، والمعيار
/// يبقى متاحًا للحاسبة والطلبية.
export class RationPlanConfig {
  readonly standard: RationStandard | null;

  /// المصدر معيار الاستهلاك (من سجل المطابخ والأفران) لا جدولٌ رسمي.
  readonly consumption: boolean;

  /// نافذة متوسط الاستهلاك بالأيام الأخيرة (١ / ٧ / ١٠ / ١٥ / ٣٠).
  readonly consumptionDays: number;

  /// المصدر «معيار 4 — الدليل التمويني».
  readonly guide: boolean;
  readonly cycle: RationCycle;
  readonly variant: RationVariant;
  readonly rounding: PackRounding;

  /// اختيار العبوة لكل سطرٍ له أكثر من عبوة: `المعيار.الرمز` ⇦ ترتيبها
  /// (دبة الزيت ١٧ كجم أو ٢٠ لتر، كيس الدقيق ٤٥ أو ٥٠، كرتون الماء…).
  readonly packChoice: Readonly<Record<string, number>>;

  constructor({
    standard = null,
    cycle = RationCycle.month30,
    variant = RationVariant.primary,
    rounding = PackRounding.exactFraction,
    packChoice = {},
    consumption = false,
    consumptionDays = 30,
    guide = false,
  }: {
    readonly standard?: RationStandard | null;
    readonly cycle?: RationCycle;
    readonly variant?: RationVariant;
    readonly rounding?: PackRounding;
    readonly packChoice?: Readonly<Record<string, number>>;
    readonly consumption?: boolean;
    readonly consumptionDays?: number;
    readonly guide?: boolean;
  } = {}) {
    this.standard = standard;
    this.cycle = cycle;
    this.variant = variant;
    this.rounding = rounding;
    this.packChoice = packChoice;
    this.consumption = consumption;
    this.consumptionDays = consumptionDays;
    this.guide = guide;
  }

  get isManual(): boolean {
    return this.standard === null && !this.consumption && !this.guide;
  }

  get cycleLabel(): string {
    return rationCycleLabel(this.cycle);
  }

  /// المصدر المختار.
  get source(): RationSource {
    if (this.consumption) return RationSource.consumption;
    if (this.guide) return RationSource.standard4;
    const s = this.standard;
    if (s === null) return RationSource.manual;
    if (s === RationStandard.detailed32) return RationSource.standard1;
    return this.variant === RationVariant.alternate
      ? RationSource.standard3
      : RationSource.standard2;
  }

  static packKey(s: RationStandard, spec: OfficialRationItemSpec): string {
    return `${s.name}.${spec.itemCode}`;
  }

  packOf(s: RationStandard, spec: OfficialRationItemSpec): OfficialPack {
    const k = RationPlanConfig.packKey(s, spec);
    const i = Object.prototype.hasOwnProperty.call(this.packChoice, k)
      ? this.packChoice[k]
      : 0;
    return i >= 0 && i < spec.packs.length ? spec.packs[i] : spec.packs[0];
  }

  /// المعدلات البديلة للجدول المدمج وحده.
  variantFor(s: RationStandard): RationVariant {
    return s === RationStandard.compact27 ? this.variant : RationVariant.primary;
  }

  copyWith({
    standard,
    manual = false,
    source,
    cycle,
    variant,
    rounding,
    packChoice,
    consumptionDays,
  }: {
    readonly standard?: RationStandard | null;
    readonly manual?: boolean;
    readonly source?: RationSource | null;
    readonly cycle?: RationCycle;
    readonly variant?: RationVariant;
    readonly rounding?: PackRounding;
    readonly packChoice?: Readonly<Record<string, number>>;
    readonly consumptionDays?: number;
  } = {}): RationPlanConfig {
    return new RationPlanConfig({
      standard:
        source != null
          ? source.standard
          : manual
            ? null
            : (standard ?? this.standard),
      cycle: cycle ?? this.cycle,
      variant:
        source != null && source.isTable
          ? source.variant
          : (variant ?? this.variant),
      rounding: rounding ?? this.rounding,
      packChoice: packChoice ?? this.packChoice,
      consumption:
        source != null
          ? source === RationSource.consumption
          : manual
            ? false
            : this.consumption,
      consumptionDays: consumptionDays ?? this.consumptionDays,
      guide:
        source != null
          ? source === RationSource.standard4
          : manual
            ? false
            : this.guide,
    });
  }

  toMap(): Record<string, unknown> {
    return {
      standard: this.standard?.name ?? '',
      cycle: this.cycle.name,
      variant: this.variant.name,
      rounding: this.rounding.name,
      packs: this.packChoice,
      consumption: this.consumption,
      consumptionDays: this.consumptionDays,
      guide: this.guide,
    };
  }

  /// قيمةٌ مجهولة تعود إلى الافتراضي، واختيار عبوةٍ خارج عبوات السطر يُسقط.
  static fromMap(m: unknown): RationPlanConfig {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) {
      return new RationPlanConfig();
    }
    const obj = m as Record<string, unknown>;
    const packs: Record<string, number> = {};
    const p = obj['packs'];
    if (p !== null && typeof p === 'object' && !Array.isArray(p)) {
      for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
        const parts = `${k}`.split('.');
        const s = parts.length === 2 ? RationStandard.byName(parts[0]) : null;
        const spec = s?.specOf(parts[parts.length - 1]) ?? null;
        const i = tryParseInt(v);
        if (spec === null || i === null || i < 0 || i >= spec.packs.length) continue;
        packs[`${k}`] = i;
      }
    }
    const rawDays = obj['consumptionDays'];
    const consumptionDays = kConsumptionWindows.some((w) => w[0] === rawDays)
      ? (rawDays as number)
      : 30;
    return new RationPlanConfig({
      standard: RationStandard.byName(obj['standard']),
      cycle: RationCycle.byName(obj['cycle']),
      variant:
        obj['variant'] === RationVariant.alternate.name
          ? RationVariant.alternate
          : RationVariant.primary,
      rounding: PackRounding.byName(obj['rounding']),
      packChoice: packs,
      consumption: obj['consumption'] === true,
      consumptionDays,
      guide: obj['guide'] === true,
    });
  }
}

/// نتيجة دمج المعيار على أصناف الجهة.
export class OfficialMergeResult {
  /// المقرر المقترح لكل صنفٍ مربوط — بأساس ثلاثين يومًا وبوحدة أساس الصنف.
  readonly byItem: Readonly<Record<string, ScaleSuggestion>>;

  /// سطور الجدول التي لم يُربط مكوّنها بصنف.
  readonly unlinked: readonly OfficialRationItemSpec[];

  /// سطور الجدول التي دخلت كل صنف.
  readonly specsOf: Readonly<Record<string, readonly OfficialRationItemSpec[]>>;

  constructor({
    byItem,
    unlinked,
    specsOf,
  }: {
    readonly byItem: Readonly<Record<string, ScaleSuggestion>>;
    readonly unlinked: readonly OfficialRationItemSpec[];
    readonly specsOf: Readonly<Record<string, readonly OfficialRationItemSpec[]>>;
  }) {
    this.byItem = byItem;
    this.unlinked = unlinked;
    this.specsOf = specsOf;
  }
}

export class OfficialMerge {
  private constructor() {}

  /// مكوّن السطر المربوط: أول مفاتيحه له صنف.
  static linkedKey(spec: OfficialRationItemSpec, map: StandardMap): string | null {
    for (const k of spec.keys) {
      if (map.isLinked(k)) return k;
    }
    return null;
  }

  /// سطور [standard] التي تدخل الحساب بمكوّنها المربوط، وما لم يُربط.
  ///
  /// البديل (`alternativeTo`) يدخل حين لا يُربط أصله وحده، والأصل يُذكر «غير
  /// مربوط» حين لا يُربط هو ولا بديله. والبديل الجزئي بلا كمية لا يدخل.
  static active(
    standard: RationStandard,
    map: StandardMap,
  ): {
    readonly active: readonly (readonly [OfficialRationItemSpec, string])[];
    readonly unlinked: readonly OfficialRationItemSpec[];
  } {
    const out: [OfficialRationItemSpec, string][] = [];
    const unlinked: OfficialRationItemSpec[] = [];
    for (const spec of standard.specs) {
      if (!spec.hasQuantity) continue;
      const key = OfficialMerge.linkedKey(spec, map);
      const primary = spec.alternativeTo === null ? null : standard.specOf(spec.alternativeTo);
      if (primary !== null) {
        if (key !== null && OfficialMerge.linkedKey(primary, map) === null) {
          out.push([spec, key]);
        }
        continue;
      }
      if (key !== null) {
        out.push([spec, key]);
        continue;
      }
      const altLinked = standard.specs.some(
        (a) => a.alternativeTo === spec.itemCode && OfficialMerge.linkedKey(a, map) !== null,
      );
      if (!altLinked) unlinked.push(spec);
    }
    return { active: out, unlinked };
  }

  /// استحقاق الفرد بأساس ثلاثين يومًا بوحدة السطر، كما يُحفظ مقرّرًا: صرفُ
  /// [cycle] منه يعطي رقم الجدول لتلك الدورة.
  static per30(
    spec: OfficialRationItemSpec,
    cycle: RationCycle,
    { variant = RationVariant.primary }: { readonly variant?: RationVariant } = {},
  ): number {
    return (
      ((spec.perPersonForDays(cycle.days, { variant }) * 30) / cycle.days) *
      spec.issueMultiplier
    );
  }

  /// يقترح مقرر كل صنفٍ مربوط من [standard] لدورة [cycle].
  ///
  /// سطران مربوطان بصنفٍ واحد يُجمعان فيه، والبديل الجزئي يُكتب بديلًا لسطره
  /// بمعاملٍ بين وحدتي الأساس (وزنًا بوزن)، وإلا بديل المكوّن القياسي.
  static suggestions({
    standard,
    cycle,
    variant = RationVariant.primary,
    map,
  }: {
    readonly standard: RationStandard;
    readonly cycle: RationCycle;
    readonly variant?: RationVariant;
    readonly map: StandardMap;
  }): OfficialMergeResult {
    const v = standard === RationStandard.compact27 ? variant : RationVariant.primary;
    const monthly = new Map<string, number>();
    const critical = new Map<string, boolean>();
    const specsOf: Record<string, OfficialRationItemSpec[]> = {};
    const firstKey = new Map<string, string>();
    const picked = OfficialMerge.active(standard, map);
    for (const [spec, key] of picked.active) {
      const link = map.get(key)!;
      const base = (OfficialMerge.per30(spec, cycle, { variant: v }) * spec.stdPerUnit) / link.perBase;
      monthly.set(link.itemId, (monthly.get(link.itemId) ?? 0) + base);
      critical.set(link.itemId, (critical.get(link.itemId) ?? false) || spec.isCritical);
      if (!Object.prototype.hasOwnProperty.call(specsOf, link.itemId)) {
        specsOf[link.itemId] = [];
      }
      specsOf[link.itemId].push(spec);
      if (!firstKey.has(link.itemId)) firstKey.set(link.itemId, key);
    }

    const out: Record<string, ScaleSuggestion> = {};
    for (const [itemId, val] of monthly.entries()) {
      const fKey = firstKey.get(itemId)!;
      const link = map.get(fKey)!;
      let subId = '';
      let ratio = 0.0;
      // ١) البديل الجزئي الرسمي لسطور هذا الصنف.
      for (const spec of standard.specs) {
        if (spec.substituteFor === null) continue;
        const target = standard.specOf(spec.substituteFor);
        if (target === null || !(specsOf[itemId]?.includes(target) ?? false)) continue;
        const k = OfficialMerge.linkedKey(spec, map);
        const sub = k === null ? undefined : map.get(k);
        if (sub === undefined || sub.itemId === itemId) continue;
        subId = sub.itemId;
        ratio = link.perBase / sub.perBase;
        break;
      }
      // ٢) وإلا بديل المكوّن القياسي.
      if (subId.length === 0) {
        const ing = StandardRations.of(fKey);
        const subLink =
          ing?.substituteKey == null ? undefined : map.get(ing.substituteKey);
        if (
          ing !== null &&
          subLink !== undefined &&
          subLink.itemId !== itemId &&
          subLink.perBase > 0
        ) {
          subId = subLink.itemId;
          ratio = (link.perBase * ing.substituteRatio) / subLink.perBase;
        }
      }
      out[itemId] = new ScaleSuggestion({
        monthlyBase: OfficialMerge._r3(val),
        isCritical: critical.get(itemId) ?? false,
        substituteItemId: subId,
        substituteRatio: dartRound(ratio * 10000) / 10000,
      });
    }
    return new OfficialMergeResult({ byItem: out, unlinked: picked.unlinked, specsOf });
  }

  private static _r3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

/// تجاوزُ خطةٍ لسقف المعيار في سطرٍ واحد.
export class CapExcess {
  readonly spec: OfficialRationItemSpec;

  /// ما في الخطة وسقف المعيار للفرد على أيامها، بوحدة المعيار (جم، مل، حبة، لتر).
  readonly planned: number;
  readonly cap: number;

  constructor({
    spec,
    planned,
    cap,
  }: {
    readonly spec: OfficialRationItemSpec;
    readonly planned: number;
    readonly cap: number;
  }) {
    this.spec = spec;
    this.planned = planned;
    this.cap = cap;
  }

  get pctOver(): number {
    return this.cap <= 0 ? 100 : ((this.planned - this.cap) / this.cap) * 100;
  }
}

/// مطابقة خطة الوجبات لسقف المعيار: ما يتجاوز استحقاق الفرد على أيام الخطة.
export class OfficialCapCheck {
  private constructor() {}

  /// هامشٌ لفروق التقريب (حصة الأسبوع ١٣٧٥ جم والسقف من عمود الواحد والثلاثين ١٣٧٤٫٩).
  static readonly tolerancePct = 0.5;

  /// سقف المعيار للفرد على [days] يومًا لكل سطر — يُمرَّر إلى توليد الخطط
  /// ([StandardMealPlan.forSpan]) فلا تتجاوزه خطةٌ شهرية.
  static capsFor(
    days: number,
    { standard = RationStandard.detailed32 }: { readonly standard?: RationStandard } = {},
  ): StdCap[] {
    const out: StdCap[] = [];
    for (const s of standard.specs) {
      if (s.hasQuantity) {
        out.push(
          new StdCap(s.allKeys, s.perPersonForDays(days) * s.issueMultiplier * s.stdPerUnit),
        );
      }
    }
    return out;
  }

  static check(
    days: readonly StdPlanDay[],
    {
      standard = RationStandard.detailed32,
      variant = RationVariant.primary,
    }: {
      readonly standard?: RationStandard;
      readonly variant?: RationVariant;
    } = {},
  ): CapExcess[] {
    if (days.length === 0) return [];
    const totals = StandardMealPlan.perPersonTotals(days);
    const v = standard === RationStandard.compact27 ? variant : RationVariant.primary;
    const out: CapExcess[] = [];
    for (const spec of standard.specs) {
      if (!spec.hasQuantity) continue;
      const planned = spec.allKeys.reduce((s, k) => s + (totals[k] ?? 0), 0);
      if (planned <= 0) continue;
      const cap =
        spec.perPersonForDays(days.length, { variant: v }) *
        spec.issueMultiplier *
        spec.stdPerUnit;
      if (planned > cap * (1 + OfficialCapCheck.tolerancePct / 100) + 1e-9) {
        out.push(
          new CapExcess({
            spec,
            planned: OfficialCapCheck._r3(planned),
            cap: OfficialCapCheck._r3(cap),
          }),
        );
      }
    }
    return out;
  }

  /// مكوّنات الخطة التي لا سطر لها في [standard] (شعيرية في الجدول التفصيلي مثلًا).
  static outside(
    days: readonly StdPlanDay[],
    { standard = RationStandard.detailed32 }: { readonly standard?: RationStandard } = {},
  ): StdIngredient[] {
    const covered = new Set<string>();
    for (const s of standard.specs) {
      for (const k of s.allKeys) covered.add(k);
    }
    const used = new Set<string>(Object.keys(StandardMealPlan.perPersonTotals(days)));
    return StandardRations.ingredients.filter((i) => used.has(i.key) && !covered.has(i.key));
  }

  private static _r3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

/// وحدةٌ من وحدات الصنف كما يحتاجها مخطّط الطلبية.
export interface OfficialUnit {
  readonly name: string;
  readonly factor: number;
  readonly isBase: boolean;
}

export type OfficialOrderUnitInfo = OfficialUnit;

/// سطر طلبيةٍ محسوبٌ من المعيار.
export class OfficialOrderLine {
  readonly itemId: string;
  readonly specs: readonly OfficialRationItemSpec[];

  /// الكمية المطلوبة بوحدة [unitName].
  readonly qty: number;
  readonly unitName: string;

  /// الإجمالي بوحدة أساس الصنف.
  readonly baseQty: number;

  /// العبوات بكسرها، والكسر المرحَّل بسياسة التقريب.
  readonly exactPacks: number;
  readonly carry: number;
  readonly packLabel: string;

  /// للصنف وحدةٌ بسعة العبوة فطُلب بها؛ وإلا بوحدة الأساس.
  readonly inPacks: boolean;

  constructor({
    itemId,
    specs = [],
    qty,
    unitName,
    baseQty,
    exactPacks,
    carry,
    packLabel,
    inPacks,
  }: {
    readonly itemId: string;
    readonly specs?: readonly OfficialRationItemSpec[];
    readonly qty: number;
    readonly unitName: string;
    readonly baseQty: number;
    readonly exactPacks: number;
    readonly carry: number;
    readonly packLabel: string;
    readonly inPacks: boolean;
  }) {
    this.itemId = itemId;
    this.specs = specs;
    this.qty = qty;
    this.unitName = unitName;
    this.baseQty = baseQty;
    this.exactPacks = exactPacks;
    this.carry = carry;
    this.packLabel = packLabel;
    this.inPacks = inPacks;
  }
}

export class OfficialOrderPlan {
  readonly lines: readonly OfficialOrderLine[];

  /// مجموعات استحقاقٍ لم يغطّها رصيد المورِّد (نصٌّ لكلٍّ منها).
  readonly shortages: readonly string[];
  readonly unlinked: readonly OfficialRationItemSpec[];

  constructor({
    lines,
    unlinked = [],
    shortages = [],
  }: {
    readonly lines: readonly OfficialOrderLine[];
    readonly unlinked?: readonly OfficialRationItemSpec[];
    readonly shortages?: readonly string[];
  }) {
    this.lines = lines;
    this.unlinked = unlinked;
    this.shortages = shortages;
  }
}

/// يحسب سطور طلبية الإعاشة من المعيار لقوةٍ ودورة.
export class OfficialOrderPlanner {
  private constructor() {}

  static plan({
    standard,
    config,
    headcount,
    days,
    map,
    unitsOf,
  }: {
    readonly standard: RationStandard;
    readonly config: RationPlanConfig;
    readonly headcount: number;
    readonly days: number;
    readonly map: StandardMap;
    readonly unitsOf: (itemId: string) => readonly OfficialUnit[];
  }): OfficialOrderPlan {
    const v = config.variantFor(standard);
    const base = new Map<string, number>();
    const packBase = new Map<string, number>();
    const packLabel = new Map<string, string>();
    const specsOf = new Map<string, OfficialRationItemSpec[]>();
    const picked = OfficialMerge.active(standard, map);
    for (const [spec, key] of picked.active) {
      const link = map.get(key)!;
      const pack = config.packOf(standard, spec);
      const r = OfficialRationCalculator.computeFor({
        spec,
        headcount,
        days,
        pack,
        variant: v,
      });
      const b = (r.totalUnitQty * spec.stdPerUnit) / link.perBase;
      base.set(link.itemId, (base.get(link.itemId) ?? 0) + b);
      if (!packBase.has(link.itemId)) {
        packBase.set(link.itemId, (pack.size * spec.stdPerUnit) / link.perBase);
      }
      if (!packLabel.has(link.itemId)) {
        packLabel.set(link.itemId, pack.label);
      }
      let list = specsOf.get(link.itemId);
      if (list === undefined) {
        list = [];
        specsOf.set(link.itemId, list);
      }
      list.push(spec);
    }
    const lines: OfficialOrderLine[] = [];
    const unlinked: OfficialRationItemSpec[] = [...picked.unlinked];
    for (const [itemId, val] of base.entries()) {
      const units = unitsOf(itemId);
      // صنفٌ مربوط حُذف من الكتالوج: كأنه غير مربوط.
      if (units.length === 0) {
        unlinked.push(...specsOf.get(itemId)!);
        continue;
      }
      const pb = packBase.get(itemId)!;
      let packUnit: OfficialUnit | null = null;
      for (const u of units) {
        if (pb > 0 && Math.abs(u.factor - pb) <= pb * 0.01) {
          packUnit = u;
          break;
        }
      }
      const baseUnit = units.find((u) => u.isBase) ?? units[0] ?? null;
      const exact = pb > 0 ? val / pb : val;
      if (packUnit !== null) {
        const r = config.rounding.apply(exact);
        lines.push(
          new OfficialOrderLine({
            itemId,
            specs: specsOf.get(itemId)!,
            qty: OfficialOrderPlanner._r3(r.packs),
            unitName: packUnit.name,
            baseQty: OfficialOrderPlanner._r3(val),
            exactPacks: OfficialOrderPlanner._r6(exact),
            carry: OfficialOrderPlanner._r4(r.carry),
            packLabel: packLabel.get(itemId)!,
            inPacks: true,
          }),
        );
      } else {
        const denom = (baseUnit?.factor ?? 1) <= 0 ? 1 : baseUnit!.factor;
        lines.push(
          new OfficialOrderLine({
            itemId,
            specs: specsOf.get(itemId)!,
            qty: OfficialOrderPlanner._r3(val / denom),
            unitName: baseUnit?.name ?? '',
            baseQty: OfficialOrderPlanner._r3(val),
            exactPacks: OfficialOrderPlanner._r6(exact),
            carry: 0,
            packLabel: packLabel.get(itemId)!,
            inPacks: false,
          }),
        );
      }
    }
    return new OfficialOrderPlan({ lines, unlinked });
  }

  private static _r3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }

  private static _r4(v: number): number {
    return dartRound(v * 10000) / 10000;
  }

  private static _r6(v: number): number {
    return dartRound(v * 1000000) / 1000000;
  }
}

/// الجدولان الرسميان.
export class OfficialStandards {
  private constructor() {}

  private static readonly _kg = new OfficialPack('كجم', 1);

  /// جدول الـ٣٢ صنفًا التفصيلي — حصة الوجبة × مرات الصرف في الأسبوع، وعمودا
  /// الثلاثين والواحد والثلاثين يومًا.
  static readonly detailed32: readonly OfficialRationItemSpec[] = [
    new OfficialRationItemSpec({
      itemCode: 'legumes',
      itemName: 'فول / بقوليات',
      keys: ['fava', 'beans', 'lentils'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 180,
      weeklyFrequency: 7,
      monthly30: 5.4,
      monthly31: 5.58,
      packs: [new OfficialPack('كرتون ٩٫٦ كجم (٢٤ علبة × ٤٠٠ جم)', 9.6)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'rice',
      itemName: 'أرز',
      keys: ['rice'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 166,
      weeklyFrequency: 7,
      monthly30: 4.98,
      monthly31: 5.146,
      packs: [new OfficialPack('كيس ٤٠ كجم', 40)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'sugar',
      itemName: 'سكر',
      keys: ['sugar'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 36,
      weeklyFrequency: 7,
      monthly30: 1.08,
      monthly31: 1.116,
      packs: [new OfficialPack('كيس ٥٠ كجم', 50)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'oil',
      itemName: 'زيت نباتي',
      keys: ['oil'],
      unitName: 'لتر',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 27,
      weeklyFrequency: 7,
      monthly30: 0.81,
      monthly31: 0.837,
      packs: [new OfficialPack('دبة ١٧ كجم', 17), new OfficialPack('دبة ٢٠ لتر', 20)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'paste',
      itemName: 'صلصة طماطم',
      keys: ['paste'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 10,
      weeklyFrequency: 7,
      monthly30: 0.3,
      monthly31: 0.31,
      packs: [new OfficialPack('كرتون ٩٫٦ كجم', 9.6)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'tea',
      itemName: 'شاي',
      keys: ['tea'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 20,
      weeklyFrequency: 7,
      monthly30: 0.6,
      monthly31: 0.62,
      packs: [new OfficialPack('كرتون ١٠ كجم', 10), new OfficialPack('كيس ٢٥ كجم', 25)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'spices',
      itemName: 'بهارات متنوعة',
      keys: ['spices'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 10,
      weeklyFrequency: 7,
      monthly30: 0.3,
      monthly31: 0.31,
      packs: [new OfficialPack('كرتون ١٠ كجم', 10), new OfficialPack('كيس ٢٥ كجم', 25)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'flour',
      itemName: 'دقيق أبيض/أسمر',
      keys: ['flour'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 333,
      weeklyFrequency: 7,
      monthly30: 9.992,
      monthly31: 10.323,
      packs: [new OfficialPack('كيس ٤٥ كجم', 45), new OfficialPack('كيس ٥٠ كجم', 50)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'meat',
      itemName: 'لحم أحمر (بقري/غنم)',
      keys: ['meat'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 250,
      weeklyFrequency: 3,
      monthly30: 3.0,
      monthly31: 3.321,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'chicken',
      itemName: 'دجاج مجمد',
      keys: ['chicken'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 275,
      weeklyFrequency: 5,
      monthly30: 5.775,
      monthly31: 6.089,
      packs: [new OfficialPack('كرتون ٨ كجم', 8)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'tuna',
      itemName: 'تونة',
      keys: ['tuna'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 58,
      weeklyFrequency: 3,
      monthly30: 0.696,
      monthly31: 0.77,
      packs: [new OfficialPack('كرتون ٧٫٦٨ كجم (٤٨ علبة × ١٦٠ جم)', 7.68)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'halawa',
      itemName: 'حلاوة طحينية',
      keys: ['halawa'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 45,
      weeklyFrequency: 2,
      monthly30: 0.36,
      monthly31: 0.398,
      packs: [new OfficialPack('تنك ١٥ كجم', 15)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'milk',
      itemName: 'حليب سائل/مجفف',
      keys: ['milk'],
      unitName: 'لتر',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 163,
      weeklyFrequency: 2,
      monthly30: 1.304,
      monthly31: 1.443,
      packs: [new OfficialPack('كرتون ١٢ لتر', 12)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'dates',
      itemName: 'تمر',
      keys: ['dates'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 50,
      weeklyFrequency: 7,
      monthly30: 1.5,
      monthly31: 1.55,
      packs: [new OfficialPack('كرتون ٨ كجم', 8)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'egg',
      itemName: 'بيض',
      keys: ['egg'],
      unitName: 'حبة',
      stdPerUnit: 1,
      singleServeGramsOrCount: 1,
      weeklyFrequency: 4,
      monthly30: 16,
      monthly31: 17.714,
      packs: [new OfficialPack('كرتون ٣٦٠ حبة (١٢ طبق × ٣٠)', 360)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'onion',
      itemName: 'بصل',
      keys: ['onion'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 40,
      weeklyFrequency: 7,
      monthly30: 1.2,
      monthly31: 1.24,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'garlic',
      itemName: 'ثوم',
      keys: ['garlic'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 35,
      weeklyFrequency: 1,
      monthly30: 0.14,
      monthly31: 0.155,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'potato',
      itemName: 'بطاطس',
      keys: ['potato'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 100,
      weeklyFrequency: 5,
      monthly30: 2.1,
      monthly31: 2.214,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'tomato',
      itemName: 'طماطم',
      keys: ['tomato'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 100,
      weeklyFrequency: 7,
      monthly30: 3.0,
      monthly31: 3.1,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'fruit',
      itemName: 'فاكهة طازجة',
      keys: ['fruit'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 250,
      weeklyFrequency: 3,
      monthly30: 3.0,
      monthly31: 3.321,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'yeast',
      itemName: 'خميرة فورية',
      keys: ['yeast'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 4,
      weeklyFrequency: 7,
      monthly30: 0.12,
      monthly31: 0.124,
      packs: [new OfficialPack('كرتون ٩٫٦ كجم', 9.6), new OfficialPack('كرتون ٩ كجم', 9)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'salt',
      itemName: 'ملح الطعام',
      keys: ['salt'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 10,
      weeklyFrequency: 7,
      monthly30: 0.3,
      monthly31: 0.31,
      packs: [new OfficialPack('كيس ٥٠ كجم', 50), new OfficialPack('كيس ٢٥ كجم', 25)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'pepper',
      itemName: 'فلفل أخضر بارد/حار',
      keys: ['pepper'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 15,
      weeklyFrequency: 7,
      monthly30: 0.45,
      monthly31: 0.465,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'cheeseTri',
      itemName: 'جبن مثلثات',
      keys: ['cheeseTri'],
      unitName: 'حبة',
      stdPerUnit: 1,
      singleServeGramsOrCount: 1,
      weeklyFrequency: 4,
      monthly30: 17,
      monthly31: 17.714,
      packs: [new OfficialPack('كرتون ٢٨٨ حبة (٣٦ باكت × ٨)', 288)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'water',
      itemName: 'ماء الشرب (عبوة ٣٣٠ مل)',
      keys: ['water'],
      unitName: 'عبوة',
      stdPerUnit: 0.33,
      singleServeGramsOrCount: 2.97,
      weeklyFrequency: 7,
      monthly30: 270,
      monthly31: 279,
      packs: [
        new OfficialPack('كرتون ٤٠ حبة × ٣٣٠ مل', 40),
        new OfficialPack('كرتون ١٢ قارورة × ٧٥٠ مل', (12 * 750) / 330),
      ],
    }),
    new OfficialRationItemSpec({
      itemCode: 'zucchini',
      itemName: 'كوسة',
      keys: ['zucchini'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 74,
      weeklyFrequency: 3,
      monthly30: 0.888,
      monthly31: 0.983,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'lemon',
      itemName: 'ليمون',
      keys: ['lemon'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 75,
      weeklyFrequency: 3,
      monthly30: 0.9,
      monthly31: 0.996,
      issueMultiplier: 2,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'cucumber',
      itemName: 'خيار',
      keys: ['cucumber'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 62,
      weeklyFrequency: 4,
      monthly30: 0.992,
      monthly31: 1.098,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'okra',
      itemName: 'بامية',
      keys: ['okra'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 36,
      weeklyFrequency: 3,
      monthly30: 0.432,
      monthly31: 0.478,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'eggplant',
      itemName: 'باذنجان (أسود)',
      keys: ['eggplant'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 36,
      weeklyFrequency: 3,
      monthly30: 0.432,
      monthly31: 0.478,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'carrot',
      itemName: 'جزر',
      keys: ['carrot'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      singleServeGramsOrCount: 75,
      weeklyFrequency: 5,
      monthly30: 1.575,
      monthly31: 1.66,
      packs: [OfficialStandards._kg],
    }),
    // بديلٌ جزئي للفول في الاستلام: يُخصم من مخصص البقوليات، فلا استحقاق له بذاته.
    // العلبة ٤٠٠ جم كعلبة الفول (الجدول ذكر «كرتون ٢٤ علبة» بلا وزن).
    new OfficialRationItemSpec({
      itemCode: 'peas',
      itemName: 'بزالياء / فاصوليا معلبة',
      keys: ['peas'],
      unitName: 'علبة',
      stdPerUnit: 400,
      monthly30: 0,
      packs: [new OfficialPack('كرتون ٢٤ علبة', 24)],
      substituteFor: 'legumes',
    }),
  ];

  /// جدول الـ٢٧ صنفًا المدمج — معدلات الفرد لثلاثين يومًا، ومعدلها الثاني إن وُجد.
  static readonly compact27: readonly OfficialRationItemSpec[] = [
    new OfficialRationItemSpec({
      itemCode: 'legumesCan',
      itemName: 'بقوليات معلبة (٤٥٠ جم)',
      keys: ['fava', 'beans', 'peas'],
      unitName: 'علبة',
      stdPerUnit: 450,
      monthly30: 10,
      packs: [new OfficialPack('كرتون ٢٤ علبة', 24)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'lentils',
      itemName: 'عدس جاف',
      keys: ['lentils'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.2,
      altMonthly30: 0.15,
      packs: [new OfficialPack('كيس ٢٥ كجم', 25), new OfficialPack('كيس ١٥ كجم', 15)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'rice',
      itemName: 'أرز',
      keys: ['rice'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 4.0,
      altMonthly30: 4.5,
      packs: [new OfficialPack('كيس ٤٠ كجم', 40)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'vermicelli',
      itemName: 'شعيرية',
      keys: ['vermicelli'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.08,
      packs: [new OfficialPack('كرتون ٧٫٢ كجم', 7.2)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'pasta',
      itemName: 'مكرونة (بدل الشعيرية)',
      keys: ['pasta'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.4,
      packs: [new OfficialPack('كرتون ٨ كجم', 8)],
      alternativeTo: 'vermicelli',
    }),
    new OfficialRationItemSpec({
      itemCode: 'sugar',
      itemName: 'سكر',
      keys: ['sugar'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 1.08,
      altMonthly30: 0.9,
      packs: [new OfficialPack('كيس ٥٠ كجم', 50)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'oil',
      itemName: 'زيت',
      keys: ['oil'],
      unitName: 'لتر',
      stdPerUnit: 1000,
      monthly30: 0.81,
      altMonthly30: 0.6,
      packs: [new OfficialPack('دبة ٢٠ لتر', 20)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'paste',
      itemName: 'صلصة',
      keys: ['paste'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.3,
      packs: [new OfficialPack('كرتون ٩٫٦ كجم', 9.6)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'tea',
      itemName: 'شاي',
      keys: ['tea'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.15,
      altMonthly30: 0.3,
      packs: [new OfficialPack('كيس ٢٥ كجم', 25)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'spices',
      itemName: 'بهارات',
      keys: ['spices'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.1,
      altMonthly30: 0.064,
      packs: [new OfficialPack('كيس ٢٥ كجم', 25), new OfficialPack('كيس ١٠ كجم', 10)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'fenugreek',
      itemName: 'حلبة (اختياري)',
      keys: ['fenugreek'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.021,
      optional: true,
      packs: [new OfficialPack('كيس ١٥ كجم', 15)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'flour',
      itemName: 'دقيق',
      keys: ['flour'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 9.0,
      packs: [new OfficialPack('كيس ٥٠ كجم', 50)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'halawa',
      itemName: 'حلاوة طحينية',
      keys: ['halawa'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.36,
      altMonthly30: 0.171,
      packs: [new OfficialPack('تنك ١٥ كجم', 15)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'cheese',
      itemName: 'جبن مالح',
      keys: ['cheese'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.216,
      altMonthly30: 0.2,
      packs: [new OfficialPack('تنك ١٦ كجم', 16)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'cheeseTri',
      itemName: 'جبن مثلث',
      keys: ['cheeseTri'],
      unitName: 'حبة',
      stdPerUnit: 1,
      monthly30: 8,
      packs: [new OfficialPack('كرتون ٢٨٨ حبة (٣٦ باكت × ٨)', 288)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'milk',
      itemName: 'حليب',
      keys: ['milk'],
      unitName: 'لتر',
      stdPerUnit: 1000,
      monthly30: 1.0,
      altMonthly30: 1.26,
      packs: [new OfficialPack('كرتون ١٢ لتر', 12)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'dates',
      itemName: 'تمر',
      keys: ['dates'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.75,
      altMonthly30: 0.6,
      packs: [new OfficialPack('كرتون ٨ كجم', 8)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'yeast',
      itemName: 'خميرة',
      keys: ['yeast'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.12,
      altMonthly30: 0.128,
      packs: [new OfficialPack('كرتون ٩ كجم', 9)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'salt',
      itemName: 'ملح',
      keys: ['salt'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.3,
      packs: [new OfficialPack('كيس ٢٥ كجم', 25), new OfficialPack('كيس ٥٠ كجم', 50)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'tuna',
      itemName: 'تونة',
      keys: ['tuna'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.32,
      altMonthly30: 0.257,
      packs: [
        new OfficialPack('كرتون ٣٫٨٤ كجم (٢٤ علبة × ١٦٠ جم)', 3.84),
        new OfficialPack('كرتون ٧٫٩٢ كجم', 7.92),
      ],
    }),
    new OfficialRationItemSpec({
      itemCode: 'chili',
      itemName: 'شطة (اختياري)',
      keys: ['chili'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.06,
      optional: true,
      packs: [new OfficialPack('كرتون ٢٫٨٨ كجم', 2.88)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'egg',
      itemName: 'بيض',
      keys: ['egg'],
      unitName: 'حبة',
      stdPerUnit: 1,
      monthly30: 8,
      packs: [new OfficialPack('كرتون ٣٦٠ حبة', 360)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'chicken',
      itemName: 'دجاج مجمد',
      keys: ['chicken'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 4.0,
      altMonthly30: 4.2,
      packs: [OfficialStandards._kg, new OfficialPack('كرتون ٨ كجم', 8)],
    }),
    new OfficialRationItemSpec({
      itemCode: 'meat',
      itemName: 'لحم أحمر',
      keys: ['meat'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 2.0,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'potato',
      itemName: 'بطاطس',
      keys: ['potato'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 3.0,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'onion',
      itemName: 'بصل',
      keys: ['onion'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.6,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'vegetables',
      itemName: 'خضار منوع',
      keys: ['vegetables'],
      capKeys: [
        'zucchini',
        'okra',
        'eggplant',
        'carrot',
        'cucumber',
        'tomato',
        'pepper',
        'lemon',
        'salad',
      ],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 4.0,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'fruit',
      itemName: 'فاكهة',
      keys: ['fruit'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 2.0,
      altMonthly30: 3.0,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'garlic',
      itemName: 'ثوم',
      keys: ['garlic'],
      unitName: 'كجم',
      stdPerUnit: 1000,
      monthly30: 0.07,
      packs: [OfficialStandards._kg],
    }),
    new OfficialRationItemSpec({
      itemCode: 'water',
      itemName: 'ماء (قارورة ٧٥٠ مل)',
      keys: ['water'],
      unitName: 'قارورة',
      stdPerUnit: 0.75,
      monthly30: 66,
      packs: [new OfficialPack('كرتون ١٢ قارورة', 12), new OfficialPack('كرتون ٢٠ علبة', 20)],
    }),
  ];
}
