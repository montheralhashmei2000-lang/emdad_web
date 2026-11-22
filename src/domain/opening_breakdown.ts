/// تفصيل الرصيد الافتتاحي كما أُدخل: الكمية بكل وحدةٍ كتبها المستخدم (٥٠ كيس + ٣٠ كجم)،
/// وللأسطوانات عدد الممتلئة والفارغة.
///
/// **الرصيد يبقى بوحدة الأساس** في `opening_balances.qty` — هو ما يجمعه دفتر الأرصدة.
/// التفصيل (`opening_balances.breakdown`، v31) لغةُ العرض والطباعة والتصدير وحدها، ومنه
/// تُعرف حالة الأسطوانات الافتتاحية بدل «غير مسجلة».

export class OpeningBreakdown {
  static readonly none = new OpeningBreakdown();

  /// (الوحدة، الكمية بها) بترتيب الإدخال.
  readonly parts: readonly (readonly [string, number])[];

  /// للأصناف القابلة للتعبئة: الممتلئة والفارغة بوحدة الأساس.
  readonly full: number | null;
  readonly empty: number | null;

  constructor({
    parts = [],
    full = null,
    empty = null,
  }: {
    readonly parts?: readonly (readonly [string, number])[];
    readonly full?: number | null;
    readonly empty?: number | null;
  } = {}) {
    this.parts = parts;
    this.full = full;
    this.empty = empty;
  }

  get isEmpty(): boolean {
    return this.parts.length === 0 && this.full === null && this.empty === null;
  }

  get hasCylinders(): boolean {
    return this.full !== null || this.empty !== null;
  }

  /// مجموع الممتلئة والفارغة.
  get cylinderTotal(): number {
    return (this.full ?? 0) + (this.empty ?? 0);
  }

  encode(): string {
    if (this.isEmpty) return '';
    const obj: Record<string, unknown> = {};
    if (this.parts.length > 0) {
      obj['p'] = this.parts.map(([u, q]) => [u, q]);
    }
    if (this.full !== null) obj['f'] = this.full;
    if (this.empty !== null) obj['e'] = this.empty;
    return JSON.stringify(obj);
  }

  /// نصٌّ تالف أو فارغ ⇒ بلا تفصيل (الرصيد بوحدة الأساس كما كان قبل v31).
  static decode(raw?: string | null): OpeningBreakdown {
    if (raw == null || raw.trim().length === 0) return OpeningBreakdown.none;
    try {
      const m = JSON.parse(raw) as unknown;
      if (m === null || typeof m !== 'object' || Array.isArray(m)) {
        return OpeningBreakdown.none;
      }
      const rec = m as Record<string, unknown>;
      const parts: Array<readonly [string, number]> = [];
      if (Array.isArray(rec['p'])) {
        for (const x of rec['p']) {
          if (
            Array.isArray(x) &&
            x.length === 2 &&
            typeof x[1] === 'number' &&
            Number.isFinite(x[1]) &&
            `${x[0] ?? ''}`.trim().length > 0
          ) {
            parts.push([`${x[0]}`.trim(), x[1]]);
          }
        }
      }
      const n = (v: unknown): number | null =>
        typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
      return new OpeningBreakdown({
        parts,
        full: n(rec['f']),
        empty: n(rec['e']),
      });
    } catch {
      return OpeningBreakdown.none;
    }
  }

  /// «٥٠ كيس + ٣٠ كجم» و«ممتلئة ١٠ + فارغة ٥» — [fmt] يكتب الرقم بإعداد الأرقام.
  text(fmt: (v: number) => string): string {
    const out: string[] = [];
    if (this.parts.length > 0) {
      out.push(this.parts.map(([u, q]) => `${fmt(q)} ${u}`).join(' + '));
    }
    if (this.hasCylinders) {
      out.push(this.cylindersText(fmt));
    }
    return out.join(' — ');
  }

  cylindersText(fmt: (v: number) => string): string {
    return `ممتلئة ${fmt(this.full ?? 0)} + فارغة ${fmt(this.empty ?? 0)}`;
  }
}
