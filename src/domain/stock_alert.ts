/// تنبيه نفاد مخزون المعسكر قبل وقوعه.
///
/// السؤال الذي يجيب عنه: «كم يومًا يكفي ما في مخزن المعسكر قبل أن يبلغ حدّه
/// الأدنى؟» — لا «هل نفد؟». التنبيه بعد النفاد لا قيمة له: التحويل من المخزن
/// الرئيسي إلى معسكر بعيد يحتاج يومًا أو يومين.

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

export enum AlertLevel {
  /// كفاية مريحة.
  ok = 0,

  /// خمسة أيام أو أقل.
  low = 1,

  /// يومان أو أقل.
  medium = 2,

  /// يوم أو أقل.
  high = 3,

  /// بلغ الحد الأدنى أو نزل عنه.
  critical = 4,
}

export function alertLevelLabel(level: AlertLevel): string {
  switch (level) {
    case AlertLevel.ok:
      return 'كافٍ';
    case AlertLevel.low:
      return 'منخفض';
    case AlertLevel.medium:
      return 'تحذير';
    case AlertLevel.high:
      return 'عاجل';
    case AlertLevel.critical:
      return 'حرج';
  }
}

export function alertLevelNeedsAction(level: AlertLevel): boolean {
  return level !== AlertLevel.ok;
}

/// حالة صنف واحد في معسكر واحد.
export class StockAlert {
  readonly campId: string;
  readonly campName: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly current: number;
  readonly minStock: number;
  readonly maxStock: number;
  readonly dailyConsumption: number;
  readonly alertDaysBefore: number;

  constructor({
    campId,
    campName,
    itemId,
    itemName,
    unitName,
    current,
    minStock,
    maxStock,
    dailyConsumption,
    alertDaysBefore,
  }: {
    readonly campId: string;
    readonly campName: string;
    readonly itemId: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly current: number;
    readonly minStock: number;
    readonly maxStock: number;
    readonly dailyConsumption: number;
    readonly alertDaysBefore: number;
  }) {
    this.campId = campId;
    this.campName = campName;
    this.itemId = itemId;
    this.itemName = itemName;
    this.unitName = unitName;
    this.current = current;
    this.minStock = minStock;
    this.maxStock = maxStock;
    this.dailyConsumption = dailyConsumption;
    this.alertDaysBefore = alertDaysBefore;
  }

  /// أيام الكفاية حتى بلوغ الحد الأدنى. لا استهلاك ⇒ `null` لا لانهاية:
  /// اللانهاية عددٌ يتسرّب إلى الحسابات والفرز والعرض، والغياب لا يتسرّب.
  get daysLeft(): number | null {
    if (this.dailyConsumption <= 0) return null;
    if (this.current <= this.minStock) return 0;
    return StockAlertEngine.round((this.current - this.minStock) / this.dailyConsumption);
  }

  get level(): AlertLevel {
    const d = this.daysLeft;
    // صنف بلا استهلاك مسجّل: لا يُنبَّه عليه بالأيام، لكن نزوله تحت الحد
    // الأدنى حقيقةٌ قائمة تُعرض.
    if (d == null) return this.current <= this.minStock ? AlertLevel.critical : AlertLevel.ok;
    return StockAlertEngine.levelOf(d);
  }

  get shouldAlert(): boolean {
    const d = this.daysLeft;
    if (d == null) return this.current <= this.minStock;
    return d <= this.alertDaysBefore;
  }

  /// الكمية المقترح تحويلها — تملأ إلى الحد الأعلى ولا تتجاوزه.
  get suggestedTransfer(): number {
    if (this.maxStock <= 0) return 0;
    const needed = this.maxStock - this.current;
    return needed <= 0 ? 0 : StockAlertEngine.round(needed);
  }
}

/// حالة معسكر كاملة — ما يُعرض في بطاقته على اللوحة.
export class CampStatus {
  readonly level: AlertLevel;
  readonly itemsNeeding: number;
  readonly suggestedTotal: number;

  constructor({
    level,
    itemsNeeding,
    suggestedTotal,
  }: {
    readonly level: AlertLevel;
    readonly itemsNeeding: number;
    readonly suggestedTotal: number;
  }) {
    this.level = level;
    this.itemsNeeding = itemsNeeding;
    this.suggestedTotal = suggestedTotal;
  }

  /// التسمية الميدانية المعتادة للحالة العامة.
  get label(): string {
    switch (this.level) {
      case AlertLevel.ok:
        return 'ممتاز';
      case AlertLevel.low:
        return 'جيد';
      case AlertLevel.medium:
        return 'تحذير';
      case AlertLevel.high:
        return 'تحذير شديد';
      case AlertLevel.critical:
        return 'طوارئ';
    }
  }
}

export class StockAlertEngine {
  private constructor() {}

  /// نافذة قياس معدل الاستهلاك: أسبوع. أقصر منها يتأثر بيوم عطلة، وأطول
  /// يبطئ استجابة التنبيه لتغيّر القوة.
  static readonly defaultWindowDays = 7;

  /// معدل الاستهلاك اليومي من سجل الطهي.
  ///
  /// **القسمة على أيام الاستهلاك الفعلية لا على طول النافذة.** صنفٌ يُطبخ
  /// يومين في الأسبوع وتُقسم كميته على سبعة يبدو استهلاكه ثلث حقيقته، فيتأخر
  /// التنبيه حتى ينفد فعلًا.
  static dailyConsumption(
    logs: Iterable<{ readonly date: string; readonly baseQty: number }>,
  ): number {
    const byDay = new Map<string, number>();
    for (const l of logs) {
      if (l.date.length === 0) continue;
      byDay.set(l.date, (byDay.get(l.date) ?? 0) + l.baseQty);
    }
    const days = Array.from(byDay.values()).filter((v) => v > 0);
    if (days.length === 0) return 0;
    return StockAlertEngine.round(days.reduce((a, b) => a + b, 0) / days.length);
  }

  static levelOf(daysLeft: number): AlertLevel {
    if (daysLeft <= 0) return AlertLevel.critical;
    if (daysLeft <= 1) return AlertLevel.high;
    if (daysLeft <= 2) return AlertLevel.medium;
    if (daysLeft <= 5) return AlertLevel.low;
    return AlertLevel.ok;
  }

  /// ترتيب التنبيهات: الأحرج أولًا، ثم الأقل أيامًا.
  static sorted(alerts: readonly StockAlert[]): StockAlert[] {
    const out = [...alerts];
    out.sort((a, b) => {
      const l = b.level - a.level;
      if (l !== 0) return l;
      return (a.daysLeft ?? Number.MAX_VALUE) - (b.daysLeft ?? Number.MAX_VALUE);
    });
    return out;
  }

  static round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }

  /// خلاصة معسكر واحد: أسوأ مستوى فيه وعدد ما يحتاج تعزيزًا.
  ///
  /// حالة المعسكر هي حال **أسوأ أصنافه** لا متوسطها: معسكرٌ تسعةٌ من أصنافه
  /// ممتازة وواحدٌ نفد ليس «ممتازًا بنسبة ٩٠٪» — هو معسكر ينقصه صنف.
  static statusOf(alerts: Iterable<StockAlert>): CampStatus {
    let worst = AlertLevel.ok;
    let needing = 0;
    let suggested = 0.0;
    for (const a of alerts) {
      if (a.level > worst) worst = a.level;
      if (a.shouldAlert) {
        needing++;
        suggested += a.suggestedTransfer;
      }
    }
    return new CampStatus({
      level: worst,
      itemsNeeding: needing,
      suggestedTotal: StockAlertEngine.round(suggested),
    });
  }
}
