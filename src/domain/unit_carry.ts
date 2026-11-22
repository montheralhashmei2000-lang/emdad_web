/// ترحيل الكميات من الوحدة الصغرى إلى الكبرى — نقل مطابق لمنطق النسخة الحالية.
/// مثال: أرز 4 كيس (الكيس 40 كجم) + أرز 50 كجم ⇒ 5 كيس + 10 كجم.
/// القاعدة: يُجمع الكل بوحدة الأساس ثم يُوزَّع من الوحدة الأكبر إلى الأصغر
/// **بين الوحدات المُدخلة فقط**، فلا يبقى في أي وحدة إلا ما هو أقل من معامل الوحدة الأكبر منها.

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function tryParseLocalDate(iso: string): Date | null {
  const s = iso.trim();
  if (s.length === 0) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(s);
  if (m) {
    const y = Number.parseInt(m[1], 10);
    const mo = Number.parseInt(m[2], 10);
    const d = Number.parseInt(m[3], 10);
    const dt = new Date(0);
    dt.setFullYear(y, mo - 1, d);
    dt.setHours(0, 0, 0, 0);
    return dt;
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export class UnitLine {
  readonly unitName: string;

  /// معامل التحويل إلى وحدة الأساس (كجم = 1، كيس = 40).
  readonly factor: number;
  qty: number;

  constructor({
    unitName,
    factor,
    qty,
  }: {
    readonly unitName: string;
    readonly factor: number;
    readonly qty: number;
  }) {
    this.unitName = unitName;
    this.factor = factor;
    this.qty = qty;
  }

  get baseQty(): number {
    return this.qty * this.factor;
  }

  copyWith({ qty }: { readonly qty?: number } = {}): UnitLine {
    return new UnitLine({
      unitName: this.unitName,
      factor: this.factor,
      qty: qty ?? this.qty,
    });
  }

  toString(): string {
    return `${this.qty} ${this.unitName}`;
  }
}

export class UnitCarry {
  private static readonly _eps = 1e-9;

  /// يُعيد السطور بعد الترحيل. السطور ذات الوحدة نفسها تُدمج.
  /// إذا كانت كل السطور بوحدة واحدة فلا يحدث ترحيل (مطابق للنسخة الحالية).
  static normalize(lines: readonly UnitLine[]): UnitLine[] {
    const valid = lines.filter((l) => l.qty > 0 && l.unitName.length > 0);
    if (valid.length === 0) return [];

    // دمج السطور المتشابهة في الوحدة
    const byUnit = new Map<string, UnitLine>();
    for (const l of valid) {
      const cur = byUnit.get(l.unitName);
      if (cur == null) {
        byUnit.set(
          l.unitName,
          new UnitLine({ unitName: l.unitName, factor: l.factor, qty: l.qty }),
        );
      } else {
        cur.qty += l.qty;
      }
    }

    const units = Array.from(byUnit.values()).sort((a, b) => b.factor - a.factor);
    if (units.length < 2 || units[0].factor === units[units.length - 1].factor) {
      return units.map((u) => u.copyWith({ qty: UnitCarry._round3(u.qty) }));
    }

    let rest = UnitCarry._round3(units.reduce((sum, u) => sum + u.baseQty, 0));
    const out: UnitLine[] = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      let q: number;
      if (i < units.length - 1) {
        q = Math.floor((rest + UnitCarry._eps) / u.factor);
        rest = UnitCarry._round3(rest - q * u.factor);
      } else {
        q = UnitCarry._round3(rest / u.factor);
        rest = 0;
      }
      if (q > UnitCarry._eps) out.push(u.copyWith({ qty: q }));
    }
    return out;
  }

  /// وصف مختصر للتنبيه: «أرز: 5 كيس + 10 كجم».
  static describe(itemName: string, lines: readonly UnitLine[]): string {
    return `${itemName}: ${lines.map((l) => `${UnitCarry._fmt(l.qty)} ${l.unitName}`).join(' + ')}`;
  }

  private static _round3(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }

  private static _fmt(v: number): string {
    return v === Math.round(v) ? Math.trunc(v).toString() : v.toString();
  }
}

/// نتيجة تسوية الكسر المرحَّل لسطر صرف — كلها بوحدة الأساس.
export class CarrySettlement {
  /// ما يُصرف فعلًا.
  readonly issuedBase: number;

  /// الكسر المرحَّل بعد الصرف (المستحق للجهة ولم يُسلَّم).
  readonly carryOut: number;

  /// عدد العبوات الكاملة إن صُرف بالعبوات، وإلا صفر.
  readonly packs: number;

  /// تراكم الكسر حتى بلغ وحدةَ صرفٍ كاملة فأُضيفت إلى هذا الصرف.
  readonly addedWholeUnit: boolean;

  constructor({
    issuedBase,
    carryOut,
    packs,
    addedWholeUnit,
  }: {
    readonly issuedBase: number;
    readonly carryOut: number;
    readonly packs: number;
    readonly addedWholeUnit: boolean;
  }) {
    this.issuedBase = issuedBase;
    this.carryOut = carryOut;
    this.packs = packs;
    this.addedWholeUnit = addedWholeUnit;
  }
}

/// ترحيل كسور وحدات الصرف بين صرفيات الجهة.
///
/// المخزن يصرف عبواتٍ صحيحة (كرتون، شوال)، والحاجة كسرية (٣٧ علبة = كرتون و١٣
/// علبة). **الكسر لا يضيع ولا يُعطى مقدّمًا:** يُصرف ما تحت الحاجة من عبوات
/// كاملة ويُرحَّل الباقي حقًّا للجهة، فإذا بلغ المرحَّل مع حاجة اليوم عبوةً
/// كاملة أُضيفت إلى الصرف وصُفّر ما يقابلها.
///
/// **ولا يُرحَّل إلى الأبد:** المرحَّل يُقرأ داخل نافذة ([window]) تبدأ بأول
/// الشهر — فإغلاق الشهر يُسقطه — أو بعد آخر جردٍ معتمد للمستودع إن كان أحدث،
/// لأن الجرد يعيد الدفاتر إلى ما في الرفوف فلا يبقى فرقٌ وهميّ يُحمل بعده.
export class FractionCarry {
  private constructor() {}

  private static readonly _eps = 1e-9;

  /// يسوّي سطرًا: [need] حاجة هذا الصرف، [carryIn] المرحَّل قبله، [available]
  /// الرصيد المتاح، [packFactor] معامل عبوة الصرف (١ = بلا عبوات).
  ///
  /// بلا عبوات يُصرف المستحق كله (الحاجة + المرحَّل) ما سمح الرصيد. وبالعبوات
  /// يُصرف أكبر عددٍ صحيح من العبوات لا يتجاوز المستحق ولا الرصيد.
  static settle({
    need,
    carryIn,
    available,
    packFactor = 1,
    wholePacks = false,
  }: {
    readonly need: number;
    readonly carryIn: number;
    readonly available: number;
    readonly packFactor?: number;
    readonly wholePacks?: boolean;
  }): CarrySettlement {
    const owed = FractionCarry._r(need + (carryIn > 0 ? carryIn : 0));
    const avail = available > 0 ? available : 0.0;
    if (!wholePacks || packFactor <= 1 + FractionCarry._eps) {
      const issued = FractionCarry._r(owed < avail ? owed : avail);
      return new CarrySettlement({
        issuedBase: issued,
        carryOut: FractionCarry._r(owed - issued),
        packs: 0,
        addedWholeUnit: false,
      });
    }
    let packs = Math.floor((owed + FractionCarry._eps) / packFactor);
    const maxPacks = Math.floor((avail + FractionCarry._eps) / packFactor);
    if (packs > maxPacks) packs = maxPacks;
    const issued = FractionCarry._r(packs * packFactor);
    // الحاجة وحدها كانت تعطي عددًا أقل: المرحَّل هو من أكمل العبوة الزائدة.
    const packsForNeedAlone = Math.floor((need + FractionCarry._eps) / packFactor);
    return new CarrySettlement({
      issuedBase: issued,
      carryOut: FractionCarry._r(owed - issued),
      packs,
      addedWholeUnit: packs > packsForNeedAlone,
    });
  }

  /// بداية نافذة المرحَّل لصرفٍ بتاريخ [date]: أول الشهر، أو اليوم التالي لآخر
  /// جردٍ معتمد [lastStocktakeClosed] إن وقع داخل الشهر. التواريخ `yyyy-MM-dd`.
  static window(
    date: string,
    { lastStocktakeClosed = '' }: { readonly lastStocktakeClosed?: string } = {},
  ): string {
    const monthStart = date.length >= 7 ? `${date.substring(0, 7)}-01` : date;
    const d = tryParseLocalDate(lastStocktakeClosed);
    if (
      d == null ||
      compareCodeUnits(lastStocktakeClosed, monthStart) < 0 ||
      compareCodeUnits(lastStocktakeClosed, date) > 0
    ) {
      return monthStart;
    }
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    return `${String(next.getFullYear()).padStart(4, '0')}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
  }

  /// هل يُحسب مرحَّلٌ صدر بتاريخ [carryDate] في صرفٍ بتاريخ [date]؟
  static alive(
    carryDate: string,
    date: string,
    { lastStocktakeClosed = '' }: { readonly lastStocktakeClosed?: string } = {},
  ): boolean {
    return (
      compareCodeUnits(
        carryDate,
        FractionCarry.window(date, { lastStocktakeClosed }),
      ) >= 0 && compareCodeUnits(carryDate, date) <= 0
    );
  }

  private static _r(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}

export interface CarryPackInfo {
  readonly name: string;
  readonly unit: string;
  readonly factor: number;
  readonly packUnit: string;
}

/// كسرٌ مرحَّل لصنفٍ لدى جهة بلغ عبوةً كاملة أو أكثر — يُنبَّه إليه الأمين.
export class CarryAlert {
  readonly itemId: string;
  readonly itemName: string;

  /// وحدة الأساس.
  readonly unit: string;
  readonly carryBase: number;
  readonly packFactor: number;
  readonly packUnit: string;

  constructor({
    itemId,
    itemName,
    unit,
    carryBase,
    packFactor,
    packUnit,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unit: string;
    readonly carryBase: number;
    readonly packFactor: number;
    readonly packUnit: string;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unit = unit;
    this.carryBase = carryBase;
    this.packFactor = packFactor;
    this.packUnit = packUnit;
  }

  /// عدد العبوات الكاملة في المرحَّل.
  get packs(): number {
    return this.packFactor <= 0 ? 0 : Math.floor((this.carryBase + 1e-9) / this.packFactor);
  }

  /// ما يبقى مرحَّلًا بعد إضافة العبوات الكاملة (أقل من عبوة).
  get remainder(): number {
    const r = dartRound((this.carryBase - this.packs * this.packFactor) * 1000) / 1000;
    return r === 0 ? 0 : r;
  }

  /// يحوّل مرحَّلات الجهة (الصنف ⇦ الأساس) إلى تنبيهات — ما بلغ عبوةً كاملة وحده.
  ///
  /// [packOf] عبوة صرف الصنف ومعاملها؛ صنفٌ بلا وحدةٍ أكبر عبوته وحدة الأساس.
  static from(
    carry: Readonly<Record<string, number>>,
    { packOf }: { readonly packOf: (itemId: string) => CarryPackInfo },
  ): CarryAlert[] {
    const out: CarryAlert[] = [];
    for (const [key, value] of Object.entries(carry)) {
      const p = packOf(key);
      const a = new CarryAlert({
        itemId: key,
        itemName: p.name,
        unit: p.unit,
        carryBase: value,
        packFactor: p.factor <= 0 ? 1 : p.factor,
        packUnit: p.packUnit.length === 0 ? p.unit : p.packUnit,
      });
      if (a.packs >= 1) out.push(a);
    }
    out.sort((a, b) => b.packs - a.packs);
    return out;
  }
}

/// عبواتٌ كبرى بكسرها ⇦ عددٌ صحيح يُصرف وكسرٌ يُرحَّل إلى الدفعة التالية.
///
/// ٤٠٦٨٫٧٥ كرتونًا ⇒ ٤٠٦٨ تُصرف و٠٫٧٥ تُرحَّل؛ والمرحَّل السابق ([carryIn]) يُضاف
/// قبل القسمة، فمتى أكمل عبوةً صُرفت.
export class PackCarry {
  private constructor() {}

  static split(
    exact: number,
    { carryIn = 0 }: { readonly carryIn?: number } = {},
  ): { readonly whole: number; readonly carry: number } {
    const total = exact + (carryIn > 0 ? carryIn : 0);
    if (total <= 0) return { whole: 0, carry: 0 };
    const whole = Math.floor(total + 1e-9);
    const carry = dartRound((total - whole) * 10000) / 10000;
    return { whole, carry: carry < 0 ? 0 : carry };
  }
}
