/// المعايير القياسية للإعاشة: مكوّنات الوجبات الثلاث للفرد، ودورة الطعام
/// الأسبوعية (سبعة أيام من السبت)، وخطط الدورات (يوم، أسبوع، ١٥ و٣٠ و٣١ يومًا).
///
/// **المكوّن القياسي ليس صنفًا.** «دجاج ٢٧٥ جم» معيارٌ عامّ، والصنف في الكتالوج
/// «دجاج مجمد — كرتون ٨ كجم» بوحدته ومعرّفه. فالمعيار يُكتب هنا بوحدته الطبيعية
/// (جرام، مل، حبة، لتر)، ويُربط بأصناف الجهة عبر [StandardMap] — ربطٌ يُضبط مرة
/// ويُزامَن، ومنه تُولَّد الخطط وتُقترح نسب الاستحقاق.
///
/// **الحصص من جدول الـ٣٢ صنفًا التفصيلي** (`official_rations.ts`): حصة الوجبة
/// × مرات الصرف في الأسبوع. فدورة الأسبوع (٢١ وجبة) تساوي حصة الأسبوع الرسمية في
/// كل سطر، لا تزيد عليها — ويحرس ذلك `official_rations_test`. دجاجٌ خمسة أيام
/// (السبت والإثنين والثلاثاء والأربعاء والجمعة) ولحمٌ في غداء الأحد والخميس وعشاء
/// الجمعة، وتونةٌ في عشاء السبت والإثنين والأربعاء.
///
/// **تركيب الوجبة طبقتان:** أساسٌ يومي ثابت للوجبة (الدقيق والخميرة والشاي والسكر
/// مناصفةً بين الإفطار والعشاء، والأرز ومواد الإيدام للغداء، والماء تسع عبوات
/// ٣٣٠ مل ثلاثًا لكل وجبة)، وطبقُ اليوم من «دورة الطعام الأسبوعية». الطبق يغلب
/// الأساس في المكوّن نفسه.
///
/// **خطط الدورات تتبع يوم الأسبوع:** الشهرية دورة الأسبوع متصلةً حتى ٣٠ أو ٣١
/// يومًا، فكل يومٍ طبقُ يومه من الأسبوع. والإجماليات تُستخرج من الجدول المولَّد
/// نفسه ([StandardMealPlan.perPersonTotals])، فلا يختلف رقمٌ مكتوب عن جدولٍ يُطبخ.

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function tryParseDouble(v: unknown): number | null {
  if (typeof v === 'number') return v;
  const s = `${v ?? ''}`.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isNaN(n) ? null : n;
}

/// وحدة المعيار.
export class StdMeasure {
  readonly name: string;
  readonly label: string;

  private constructor(name: string, label: string) {
    this.name = name;
    this.label = label;
  }

  static readonly gram = new StdMeasure('gram', 'جم');
  static readonly ml = new StdMeasure('ml', 'مل');
  static readonly piece = new StdMeasure('piece', 'حبة');
  static readonly liter = new StdMeasure('liter', 'لتر');

  static readonly values: readonly StdMeasure[] = [
    StdMeasure.gram,
    StdMeasure.ml,
    StdMeasure.piece,
    StdMeasure.liter,
  ];
}

/// مكوّن قياسي.
export class StdIngredient {
  readonly key: string;
  readonly name: string;
  readonly measure: StdMeasure;

  /// أساسيٌّ حرج: نقصه بلا بديل يوقف صرف الوجبة.
  readonly critical: boolean;

  /// البديل القياسي ومعامله: كمية البديل لكل وحدة من الأصل (سمك ٢٥٠ ⇒ تونة ١٥٠
  /// ⇒ ٠٫٦).
  readonly substituteKey: string | null;
  readonly substituteRatio: number;

  /// أسماءٌ يُطابَق بها الصنف في الكتالوج عند الربط التلقائي.
  readonly aliases: readonly string[];

  constructor({
    key,
    name,
    measure,
    critical,
    substituteKey = null,
    substituteRatio = 1,
    aliases = [],
  }: {
    readonly key: string;
    readonly name: string;
    readonly measure: StdMeasure;
    readonly critical: boolean;
    readonly substituteKey?: string | null;
    readonly substituteRatio?: number;
    readonly aliases?: readonly string[];
  }) {
    this.key = key;
    this.name = name;
    this.measure = measure;
    this.critical = critical;
    this.substituteKey = substituteKey;
    this.substituteRatio = substituteRatio;
    this.aliases = aliases;
  }
}

export type StandardIngredient = StdIngredient;

/// سطر وجبة قياسي: مكوّن وكميته للفرد بوحدة المعيار.
export class StdMealLine {
  readonly key: string;
  readonly qty: number;

  constructor(key: string, qty: number) {
    this.key = key;
    this.qty = qty;
  }
}

/// يوم في الخطة المولَّدة.
export class StdPlanDay {
  readonly date: string;

  /// وصف اليوم في الدورة («السبت»، «اليوم ٢٩ — غداء دجاج»).
  readonly label: string;

  /// الوجبة (`BREAKFAST|LUNCH|DINNER`) ⇦ سطورها.
  readonly meals: Readonly<Record<string, readonly StdMealLine[]>>;

  constructor({
    date,
    label,
    meals,
  }: {
    readonly date: string;
    readonly label: string;
    readonly meals: Readonly<Record<string, readonly StdMealLine[]>>;
  }) {
    this.date = date;
    this.label = label;
    this.meals = meals;
  }
}

/// مدة الخطة القياسية — دورات الصرف نفسها في معيار الاستحقاق.
export class StdPlanKind {
  readonly name: string;
  readonly label: string;
  readonly days: number;

  private constructor(name: string, label: string, days: number) {
    this.name = name;
    this.label = label;
    this.days = days;
  }

  static readonly daily = new StdPlanKind('daily', 'يومية (يوم واحد)', 1);
  static readonly weekly = new StdPlanKind('weekly', 'أسبوعية (دورة ٧ أيام)', 7);
  static readonly halfMonth = new StdPlanKind('halfMonth', 'نصف شهرية (١٥ يومًا)', 15);
  static readonly monthly = new StdPlanKind('monthly', 'شهرية (٣٠ يومًا)', 30);
  static readonly month31 = new StdPlanKind('month31', 'شهرية (٣١ يومًا)', 31);

  static readonly values: readonly StdPlanKind[] = [
    StdPlanKind.daily,
    StdPlanKind.weekly,
    StdPlanKind.halfMonth,
    StdPlanKind.monthly,
    StdPlanKind.month31,
  ];

  /// المدة التي أيامها [days] (دورة الصرف المختارة)، وإلا الشهرية.
  static ofDays(days: number): StdPlanKind {
    return StdPlanKind.values.find((k) => k.days === days) ?? StdPlanKind.monthly;
  }
}

export class StandardRations {
  private constructor() {}

  static readonly breakfast = 'BREAKFAST';
  static readonly lunch = 'LUNCH';
  static readonly dinner = 'DINNER';

  /// وجبتا رمضان (`MealType.suhoor` / `MealType.iftar`).
  static readonly suhoor = 'SUHOOR';
  static readonly iftar = 'IFTAR';

  static readonly ingredients: readonly StdIngredient[] = [
    // البقوليات — يتناوب بعضها مكان بعض، وكلها «فول / بقوليات» في الجدول.
    new StdIngredient({
      key: 'fava',
      name: 'فول',
      measure: StdMeasure.gram,
      critical: true,
      substituteKey: 'beans',
      aliases: ['فول', 'بقوليات'],
    }),
    new StdIngredient({
      key: 'lentils',
      name: 'عدس',
      measure: StdMeasure.gram,
      critical: true,
      substituteKey: 'beans',
      aliases: ['عدس'],
    }),
    new StdIngredient({
      key: 'beans',
      name: 'فاصوليا',
      measure: StdMeasure.gram,
      critical: true,
      substituteKey: 'fava',
      aliases: ['فاصوليا', 'فاصولياء'],
    }),
    new StdIngredient({
      key: 'peas',
      name: 'بزالياء / فاصوليا معلبة',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'fava',
      aliases: ['بزالياء', 'بازلاء', 'بسلة'],
    }),
    // البروتين.
    new StdIngredient({
      key: 'chicken',
      name: 'دجاج',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['دجاج', 'فراخ'],
    }),
    new StdIngredient({
      key: 'meat',
      name: 'لحم أحمر',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['لحم'],
    }),
    new StdIngredient({
      key: 'fish',
      name: 'سمك',
      measure: StdMeasure.gram,
      critical: true,
      substituteKey: 'tuna',
      substituteRatio: 0.6,
      aliases: ['سمك', 'أسماك'],
    }),
    new StdIngredient({
      key: 'tuna',
      name: 'تونة',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['تونة', 'تونه'],
    }),
    new StdIngredient({
      key: 'egg',
      name: 'بيض',
      measure: StdMeasure.piece,
      critical: false,
      substituteKey: 'cheeseTri',
      aliases: ['بيض', 'بيضة'],
    }),
    new StdIngredient({
      key: 'cheeseTri',
      name: 'جبن مثلثات',
      measure: StdMeasure.piece,
      critical: false,
      substituteKey: 'egg',
      aliases: ['مثلث', 'مثلثات'],
    }),
    new StdIngredient({
      key: 'cheese',
      name: 'جبن مالح',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'egg',
      substituteRatio: 1 / 25,
      aliases: ['جبن مالح', 'جبنة', 'جبن'],
    }),
    // النشويات.
    new StdIngredient({
      key: 'rice',
      name: 'أرز',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['أرز', 'ارز', 'رز'],
    }),
    new StdIngredient({
      key: 'flour',
      name: 'دقيق (خبز)',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['دقيق', 'طحين'],
    }),
    new StdIngredient({
      key: 'yeast',
      name: 'خميرة فورية',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['خميرة', 'خميره'],
    }),
    new StdIngredient({
      key: 'vermicelli',
      name: 'شعيرية',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'pasta',
      aliases: ['شعيرية', 'شعيريه'],
    }),
    new StdIngredient({
      key: 'pasta',
      name: 'مكرونة',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'vermicelli',
      aliases: ['مكرونة', 'معكرونة', 'مكرونه'],
    }),
    // الخضار والفاكهة.
    new StdIngredient({
      key: 'potato',
      name: 'بطاطس',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['بطاطس', 'بطاطا', 'بطاط'],
    }),
    new StdIngredient({
      key: 'carrot',
      name: 'جزر',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['جزر'],
    }),
    new StdIngredient({
      key: 'zucchini',
      name: 'كوسة',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['كوسة', 'كوسا', 'كوسه'],
    }),
    new StdIngredient({
      key: 'okra',
      name: 'بامية',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['بامية', 'باميه'],
    }),
    new StdIngredient({
      key: 'eggplant',
      name: 'باذنجان',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['باذنجان', 'بادنجان'],
    }),
    new StdIngredient({
      key: 'vegetables',
      name: 'خضار منوع',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['خضار'],
    }),
    new StdIngredient({
      key: 'cucumber',
      name: 'خيار',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['خيار'],
    }),
    new StdIngredient({
      key: 'salad',
      name: 'خضار سلطة',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['سلطة', 'خس'],
    }),
    new StdIngredient({
      key: 'lemon',
      name: 'ليمون',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['ليمون'],
    }),
    new StdIngredient({
      key: 'tomato',
      name: 'طماطم طازجة',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'paste',
      substituteRatio: 0.25,
      aliases: ['طماطم', 'بندورة'],
    }),
    new StdIngredient({
      key: 'pepper',
      name: 'فلفل أخضر',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['فلفل'],
    }),
    new StdIngredient({
      key: 'onion',
      name: 'بصل',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['بصل'],
    }),
    new StdIngredient({
      key: 'garlic',
      name: 'ثوم',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['ثوم'],
    }),
    new StdIngredient({
      key: 'fruit',
      name: 'فاكهة طازجة',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['فاكهة', 'فواكه', 'تفاح', 'برتقال', 'موز'],
    }),
    // مواد الطبخ.
    new StdIngredient({
      key: 'oil',
      name: 'زيت نباتي',
      measure: StdMeasure.ml,
      critical: true,
      aliases: ['زيت', 'سمن'],
    }),
    new StdIngredient({
      key: 'paste',
      name: 'صلصة طماطم',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['صلصة', 'صلصه', 'معجون'],
    }),
    new StdIngredient({
      key: 'salt',
      name: 'ملح',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['ملح'],
    }),
    new StdIngredient({
      key: 'spices',
      name: 'بهارات',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['بهارات', 'كمون', 'كبسة'],
    }),
    new StdIngredient({
      key: 'fenugreek',
      name: 'حلبة',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['حلبة', 'حلبه'],
    }),
    new StdIngredient({
      key: 'chili',
      name: 'شطة',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['شطة', 'شطه'],
    }),
    // المائدة والمشروب.
    new StdIngredient({
      key: 'halawa',
      name: 'حلاوة طحينية',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'jam',
      aliases: ['حلاوة', 'حلاوه'],
    }),
    new StdIngredient({
      key: 'jam',
      name: 'مربى أو عسل',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'halawa',
      aliases: ['مربى', 'مربي', 'عسل'],
    }),
    new StdIngredient({
      key: 'dates',
      name: 'تمر',
      measure: StdMeasure.gram,
      critical: false,
      substituteKey: 'jam',
      aliases: ['تمر', 'تمور'],
    }),
    new StdIngredient({
      key: 'tea',
      name: 'شاي',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['شاي', 'شاهي'],
    }),
    new StdIngredient({
      key: 'sugar',
      name: 'سكر',
      measure: StdMeasure.gram,
      critical: true,
      aliases: ['سكر'],
    }),
    new StdIngredient({
      key: 'milk',
      name: 'حليب (سائل/مجفف)',
      measure: StdMeasure.gram,
      critical: false,
      aliases: ['حليب', 'لبن مجفف'],
    }),
    new StdIngredient({
      key: 'water',
      name: 'مياه شرب',
      measure: StdMeasure.liter,
      critical: true,
      aliases: ['مياه', 'ماء'],
    }),
  ];

  static readonly byKey: Readonly<Record<string, StdIngredient>> = Object.fromEntries(
    StandardRations.ingredients.map((i) => [i.key, i]),
  );

  static of(key: string): StdIngredient | null {
    return Object.prototype.hasOwnProperty.call(StandardRations.byKey, key)
      ? StandardRations.byKey[key]
      : null;
  }

  // ───────────────────────── الأساس الثابت لكل وجبة (للفرد)

  /// ماء الوجبة: تسع عبوات ٣٣٠ مل في اليوم، ثلاثٌ لكل وجبة.
  static readonly waterPerMeal = 0.99;

  /// الإفطار: نصف الدقيق والخميرة والشاي والسكر، والتمر، وزيته ٨ مل.
  static readonly breakfastBase: readonly StdMealLine[] = [
    new StdMealLine('flour', 166.5),
    new StdMealLine('yeast', 2),
    new StdMealLine('oil', 8),
    new StdMealLine('tomato', 20),
    new StdMealLine('onion', 10),
    new StdMealLine('pepper', 5),
    new StdMealLine('salt', 3),
    new StdMealLine('spices', 2),
    new StdMealLine('tea', 10),
    new StdMealLine('sugar', 18),
    new StdMealLine('dates', 50),
    new StdMealLine('water', StandardRations.waterPerMeal),
  ];

  /// الغداء: الأرز كله ومواد الإيدام، وزيته ١٢ مل.
  static readonly lunchBase: readonly StdMealLine[] = [
    new StdMealLine('rice', 166),
    new StdMealLine('oil', 12),
    new StdMealLine('paste', 10),
    new StdMealLine('tomato', 60),
    new StdMealLine('onion', 20),
    new StdMealLine('pepper', 5),
    new StdMealLine('salt', 4),
    new StdMealLine('spices', 6),
    new StdMealLine('water', StandardRations.waterPerMeal),
  ];

  /// العشاء: النصف الآخر من الدقيق والخميرة والشاي والسكر، وزيته ٧ مل.
  static readonly dinnerBase: readonly StdMealLine[] = [
    new StdMealLine('flour', 166.5),
    new StdMealLine('yeast', 2),
    new StdMealLine('oil', 7),
    new StdMealLine('tomato', 20),
    new StdMealLine('onion', 10),
    new StdMealLine('pepper', 5),
    new StdMealLine('salt', 3),
    new StdMealLine('spices', 2),
    new StdMealLine('tea', 10),
    new StdMealLine('sugar', 18),
    new StdMealLine('water', StandardRations.waterPerMeal),
  ];

  // ───────────────────────── الأطباق

  /// دورة الأسبوع: [0] السبت … [6] الجمعة. البقوليات ٩٠ إفطارًا و٩٠ عشاءً كل يوم.
  ///
  /// مرات الأسبوع كما في الجدول: دجاج ٥، لحم ٣، تونة ٣، بيض ٤، جبن مثلثات ٤،
  /// حلاوة ٢، حليب ٢، بطاطس ٥، جزر ٥، كوسة ٣ (السبت والثلاثاء والجمعة)، بامية ٣
  /// (الأحد والأربعاء والخميس)، باذنجان ٣ (الإثنين والأربعاء والسبت)، خيار ٤،
  /// ليمون ٣، فاكهة ٣ (الأحد والثلاثاء والجمعة)، ثوم مرة.
  static readonly weeklyDishes: readonly Readonly<Record<string, readonly StdMealLine[]>>[] = [
    // السبت
    {
      [StandardRations.breakfast]: [new StdMealLine('fava', 90), new StdMealLine('cheeseTri', 1)],
      [StandardRations.lunch]: [
        new StdMealLine('chicken', 275),
        new StdMealLine('potato', 100),
        new StdMealLine('zucchini', 74),
        new StdMealLine('eggplant', 36),
        new StdMealLine('cucumber', 62),
        new StdMealLine('garlic', 35),
      ],
      [StandardRations.dinner]: [new StdMealLine('beans', 90), new StdMealLine('tuna', 58)],
    },
    // الأحد
    {
      [StandardRations.breakfast]: [
        new StdMealLine('fava', 90),
        new StdMealLine('egg', 1),
        new StdMealLine('milk', 163),
      ],
      [StandardRations.lunch]: [
        new StdMealLine('meat', 250),
        new StdMealLine('potato', 100),
        new StdMealLine('carrot', 75),
        new StdMealLine('okra', 36),
        new StdMealLine('fruit', 250),
        new StdMealLine('cucumber', 62),
      ],
      [StandardRations.dinner]: [new StdMealLine('fava', 90)],
    },
    // الإثنين
    {
      [StandardRations.breakfast]: [
        new StdMealLine('fava', 90),
        new StdMealLine('cheeseTri', 1),
        new StdMealLine('halawa', 45),
      ],
      [StandardRations.lunch]: [
        new StdMealLine('chicken', 275),
        new StdMealLine('potato', 100),
        new StdMealLine('carrot', 75),
        new StdMealLine('eggplant', 36),
        new StdMealLine('lemon', 75),
      ],
      [StandardRations.dinner]: [new StdMealLine('beans', 90), new StdMealLine('tuna', 58)],
    },
    // الثلاثاء
    {
      [StandardRations.breakfast]: [new StdMealLine('fava', 90), new StdMealLine('egg', 1)],
      [StandardRations.lunch]: [
        new StdMealLine('chicken', 275),
        new StdMealLine('potato', 100),
        new StdMealLine('carrot', 75),
        new StdMealLine('zucchini', 74),
        new StdMealLine('fruit', 250),
        new StdMealLine('cucumber', 62),
      ],
      [StandardRations.dinner]: [new StdMealLine('fava', 90), new StdMealLine('cheeseTri', 1)],
    },
    // الأربعاء
    {
      [StandardRations.breakfast]: [
        new StdMealLine('fava', 90),
        new StdMealLine('cheeseTri', 1),
        new StdMealLine('milk', 163),
      ],
      [StandardRations.lunch]: [
        new StdMealLine('chicken', 275),
        new StdMealLine('carrot', 75),
        new StdMealLine('okra', 36),
        new StdMealLine('eggplant', 36),
        new StdMealLine('lemon', 75),
      ],
      [StandardRations.dinner]: [new StdMealLine('beans', 90), new StdMealLine('tuna', 58)],
    },
    // الخميس
    {
      [StandardRations.breakfast]: [new StdMealLine('fava', 90), new StdMealLine('egg', 1)],
      [StandardRations.lunch]: [
        new StdMealLine('meat', 250),
        new StdMealLine('potato', 100),
        new StdMealLine('okra', 36),
        new StdMealLine('cucumber', 62),
      ],
      [StandardRations.dinner]: [new StdMealLine('fava', 90)],
    },
    // الجمعة — الوجبة المميزة، ولحمٌ ثالث في العشاء.
    {
      [StandardRations.breakfast]: [
        new StdMealLine('fava', 90),
        new StdMealLine('egg', 1),
        new StdMealLine('halawa', 45),
      ],
      [StandardRations.lunch]: [
        new StdMealLine('chicken', 275),
        new StdMealLine('carrot', 75),
        new StdMealLine('zucchini', 74),
        new StdMealLine('fruit', 250),
        new StdMealLine('lemon', 75),
      ],
      [StandardRations.dinner]: [new StdMealLine('fava', 90), new StdMealLine('meat', 250)],
    },
  ];

  /// مكوّنات البقوليات — منها تُقتطع شوربة رمضان.
  static readonly legumeKeys: ReadonlySet<string> = new Set(['fava', 'beans', 'lentils', 'peas']);

  static readonly weeklyDayNames: readonly string[] = [
    'السبت',
    'الأحد',
    'الإثنين',
    'الثلاثاء',
    'الأربعاء',
    'الخميس',
    'الجمعة',
  ];

  /// وجبات يومٍ من الدورة: الأساس ثم طبق يومه.
  static standardDay(cycleIndex: number): Record<string, StdMealLine[]> {
    const week = StandardRations.weeklyDishes[cycleIndex];
    return {
      [StandardRations.breakfast]: StandardRations.compose(
        StandardRations.breakfast,
        week[StandardRations.breakfast],
      ),
      [StandardRations.lunch]: StandardRations.compose(
        StandardRations.lunch,
        week[StandardRations.lunch],
      ),
      [StandardRations.dinner]: StandardRations.compose(
        StandardRations.dinner,
        week[StandardRations.dinner],
      ),
    };
  }

  /// موضع التاريخ في دورة الأسبوع (السبت ٠ … الجمعة ٦).
  static cycleIndexOf(d: Date): number {
    return (d.getDay() + 1) % 7;
  }

  /// وجبةٌ كاملة: الأساس ثم الطبق، والطبق يغلب الأساس في المكوّن نفسه.
  static compose(meal: string, dish: readonly StdMealLine[]): StdMealLine[] {
    let base: readonly StdMealLine[];
    switch (meal) {
      case StandardRations.breakfast:
        base = StandardRations.breakfastBase;
        break;
      case StandardRations.lunch:
        base = StandardRations.lunchBase;
        break;
      case StandardRations.dinner:
        base = StandardRations.dinnerBase;
        break;
      default:
        base = [];
        break;
    }
    const out = new Map<string, number>();
    for (const l of base) out.set(l.key, l.qty);
    for (const l of dish) out.set(l.key, l.qty);
    return Array.from(out.entries(), ([k, v]) => new StdMealLine(k, v));
  }
}

/// القوالب الجاهزة للخطة — كلها **مقترحة تُراجَع** قبل الاعتماد: تُولَّد مسودةً
/// بأصناف الجهة المربوطة، فتُعدَّل كمياتها في قائمة الطعام ثم تُنشَّط.
export class StdTemplate {
  readonly name: string;
  readonly label: string;
  readonly description: string;

  private constructor(name: string, label: string, description: string) {
    this.name = name;
    this.label = label;
    this.description = description;
  }

  static readonly standard = new StdTemplate(
    'standard',
    'القالب القياسي',
    'ثلاث وجبات بحصص جدول الاستحقاق التفصيلي: دجاج ٥ أيام ولحم ٣ وتونة ٣ في الأسبوع، والشهرية دورة الأسبوع متصلة.',
  );

  static readonly ramadan = new StdTemplate(
    'ramadan',
    'قالب رمضان',
    'وجبتان بالسقف نفسه: إفطار رمضان (تمر وشوربة عدس وعصير، ثم البروتين والأرز والخضار) والسحور (البقوليات والبيض والجبن والحلاوة والحليب).',
  );

  static readonly summer = new StdTemplate(
    'summer',
    'القالب الصيفي',
    'القياسي بأعلى سقف للماء، وليمونٍ مضاعف (عدد الصرف ×٢)، والطماطم كلها في الغداء مع الخيار والفاكهة.',
  );

  static readonly field = new StdTemplate(
    'field',
    'قالب الطوارئ والميدان',
    'بدائل جافة ومعلّبة للطازج: التونة بدل اللحم والدجاج، والبزالياء المعلبة بدل الكوسة والبامية والباذنجان، والصلصة بدل الطماطم، وتمرٌ وحلاوة وجبنٌ أكثر.',
  );

  static readonly values: readonly StdTemplate[] = [
    StdTemplate.standard,
    StdTemplate.ramadan,
    StdTemplate.summer,
    StdTemplate.field,
  ];
}

/// تعديل جهةٍ على قالبٍ جاهز: نسبةٌ عامة، وكمياتٌ مخصّصة لكل وجبةٍ ومكوّن.
///
/// أرقام القوالب افتراضاتٌ مرجعية لا حقيقة مطلقة: كل جهةٍ تعرف حصتها. فالمعدَّل
/// يُحفظ (إعدادٌ مزامَن) ويُطبَّق عند التوليد وعند اقتراح نسب الاستحقاق، ولا
/// يُمسّ الافتراضي المكتوب في الكود — «إعادة الافتراضي» تمحو التعديل فقط.
export class StdTune {
  /// نسبةٌ عامة على كل كميات القالب التي لم تُخصَّص (٪).
  readonly pct: number;

  /// كمياتٌ مخصّصة للفرد بوحدة المعيار: مفتاحها `الوجبة|المكوّن`.
  readonly qty: Readonly<Record<string, number>>;

  constructor({
    pct = 100,
    qty = {},
  }: {
    readonly pct?: number;
    readonly qty?: Readonly<Record<string, number>>;
  } = {}) {
    this.pct = pct;
    this.qty = qty;
  }

  static readonly none = new StdTune();

  static readonly minPct = 10;
  static readonly maxPct = 300;

  get isDefault(): boolean {
    return Math.abs(this.pct - 100) < 1e-9 && Object.keys(this.qty).length === 0;
  }

  static key(meal: string, ingredient: string): string {
    return `${meal}|${ingredient}`;
  }

  /// كمية السطر بعد التعديل: المخصّصة تغلب، وإلا الأصل × النسبة العامة.
  qtyOf(meal: string, l: StdMealLine): number {
    const k = StdTune.key(meal, l.key);
    if (Object.prototype.hasOwnProperty.call(this.qty, k)) {
      return this.qty[k];
    }
    return dartRound(((l.qty * this.pct) / 100) * 1000) / 1000;
  }

  validate(): string | null {
    if (Number.isNaN(this.pct) || this.pct < StdTune.minPct || this.pct > StdTune.maxPct) {
      return `النسبة العامة بين ${dartRound(StdTune.minPct)} و${dartRound(StdTune.maxPct)}٪`;
    }
    for (const [k, v] of Object.entries(this.qty)) {
      if (Number.isNaN(v) || v < 0 || v > 100000) {
        return `كمية غير صالحة (${k})`;
      }
    }
    return null;
  }

  toMap(): Record<string, unknown> {
    return { pct: this.pct, qty: this.qty };
  }

  static fromMap(m: unknown): StdTune {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return StdTune.none;
    const obj = m as Record<string, unknown>;
    const p = obj['pct'];
    const q = obj['qty'];
    const out: Record<string, number> = {};
    if (q !== null && typeof q === 'object' && !Array.isArray(q)) {
      for (const [k, v] of Object.entries(q as Record<string, unknown>)) {
        const x = tryParseDouble(v);
        const parts = `${k}`.split('|');
        if (
          x === null ||
          parts.length !== 2 ||
          !Object.prototype.hasOwnProperty.call(StandardRations.byKey, parts[1])
        ) {
          continue;
        }
        out[`${k}`] = x;
      }
    }
    const t = new StdTune({
      pct: typeof p === 'number' ? p : 100,
      qty: out,
    });
    // معدَّلٌ وارد خارج المدى لا يُعمل به: الافتراضي أسلم من قالبٍ مشوَّه.
    return t.validate() === null ? t : StdTune.none;
  }
}

/// تعديلات القوالب كلها، لكل قالبٍ بذاته. القالب الصيفي يتبع القياسي (معاملاته فوقه).
export class StdOverrides {
  readonly byTemplate: Readonly<Record<string, StdTune>>;

  constructor(byTemplate: Readonly<Record<string, StdTune>> = {}) {
    this.byTemplate = byTemplate;
  }

  static readonly none = new StdOverrides();

  /// تعديل [t]؛ الصيفي يأخذ تعديل القياسي ثم تُطبَّق معاملاته.
  of(t: StdTemplate): StdTune {
    const k = (t === StdTemplate.summer ? StdTemplate.standard : t).name;
    return Object.prototype.hasOwnProperty.call(this.byTemplate, k)
      ? this.byTemplate[k]
      : StdTune.none;
  }

  with_(t: StdTemplate, tune: StdTune): StdOverrides {
    const out: Record<string, StdTune> = {};
    for (const [k, v] of Object.entries(this.byTemplate)) {
      if (k !== t.name) out[k] = v;
    }
    if (!tune.isDefault) out[t.name] = tune;
    return new StdOverrides(out);
  }

  toMap(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(this.byTemplate)) {
      out[k] = v.toMap();
    }
    return out;
  }

  static fromMap(m: Record<string, unknown>): StdOverrides {
    const out: Record<string, StdTune> = {};
    for (const t of StdTemplate.values) {
      const tune = StdTune.fromMap(m[t.name]);
      if (!tune.isDefault) out[t.name] = tune;
    }
    return new StdOverrides(out);
  }

  /// أيام [days] بعد تطبيق تعديل [tune]: سطرٌ كميته صفر يسقط.
  static apply(tune: StdTune, days: readonly StdPlanDay[]): StdPlanDay[] {
    if (tune.isDefault) return [...days];
    return days.map((d) => {
      const meals: Record<string, StdMealLine[]> = {};
      for (const [mKey, lines] of Object.entries(d.meals)) {
        const next: StdMealLine[] = [];
        for (const l of lines) {
          const q = tune.qtyOf(mKey, l);
          if (q > 0) next.push(new StdMealLine(l.key, q));
        }
        meals[mKey] = next;
      }
      return new StdPlanDay({ date: d.date, label: d.label, meals });
    });
  }

  /// ما يمكن تعديله في قالب: لكل وجبةٍ مكوّناتها وكميتها الافتراضية (أول ظهور في الأسبوع).
  static catalog(t: StdTemplate): Record<string, StdMealLine[]> {
    const week = StandardMealPlan.generate(StdPlanKind.weekly, new Date(2026, 0, 3), {
      template: t,
    });
    const out = new Map<string, Map<string, number>>();
    for (const d of week) {
      for (const [mKey, lines] of Object.entries(d.meals)) {
        let into = out.get(mKey);
        if (into === undefined) {
          into = new Map<string, number>();
          out.set(mKey, into);
        }
        for (const l of lines) {
          if (!into.has(l.key)) into.set(l.key, l.qty);
        }
      }
    }
    const res: Record<string, StdMealLine[]> = {};
    for (const [mKey, map] of out.entries()) {
      res[mKey] = Array.from(map.entries(), ([k, v]) => new StdMealLine(k, v));
    }
    return res;
  }
}

/// سقفٌ للفرد على مدى خطةٍ كاملة لمجموعة مكوّنات، بوحدة المعيار.
export class StdCap {
  readonly keys: readonly string[];
  readonly cap: number;

  constructor(keys: readonly string[], cap: number) {
    this.keys = keys;
    this.cap = cap;
  }
}

/// حارس سقف المعيار في الخطط الطويلة.
///
/// دورة الأسبوع تساوي حصة الأسبوع، لكن الشهر ليس أسابيع كاملة: ثلاثون يومًا من
/// السبت فيها ثلاثة عشر عشاء تونة وسقفها اثنا عشر (٠٫٦٩٦ كجم). فما يتجاوز السقف
/// يُرفع من آخر الخطة على مرحلتين:
/// ١. من الوجبات الثانوية (العشاء والسحور، ثم الإفطار) — الأحدث أولًا.
/// ٢. ثم من الوجبة الرئيسية (الغداء، إفطار رمضان) — ووجبةٌ يبقى فيها بروتينٌ آخر
///    أولًا، وإلا **يُبدَّل** البروتين بالآخر (دجاج ⇄ لحم) متى اتسع سقفه ولو بإسقاط
///    لحم عشاء الجمعة؛ فلا يبقى غداءٌ بلا بروتين ما أمكن.
export class StdCapGuard {
  private constructor() {}

  /// هامشٌ لفروق التقريب بين حصة الأسبوع وعمود الواحد والثلاثين.
  static readonly tolerance = 0.005;

  /// بروتين الوجبة الرئيسية وبديله بحصته.
  static readonly proteinSwap: Readonly<Record<string, StdMealLine>> = {
    chicken: new StdMealLine('meat', 250),
    meat: new StdMealLine('chicken', 275),
  };

  private static readonly _proteins: ReadonlySet<string> = new Set(['chicken', 'meat', 'fish']);

  private static _rank(meal: string): number {
    switch (meal) {
      case StandardRations.dinner:
      case StandardRations.suhoor:
        return 0;
      case StandardRations.breakfast:
        return 1;
      default:
        return 2;
    }
  }

  static apply(days: readonly StdPlanDay[], caps: readonly StdCap[]): StdPlanDay[] {
    if (caps.length === 0 || days.length === 0) return [...days];
    const meals: Record<string, StdMealLine[]>[] = days.map((d) => {
      const m: Record<string, StdMealLine[]> = {};
      for (const [k, v] of Object.entries(d.meals)) {
        m[k] = [...v];
      }
      return m;
    });

    interface Occ {
      readonly day: number;
      readonly meal: string;
      readonly line: StdMealLine;
    }

    const occOf = (c: StdCap): Occ[] => {
      const out: Occ[] = [];
      for (let i = 0; i < meals.length; i++) {
        for (const [mKey, lines] of Object.entries(meals[i])) {
          for (const l of lines) {
            if (c.keys.includes(l.key)) {
              out.push({ day: i, meal: mKey, line: l });
            }
          }
        }
      }
      return out;
    };

    const totalOf = (c: StdCap): number => occOf(c).reduce((s, o) => s + o.line.qty, 0);
    const limitOf = (c: StdCap): number => c.cap * (1 + StdCapGuard.tolerance) + 1e-9;
    const capOf = (key: string): StdCap | null => {
      for (const c of caps) {
        if (c.keys.includes(key)) return c;
      }
      return null;
    };

    /// يرفع من الوجبات الثانوية حتى يبلغ المجموع [target] — ولا يرفع شيئًا إن لم يبلغه.
    const dropSecondary = (c: StdCap, target: number): boolean => {
      let total = totalOf(c);
      if (total <= target) return true;
      const occ = occOf(c)
        .filter((o) => StdCapGuard._rank(o.meal) < 2)
        .sort((a, b) => {
          const r = StdCapGuard._rank(a.meal) - StdCapGuard._rank(b.meal);
          return r !== 0 ? r : b.day - a.day;
        });
      const freeable = occ.reduce((s, o) => s + o.line.qty, 0);
      if (total - freeable > target) return false;
      for (const o of occ) {
        if (total <= target) break;
        const list = meals[o.day][o.meal];
        const idx = list.indexOf(o.line);
        if (idx >= 0) list.splice(idx, 1);
        total -= o.line.qty;
      }
      return true;
    };

    // ١) الوجبات الثانوية — ولو لم يكفِ رفعها كلها.
    for (const c of caps) {
      let total = totalOf(c);
      const occ = occOf(c)
        .filter((o) => StdCapGuard._rank(o.meal) < 2)
        .sort((a, b) => {
          const r = StdCapGuard._rank(a.meal) - StdCapGuard._rank(b.meal);
          return r !== 0 ? r : b.day - a.day;
        });
      for (const o of occ) {
        if (total <= limitOf(c)) break;
        const list = meals[o.day][o.meal];
        const idx = list.indexOf(o.line);
        if (idx >= 0) list.splice(idx, 1);
        total -= o.line.qty;
      }
    }

    // ٢) الوجبة الرئيسية.
    for (const c of caps) {
      let total = totalOf(c);
      if (total <= limitOf(c)) continue;
      const otherProtein = (o: Occ): boolean =>
        meals[o.day][o.meal].some((l) => l !== o.line && StdCapGuard._proteins.has(l.key));
      const occ = occOf(c).sort((a, b) => {
        const p = (otherProtein(b) ? 1 : 0) - (otherProtein(a) ? 1 : 0);
        return p !== 0 ? p : b.day - a.day;
      });
      for (const o of occ) {
        if (total <= limitOf(c)) break;
        const list = meals[o.day][o.meal];
        const at = list.indexOf(o.line);
        if (at < 0) continue;
        const swap = Object.prototype.hasOwnProperty.call(StdCapGuard.proteinSwap, o.line.key)
          ? StdCapGuard.proteinSwap[o.line.key]
          : undefined;
        const target = swap === undefined ? null : capOf(swap.key);
        if (
          swap !== undefined &&
          !otherProtein(o) &&
          target !== null &&
          target !== c &&
          dropSecondary(target, limitOf(target) - swap.qty)
        ) {
          list[at] = new StdMealLine(swap.key, swap.qty);
        } else {
          list.splice(at, 1);
        }
        total -= o.line.qty;
      }
    }

    return days.map(
      (d, i) => new StdPlanDay({ date: d.date, label: d.label, meals: meals[i] }),
    );
  }
}

/// قاعدة استبدالٍ في قالب: [from] يُصرف مكانه [to] بمعامل [ratio] (كمية البديل
/// لكل وحدة من الأصل، بوحدة المعيار).
export class StdSubstitutionRule {
  readonly from: string;
  readonly to: string;
  readonly ratio: number;

  constructor(from: string, to: string, ratio: number) {
    this.from = from;
    this.to = to;
    this.ratio = ratio;
  }
}

/// بناء القوالب الموسمية من دورة الأسبوع نفسها، فلا تُكتب أطباقها مرتين.
export class StdSeasons {
  private constructor() {}

  // ───────────────────────── رمضان

  /// شوربة إفطار رمضان: عدسٌ يُقتطع من بقوليات العشاء، فيبقى سقف البقوليات ١٨٠.
  static readonly soupLentils = 30;

  /// إفطار رمضان: التمر والماء والعصير (نصف السكر) والشوربة، ثم الأرز ومواد
  /// الإيدام ونصف الخبز.
  static readonly iftarBase: readonly StdMealLine[] = [
    new StdMealLine('dates', 50),
    new StdMealLine('water', 1.485),
    new StdMealLine('sugar', 18),
    new StdMealLine('lentils', StdSeasons.soupLentils),
    new StdMealLine('rice', 166),
    new StdMealLine('oil', 15),
    new StdMealLine('paste', 10),
    new StdMealLine('tomato', 80),
    new StdMealLine('onion', 30),
    new StdMealLine('pepper', 10),
    new StdMealLine('salt', 6),
    new StdMealLine('spices', 8),
    new StdMealLine('flour', 166.5),
    new StdMealLine('yeast', 2),
    new StdMealLine('tea', 10),
  ];

  /// السحور: نصف الخبز والشاي والسكر والماء.
  static readonly suhoorBase: readonly StdMealLine[] = [
    new StdMealLine('flour', 166.5),
    new StdMealLine('yeast', 2),
    new StdMealLine('oil', 12),
    new StdMealLine('tomato', 20),
    new StdMealLine('onion', 10),
    new StdMealLine('pepper', 5),
    new StdMealLine('salt', 4),
    new StdMealLine('spices', 2),
    new StdMealLine('tea', 10),
    new StdMealLine('sugar', 18),
    new StdMealLine('water', 1.485),
  ];

  /// يوم رمضان بالسقف نفسه: الإفطار يأخذ غداء اليوم وبروتين عشائه (لحم الجمعة
  /// الثالث)، والسحور فطوره وبقية عشائه (البقوليات بعد الشوربة، والتونة والجبن).
  static ramadanDay(cycleIndex: number): Record<string, StdMealLine[]> {
    const week = StandardRations.weeklyDishes[cycleIndex];
    const iftar = new Map<string, number>();
    for (const l of StdSeasons.iftarBase) iftar.set(l.key, l.qty);
    const suhoor = new Map<string, number>();
    for (const l of StdSeasons.suhoorBase) suhoor.set(l.key, l.qty);

    const add = (m: Map<string, number>, k: string, q: number): void => {
      if (q > 0) m.set(k, (m.get(k) ?? 0) + q);
    };

    for (const l of week[StandardRations.lunch]) {
      add(iftar, l.key, l.qty);
    }
    for (const l of week[StandardRations.breakfast]) {
      add(suhoor, l.key, l.qty);
    }
    let soup = StdSeasons.soupLentils;
    for (const l of week[StandardRations.dinner]) {
      if (l.key === 'meat' || l.key === 'chicken') {
        add(iftar, l.key, l.qty);
      } else if (soup > 0 && StandardRations.legumeKeys.has(l.key)) {
        const take = soup < l.qty ? soup : l.qty;
        soup -= take;
        add(suhoor, l.key, l.qty - take);
      } else {
        add(suhoor, l.key, l.qty);
      }
    }
    return {
      [StandardRations.suhoor]: Array.from(
        suhoor.entries(),
        ([k, v]) => new StdMealLine(k, StdSeasons._r3(v)),
      ),
      [StandardRations.iftar]: Array.from(
        iftar.entries(),
        ([k, v]) => new StdMealLine(k, StdSeasons._r3(v)),
      ),
    };
  }

  // ───────────────────────── الطوارئ والميدان

  /// محرّك الأصناف البديلة في الميدان: الطازج سريع التلف بمكافئه الجاف أو المعلّب.
  /// علبة تونة ١٦٠ جم مكان حصة الدجاج (٢٧٥) أو اللحم (٢٥٠)، والبزالياء المعلبة
  /// وزنًا بوزن مكان الكوسة والبامية والباذنجان، وربع الوزن صلصةً مكان الطماطم.
  static readonly fieldRules: readonly StdSubstitutionRule[] = [
    new StdSubstitutionRule('chicken', 'tuna', 160 / 275),
    new StdSubstitutionRule('meat', 'tuna', 160 / 250),
    new StdSubstitutionRule('zucchini', 'peas', 1),
    new StdSubstitutionRule('okra', 'peas', 1),
    new StdSubstitutionRule('eggplant', 'peas', 1),
    new StdSubstitutionRule('tomato', 'paste', 0.25),
  ];

  /// ما يُرفع في الميدان: التمر والحلاوة والجبن المثلث والخبز.
  static readonly fieldBoost: Readonly<Record<string, number>> = {
    dates: 1.5,
    halawa: 1.5,
    cheeseTri: 2,
    flour: 1.1,
  };

  /// يوم الميدان: اليوم القياسي بعد قواعد الاستبدال، ثم الرفع.
  static fieldDay(cycleIndex: number): Record<string, StdMealLine[]> {
    const day = StandardRations.standardDay(cycleIndex);
    const out: Record<string, StdMealLine[]> = {};
    for (const [mKey, lines] of Object.entries(day)) {
      out[mKey] = StdSeasons.substitute(lines, StdSeasons.fieldRules, {
        boost: StdSeasons.fieldBoost,
      });
    }
    return out;
  }

  /// يطبّق [rules] على سطور وجبة: الأصل يسقط ويُجمع بديله إلى ما في الوجبة منه.
  static substitute(
    lines: readonly StdMealLine[],
    rules: readonly StdSubstitutionRule[],
    { boost = {} }: { readonly boost?: Readonly<Record<string, number>> } = {},
  ): StdMealLine[] {
    const byFrom = new Map<string, StdSubstitutionRule>();
    for (const r of rules) byFrom.set(r.from, r);
    const out = new Map<string, number>();
    for (const l of lines) {
      const r = byFrom.get(l.key);
      const key = r?.to ?? l.key;
      const q = r === undefined ? l.qty : l.qty * r.ratio;
      out.set(key, (out.get(key) ?? 0) + q);
    }
    return Array.from(out.entries(), ([k, v]) => {
      const b = Object.prototype.hasOwnProperty.call(boost, k) ? boost[k] : 1;
      return new StdMealLine(k, StdSeasons._r3(v * b));
    });
  }

  // ───────────────────────── الصيف

  /// عدد صرف الليمون في الصيف (البند ٢٧ من الجدول التفصيلي).
  static readonly summerLemon = 2;

  /// الصيف: الليمون مضاعف، والطماطم كلها في الغداء مع الخيار والفاكهة في ذروة
  /// النهار. والماء على أعلى سقفٍ أصلًا (تسع عبوات)، والبقوليات إفطارٌ وعشاء.
  static summerize(d: StdPlanDay): StdPlanDay {
    const moved = new Map<string, number>();
    for (const [mKey, lines] of Object.entries(d.meals)) {
      if (mKey === StandardRations.lunch) continue;
      for (const l of lines) {
        if (l.key === 'tomato') {
          moved.set(mKey, (moved.get(mKey) ?? 0) + l.qty);
        }
      }
    }
    let toLunch = 0;
    for (const v of moved.values()) toLunch += v;
    const hasLunch = Object.prototype.hasOwnProperty.call(d.meals, StandardRations.lunch);
    const meals: Record<string, StdMealLine[]> = {};
    for (const [mKey, lines] of Object.entries(d.meals)) {
      const next: StdMealLine[] = [];
      for (const l of lines) {
        if (hasLunch && l.key === 'tomato' && mKey !== StandardRations.lunch) continue;
        const qty =
          l.key === 'lemon'
            ? l.qty * StdSeasons.summerLemon
            : l.key === 'tomato' && mKey === StandardRations.lunch
              ? l.qty + toLunch
              : l.qty;
        next.push(new StdMealLine(l.key, StdSeasons._r3(qty)));
      }
      meals[mKey] = next;
    }
    return new StdPlanDay({
      date: d.date,
      label: `${d.label} (صيفي)`,
      meals,
    });
  }

  // ───────────────────────── مشترك

  /// الأساس ثم الطبق، والطبق يغلب الأساس في المكوّن نفسه (كـ`StandardRations.compose`).
  static merge(base: readonly StdMealLine[], dish: readonly StdMealLine[]): StdMealLine[] {
    const out = new Map<string, number>();
    for (const l of base) out.set(l.key, l.qty);
    for (const l of dish) out.set(l.key, l.qty);
    return Array.from(out.entries(), ([k, v]) => new StdMealLine(k, v));
  }

  /// أيام قالبٍ يتبع دورة الأسبوع: [days] يومًا من [start]، لكل يومٍ وجباته من [dayOf].
  static cycle(
    days: number,
    start: Date,
    dayOf: (cycleIndex: number) => Readonly<Record<string, readonly StdMealLine[]>>,
  ): StdPlanDay[] {
    const day0 = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const out: StdPlanDay[] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + i);
      const idx = StandardRations.cycleIndexOf(d);
      out.push(
        new StdPlanDay({
          date: `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
          label: StandardRations.weeklyDayNames[idx],
          meals: dayOf(idx),
        }),
      );
    }
    return out;
  }

  private static _r3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

export class StandardMealPlan {
  private constructor() {}

  /// أيام الخطة القياسية من [start] بقالبٍ موسمي ([template]).
  ///
  /// كل يومٍ طبقُ يومه من الأسبوع (فوجبة الجمعة المميزة تبقى يوم الجمعة أيًّا كان
  /// يوم البداية)، والشهرية دورة الأسبوع متصلةً حتى ٣٠ أو ٣١ يومًا.
  ///
  /// [overrides] تعديلات الجهة على كميات القالب ([StdOverrides]) — تُطبَّق على
  /// القالب قبل معاملات الصيف.
  static generate(
    kind: StdPlanKind,
    start: Date,
    {
      template = StdTemplate.standard,
      overrides = StdOverrides.none,
      caps = [],
    }: {
      readonly template?: StdTemplate;
      readonly overrides?: StdOverrides;
      readonly caps?: readonly StdCap[];
    } = {},
  ): StdPlanDay[] {
    return StandardMealPlan.forSpan(template, start, kind.days, { overrides, caps });
  }

  /// أيام القالب على مدى [days] يومًا من [start] — لخطةٍ جديدة أو لتطبيق قالبٍ
  /// على خطةٍ مفتوحة بطولها.
  ///
  /// [caps] سقف المعيار على مدى الخطة (`OfficialCapCheck.capsFor`): يُحرس به
  /// القياسي ورمضان والصيفي متى بلغت الخطة أسبوعًا ([StdCapGuard])، وقالب الميدان
  /// لا يُحرس — رفعُ التونة والمعلّبات فيه مقصود.
  static forSpan(
    template: StdTemplate,
    start: Date,
    days: number,
    {
      overrides = StdOverrides.none,
      caps = [],
    }: {
      readonly overrides?: StdOverrides;
      readonly caps?: readonly StdCap[];
    } = {},
  ): StdPlanDay[] {
    if (days <= 0) return [];
    const tune = overrides.of(template);
    let out: StdPlanDay[];
    if (template === StdTemplate.standard) {
      out = StdOverrides.apply(tune, StdSeasons.cycle(days, start, StandardRations.standardDay));
    } else if (template === StdTemplate.summer) {
      out = StdOverrides.apply(
        tune,
        StdSeasons.cycle(days, start, StandardRations.standardDay),
      ).map((d) => StdSeasons.summerize(d));
    } else if (template === StdTemplate.ramadan) {
      out = StdOverrides.apply(tune, StdSeasons.cycle(days, start, StdSeasons.ramadanDay));
    } else {
      out = StdOverrides.apply(tune, StdSeasons.cycle(days, start, StdSeasons.fieldDay));
    }
    if (template === StdTemplate.field || days < 7) return out;
    return StdCapGuard.apply(out, caps);
  }

  /// إجمالي استهلاك الفرد الواحد من كل مكوّن على الخطة، بوحدة المعيار.
  ///
  /// [meal] يحصر الجمع في وجبة واحدة.
  static perPersonTotals(
    days: readonly StdPlanDay[],
    { meal = null }: { readonly meal?: string | null } = {},
  ): Record<string, number> {
    const out = new Map<string, number>();
    for (const d of days) {
      for (const [mKey, lines] of Object.entries(d.meals)) {
        if (meal !== null && mKey !== meal) continue;
        for (const l of lines) {
          out.set(l.key, (out.get(l.key) ?? 0) + l.qty);
        }
      }
    }
    const res: Record<string, number> = {};
    for (const [k, v] of out.entries()) {
      res[k] = StandardMealPlan._round3(v);
    }
    return res;
  }

  /// عدد مرات ظهور المكوّن في وجبة بعينها — «٢١ غداء دجاج في الشهر».
  static countMeals(days: readonly StdPlanDay[], meal: string, key: string): number {
    let n = 0;
    for (const d of days) {
      const lines = d.meals[meal];
      if (lines !== undefined && lines.some((l) => l.key === key)) n++;
    }
    return n;
  }

  /// الخطة الشهرية المرجعية (٣٠ يومًا): تبدأ يوم سبت فتكون دوراتها الأربع كاملة
  /// ثم السبت والأحد.
  static referenceMonth({
    overrides = StdOverrides.none,
  }: { readonly overrides?: StdOverrides } = {}): StdPlanDay[] {
    return StandardMealPlan.generate(StdPlanKind.monthly, new Date(2026, 0, 3), { overrides });
  }

  private static _round3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

/// ربط مكوّنٍ قياسي بصنفٍ من الكتالوج.
export class StdLink {
  readonly itemId: string;

  /// كم وحدةَ معيارٍ في وحدة الأساس للصنف: صنفٌ بالكيلو ومعياره بالجرام ⇒ ١٠٠٠.
  readonly perBase: number;

  constructor({ itemId, perBase }: { readonly itemId: string; readonly perBase: number }) {
    this.itemId = itemId;
    this.perBase = perBase;
  }

  /// الكمية بوحدة أساس الصنف من كمية المعيار.
  toBase(stdQty: number): number {
    return this.perBase <= 0 ? 0 : StdLink._round6(stdQty / this.perBase);
  }

  toMap(): Record<string, unknown> {
    return { itemId: this.itemId, perBase: this.perBase };
  }

  static fromMap(m: unknown): StdLink | null {
    if (m === null || typeof m !== 'object' || Array.isArray(m)) return null;
    const obj = m as Record<string, unknown>;
    const id = `${obj['itemId'] ?? ''}`;
    const p = tryParseDouble(obj['perBase']) ?? 0;
    if (id.length === 0 || Number.isNaN(p) || p <= 0) return null;
    return new StdLink({ itemId: id, perBase: p });
  }

  private static _round6(v: number): number {
    return dartRound(v * 1000000) / 1000000;
  }
}

/// ربط المعايير بأصناف الجهة — يُحفظ في الإعداد المزامَن `standardRationMap`.
export class StandardMap {
  readonly links: Readonly<Record<string, StdLink>>;
  readonly [key: string]: any;

  constructor(links: Readonly<Record<string, StdLink>> = {}) {
    this.links = links;
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (typeof prop !== 'string' || prop in target) {
          const val: unknown = Reflect.get(target, prop, receiver);
          return typeof val === 'function' ? val.bind(target) : val;
        }
        return target.get(prop);
      },
    });
  }

  static readonly empty = new StandardMap({});

  get(key: string): StdLink | undefined {
    return Object.prototype.hasOwnProperty.call(this.links, key)
      ? this.links[key]
      : undefined;
  }

  isLinked(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.links, key);
  }

  get linkedCount(): number {
    return Object.keys(this.links).length;
  }

  /// المكوّنات المستعملة في الأيام وليس لها صنف — توليدٌ بها ناقص.
  missingIn(days: readonly StdPlanDay[]): StdIngredient[] {
    const used = new Set<string>();
    for (const d of days) {
      for (const m of Object.values(d.meals)) {
        for (const l of m) used.add(l.key);
      }
    }
    return StandardRations.ingredients.filter(
      (i) => used.has(i.key) && !this.isLinked(i.key),
    );
  }

  toMap(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(this.links)) {
      out[k] = v.toMap();
    }
    return out;
  }

  static fromMap(m: Record<string, unknown>): StandardMap {
    const out: Record<string, StdLink> = {};
    for (const [k, v] of Object.entries(m)) {
      if (!Object.prototype.hasOwnProperty.call(StandardRations.byKey, k)) continue;
      const l = StdLink.fromMap(v);
      if (l !== null) out[k] = l;
    }
    return new StandardMap(out);
  }
}

/// تخمين معامل الربط من اسم وحدة أساس الصنف — يُقترح ولا يُفرض.
export class StdUnitGuess {
  private constructor() {}

  /// كم وحدةَ معيار في وحدة الأساس، أو `null` إن لم يُفهم الاسم (علبة، كرتون…).
  static perBase(measure: StdMeasure, baseUnit: string): number | null {
    const u = baseUnit.trim();
    const has = (words: readonly string[]): boolean => words.some((w) => u.includes(w));
    if (measure === StdMeasure.gram) {
      if (has(['طن'])) return 1000000;
      if (has(['كجم', 'كيلو', 'كغ', 'كلغ', 'kg'])) return 1000;
      if (has(['جم', 'جرام', 'غرام', 'غم']) || u === 'g') return 1;
      return null;
    }
    if (measure === StdMeasure.ml) {
      if (has(['مل', 'ملي', 'ml'])) return 1;
      if (has(['لتر', 'ليتر']) || u === 'l') return 1000;
      // الزيت يُوزن أحيانًا: كيلو الزيت قرابة لتر.
      if (has(['كجم', 'كيلو'])) return 1000;
      return null;
    }
    if (measure === StdMeasure.liter) {
      if (has(['مل', 'ملي'])) return 0.001;
      if (has(['لتر', 'ليتر'])) return 1;
      return null;
    }
    if (measure === StdMeasure.piece) {
      if (has(['طبق'])) return 30;
      if (has(['حبة', 'حبه', 'بيضة', 'قطعة', 'عدد'])) return 1;
      return null;
    }
    return null;
  }

  /// أقرب صنف لمكوّن بأسمائه البديلة — أول اسمٍ يحتوي أحدها.
  static matchItem(
    ing: StdIngredient,
    items: Iterable<{ readonly id: string; readonly name: string }>,
  ): string | null {
    const pool = Array.from(items);
    for (const alias of ing.aliases) {
      for (const it of pool) {
        if (it.name.includes(alias)) return it.id;
      }
    }
    return null;
  }
}
