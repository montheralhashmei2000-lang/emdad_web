/// العد بالمسح في الجرد: كل مسحة لباركود صنف = قطعة واحدة بأصغر وحداته.

/// نتيجة مطابقة باركود ممسوح مع أصناف النظام وسطور أمر الجرد.
export abstract class ScanResult {
  protected constructor() {}
}

/// الصنف مدرج في أمر الجرد.
export class ScanCounted extends ScanResult {
  readonly itemId: string;
  readonly lineId: string;

  constructor(itemId: string, lineId: string) {
    super();
    this.itemId = itemId;
    this.lineId = lineId;
  }
}

/// الصنف معروف لكنه غير مدرج في الأمر (صنف مكتشف).
export class ScanNotInOrder extends ScanResult {
  readonly itemId: string;

  constructor(itemId: string) {
    super();
    this.itemId = itemId;
  }
}

/// لا صنف بهذا الباركود ولا بهذا الكود.
export class ScanUnknown extends ScanResult {
  readonly code: string;

  constructor(code: string) {
    super();
    this.code = code;
  }
}

export interface ScanItemEntry {
  readonly id: string;
  readonly code: string;
  readonly barcode: string;
}

export class StocktakeScan {
  private constructor() {}

  /// يطابق الباركود أولًا ثم كود الصنف (قارئ USB أو إدخال يدوي للكود).
  static resolve(
    raw: string,
    items: Iterable<ScanItemEntry>,
    lineByItem: Readonly<Record<string, string>>,
  ): ScanResult {
    const code = raw.trim();
    if (code.length === 0) return new ScanUnknown(code);

    const list = Array.isArray(items) ? items : Array.from(items);
    let itemId: string | null = null;
    for (const it of list) {
      if (it.barcode.length > 0 && it.barcode === code) {
        itemId = it.id;
        break;
      }
    }
    if (itemId === null) {
      const lower = code.toLowerCase();
      for (const it of list) {
        if (it.code.length > 0 && it.code.toLowerCase() === lower) {
          itemId = it.id;
          break;
        }
      }
    }
    if (itemId === null) return new ScanUnknown(code);
    const line = Object.prototype.hasOwnProperty.call(lineByItem, itemId)
      ? lineByItem[itemId]
      : undefined;
    return line === undefined
      ? new ScanNotInOrder(itemId)
      : new ScanCounted(itemId, line);
  }

  /// العدّ بعد مسحة واحدة: +1 في أصغر وحدة ([smallestUnit])، وبقية الوحدات كما هي.
  static increment(
    counts: Readonly<Record<string, number>>,
    smallestUnit: string,
  ): Record<string, number> {
    return {
      ...counts,
      [smallestUnit]: (counts[smallestUnit] ?? 0) + 1,
    };
  }
}

export interface ScanDebouncerOptions {
  readonly windowMs?: number;
  readonly clock?: () => Date;
}

/// يمنع احتساب مسحة واحدة مرتين: الكاميرا تقرأ الباركود نفسه عدة مرات في
/// الثانية ما دام أمامها. التكرار خلال [windowMs] يُتجاهل، وبعدها يُعدّ قطعة جديدة.
export class ScanDebouncer {
  readonly windowMs: number;
  private readonly _clock: () => Date;
  private _last = '';
  private _at: Date = new Date(0);

  constructor({ windowMs = 1200, clock }: ScanDebouncerOptions = {}) {
    this.windowMs = windowMs;
    this._clock = clock ?? (() => new Date());
  }

  /// هل تُحتسب هذه القراءة؟
  accept(code: string): boolean {
    const now = this._clock();
    if (
      code === this._last &&
      now.getTime() - this._at.getTime() < this.windowMs
    ) {
      this._at = now; // ما دام الباركود أمام الكاميرا تمتد المهلة.
      return false;
    }
    this._last = code;
    this._at = now;
    return true;
  }
}
