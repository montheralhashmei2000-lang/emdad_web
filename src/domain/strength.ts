/// حساب القوة (التفريدة) — نقل مطابق لمنطق strength-fix.js:
/// • قوة المعسكر ليوم محدد = سجل «إجمالي المعسكر» لذلك اليوم، وإلا مجموع سجلات وحداته لنفس اليوم.
/// • قوة الوحدة الفرعية = سجلها لذلك اليوم، وإلا حصتها من إجمالي المعسكر لذلك اليوم، وإلا صفر.
/// • قوة المطبخ/الفرن = معسكراته المرتبطة (مرة واحدة) + وحداته التي لا يُحسب معسكرها.
/// لا يُؤخذ أي سجل من يوم آخر، ولا يُجمع المعسكر مع وحداته.

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

export class StrengthRecord {
  readonly unitId: string;
  readonly campId: string;
  readonly date: string; // yyyy-MM-dd
  readonly total: number;
  readonly mode: string;

  constructor({
    unitId,
    date,
    total,
    campId = '',
    mode = 'detail', // camp | detail
  }: {
    readonly unitId: string;
    readonly date: string;
    readonly total: number;
    readonly campId?: string;
    readonly mode?: string;
  }) {
    this.unitId = unitId;
    this.date = date;
    this.total = total;
    this.campId = campId;
    this.mode = mode;
  }

  get isCampRecord(): boolean {
    return this.mode === 'camp' || (this.unitId.length > 0 && this.unitId === this.campId);
  }
}

export class UnitNode {
  readonly id: string;
  readonly parentId: string;
  readonly isCamp: boolean;

  /// المنشآت المشترِكة فيها الوحدة — مطبخ وفرن معًا مثلًا.
  readonly facilityIds: readonly string[];

  readonly name: string;

  constructor({
    id,
    parentId = '',
    isCamp = false,
    facilityIds = [],
    name = '',
  }: {
    readonly id: string;
    readonly parentId?: string;
    readonly isCamp?: boolean;
    readonly facilityIds?: readonly string[];
    readonly name?: string;
  }) {
    this.id = id;
    this.parentId = parentId;
    this.isCamp = isCamp;
    this.facilityIds = facilityIds;
    this.name = name;
  }

  subscribesTo(facilityId: string): boolean {
    return this.facilityIds.includes(facilityId);
  }
}

/// قوة الوجبات الثلاث لمرفقٍ في يوم — من يحضر الإفطار ليس بالضرورة من يحضر
/// العشاء (حراسة، دورية، مهمة).
///
/// **التفريدة اليومية هي الأصل:** وجبةٌ لم يُدخَل لها عدد تأخذ قوة اليوم كاملة
/// ([dayTotal])، فلا يتغيّر شيء على من لا يفصّل. والتفصيل يُدخَل على مستوى
/// المطبخ/الفرن لا الوحدة: هناك يُعرف من حضر الوجبة.
export class MealHeadcount {
  readonly dayTotal: number;
  readonly breakfastHeadcount: number | null;
  readonly lunchHeadcount: number | null;
  readonly dinnerHeadcount: number | null;

  /// وجباتٌ أخرى أُدخل عددها (السحور وإفطار رمضان) — الوجبة ⇦ العدد.
  readonly others: Readonly<Record<string, number>>;

  constructor({
    dayTotal,
    breakfastHeadcount = null,
    lunchHeadcount = null,
    dinnerHeadcount = null,
    others = {},
  }: {
    readonly dayTotal: number;
    readonly breakfastHeadcount?: number | null;
    readonly lunchHeadcount?: number | null;
    readonly dinnerHeadcount?: number | null;
    readonly others?: Readonly<Record<string, number>>;
  }) {
    this.dayTotal = dayTotal;
    this.breakfastHeadcount = breakfastHeadcount;
    this.lunchHeadcount = lunchHeadcount;
    this.dinnerHeadcount = dinnerHeadcount;
    this.others = others;
  }

  /// قوة الوجبة: المدخَلة إن وُجدت، وإلا قوة اليوم.
  forMeal(mealType: string): number {
    return this.explicitFor(mealType) ?? this.dayTotal;
  }

  /// العدد المدخَل صراحةً للوجبة، أو `null`.
  explicitFor(mealType: string): number | null {
    switch (mealType) {
      case 'BREAKFAST':
        return this.breakfastHeadcount;
      case 'LUNCH':
        return this.lunchHeadcount;
      case 'DINNER':
        return this.dinnerHeadcount;
      default:
        return this.others[mealType] ?? null;
    }
  }

  isExplicit(mealType: string): boolean {
    return this.explicitFor(mealType) !== null;
  }

  /// يبني القوة من أعداد الوجبات المحفوظة (الوجبة ⇦ العدد).
  static of(dayTotal: number, byMeal: Readonly<Record<string, number>>): MealHeadcount {
    const others: Record<string, number> = {};
    for (const [k, v] of Object.entries(byMeal)) {
      if (k !== 'BREAKFAST' && k !== 'LUNCH' && k !== 'DINNER') {
        others[k] = v;
      }
    }
    return new MealHeadcount({
      dayTotal,
      breakfastHeadcount: byMeal['BREAKFAST'] ?? null,
      lunchHeadcount: byMeal['LUNCH'] ?? null,
      dinnerHeadcount: byMeal['DINNER'] ?? null,
      others,
    });
  }

  /// تحقّق من عددٍ مدخَل: لا سالب. وما زاد على قوة اليوم يُقبل (ضيوف، إسناد)
  /// ويُنبَّه إليه في الصرف، لأنه يتجاوز الاستحقاق.
  static validate(v: number | null | undefined): string | null {
    if (v === null || v === undefined) return null;
    if (v < 0 || Number.isNaN(v)) return 'عدد الأفراد لا يكون سالبًا';
    return null;
  }
}

export enum StrengthSource {
  campRecord = 'campRecord',
  unitsSum = 'unitsSum',
  none = 'none',
}

export class CampStrength {
  readonly total: number;
  readonly source: StrengthSource;
  readonly unitsCounted: number;

  constructor({
    total,
    source,
    unitsCounted,
  }: {
    readonly total: number;
    readonly source: StrengthSource;
    readonly unitsCounted: number;
  }) {
    this.total = total;
    this.source = source;
    this.unitsCounted = unitsCounted;
  }
}

export class StrengthCalculator {
  readonly records: readonly StrengthRecord[];
  readonly units: readonly UnitNode[];

  constructor({
    records,
    units,
  }: {
    readonly records: readonly StrengthRecord[];
    readonly units: readonly UnitNode[];
  }) {
    this.records = records;
    this.units = units;
  }

  /// قوة المعسكر في يوم محدد.
  campStrengthOn(campId: string, date: string): CampStrength {
    if (campId.length === 0 || date.length === 0) {
      return new CampStrength({ total: 0, source: StrengthSource.none, unitsCounted: 0 });
    }
    const sameDay = this.records.filter(
      (r) => r.date === date && (r.campId === campId || r.unitId === campId),
    );

    const campRec = sameDay.filter((r) => r.isCampRecord);
    if (campRec.length > 0) {
      return new CampStrength({
        total: campRec[0].total,
        source: StrengthSource.campRecord,
        unitsCounted: 0,
      });
    }

    const details = sameDay.filter((r) => !r.isCampRecord);
    if (details.length === 0) {
      return new CampStrength({ total: 0, source: StrengthSource.none, unitsCounted: 0 });
    }
    const total = details.reduce((sum, r) => sum + r.total, 0);
    return new CampStrength({
      total: StrengthCalculator._round(total),
      source: StrengthSource.unitsSum,
      unitsCounted: details.length,
    });
  }

  /// قوة وحدة في يوم محدد.
  unitStrengthOn(unitId: string, date: string): number {
    if (unitId.length === 0 || date.length === 0) return 0;

    const own = this.records.filter(
      (r) => r.unitId === unitId && r.date === date && !r.isCampRecord,
    );
    if (own.length > 0) return own[0].total;

    const node = this._node(unitId);
    const isCamp =
      node !== null &&
      (node.isCamp || node.parentId.length === 0) &&
      this.units.some((u) => u.parentId === unitId);
    if (isCamp) return this.campStrengthOn(unitId, date).total;

    // معسكر بلا وحدات تابعة: أي سجل له في ذلك اليوم (strength-fix.js).
    if (node !== null && node.parentId.length === 0) {
      const campOnly = this.records.filter((r) => r.unitId === unitId && r.date === date);
      return campOnly.length === 0 ? 0 : campOnly[0].total;
    }

    if (node !== null && node.parentId.length > 0) {
      const camp = this.records.filter(
        (r) =>
          r.date === date &&
          r.isCampRecord &&
          (r.unitId === node.parentId || r.campId === node.parentId),
      );
      if (camp.length > 0) {
        const siblings = this.units.filter((u) => u.parentId === node.parentId);
        // النسبة من آخر قوة معروفة لكل وحدة (للتوزيع فقط)، وإلا بالتساوي
        const last = siblings.map((u) => this._lastKnown(u));
        const sum = last.reduce((a, b) => a + b, 0);
        const index = siblings.findIndex((u) => u.id === unitId);
        if (index < 0) return 0;
        const share =
          sum > 0 ? last[index] / sum : siblings.length === 0 ? 0 : 1 / siblings.length;
        return dartRound(camp[0].total * share);
      }
    }
    return 0;
  }

  /// قوة مطبخ أو فرن في يوم محدد (بلا ازدواج بين المعسكر ووحداته).
  facilityStrengthOn(facilityId: string, date: string): number {
    if (facilityId.length === 0 || date.length === 0) return 0;
    const linked = this.units.filter((u) => u.subscribesTo(facilityId));
    if (linked.length === 0) return 0;

    const campIds = new Set(
      linked.filter((u) => u.isCamp || u.parentId.length === 0).map((u) => u.id),
    );

    let total = 0.0;
    for (const campId of campIds) {
      total += this.campStrengthOn(campId, date).total;
    }
    for (const u of linked) {
      if (campIds.has(u.id)) continue;
      if (u.parentId.length > 0 && campIds.has(u.parentId)) continue;
      total += this.unitStrengthOn(u.id, date);
    }
    return StrengthCalculator._round(total);
  }

  /// قوة وجبةٍ في مرفق: العدد المدخَل للوجبة إن وُجد، وإلا قوة المرفق ذلك اليوم.
  facilityMealsOn(
    facilityId: string,
    date: string,
    byMeal: Readonly<Record<string, number>>,
  ): MealHeadcount {
    return MealHeadcount.of(this.facilityStrengthOn(facilityId, date), byMeal);
  }

  private _node(id: string): UnitNode | null {
    for (const u of this.units) {
      if (u.id === id) return u;
    }
    return null;
  }

  private _lastKnown(u: UnitNode): number {
    const history = this.records
      .filter((r) => r.unitId === u.id && !r.isCampRecord)
      .sort((a, b) => b.date.localeCompare(a.date));
    return history.length === 0 ? 0 : history[0].total;
  }

  private static _round(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}
