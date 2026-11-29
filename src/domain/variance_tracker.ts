/// انحراف التفريدة اليومية عن متوسط الشهر.
///
/// **الغرض:** حين يُصرف للمعسكر بحسب متوسط القوة، فاليوم الذي قوته أعلى من
/// المتوسط يكون قد أخذ أقل من حاجته (فله فرق)، واليوم الذي قوته أدنى يكون قد
/// أخذ أكثر (فعليه فرق). والتراكم يبيّن أي المعسكرات يُظلم بالمتوسط وأيها
/// يُحابى — وهو ما لا يظهره إجمالي الشهر أبدًا لأنه يُلغي الفروق بجمعها.
///
/// **ولا يُحفظ في جدول.** الانحراف مشتقّ من التفريدة والمقرر، وكلاهما محفوظ.
/// حفظه ثالثًا يعني نسخة تُصبح كاذبة أول ما تُصحَّح تفريدة يوم — وتصحيح
/// التفريدة يقع كثيرًا.

import { CampLedgerCalc } from './camp_ledger';

/// انحراف يوم واحد.
export class VarianceDay {
  /// yyyy-MM-dd
  readonly date: string;

  /// القوة المسجّلة لهذا اليوم.
  readonly actual: number;

  /// متوسط الشهر الذي صُرف على أساسه.
  readonly average: number;

  /// موجب ⇒ له (قوته فوق المتوسط)، سالب ⇒ عليه.
  readonly variance: number;

  /// المجموع حتى هذا اليوم.
  readonly cumulative: number;

  constructor({
    date,
    actual,
    average,
    variance,
    cumulative,
  }: {
    readonly date: string;
    readonly actual: number;
    readonly average: number;
    readonly variance: number;
    readonly cumulative: number;
  }) {
    this.date = date;
    this.actual = actual;
    this.average = average;
    this.variance = variance;
    this.cumulative = cumulative;
  }

  get isCredit(): boolean {
    return this.variance > CampLedgerCalc.epsilon;
  }

  get isDebit(): boolean {
    return this.variance < -CampLedgerCalc.epsilon;
  }
}

export class VarianceTracker {
  private constructor() {}

  /// انحراف يوم: المعدل اليومي للفرد × (القوة الفعلية − المتوسط).
  static dailyVariance({
    dailyRatePerPerson,
    actualStrength,
    averageStrength,
  }: {
    readonly dailyRatePerPerson: number;
    readonly actualStrength: number;
    readonly averageStrength: number;
  }): number {
    return CampLedgerCalc.round(dailyRatePerPerson * (actualStrength - averageStrength));
  }

  /// المعدل اليومي للفرد من المقرر الشهري.
  static dailyRate({
    monthlyQtyPerPerson,
    measureFactor,
  }: {
    readonly monthlyQtyPerPerson: number;
    readonly measureFactor: number;
  }): number {
    const factor = measureFactor <= 0 ? 1.0 : measureFactor;
    return (monthlyQtyPerPerson * factor) / 30.0;
  }

  /// سلسلة الانحراف اليومي مرتّبة بالتاريخ، مع التراكم.
  ///
  /// [strengthByDay] التاريخ ⇦ القوة المسجّلة. الأيام غير المسجّلة لا تدخل:
  /// لا انحراف ليوم لا قوة له.
  static series({
    strengthByDay,
    monthlyQtyPerPerson,
    measureFactor,
  }: {
    readonly strengthByDay: Readonly<Record<string, number>>;
    readonly monthlyQtyPerPerson: number;
    readonly measureFactor: number;
  }): VarianceDay[] {
    const days = Object.entries(strengthByDay)
      .filter(([, v]) => v > 0)
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (days.length === 0) return [];

    const avg = CampLedgerCalc.averageStrength(days.map(([, v]) => v));
    const rate = VarianceTracker.dailyRate({
      monthlyQtyPerPerson,
      measureFactor,
    });

    const out: VarianceDay[] = [];
    let cumulative = 0.0;
    for (const [date, actual] of days) {
      const v = VarianceTracker.dailyVariance({
        dailyRatePerPerson: rate,
        actualStrength: actual,
        averageStrength: avg,
      });
      cumulative = CampLedgerCalc.round(cumulative + v);
      out.push(
        new VarianceDay({
          date,
          actual,
          average: avg,
          variance: v,
          cumulative,
        }),
      );
    }
    return out;
  }

  /// خلاصة السلسلة: الانحراف الصافي، وأكبر يوم له وأكبر يوم عليه.
  ///
  /// الصافي يقارب الصفر دائمًا حين يُحسب المتوسط من الأيام نفسها — فالفائدة
  /// في **أطراف** السلسلة لا في مجموعها: يومٌ انحرافه كبير يعني قوةً تبدّلت
  /// فجأةً، وهي إما حركة وحدات أو خطأ تفريدة.
  static summary(
    series: readonly VarianceDay[],
  ): {
    readonly net: number;
    readonly maxCredit: VarianceDay | null;
    readonly maxDebit: VarianceDay | null;
  } {
    if (series.length === 0) return { net: 0, maxCredit: null, maxDebit: null };
    let up: VarianceDay | null = null;
    let down: VarianceDay | null = null;
    for (const d of series) {
      if (up === null || d.variance > up.variance) up = d;
      if (down === null || d.variance < down.variance) down = d;
    }
    return {
      net: series[series.length - 1].cumulative,
      maxCredit: up !== null && up.isCredit ? up : null,
      maxDebit: down !== null && down.isDebit ? down : null,
    };
  }
}
