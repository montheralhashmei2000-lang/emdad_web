/// تجميع أسطر الأصناف وإعادة توزيعها على الوحدات.
///
/// حين يتكرر الصنف نفسه بوحدات مختلفة (٥٠ كيسًا في سطر و٩٠ كجم في آخر) لم يكن
/// النظام يجمعها: كان يدمج المتطابق في الوحدة فقط، فيبقى السطران منفصلين
/// ويصعب على المستودع قراءة الكمية الحقيقية.
///
/// الآن تُردّ كل الكميات إلى الوحدة الأساسية ثم تُوزَّع من جديد: الأكبر أولًا
/// بأكبر عدد صحيح ممكن، والباقي على الأصغر.
///
/// مثال: ٥٠ كيس (معامل ٤٠ = ٢٠٠٠) + ٩٠ كجم = ٢٠٩٠ كجم
/// ⇒ ٥٢ كيسًا (٢٠٨٠) + ١٠ كجم.

/// سطر كمية قابل للتجميع.
export class LineQty {
  /// ما يجعل السطرين قابلين للدمج: الصنف، ومعه أي تمييز آخر لا يصح خلطه
  /// (نوع عملية الأسطوانات مثلًا، أو الجهة المستفيدة في أوامر الصرف).
  readonly groupKey: string;

  readonly unitName: string;

  /// معامل التحويل إلى الوحدة الأساسية (كم وحدة أساسية في هذه الوحدة).
  readonly factor: number;

  readonly qty: number;

  constructor({
    groupKey,
    unitName,
    factor,
    qty,
  }: {
    readonly groupKey: string;
    readonly unitName: string;
    readonly factor: number;
    readonly qty: number;
  }) {
    this.groupKey = groupKey;
    this.unitName = unitName;
    this.factor = factor;
    this.qty = qty;
  }

  /// الكمية بالوحدة الأساسية.
  get baseQty(): number {
    return this.qty * (this.factor <= 0 ? 1 : this.factor);
  }

  copyWith({ qty }: { readonly qty?: number } = {}): LineQty {
    return new LineQty({
      groupKey: this.groupKey,
      unitName: this.unitName,
      factor: this.factor,
      qty: qty ?? this.qty,
    });
  }

  toString(): string {
    return `${this.groupKey}: ${this.qty} ${this.unitName} (×${this.factor})`;
  }
}

/// هامش يمنع الكسور العائمة من إسقاط وحدة كاملة (١٩٩٩٫٩٩٩٩٩٩ ÷ ٤٠).
const _epsilon = 1e-9;

function _round(v: number): number {
  const r = (v < 0 ? -Math.round(-v * 1000) : Math.round(v * 1000)) / 1000;
  return r === 0 ? 0 : r;
}

/// يجمع الأسطر المتكررة ويعيد توزيعها.
///
/// يحافظ على ترتيب ظهور المجموعات، وداخل كل مجموعة يرتّب الوحدات من الأكبر
/// إلى الأصغر. الوحدات المستعملة هي **ما اختاره المستخدم فعلًا** في أسطره، فلا
/// تُقحم وحدة لم يكتبها.
///
/// السطر الذي يؤول إلى صفر يُحذف (٣٠ كجم موزّعة على [كيس، كجم] لا تعني «٠ كيس»)،
/// إلا أن تكون المجموعة كلها أصفارًا فيبقى سطر واحد يحمل الصفر.
export function consolidateLines(lines: readonly LineQty[]): LineQty[] {
  if (lines.length === 0) return [];

  const order: string[] = [];
  const groups = new Map<string, LineQty[]>();
  for (const l of lines) {
    let g = groups.get(l.groupKey);
    if (!g) {
      order.push(l.groupKey);
      g = [];
      groups.set(l.groupKey, g);
    }
    g.push(l);
  }

  const out: LineQty[] = [];
  for (const key of order) {
    const group = groups.get(key)!;

    // وحدة واحدة فقط ⇒ جمع بسيط بلا إعادة توزيع.
    const units = new Map<string, number>();
    for (const l of group) {
      units.set(l.unitName, l.factor <= 0 ? 1 : l.factor);
    }
    let total = 0.0;
    for (const l of group) {
      total += l.baseQty;
    }
    total = _round(total);

    if (units.size === 1) {
      const [unitName, factor] = units.entries().next().value as [string, number];
      out.push(
        new LineQty({
          groupKey: key,
          unitName,
          factor,
          qty: _round(total / factor),
        }),
      );
      continue;
    }

    const sorted = Array.from(units.entries()).sort((a, b) => b[1] - a[1]);
    let remaining = total;
    const produced: LineQty[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const [unitName, factor] = sorted[i];
      const last = i === sorted.length - 1;
      // الأصغر يأخذ الباقي كله (وقد يكون كسرًا)؛ وما فوقها أعدادًا صحيحة.
      const qty = last
        ? _round(remaining / factor)
        : Math.floor(remaining / factor + _epsilon);
      remaining = _round(remaining - qty * factor);
      produced.push(
        new LineQty({
          groupKey: key,
          unitName,
          factor,
          qty,
        }),
      );
    }

    const nonZero = produced.filter((l) => l.qty !== 0);
    out.push(...(nonZero.length === 0 ? [produced[produced.length - 1]] : nonZero));
  }
  return out;
}

/// إعادة احتساب الكمية عند تغيير وحدة القياس، مع ثبات الكمية بالوحدة الأساسية.
///
/// ١١٠٠ كجم (معامل ١) ⇒ كيس (معامل ٤٠) = ٢٧٫٥ كيسًا. بدونها كان المستخدم
/// يغيّر الوحدة فيبقى الرقم كما هو، فينقلب المعنى تمامًا (١١٠٠ كيسًا!).
export function convertQty(qty: number, fromFactor: number, toFactor: number): number {
  const from = fromFactor <= 0 ? 1.0 : fromFactor;
  const to = toFactor <= 0 ? 1.0 : toFactor;
  return _round((qty * from) / to);
}
