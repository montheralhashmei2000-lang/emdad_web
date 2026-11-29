/// «معيار 4 — الدليل التمويني»: المقررات المستخرجة من تقارير الحركة اليومية الفعلية
/// للمعسكرات الثلاثة (الثنية، قيادة الفرقة، ١٠٢ الخشعة — ٢٠٢٦-٠٦-٠٩ إلى ٠٦-١٥)،
/// بعد عزل الصرف الخارجي المستقل (المستشفى الميداني، المواقع، الجهات الأخرى).
///
/// خلافًا للمعايير ١ و٢ و٣ (جداول تُربط بمكوّناتٍ قياسية)، الدليل كُتب على **أصناف
/// المخزن نفسها بأكوادها** (أرز ٤٠ كجم كود ١، دجاج كود ٢٦…). فيُطبَّق في ثلاثة مواضع:
///
/// 1. **مقررات الأصناف**: الصنف المفرد بمقرره الشهري (أساس ٣٠ يومًا) ودرجته وبديله
///    ومعامله — تُكتب في الشبكة وتُراجَع ثم تُحفظ بالزر المعتاد.
/// 2. **مجموعات الاستحقاق**: الأصناف المتعددة الأكواد (البقوليات، الدقيق، الزيت،
///    الصلصة، الشاي، الثوم، البهارات، القشطة) بمقرر المجموعة وطريقة توزيعها.
/// 3. **الأطباق الأساسية**: ستة أطباق، والقائمة الأسبوعية (السبت إلى الجمعة)، وأوزان
///    التوابع على الإفطار والغداء والعشاء.
///
/// **التعرّف على الصنف**: بالكود أولًا مع تحقّقٍ من الاسم (كودٌ في جهةٍ أخرى قد يكون
/// صنفًا آخر)، وإلا بكلمات الاسم. والكمية تُحوَّل من وحدة الدليل إلى وحدة أساس الصنف
/// (كجم ⇄ جم، لتر ⇄ مل، والوزن من اسم الصنف «علبة ٤٠٠ جم»)؛ ما لا يُحوَّل يُذكر ولا يُخمَّن.
///
/// منطقٌ خالص يُختبر بلا قاعدة ولا واجهة.

import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
  GroupSplit,
  GroupUnitGuess,
} from './entitlement_groups';
import { DishMenu, MealDish } from './meal_dishes';
import { StandardRations } from './standard_rations';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// صنفٌ من الكتالوج كما يحتاجه الدليل.
export class GuideCatalogItem {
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

/// إشارةٌ إلى صنفٍ في الدليل: كوده في الجهة وكلمات اسمه.
export class GuideRef {
  readonly code: string;

  /// كلماتٌ يكفي أحدها (والكلمة المركّبة «فلفل اخضر» تحتاج كلماتها كلها).
  readonly words: readonly string[];

  /// كلماتٌ تنفي المطابقة («صفار البيض» ليس بيضًا).
  readonly exclude: readonly string[];

  constructor(
    code: string,
    words: readonly string[],
    { exclude = [] }: { readonly exclude?: readonly string[] } = {},
  ) {
    this.code = code;
    this.words = words;
    this.exclude = exclude;
  }
}

/// سطر صنفٍ مفرد في الدليل.
export class GuideItemLine {
  readonly ref: GuideRef;
  readonly label: string;

  /// المقرر الشهري للفرد (٣٠ يومًا) بوحدة [unit].
  readonly monthly: number;
  readonly unit: string;
  readonly critical: boolean;
  readonly sub: GuideRef | null;

  /// كم من [subUnit] من البديل لكل [unit] واحدة من الأصل.
  readonly subRatio: number;
  readonly subUnit: string;
  readonly note: string;

  constructor({
    ref,
    label,
    monthly,
    unit,
    critical = false,
    sub = null,
    subRatio = 0,
    subUnit = '',
    note = '',
  }: {
    readonly ref: GuideRef;
    readonly label: string;
    readonly monthly: number;
    readonly unit: string;
    readonly critical?: boolean;
    readonly sub?: GuideRef | null;
    readonly subRatio?: number;
    readonly subUnit?: string;
    readonly note?: string;
  }) {
    this.ref = ref;
    this.label = label;
    this.monthly = monthly;
    this.unit = unit;
    this.critical = critical;
    this.sub = sub;
    this.subRatio = subRatio;
    this.subUnit = subUnit;
    this.note = note;
  }
}

/// مجموعة استحقاقٍ في الدليل.
export class GuideGroupLine {
  /// معرّفٌ ثابت (`guide-legumes`) — فإعادة التطبيق تحدّث المجموعة نفسها.
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly monthly: number;
  readonly split: GroupSplit;

  /// أكواد الأعضاء في الجهة.
  readonly members: readonly string[];

  /// كلمات تحقّق الاسم (ومنها يُبحث إن لم يطابق كودٌ واحد).
  readonly words: readonly string[];
  readonly exclude: readonly string[];

  /// النسب الثابتة بالكود (لطريقة «نسبٌ ثابتة»).
  readonly shares: Readonly<Record<string, number>>;
  readonly critical: boolean;

  constructor({
    id,
    name,
    unit,
    monthly,
    split,
    members,
    words,
    shares = {},
    critical = false,
    exclude = [],
  }: {
    readonly id: string;
    readonly name: string;
    readonly unit: string;
    readonly monthly: number;
    readonly split: GroupSplit;
    readonly members: readonly string[];
    readonly words: readonly string[];
    readonly shares?: Readonly<Record<string, number>>;
    readonly critical?: boolean;
    readonly exclude?: readonly string[];
  }) {
    this.id = id;
    this.name = name;
    this.unit = unit;
    this.monthly = monthly;
    this.split = split;
    this.members = members;
    this.words = words;
    this.shares = shares;
    this.critical = critical;
    this.exclude = exclude;
  }
}

/// مكوّن طبقٍ في الدليل: صنفٌ بكوده أو مجموعةٌ بمعرّفها.
export class GuideComponent {
  readonly code: string | null;
  readonly groupId: string | null;

  private constructor(code: string | null, groupId: string | null) {
    this.code = code;
    this.groupId = groupId;
  }

  static item(code: string): GuideComponent {
    return new GuideComponent(code, null);
  }

  static group(groupId: string): GuideComponent {
    return new GuideComponent(null, groupId);
  }
}

export class GuideDish {
  readonly id: string;
  readonly name: string;
  readonly meals: readonly string[];
  readonly components: readonly GuideComponent[];

  constructor(
    id: string,
    name: string,
    meals: readonly string[],
    components: readonly GuideComponent[],
  ) {
    this.id = id;
    this.name = name;
    this.meals = meals;
    this.components = components;
  }
}

/// مقررٌ محسوبٌ لصنفٍ مفرد بوحدة أساسه.
export class GuideEntitlement {
  readonly item: GuideCatalogItem;

  /// المقرر الشهري بوحدة أساس الصنف (أساس ٣٠ يومًا).
  readonly monthlyBase: number;
  readonly isCritical: boolean;
  readonly substituteItemId: string;
  readonly substituteItemName: string;

  /// وحدات أساس البديل لكل وحدة أساس من الأصل.
  readonly substituteRatio: number;
  readonly note: string;

  constructor({
    item,
    monthlyBase,
    isCritical,
    substituteItemId = '',
    substituteItemName = '',
    substituteRatio = 0,
    note,
  }: {
    readonly item: GuideCatalogItem;
    readonly monthlyBase: number;
    readonly isCritical: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteRatio?: number;
    readonly note: string;
  }) {
    this.item = item;
    this.monthlyBase = monthlyBase;
    this.isCritical = isCritical;
    this.substituteItemId = substituteItemId;
    this.substituteItemName = substituteItemName;
    this.substituteRatio = substituteRatio;
    this.note = note;
  }
}

/// نتيجة تطبيق الدليل على أصناف الجهة.
export class GuidePlan {
  readonly entitlements: Readonly<Record<string, GuideEntitlement>>;
  readonly groups: readonly EntitlementGroup[];

  /// الأطباق والقائمة الأسبوعية وأوزان التوابع.
  readonly menu: DishMenu;

  /// ما لم يُطبَّق ولماذا (صنفٌ غير موجود، وحدةٌ لا تُحوَّل…).
  readonly issues: readonly string[];

  constructor({
    entitlements,
    groups,
    menu,
    issues,
  }: {
    readonly entitlements: Readonly<Record<string, GuideEntitlement>>;
    readonly groups: readonly EntitlementGroup[];
    readonly menu: DishMenu;
    readonly issues: readonly string[];
  }) {
    this.entitlements = entitlements;
    this.groups = groups;
    this.menu = menu;
    this.issues = issues;
  }

  get isEmpty(): boolean {
    return Object.keys(this.entitlements).length === 0 && this.groups.length === 0;
  }
}

export class SupplyGuide {
  private constructor() {}

  static readonly label = 'معيار 4 — الدليل التمويني';

  static readonly note =
    'من واقع الصرف الفعلي لمعسكرات الثنية وقيادة الفرقة و١٠٢ الخشعة ' +
    '(٢٠٢٦-٠٦-٠٩ إلى ٠٦-١٥) بعد عزل الصرف الخارجي المستقل';

  // ───────────────────────── الأصناف المفردة («مقررات الأصناف»)

  static readonly items: readonly GuideItemLine[] = [
    new GuideItemLine({
      ref: new GuideRef('1', ['ارز', 'رز']),
      label: 'أرز',
      monthly: 4.8,
      unit: 'كجم',
      critical: true,
    }),
    new GuideItemLine({
      ref: new GuideRef('26', ['دجاج']),
      label: 'دجاج',
      monthly: 5.04,
      unit: 'كجم',
      critical: true,
      sub: new GuideRef('40', ['تونه']),
      subRatio: 0.35,
      subUnit: 'كجم',
      note: 'كل ١٠٠ جم دجاج يعادلها ٣٥ جم تونة',
    }),
    new GuideItemLine({
      ref: new GuideRef('40', ['تونه']),
      label: 'تونة',
      monthly: 696,
      unit: 'جم',
      critical: true,
      sub: new GuideRef('38', ['بيض'], { exclude: ['صفار'] }),
      subRatio: 0.015,
      subUnit: 'حبة',
      note: 'حبة بيض لكل ٦٥ جم تونة',
    }),
    new GuideItemLine({
      ref: new GuideRef('38', ['بيض'], { exclude: ['صفار'] }),
      label: 'بيض',
      monthly: 16,
      unit: 'حبة',
      critical: true,
      sub: new GuideRef('19', ['جبن']),
      subRatio: 2,
      subUnit: 'حبة',
      note: 'حبتا جبن مثلث بديل حبة البيض',
    }),
    new GuideItemLine({
      ref: new GuideRef('19', ['جبن']),
      label: 'جبن مثلثات',
      monthly: 17,
      unit: 'حبة',
      sub: new GuideRef('18', ['قشطه']),
      subRatio: 0.5,
      subUnit: 'حبة',
    }),
    new GuideItemLine({
      ref: new GuideRef('43', ['حلاوه', 'حلاوى', 'حلوى']),
      label: 'حلاوة طحينية',
      monthly: 360,
      unit: 'جم',
      sub: new GuideRef('76', ['قشطه']),
      subRatio: 1,
      subUnit: 'جم',
    }),
    new GuideItemLine({
      ref: new GuideRef('39', ['تمر']),
      label: 'تمر',
      monthly: 1500,
      unit: 'جم',
      sub: new GuideRef('53', ['زبيب']),
      subRatio: 0.5,
      subUnit: 'جم',
    }),
    new GuideItemLine({
      ref: new GuideRef('46', ['خميره']),
      label: 'خميرة',
      monthly: 120,
      unit: 'جم',
      critical: true,
    }),
    new GuideItemLine({
      ref: new GuideRef('94', ['ملح']),
      label: 'ملح',
      monthly: 0.3,
      unit: 'كجم',
      critical: true,
    }),
    new GuideItemLine({
      ref: new GuideRef('3', ['سكر']),
      label: 'سكر',
      monthly: 0.54,
      unit: 'كجم',
      note: 'استهلاك المطبخ والفرن',
    }),
    new GuideItemLine({
      ref: new GuideRef('95', ['بطاط', 'بطاطس']),
      label: 'بطاط',
      monthly: 3,
      unit: 'كجم',
      sub: new GuideRef('97', ['كوسه', 'كوسا']),
      subRatio: 1,
      subUnit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('67', ['طماط', 'طماطم'], { exclude: ['صلصه', 'معجون'] }),
      label: 'طماط',
      monthly: 1.5,
      unit: 'كجم',
      sub: new GuideRef('5', ['صلصه', 'معجون']),
      subRatio: 0.2,
      subUnit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('36', ['بصل']),
      label: 'بصل',
      monthly: 1.2,
      unit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('97', ['كوسه', 'كوسا']),
      label: 'كوسة',
      monthly: 0.888,
      unit: 'كجم',
      sub: new GuideRef('98', ['باذنجان']),
      subRatio: 1,
      subUnit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('98', ['باذنجان']),
      label: 'باذنجان',
      monthly: 0.45,
      unit: 'كجم',
      sub: new GuideRef('97', ['كوسه', 'كوسا']),
      subRatio: 1,
      subUnit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('99', ['جزر']),
      label: 'جزر',
      monthly: 1.5,
      unit: 'كجم',
      sub: new GuideRef('95', ['بطاط', 'بطاطس']),
      subRatio: 1,
      subUnit: 'كجم',
    }),
    new GuideItemLine({
      ref: new GuideRef('96', ['بسباس اخضر', 'فلفل اخضر']),
      label: 'بسباس أخضر',
      monthly: 0.45,
      unit: 'كجم',
    }),
  ];

  // ───────────────────────── المجموعات («مجموعات الاستحقاق»)

  static readonly legumes = 'guide-legumes';
  static readonly flour = 'guide-flour';
  static readonly oil = 'guide-oil';
  static readonly paste = 'guide-paste';
  static readonly tea = 'guide-tea';
  static readonly garlic = 'guide-garlic';
  static readonly spices = 'guide-spices';
  static readonly cream = 'guide-cream';

  private static readonly _spiceWords: readonly string[] = [
    'كمون',
    'كبزره',
    'كزبره',
    'كاري',
    'فلفل اسود',
    'فلفل حبوب',
    'فلفل مطحون',
    'بسباس عدني',
    'بسباس حيمي',
    'حيمي',
    'قرفه',
    'هيل',
    'قرنفل',
    'غار',
    'دقن',
    'زنجبيل',
    'هرد',
    'كركم',
    'لومي',
    'ليمون مجفف',
    'ليم مجفف',
    'موتو',
    'معزز',
    'ماجي',
    'مرقه',
    'صفار',
    'زعفران',
    'زبيب',
    'بهارات',
  ];

  static readonly groups: readonly GuideGroupLine[] = [
    new GuideGroupLine({
      id: SupplyGuide.legumes,
      name: 'فول / بقوليات',
      unit: 'كجم',
      monthly: 5.4,
      split: GroupSplit.byStock,
      members: ['6', '7', '70', '69', '72', '32'],
      words: ['فاصوليا', 'فاصولياء', 'فول', 'بازلياء', 'بزاليا', 'بازلاء', 'عدس'],
      critical: true,
    }),
    new GuideGroupLine({
      id: SupplyGuide.flour,
      name: 'دقيق مخبز',
      unit: 'كجم',
      monthly: 14.5,
      split: GroupSplit.shares,
      members: ['48', '27', '50', '49'],
      words: ['دقيق'],
      shares: { '48': 35, '27': 35, '50': 15, '49': 15 },
      critical: true,
    }),
    new GuideGroupLine({
      id: SupplyGuide.oil,
      name: 'زيت نباتي',
      unit: 'لتر',
      monthly: 0.81,
      split: GroupSplit.priority,
      members: ['2', '55', '58'],
      words: ['زيت', 'سمن'],
    }),
    new GuideGroupLine({
      id: SupplyGuide.paste,
      name: 'صلصة طماطم',
      unit: 'كجم',
      monthly: 0.31,
      split: GroupSplit.byStock,
      members: ['5', '66'],
      words: ['صلصه', 'معجون'],
    }),
    new GuideGroupLine({
      id: SupplyGuide.tea,
      name: 'شاي',
      unit: 'كجم',
      monthly: 0.15,
      split: GroupSplit.byStock,
      members: ['59', '60'],
      words: ['شاي', 'شاهي'],
    }),
    new GuideGroupLine({
      id: SupplyGuide.garlic,
      name: 'ثوم',
      unit: 'كجم',
      monthly: 0.14,
      split: GroupSplit.priority,
      members: ['41', '42'],
      words: ['ثوم', 'ثومه'],
    }),
    new GuideGroupLine({
      id: SupplyGuide.spices,
      name: 'بهارات متنوعة',
      unit: 'كجم',
      monthly: 0.3,
      split: GroupSplit.byStock,
      members: [
        '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '20', '33', '34', '35', '37', '47', '54', '61',
        '63', '64', '65', '78', '79', '80', '87', '90', '91', '92',
      ],
      words: SupplyGuide._spiceWords,
    }),
    new GuideGroupLine({
      id: SupplyGuide.cream,
      name: 'قشطة',
      unit: 'جم',
      monthly: 310,
      split: GroupSplit.byStock,
      members: ['18', '76'],
      words: ['قشطه'],
    }),
  ];

  // ───────────────────────── الأطباق والقائمة الأسبوعية والتوابع

  private static readonly _b = StandardRations.breakfast;
  private static readonly _l = StandardRations.lunch;
  private static readonly _d = StandardRations.dinner;

  static readonly dishes: readonly GuideDish[] = [
    new GuideDish(
      'guide-d1',
      'فاصولياء بيضاء / فول مدمس',
      [SupplyGuide._b, SupplyGuide._d, StandardRations.suhoor],
      [GuideComponent.group(SupplyGuide.legumes)],
    ),
    new GuideDish(
      'guide-d2',
      'فاصولياء رقشاء بالبيض',
      [SupplyGuide._b, SupplyGuide._d],
      [GuideComponent.group(SupplyGuide.legumes), GuideComponent.item('38')],
    ),
    new GuideDish(
      'guide-d3',
      'أرز + دجاج + مشكل',
      [SupplyGuide._l, StandardRations.iftar],
      [
        GuideComponent.item('1'),
        GuideComponent.item('26'),
        GuideComponent.item('95'),
        GuideComponent.item('97'),
        GuideComponent.item('98'),
        GuideComponent.item('99'),
      ],
    ),
    new GuideDish(
      'guide-d4',
      'تونة مطبوخة بالكشنة',
      [SupplyGuide._d, SupplyGuide._l],
      [GuideComponent.item('40')],
    ),
    new GuideDish(
      'guide-d5',
      'عشاء نواشف (جبن مثلثات + حلاوة طحينية)',
      [SupplyGuide._d, SupplyGuide._b, StandardRations.suhoor],
      [GuideComponent.item('19'), GuideComponent.item('43')],
    ),
    new GuideDish(
      'guide-d6',
      'قشطة بالعسل ونواشف',
      [SupplyGuide._d, SupplyGuide._b],
      [GuideComponent.group(SupplyGuide.cream), GuideComponent.item('19')],
    ),
  ];

  /// القائمة الأسبوعية من السبت (٠) إلى الجمعة (٦): (إفطار، غداء، عشاء).
  static readonly week: readonly (readonly [string, string, string])[] = [
    ['guide-d1', 'guide-d3', 'guide-d5'], // السبت
    ['guide-d2', 'guide-d3', 'guide-d1'], // الأحد
    ['guide-d1', 'guide-d3', 'guide-d4'], // الإثنين
    ['guide-d2', 'guide-d3', 'guide-d6'], // الثلاثاء
    ['guide-d1', 'guide-d3', 'guide-d4'], // الأربعاء
    ['guide-d2', 'guide-d3', 'guide-d1'], // الخميس
    ['guide-d1', 'guide-d3', 'guide-d6'], // الجمعة
  ];

  /// أوزان التوابع (إفطار، غداء، عشاء) — صفرٌ ⇒ لا يُصرف في الوجبة.
  static readonly weights: readonly (readonly [GuideComponent, number, number, number])[] = [
    [GuideComponent.group(SupplyGuide.flour), 40, 20, 40],
    [GuideComponent.item('46'), 40, 20, 40],
    [GuideComponent.group(SupplyGuide.oil), 10, 20, 10],
    [GuideComponent.group(SupplyGuide.paste), 10, 20, 10],
    [GuideComponent.item('36'), 10, 20, 10],
    [GuideComponent.group(SupplyGuide.garlic), 10, 20, 10],
    [GuideComponent.item('67'), 20, 60, 20],
    [GuideComponent.item('96'), 20, 60, 20],
    [GuideComponent.group(SupplyGuide.spices), 20, 60, 20],
    [GuideComponent.item('94'), 20, 60, 20],
    [GuideComponent.group(SupplyGuide.tea), 50, 0, 50],
    [GuideComponent.item('3'), 50, 0, 50],
    [GuideComponent.item('39'), 0, 100, 0],
  ];

  // ───────────────────────── التطبيق

  /// يطبّق الدليل على أصناف الجهة: المقررات المفردة، والمجموعات، والأطباق.
  static plan(catalog: readonly GuideCatalogItem[]): GuidePlan {
    const issues: string[] = [];
    const byCode = new Map<string, GuideCatalogItem>();
    for (const i of catalog) {
      const code = i.code.trim();
      if (code.length > 0) {
        const lat = SupplyGuide.latin(code);
        if (!byCode.has(lat)) byCode.set(lat, i);
      }
    }
    const used = new Set<string>();

    const find = (r: GuideRef): GuideCatalogItem | null => {
      const byC = byCode.get(r.code);
      if (byC !== undefined && SupplyGuide.matches(byC.name, r.words, r.exclude)) return byC;
      // الكود في هذه الجهة صنفٌ آخر (أو لا كود): بالاسم، أول صنفٍ لم يُستعمل.
      const cands = catalog.filter((i) => SupplyGuide.matches(i.name, r.words, r.exclude));
      if (cands.length === 0) return null;
      return cands.find((i) => !used.has(i.id)) ?? cands[0];
    };

    // ── المجموعات أولًا: عضو المجموعة لا يأخذ مقررًا مفردًا.
    const outGroups: EntitlementGroup[] = [];
    const memberIds = new Set<string>();
    for (const g of SupplyGuide.groups) {
      const members: GroupMember[] = [];
      const add = (it: GuideCatalogItem, share: number): void => {
        if (memberIds.has(it.id) || members.some((m) => m.itemId === it.id)) return;
        const per =
          GroupUnitGuess.perBase(g.unit, it.baseUnit, it.name) ??
          SupplyGuide._countPerBase(g.unit, it.baseUnit);
        if (per === null || per <= 0) {
          issues.push(
            `«${it.name}» في «${g.name}»: وحدة «${it.baseUnit}» لا تُحوَّل إلى ${g.unit} — أضِف معامله يدويًّا`,
          );
          return;
        }
        members.push(
          new GroupMember({
            itemId: it.id,
            itemName: it.name,
            perBase: SupplyGuide._r6(per),
            share,
          }),
        );
      };

      for (const code of g.members) {
        const it = byCode.get(code);
        if (it !== undefined && SupplyGuide.matches(it.name, g.words, g.exclude)) {
          add(it, g.shares[code] ?? 0);
        }
      }
      if (members.length === 0) {
        // لا كود مطابق: بكلمات الاسم.
        for (const it of catalog) {
          if (SupplyGuide.matches(it.name, g.words, g.exclude)) add(it, 0);
        }
      }
      if (members.length === 0) {
        issues.push(`مجموعة «${g.name}»: لا صنف مطابق في الأصناف`);
        continue;
      }
      const split =
        g.split === GroupSplit.shares && members.every((m) => m.share <= 0)
          ? GroupSplit.byStock
          : g.split;
      for (const m of members) {
        memberIds.add(m.itemId);
        used.add(m.itemId);
      }
      outGroups.push(
        new EntitlementGroup({
          id: g.id,
          name: g.name,
          unitName: g.unit,
          monthlyPerPerson: g.monthly,
          isCritical: g.critical,
          split,
          members,
          notes: `${SupplyGuide.label} — ${SupplyGuide.note}`,
        }),
      );
    }

    // ── الأصناف المفردة.
    const ents: Record<string, GuideEntitlement> = {};
    const refItem = new Map<string, GuideCatalogItem>();
    for (const line of SupplyGuide.items) {
      const it = find(line.ref);
      if (it === null) {
        issues.push(`«${line.label}» (كود ${line.ref.code}): لا صنف مطابق في الأصناف`);
        continue;
      }
      refItem.set(line.ref.code, it);
      if (memberIds.has(it.id)) {
        issues.push(`«${it.name}» عضوٌ في مجموعة — مقرره من مجموعته`);
        continue;
      }
      const toBase = SupplyGuide.baseUnitsPer(line.unit, it);
      if (toBase === null) {
        issues.push(
          `«${it.name}»: وحدة أساسه «${it.baseUnit}» لا تُحوَّل من ${line.unit} — اكتب مقرره يدويًّا`,
        );
        continue;
      }
      used.add(it.id);
      let subId = '';
      let subName = '';
      let ratio = 0.0;
      if (line.sub !== null) {
        const sub = find(line.sub);
        const subTo = sub === null ? null : SupplyGuide.baseUnitsPer(line.subUnit, sub);
        if (sub !== null && sub.id !== it.id && subTo !== null) {
          subId = sub.id;
          subName = sub.name;
          ratio = SupplyGuide._r6((line.subRatio * subTo) / toBase);
        }
      }
      ents[it.id] = new GuideEntitlement({
        item: it,
        monthlyBase: SupplyGuide._r6(line.monthly * toBase),
        isCritical: line.critical,
        substituteItemId: subId,
        substituteItemName: subName,
        substituteRatio: ratio,
        note: `وفق ${SupplyGuide.label}${line.note.length === 0 ? '' : ` — ${line.note}`}`,
      });
    }

    // ── الأطباق والقائمة الأسبوعية والتوابع.
    const keyOf = (c: GuideComponent): string | null => {
      if (c.groupId !== null) {
        return outGroups.some((g) => g.id === c.groupId)
          ? EntitlementGroups.keyPrefix + c.groupId
          : null;
      }
      const it = c.code === null ? undefined : refItem.get(c.code);
      if (it === undefined) return null;
      // صنفٌ صار عضوًا في مجموعة يُطبخ بمجموعته.
      for (const g of outGroups) {
        if (g.memberOf(it.id) !== null) return g.key;
      }
      return it.id;
    };

    const outDishes: MealDish[] = [];
    for (const d of SupplyGuide.dishes) {
      const comps: string[] = [];
      for (const c of d.components) {
        const k = keyOf(c);
        if (k !== null && !comps.includes(k)) comps.push(k);
      }
      if (comps.length === 0) {
        issues.push(`الطبق «${d.name}»: لا مكوّن مطابق — لم يُنشأ`);
        continue;
      }
      outDishes.push(
        new MealDish({ id: d.id, name: d.name, meals: d.meals, components: comps }),
      );
    }
    const ids = new Set<string>(outDishes.map((d) => d.id));
    const weekly: Record<string, string[]> = {};
    for (let idx = 0; idx < SupplyGuide.week.length; idx++) {
      const [b, l, dn] = SupplyGuide.week[idx];
      for (const [meal, id] of [
        [SupplyGuide._b, b],
        [SupplyGuide._l, l],
        [SupplyGuide._d, dn],
      ] as const) {
        if (ids.has(id)) weekly[DishMenu.slot(idx, meal)] = [id];
      }
    }
    const baseWeights: Record<string, Record<string, number>> = {};
    for (const [c, b, l, dn] of SupplyGuide.weights) {
      const k = keyOf(c);
      if (k === null) continue;
      const w: Record<string, number> = {};
      if (b > 0) w[SupplyGuide._b] = b;
      if (l > 0) w[SupplyGuide._l] = l;
      if (dn > 0) w[SupplyGuide._d] = dn;
      baseWeights[k] = w;
    }

    return new GuidePlan({
      entitlements: ents,
      groups: outGroups,
      menu: new DishMenu({ dishes: outDishes, weekly, baseWeights }),
      issues,
    });
  }

  /// يدمج مجموعات الدليل في مجموعات الجهة: مجموعة الدليل تحلّ محلّ ما يحمل معرّفها
  /// أو اسمها، وأعضاؤها يُرفعون من أي مجموعةٍ أخرى (الصنف في مجموعةٍ واحدة)، وما فرغ
  /// بعد ذلك يُحذف.
  static mergeGroups(
    current: EntitlementGroups,
    guide: readonly EntitlementGroup[],
  ): EntitlementGroups {
    const names = new Set<string>(guide.map((g) => g.name.trim()));
    const ids = new Set<string>(guide.map((g) => g.id));
    const taken = new Set<string>();
    for (const g of guide) {
      for (const m of g.members) taken.add(m.itemId);
    }
    const kept: EntitlementGroup[] = [];
    for (const g of current.groups) {
      if (ids.has(g.id) || names.has(g.name.trim())) continue;
      const members = g.members.filter((m) => !taken.has(m.itemId));
      if (members.length === 0) continue;
      kept.push(
        members.length === g.members.length ? g : g.copyWith({ members }),
      );
    }
    return new EntitlementGroups([...kept, ...guide]);
  }

  /// يدمج أطباق الدليل في قائمة الجهة: أطباق الجهة الأخرى تبقى، والقائمة الأسبوعية
  /// للوجبات الثلاث تُستبدل بقائمة الدليل (خانات رمضان تبقى)، وأوزان الدليل تغلب.
  static mergeMenu(current: DishMenu, guide: DishMenu): DishMenu {
    const ids = new Set<string>(guide.dishes.map((d) => d.id));
    const threeMeals = new Set<string>([SupplyGuide._b, SupplyGuide._l, SupplyGuide._d]);
    const weekly: Record<string, readonly string[]> = {};
    for (const [k, v] of Object.entries(current.weekly)) {
      const mealPart = k.split('|').pop() ?? '';
      if (!threeMeals.has(mealPart)) {
        const filtered = v.filter((id) => !ids.has(id));
        if (filtered.length > 0) weekly[k] = filtered;
      }
    }
    for (const [k, v] of Object.entries(guide.weekly)) {
      if (v.length > 0) weekly[k] = v;
    }
    return new DishMenu({
      dishes: [...current.dishes.filter((d) => !ids.has(d.id)), ...guide.dishes],
      weekly,
      baseWeights: { ...current.baseWeights, ...guide.baseWeights },
    });
  }

  // ───────────────────────── أدوات

  /// كم وحدةَ أساسٍ من [item] في وحدة [unit] واحدة، أو `null` إن لم تُعرف.
  static baseUnitsPer(unit: string, item: GuideCatalogItem): number | null {
    const per =
      GroupUnitGuess.perBase(unit, item.baseUnit, item.name) ??
      SupplyGuide._countPerBase(unit, item.baseUnit);
    if (per === null || per <= 0) return null;
    return 1 / per;
  }

  /// وحدتا عدٍّ (حبة/علبة…) تُعدّ إحداهما بالأخرى.
  private static _countPerBase(unit: string, base: string): number | null {
    const counts = new Set(['حبه', 'حبة', 'قطعه', 'قطعة', 'عدد', 'بيضه', 'بيضة']);
    const u = unit.trim();
    const b = base.trim();
    if (u === b) return 1;
    if (counts.has(u) && counts.has(b)) return 1;
    return null;
  }

  /// يطابق الاسم كلمةً من [words] (كلمةٌ مركّبة تحتاج كلماتها كلها)، ولا يحوي ما في [exclude].
  static matches(
    name: string,
    words: readonly string[],
    exclude: readonly string[] = [],
  ): boolean {
    const tokens = SupplyGuide._tokens(name);
    const has = (w: string): boolean => {
      const parts = Array.from(SupplyGuide._tokens(w));
      return (
        parts.length > 0 &&
        parts.every((p) => tokens.has(p) || tokens.has(`ال${p}`))
      );
    };

    if (exclude.some(has)) return false;
    return words.some(has);
  }

  private static _tokens(s: string): Set<string> {
    const out = new Set<string>();
    for (const t of SupplyGuide.normalize(s).split(/[^ء-ي]+/)) {
      if (t.length > 0) out.add(t);
    }
    return out;
  }

  /// توحيد الكتابة العربية للمطابقة: الهمزات، التاء المربوطة، الألف المقصورة، التشكيل.
  static normalize(s: string): string {
    return s
      .replace(/[ً-ْـ]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي');
  }

  static latin(s: string): string {
    const ar = '٠١٢٣٤٥٦٧٨٩';
    let out = '';
    for (const c of s) {
      const i = ar.indexOf(c);
      out += i >= 0 ? `${i}` : c;
    }
    return out;
  }

  private static _r6(v: number): number {
    return dartRound(v * 1000000) / 1000000;
  }
}
