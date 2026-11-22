/// توقّع نفاد الأصناف: كم يومًا يكفي الرصيد الحالي، ومتى ينفد.
///
/// معدّل الاستهلاك اليومي من مصدرين:
/// • **الفعلي**: متوسط المنصرف المعتمد في آخر فترة (المسودات والأوامر والملغى لا تُحسب).
/// • **المخطط**: المقرر الشهري للفرد ÷ ٣٠ × القوة الحالية — حاجة القوة كما تقررها
///   الاستحقاقات، ولو لم يُصرف بعد.
/// يُعتمد الأكبر منهما: التوقّع للتحذير المبكر، والتحذير المتأخر أسوأ من المبكر.

// MISSING: lib/domain/strength.dart
import { StrengthCalculator } from './strength';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class ForecastInput {
  readonly itemId: string;

  /// الرصيد الحالي بالوحدة الأساسية.
  readonly balance: number;

  /// المنصرف المعتمد خلال [windowDays] يومًا بالوحدة الأساسية.
  readonly consumed: number;
  readonly windowDays: number;

  /// الحاجة اليومية المقررة بالوحدة الأساسية، أو null إن لم يُعرف مقرر أو قوة.
  readonly plannedDaily: number | null;

  constructor({
    itemId,
    balance,
    consumed,
    windowDays,
    plannedDaily = null,
  }: {
    readonly itemId: string;
    readonly balance: number;
    readonly consumed: number;
    readonly windowDays: number;
    readonly plannedDaily?: number | null;
  }) {
    this.itemId = itemId;
    this.balance = balance;
    this.consumed = consumed;
    this.windowDays = windowDays;
    this.plannedDaily = plannedDaily;
  }
}

export class StockForecast {
  readonly itemId: string;
  readonly balance: number;
  readonly actualDaily: number;
  readonly plannedDaily: number | null;

  /// الأيام الباقية حتى النفاد بالمعدل المعتمد (صفر = نافد الآن).
  readonly daysLeft: number;
  readonly stockoutDate: Date;

  constructor({
    itemId,
    balance,
    actualDaily,
    plannedDaily,
    daysLeft,
    stockoutDate,
  }: {
    readonly itemId: string;
    readonly balance: number;
    readonly actualDaily: number;
    readonly plannedDaily: number | null;
    readonly daysLeft: number;
    readonly stockoutDate: Date;
  }) {
    this.itemId = itemId;
    this.balance = balance;
    this.actualDaily = actualDaily;
    this.plannedDaily = plannedDaily;
    this.daysLeft = daysLeft;
    this.stockoutDate = stockoutDate;
  }

  /// المعدل المعتمد في الحساب.
  get daily(): number {
    return this.plannedDaily != null && this.plannedDaily > this.actualDaily
      ? this.plannedDaily
      : this.actualDaily;
  }

  /// هل الحساب مبني على المقرر لا على الصرف الفعلي؟
  get fromPlan(): boolean {
    return this.plannedDaily != null && this.plannedDaily > this.actualDaily;
  }
}

export class StockForecasting {
  private constructor() {}

  /// توقّعات الأصناف التي لها استهلاك، الأقرب نفادًا أولًا.
  /// صنف بلا صرف ولا مقرر لا يُتوقَّع له نفاد فلا يظهر.
  static forecast(inputs: Iterable<ForecastInput>, today: Date): StockForecast[] {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const out: StockForecast[] = [];
    for (const i of inputs) {
      const actual = i.windowDays > 0 ? i.consumed / i.windowDays : 0.0;
      const planned = i.plannedDaily;
      const daily = planned != null && planned > actual ? planned : actual;
      if (daily <= 0) continue;
      const left = i.balance <= 0 ? 0.0 : i.balance / daily;
      out.push(
        new StockForecast({
          itemId: i.itemId,
          balance: i.balance,
          actualDaily: StockForecasting._round(actual),
          plannedDaily: planned == null ? null : StockForecasting._round(planned),
          daysLeft: Math.floor(left * 10) / 10,
          stockoutDate: new Date(
            day.getFullYear(),
            day.getMonth(),
            day.getDate() + Math.floor(left),
          ),
        }),
      );
    }
    out.sort((a, b) => a.daysLeft - b.daysLeft);
    return out;
  }

  /// الحاجة اليومية من المقرر: (الشهري بوحدة القياس × معاملها) ÷ ٣٠ × القوة.
  static plannedDaily({
    monthlyPerPerson,
    measureFactor,
    strength,
  }: {
    readonly monthlyPerPerson: number;
    readonly measureFactor: number;
    readonly strength: number;
  }): number {
    return StockForecasting._round(
      ((monthlyPerPerson * (measureFactor <= 0 ? 1 : measureFactor)) / 30) * strength,
    );
  }

  /// إجمالي القوة: مجموع المعسكرات في آخر يوم سُجّلت فيه قوة حتى [today].
  ///
  /// القوة تُحصر بيوم محدد ولا تُجمع أيام (قاعدة `StrengthCalculator`)، فيُؤخذ
  /// أحدث يوم له حصر كاملًا.
  static currentStrength(calc: StrengthCalculator, today: string): number {
    const daySet = new Set<string>();
    for (const r of calc.records) {
      if (compareCodeUnits(r.date, today) <= 0) daySet.add(r.date);
    }
    const days = Array.from(daySet).sort(compareCodeUnits);
    if (days.length === 0) return 0;
    const latest = days[days.length - 1];
    let total = 0.0;
    for (const camp of calc.units) {
      if (!camp.isCamp) continue;
      total += calc.campStrengthOn(camp.id, latest).total;
    }
    return StockForecasting._round(total);
  }

  private static _round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}
