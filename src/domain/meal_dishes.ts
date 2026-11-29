/// الأطباق الأساسية والقائمة الأسبوعية — خطة الوجبات من **الطبق الأساسي** لكل وجبة
/// (قرار المالك 2026-10-25).
///
/// يحدّد المستخدم لكل يومٍ ووجبة طبقها الأساسي (عشاء: جبن وحلاوة، صبوح: قشطة، عشاء:
/// فاصوليا بيضاء…)، والنظام يحسب المكوّنات كلها من **الاستحقاق** نفسه:
///
/// • **مكوّن الطبق** (صنفٌ أو مجموعة استحقاق في تعريف طبقٍ ما): مستحقه على مدى الخطة
///   يُقسَم على مرات تقديمه فيها. قشطة ١٠ حبات للفرد شهريًّا قُدِّمت ٥ مرات ⇒ حبتان في
///   كل مرة — فمجموع الخطة = الاستحقاق تمامًا، لا يزيد ولا ينقص.
/// • **التوابع** (كل صنفٍ أو مجموعةٍ لها مقرر وليست مكوّنًا في أي طبق: الخبز والشاي
///   والسكر والزيت والبهارات…): مقررها اليومي موزَّعٌ على وجبات اليوم بأوزانٍ —
///   من أساس القالب القياسي إن رُبط الصنف بمكوّنه القياسي، وإلا بالتساوي، وللمستخدم
///   أن يغيّرها.
/// • **المجموعة** تُوزَّع على أصنافها بنسبها الثابتة (دقيق أبيض ٦٦٪ وأسمر ٣٤٪)، أو
///   بالأولوية، وإلا بالتساوي ([EntitlementGroup.planShares]).
///
/// منطقٌ خالص يُختبر بلا قاعدة ولا واجهة.

import { EntitlementGroups } from './entitlement_groups';
import {
  GeneratedEntry,
  MealEntry,
  StandardMap,
  StandardRations,
  StdCatalogItem,
  StdMealLine,
  StdSeasons,
} from './meal_plan';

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

function _dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function _compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function _isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/// طبقٌ أساسي: اسمه، والوجبات التي يصلح لها (فارغة ⇒ كلها)، ومكوّناته (معرّف صنف
/// أو مفتاح مجموعة `grp:`).
export class MealDish {
  readonly id: string;
  readonly name: string;
  readonly meals: readonly string[];
  readonly components: readonly string[];

  constructor({
    id,
    name,
    meals = [],
    components = [],
  }: {
    readonly id: string;
    readonly name: string;
    readonly meals?: readonly string[];
    readonly components?: readonly string[];
  }) {
    this.id = id;
    this.name = name;
    this.meals = meals;
    this.components = components;
  }

  fits(meal: string): boolean {
    return this.meals.length === 0 || this.meals.includes(meal);
  }

  copyWith({
    name,
    meals,
    components,
  }: {
    readonly name?: string;
    readonly meals?: readonly string[];
    readonly components?: readonly string[];
  }): MealDish {
    return new MealDish({
      id: this.id,
      name: name ?? this.name,
      meals: meals ?? this.meals,
      components: components ?? this.components,
    });
  }

  toMap(): Record<string, unknown> {
    return {
      id: this.id,
      name: this.name,
      meals: [...this.meals],
      components: [...this.components],
    };
  }

  static fromMap(m: unknown): MealDish | null {
    if (!_isRecord(m)) return null;
    const id = `${m['id'] ?? ''}`.trim();
    const name = `${m['name'] ?? ''}`.trim();
    if (id.length === 0 || name.length === 0) return null;
    const list = (v: unknown): string[] => {
      if (!Array.isArray(v)) return [];
      const out: string[] = [];
      for (const x of v) {
        const s = `${x}`.trim();
        if (s.length > 0) out.push(s);
      }
      return out;
    };
    return new MealDish({
      id,
      name,
      meals: list(m['meals']),
      components: list(m['components']),
    });
  }
}

/// مجموعة الوجبات التي تُبنى عليها الخطة.
export class DishMealSet {
  static readonly standard = new DishMealSet(
    'standard',
    'ثلاث وجبات (إفطار، غداء، عشاء)',
    [StandardRations.breakfast, StandardRations.lunch, StandardRations.dinner],
  );

  static readonly ramadan = new DishMealSet(
    'ramadan',
    'رمضان (سحور، إفطار رمضان)',
    [StandardRations.suhoor, StandardRations.iftar],
  );

  static readonly values: readonly DishMealSet[] = [
    DishMealSet.standard,
    DishMealSet.ramadan,
  ];

  private constructor(
    readonly name: string,
    readonly label: string,
    readonly meals: readonly string[],
  ) {}

  static byName(v: unknown): DishMealSet {
    for (const s of DishMealSet.values) {
      if (s.name === v) return s;
    }
    return DishMealSet.standard;
  }

  /// أساس كل وجبة في القالب القياسي — منه أوزان التوابع الافتراضية.
  get bases(): Readonly<Record<string, readonly StdMealLine[]>> {
    if (this === DishMealSet.standard) {
      return {
        [StandardRations.breakfast]: StandardRations.breakfastBase,
        [StandardRations.lunch]: StandardRations.lunchBase,
        [StandardRations.dinner]: StandardRations.dinnerBase,
      };
    }
    return {
      [StandardRations.suhoor]: StdSeasons.suhoorBase,
      [StandardRations.iftar]: StdSeasons.iftarBase,
    };
  }
}

/// إعداد الأطباق المزامَن (`mealDishes`): الأطباق، والقائمة الأسبوعية (`<يوم الدورة
/// ٠..٦>|<الوجبة>` ⇒ أطباقها، السبت ٠)، وأوزان التوابع التي غيّرها المستخدم.
export class DishMenu {
  static readonly empty = new DishMenu();

  readonly dishes: readonly MealDish[];
  readonly weekly: Readonly<Record<string, readonly string[]>>;

  /// المفتاح (صنف أو `grp:`) ⇒ الوجبة ⇒ وزنها — يغلب الافتراضي.
  readonly baseWeights: Readonly<Record<string, Readonly<Record<string, number>>>>;

  constructor({
    dishes = [],
    weekly = {},
    baseWeights = {},
  }: {
    readonly dishes?: readonly MealDish[];
    readonly weekly?: Readonly<Record<string, readonly string[]>>;
    readonly baseWeights?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  } = {}) {
    this.dishes = dishes;
    this.weekly = weekly;
    this.baseWeights = baseWeights;
  }

  static slot(cycleIndex: number, meal: string): string {
    return `${cycleIndex}|${meal}`;
  }

  dish(id: string): MealDish | null {
    for (const d of this.dishes) {
      if (d.id === id) return d;
    }
    return null;
  }

  /// كل مكوّنٍ في أي طبق — وما سواه من المقررات «توابع».
  get componentKeys(): Set<string> {
    const out = new Set<string>();
    for (const d of this.dishes) {
      for (const c of d.components) {
        out.add(c);
      }
    }
    return out;
  }

  copyWith({
    dishes,
    weekly,
    baseWeights,
  }: {
    readonly dishes?: readonly MealDish[];
    readonly weekly?: Readonly<Record<string, readonly string[]>>;
    readonly baseWeights?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  }): DishMenu {
    return new DishMenu({
      dishes: dishes ?? this.dishes,
      weekly: weekly ?? this.weekly,
      baseWeights: baseWeights ?? this.baseWeights,
    });
  }

  toMap(): Record<string, unknown> {
    const weeklyOut: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(this.weekly)) {
      weeklyOut[k] = [...v];
    }
    const weightsOut: Record<string, Record<string, number>> = {};
    for (const [k, v] of Object.entries(this.baseWeights)) {
      weightsOut[k] = { ...v };
    }
    return {
      dishes: this.dishes.map((d) => d.toMap()),
      weekly: weeklyOut,
      baseWeights: weightsOut,
    };
  }

  static fromMap(m: Record<string, unknown>): DishMenu {
    const dishes: MealDish[] = [];
    if (Array.isArray(m['dishes'])) {
      for (const x of m['dishes']) {
        const d = MealDish.fromMap(x);
        if (d !== null) dishes.push(d);
      }
    }
    const ids = new Set<string>(dishes.map((d) => d.id));
    const weekly: Record<string, string[]> = {};
    if (_isRecord(m['weekly'])) {
      for (const [k, v] of Object.entries(m['weekly'])) {
        if (Array.isArray(v)) {
          const list: string[] = [];
          for (const x of v) {
            const s = `${x}`;
            if (ids.has(s)) list.push(s);
          }
          if (list.length > 0) weekly[k] = list;
        }
      }
    }
    const weights: Record<string, Record<string, number>> = {};
    if (_isRecord(m['baseWeights'])) {
      for (const [k, v] of Object.entries(m['baseWeights'])) {
        if (!_isRecord(v)) continue;
        const w: Record<string, number> = {};
        for (const [meal, x] of Object.entries(v)) {
          const n =
            typeof x === 'number'
              ? x
              : Number.isFinite(Number(`${x}`.trim())) && `${x}`.trim().length > 0
                ? Number(`${x}`.trim())
                : 0;
          if (n > 0) w[meal] = n;
        }
        if (Object.keys(w).length > 0) weights[k] = w;
      }
    }
    return new DishMenu({ dishes, weekly, baseWeights: weights });
  }
}

/// سطرٌ مولَّد مع تبريره.
export class DishPlanResult {
  readonly entries: readonly GeneratedEntry[];

  /// مكوّنات أطباقٍ لها مقرر ولم تُقدَّم في الخطة أبدًا — مستحقها لم يُوزَّع.
  readonly unserved: readonly string[];

  /// ملاحظاتٌ للمستخدم (مكوّن طبقٍ بلا مقرر…).
  readonly notes: readonly string[];

  constructor({
    entries,
    unserved = [],
    notes = [],
  }: {
    readonly entries: readonly GeneratedEntry[];
    readonly unserved?: readonly string[];
    readonly notes?: readonly string[];
  }) {
    this.entries = entries;
    this.unserved = unserved;
    this.notes = notes;
  }
}

/// صنفٌ أو مجموعة كما يحتاجها المحرّك.
export class DishRate {
  /// معرّف الصنف أو مفتاح المجموعة.
  readonly key: string;
  readonly name: string;

  /// المقرر الشهري للفرد (أساس ٣٠ يومًا) بوحدة أساس الصنف أو وحدة المجموعة.
  readonly monthly: number;
  readonly unit: string;

  constructor({
    key,
    name,
    monthly,
    unit = '',
  }: {
    readonly key: string;
    readonly name: string;
    readonly monthly: number;
    readonly unit?: string;
  }) {
    this.key = key;
    this.name = name;
    this.monthly = monthly;
    this.unit = unit;
  }
}

export class DishPlanEngine {
  private constructor() {}

  /// خانات الخطة من القائمة الأسبوعية: لكل يومٍ ووجبة أطباقُ يوم دورته.
  static slotsFromWeekly(
    dates: readonly string[],
    meals: readonly string[],
    menu: DishMenu,
  ): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const date of dates) {
      const d = _tryParseDateTime(date);
      if (d === null) continue;
      const idx = StandardRations.cycleIndexOf(d);
      for (const m of meals) {
        const ids = menu.weekly[DishMenu.slot(idx, m)] ?? [];
        if (ids.length > 0) out[DishPlanEngine.slotKey(date, m)] = [...ids];
      }
    }
    return out;
  }

  static slotKey(date: string, meal: string): string {
    return `${date}|${meal}`;
  }

  /// أوزان التوابع الافتراضية: من أساس القالب لمكوّنٍ قياسيٍّ مربوطٍ بالمفتاح (أو بأحد
  /// أصناف مجموعته)، وإلا وجبات المجموعة بالتساوي.
  static defaultWeights(
    key: string,
    set: DishMealSet,
    map: StandardMap,
    groups: EntitlementGroups,
  ): Record<string, number> {
    const g = groups.byKey(key);
    const ids = new Set<string>(
      g === null ? [key] : g.members.map((m) => m.itemId),
    );
    const w: Record<string, number> = {};
    for (const [stdKey, link] of Object.entries(map.links)) {
      if (!ids.has(link.itemId)) continue;
      for (const [meal, lines] of Object.entries(set.bases)) {
        for (const l of lines) {
          if (l.key === stdKey && l.qty > 0) {
            w[meal] = (w[meal] ?? 0) + l.qty;
          }
        }
      }
    }
    if (Object.keys(w).length > 0) return w;
    const eq: Record<string, number> = {};
    for (const m of set.meals) eq[m] = 1;
    return eq;
  }

  /// يبني سطور الخطة.
  ///
  /// [rates] المقررات الفعّالة (أصنافٌ ليست في مجموعة، ومجموعات)، و[slots] أطباق كل
  /// (يومٍ|وجبة). [itemOf] صنف الكتالوج لكتابة اسمه ووحدته.
  static build({
    dates,
    set,
    slots,
    menu,
    rates,
    groups,
    map,
    itemOf,
  }: {
    readonly dates: readonly string[];
    readonly set: DishMealSet;
    readonly slots: Readonly<Record<string, readonly string[]>>;
    readonly menu: DishMenu;
    readonly rates: readonly DishRate[];
    readonly groups: EntitlementGroups;
    readonly map: StandardMap;
    readonly itemOf: (itemId: string) => StdCatalogItem | null | undefined;
  }): DishPlanResult {
    const days = dates.length;
    const byKey = new Map<string, DishRate>();
    for (const r of rates) {
      if (r.monthly > 0) byKey.set(r.key, r);
    }
    const componentKeys = menu.componentKeys;
    const notes: string[] = [];

    // مرات تقديم كل مكوّن في الخطة.
    const servings = new Map<string, Array<readonly [string, string]>>();
    for (const date of dates) {
      for (const meal of set.meals) {
        const ids = slots[DishPlanEngine.slotKey(date, meal)] ?? [];
        const keys = new Set<string>();
        for (const id of ids) {
          const dish = menu.dish(id);
          if (dish !== null) {
            for (const c of dish.components) keys.add(c);
          }
        }
        for (const k of keys) {
          let list = servings.get(k);
          if (list === undefined) {
            list = [];
            servings.set(k, list);
          }
          list.push([date, meal]);
        }
      }
    }

    // الكمية للفرد في كل (يوم|وجبة) لكل مفتاح، بوحدته (أساس الصنف أو وحدة المجموعة).
    const perSlot = new Map<string, Map<string, number>>();
    const put = (key: string, date: string, meal: string, q: number): void => {
      if (q <= 0) return;
      let bySlot = perSlot.get(key);
      if (bySlot === undefined) {
        bySlot = new Map<string, number>();
        perSlot.set(key, bySlot);
      }
      const sk = DishPlanEngine.slotKey(date, meal);
      bySlot.set(sk, (bySlot.get(sk) ?? 0) + q);
    };

    const unserved: string[] = [];
    for (const r of byKey.values()) {
      const total = (r.monthly / 30.0) * days;
      if (componentKeys.has(r.key)) {
        const s = servings.get(r.key) ?? [];
        if (s.length === 0) {
          unserved.push(r.name);
          continue;
        }
        for (const [date, meal] of s) {
          put(r.key, date, meal, total / s.length);
        }
      } else {
        const w =
          menu.baseWeights[r.key] ??
          DishPlanEngine.defaultWeights(r.key, set, map, groups);
        const used: Array<readonly [string, number]> = [];
        let sum = 0;
        for (const [mealKey, weight] of Object.entries(w)) {
          if (set.meals.includes(mealKey) && weight > 0) {
            used.push([mealKey, weight]);
            sum += weight;
          }
        }
        if (sum <= 0) continue;
        for (const date of dates) {
          for (const [meal, weight] of used) {
            put(r.key, date, meal, ((r.monthly / 30.0) * weight) / sum);
          }
        }
      }
    }
    for (const k of componentKeys) {
      if (servings.has(k) && !byKey.has(k)) {
        notes.push(
          `«${DishPlanEngine._nameOf(k, groups, itemOf)}» في طبقٍ بلا مقرر — لا يُولَّد له سطر`,
        );
      }
    }

    // المفتاح ⇒ أصنافه: الصنف نفسه، والمجموعة بنسب أصنافها.
    const merged = new Map<string, GeneratedEntry>();
    for (const [key, bySlot] of perSlot.entries()) {
      const g = groups.byKey(key);
      const parts: Array<readonly [string, number]> = [];
      if (g === null) {
        parts.push([key, 1.0]);
      } else {
        for (const [memberId, share] of Object.entries(g.planShares)) {
          const m = g.memberOf(memberId);
          if (m !== null) parts.push([memberId, share / m.perBase]);
        }
      }
      for (const [itemId, factor] of parts) {
        const it = itemOf(itemId) ?? null;
        if (it === null) continue;
        for (const [slot, q] of bySlot.entries()) {
          const i = slot.indexOf('|');
          const date = slot.substring(0, i);
          const meal = slot.substring(i + 1);
          const k = `${slot}|${itemId}`;
          const prev = merged.get(k)?.entry.qtyPerPerson ?? 0;
          merged.set(
            k,
            new GeneratedEntry({
              itemCode: it.code,
              stdKey: `dish:${key}`,
              entry: new MealEntry({
                entryDate: date,
                mealType: meal,
                itemId: it.id,
                itemName: it.name,
                unitName: it.baseUnit,
                qtyPerPerson: DishPlanEngine._r6(prev + q * factor),
                isCritical: true,
              }),
            }),
          );
        }
      }
    }

    const entries = Array.from(merged.values()).filter(
      (e) => e.entry.qtyPerPerson > 0,
    );
    entries.sort((a, b) => {
      const d = _compareCodeUnits(a.entry.entryDate, b.entry.entryDate);
      if (d !== 0) return d;
      const m =
        set.meals.indexOf(a.entry.mealType) - set.meals.indexOf(b.entry.mealType);
      return m !== 0 ? m : _compareCodeUnits(a.entry.itemName, b.entry.itemName);
    });
    return new DishPlanResult({ entries, unserved, notes });
  }

  /// أطباقٌ مقترحة من قالبٍ قياسي: لكل يومٍ ووجبة، ما في وجبة القالب **سوى أساسها**
  /// طبقٌ واحد بأصنافه المربوطة — ومنها القائمة الأسبوعية. تُراجَع وتُعدَّل بعدها.
  static fromTemplate(
    set: DishMealSet,
    map: StandardMap,
    groups: EntitlementGroups,
    { nameOfKey }: { readonly nameOfKey?: (key: string) => string } = {},
  ): DishMenu {
    const dishes = new Map<string, MealDish>();
    const weekly: Record<string, string[]> = {};
    for (let idx = 0; idx < 7; idx++) {
      const day =
        set === DishMealSet.ramadan
          ? StdSeasons.ramadanDay(idx)
          : StandardRations.standardDay(idx);
      for (const meal of set.meals) {
        const base = new Set<string>(
          (set.bases[meal] ?? []).map((l) => l.key),
        );
        const keys: string[] = [];
        for (const l of day[meal] ?? []) {
          if (base.has(l.key)) continue;
          const link = map[l.key];
          if (link === undefined) continue;
          const g = groups.groupOf(link.itemId);
          const k = g?.key ?? link.itemId;
          if (!keys.includes(k)) keys.push(k);
        }
        if (keys.length === 0) continue;
        keys.sort(_compareCodeUnits);
        const id = `std-${keys.join('+')}`;
        if (!dishes.has(id)) {
          dishes.set(
            id,
            new MealDish({
              id,
              name: keys.map((k) => nameOfKey?.(k) ?? k).join(' و'),
              components: keys,
            }),
          );
        }
        const d = dishes.get(id)!;
        if (!d.meals.includes(meal)) {
          dishes.set(id, d.copyWith({ meals: [...d.meals, meal] }));
        }
        weekly[DishMenu.slot(idx, meal)] = [id];
      }
    }
    return new DishMenu({ dishes: Array.from(dishes.values()), weekly });
  }

  private static _nameOf(
    key: string,
    groups: EntitlementGroups,
    itemOf: (itemId: string) => StdCatalogItem | null | undefined,
  ): string {
    return groups.byKey(key)?.name ?? itemOf(key)?.name ?? key;
  }

  private static _r6(v: number): number {
    return _dartRound(v * 1000000) / 1000000;
  }
}
