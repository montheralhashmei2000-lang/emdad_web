import {
  StandardMap,
  StandardMealPlan,
  StandardPlanBuilder,
  StandardRations,
  StdOverrides,
} from './meal_plan';

// إعادة تصدير EntitlementFill لتوافق المستهلكين القائمين (issue_beneficiary_part.ts وtransfer_screen.tsx)
export {
  EntitlementFill,
  EntitlementFillLine,
  EntitlementFillResult,
} from './entitlement_groups';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// نسب الاستحقاق — نقل مطابق لمنطق النسخة الحالية:
/// • تُسجَّل الكمية للفرد **شهريًا** بوحدة قياس مختارة (`qtyPerPerson` + `measureUnitName`).
/// • المعدل اليومي بوحدة الأساس = (الكمية الشهرية × معامل الوحدة المختارة) ÷ 30.
/// • الاستحقاق = المعدل اليومي × عدد الأفراد × عدد الأيام.
///
/// **وفي المقرر درجة الصنف وبديله** (v28): الأساسيُّ الحرج ([isCritical]) نقصه بلا
/// بديل يوقف صرف الوجبة، والتكميلي يُصرف منه المتاح. والبديل ([substituteItemId])
/// يُحسب بمعامل ([substituteRatio]) = وحدات أساس البديل لكل وحدة أساس من الأصل،
/// فيصلح لكل وجبةٍ يرد فيها الصنف دون تكراره في كل سطر خطة.
export class Entitlement {
  readonly itemId: string;
  readonly itemName: string;

  /// الكمية الشهرية للفرد الواحد بوحدة القياس المختارة.
  readonly qtyPerPerson: number;

  /// اسم وحدة القياس المختارة (قد تكون وحدة الأساس أو وحدة أكبر).
  readonly measureUnitName: string;

  /// معامل تحويل الوحدة المختارة إلى وحدة الأساس (كيس 40 كجم ⇒ 40).
  readonly measureFactor: number;

  readonly isCritical: boolean;
  readonly substituteItemId: string;
  readonly substituteItemName: string;

  /// وحدات أساس البديل لكل وحدة أساس من الأصل (سمك ⇒ تونة: ٠٫٦). صفر ⇒ لا بديل.
  readonly substituteRatio: number;

  constructor({
    itemId,
    qtyPerPerson,
    measureUnitName = '',
    measureFactor = 1,
    itemName = '',
    isCritical = true,
    substituteItemId = '',
    substituteItemName = '',
    substituteRatio = 0,
  }: {
    readonly itemId: string;
    readonly qtyPerPerson: number;
    readonly measureUnitName?: string;
    readonly measureFactor?: number;
    readonly itemName?: string;
    readonly isCritical?: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteRatio?: number;
  }) {
    this.itemId = itemId;
    this.qtyPerPerson = qtyPerPerson;
    this.measureUnitName = measureUnitName;
    this.measureFactor = measureFactor;
    this.itemName = itemName;
    this.isCritical = isCritical;
    this.substituteItemId = substituteItemId;
    this.substituteItemName = substituteItemName;
    this.substituteRatio = substituteRatio;
  }

  get hasSubstitute(): boolean {
    return this.substituteItemId.length > 0 && this.substituteRatio > 0;
  }

  /// الكمية الشهرية للفرد محوَّلة إلى وحدة الأساس.
  get monthlyBaseQty(): number {
    return this.qtyPerPerson * (this.measureFactor <= 0 ? 1 : this.measureFactor);
  }

  /// المعدل اليومي للفرد بوحدة الأساس.
  get dailyBaseRate(): number {
    return this.monthlyBaseQty / 30.0;
  }
}

export class EntitlementResult {
  readonly itemId: string;
  readonly persons: number;
  readonly days: number;
  readonly dailyBaseRate: number;

  /// إجمالي الاستحقاق بوحدة الأساس.
  readonly totalBaseQty: number;

  constructor({
    itemId,
    persons,
    days,
    dailyBaseRate,
    totalBaseQty,
  }: {
    readonly itemId: string;
    readonly persons: number;
    readonly days: number;
    readonly dailyBaseRate: number;
    readonly totalBaseQty: number;
  }) {
    this.itemId = itemId;
    this.persons = persons;
    this.days = days;
    this.dailyBaseRate = dailyBaseRate;
    this.totalBaseQty = totalBaseQty;
  }

  get formula(): string {
    return 'المعدل اليومي للفرد × عدد الأفراد × عدد الأيام';
  }
}

export class EntitlementEngine {
  /// حساب الاستحقاق لصنف واحد.
  static compute({
    entitlement,
    persons,
    days,
  }: {
    readonly entitlement: Entitlement;
    readonly persons: number;
    readonly days: number;
  }): EntitlementResult {
    const p = Math.max(0, persons);
    const d = Math.max(1, days);
    const rate = entitlement.dailyBaseRate;
    const total = EntitlementEngine._round3(rate * p * d);
    return new EntitlementResult({
      itemId: entitlement.itemId,
      persons: p,
      days: d,
      dailyBaseRate: rate,
      totalBaseQty: total,
    });
  }

  /// تحويل الاستحقاق من وحدة الأساس إلى وحدة الإدخال المختارة (للعرض في السند).
  static toMeasureUnit(baseQty: number, measureFactor: number): number {
    const f = measureFactor <= 0 ? 1 : measureFactor;
    return EntitlementEngine._round3(baseQty / f);
  }

  /// مقارنة الرصيد المتاح بالاستحقاق المحسوب.
  static assess({
    entitlement,
    persons,
    days,
    availableBaseQty,
  }: {
    readonly entitlement: Entitlement;
    readonly persons: number;
    readonly days: number;
    readonly availableBaseQty: number;
  }): EntitlementCheck {
    const r = EntitlementEngine.compute({ entitlement, persons, days });
    return new EntitlementCheck({
      due: r.totalBaseQty,
      available: availableBaseQty,
      shortage: EntitlementEngine._round3(Math.max(0, r.totalBaseQty - availableBaseQty)),
    });
  }

  private static _round3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

export class EntitlementCheck {
  readonly due: number;
  readonly available: number;
  readonly shortage: number;

  constructor({
    due,
    available,
    shortage,
  }: {
    readonly due: number;
    readonly available: number;
    readonly shortage: number;
  }) {
    this.due = due;
    this.available = available;
    this.shortage = shortage;
  }

  get isEnough(): boolean {
    return this.shortage <= 0;
  }
}

/// المقرر القياسي — نسب الاستحقاق كما تخرج من الخطة الشهرية القياسية.
///
/// الخطة تُجيب «ماذا يُطبخ»، والمقرر «كم يستحق الفرد في الشهر». وهذا مجموع ما في
/// الخطة الشهرية المرجعية (ثلاثون يومًا من السبت، تسعون وجبة) للفرد.
///
/// **المعتمد للدمج في نسب الاستحقاق هو الجدول الرسمي** (`OfficialMerge` في
/// `official_rations.dart`، المعياران ٣٢ و٢٧ صنفًا)؛ والخطة مبنيةٌ على حصص الجدول
/// التفصيلي فلا يتعارض رقماها — هذا المقرر يبقى مرجعًا لما تطبخه الخطة.
export class StandardScale {
  private constructor() {}

  /// المقرر الشهري للفرد بوحدة المعيار (جم، مل، حبة، لتر) لكل مكوّن.
  static monthlyStd({
    overrides = StdOverrides.none,
  }: {
    readonly overrides?: StdOverrides;
  } = {}): Record<string, number> {
    return StandardMealPlan.perPersonTotals(
      StandardMealPlan.referenceMonth({ overrides }),
    );
  }

  /// المعدل اليومي للفرد بوحدة المعيار (الشهري ÷ ٣٠).
  static dailyStd({
    overrides = StdOverrides.none,
  }: {
    readonly overrides?: StdOverrides;
  } = {}): Record<string, number> {
    const m = StandardScale.monthlyStd({ overrides });
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(m)) {
      out[k] = dartRound((v / 30) * 1000) / 1000;
    }
    return out;
  }

  /// المقرر الشهري للفرد بوحدة أساس كل صنفٍ مربوط.
  static monthlyBase(
    map: StandardMap,
    { overrides = StdOverrides.none }: { readonly overrides?: StdOverrides } = {},
  ): Record<string, number> {
    return StandardPlanBuilder.monthlyScale(map, { overrides });
  }

  /// اقتراح نسب الاستحقاق من المعيار لكل صنفٍ مربوط: المقرر الشهري بوحدة أساسه،
  /// ودرجته (حرجٌ إن كان أحد مكوّناته حرجًا)، وبديله القياسي بمعاملٍ بين وحدتي
  /// الأساس: أساسُ الأصل = [StdLink.perBase] وحدة معيار، يقابلها بديلٌ =
  /// ذلك × معامل البديل، وهو بأساس البديل ÷ معامل ربطه.
  static suggestions(
    map: StandardMap,
    { overrides = StdOverrides.none }: { readonly overrides?: StdOverrides } = {},
  ): Record<string, ScaleSuggestion> {
    const monthly = StandardScale.monthlyBase(map, { overrides });
    const out: Record<string, ScaleSuggestion> = {};
    for (const ing of StandardRations.ingredients) {
      const link = map[ing.key];
      if (link === undefined || !(link.itemId in monthly)) continue;
      const prev = out[link.itemId];
      let subId = prev?.substituteItemId ?? '';
      let ratio = prev?.substituteRatio ?? 0.0;
      const subLink =
        ing.substituteKey === null ? undefined : map[ing.substituteKey];
      if (
        subId.length === 0 &&
        subLink !== undefined &&
        subLink.itemId !== link.itemId &&
        subLink.perBase > 0
      ) {
        subId = subLink.itemId;
        ratio =
          dartRound(((link.perBase * ing.substituteRatio) / subLink.perBase) * 10000) /
          10000;
      }
      out[link.itemId] = new ScaleSuggestion({
        monthlyBase: monthly[link.itemId],
        isCritical: (prev?.isCritical ?? false) || ing.critical,
        substituteItemId: subId,
        substituteRatio: ratio,
      });
    }
    return out;
  }
}

export class ScaleSuggestion {
  readonly monthlyBase: number;
  readonly isCritical: boolean;
  readonly substituteItemId: string;
  readonly substituteRatio: number;

  constructor({
    monthlyBase,
    isCritical,
    substituteItemId = '',
    substituteRatio = 0,
  }: {
    readonly monthlyBase: number;
    readonly isCritical: boolean;
    readonly substituteItemId?: string;
    readonly substituteRatio?: number;
  }) {
    this.monthlyBase = monthlyBase;
    this.isCritical = isCritical;
    this.substituteItemId = substituteItemId;
    this.substituteRatio = substituteRatio;
  }
}
