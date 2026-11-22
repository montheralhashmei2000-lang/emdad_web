/// تعديل وإلغاء المستندات المحفوظة — نقل مطابق لمنطق documents-center.js.
/// القاعدة: عند تعديل سند معتمد يُطبَّق **فرق الكميات فقط** على الأرصدة،
/// وعند الإلغاء يُعكس أثر السند كاملًا. المسودات والأوامر المعلقة بلا أثر مخزني.

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

export enum DocumentType {
  receipt = 'receipt',
  issue = 'issue',
  transfer = 'transfer',
  returnDoc = 'returnDoc',
}

export class DocumentLine {
  readonly itemId: string;
  readonly baseQty: number;

  constructor({
    itemId,
    baseQty,
  }: {
    readonly itemId: string;
    readonly baseQty: number;
  }) {
    this.itemId = itemId;
    this.baseQty = baseQty;
  }
}

export class DocumentContext {
  readonly type: DocumentType;
  readonly status: string;
  readonly returnType: string; // FROM_UNIT | TO_SUPPLIER
  readonly condition: string;

  constructor({
    type,
    status,
    returnType = 'FROM_UNIT',
    condition = 'صالحة',
  }: {
    readonly type: DocumentType;
    readonly status: string;
    readonly returnType?: string;
    readonly condition?: string;
  }) {
    this.type = type;
    this.status = status;
    this.returnType = returnType;
    this.condition = condition;
  }

  /// اتجاه أثر السند على رصيد المستودع: +1 يزيد، −1 ينقص، 0 بلا أثر.
  get sign(): number {
    switch (this.type) {
      case DocumentType.receipt:
        return this.status === 'COMPLETED' ? 1 : 0;
      case DocumentType.issue:
        return this.status === 'COMPLETED' ? -1 : 0;
      case DocumentType.transfer:
        return 0; // التحويل لا يغيّر الإجمالي، وأثره على المستودعين يُحسب في دفتر الأرصدة
      case DocumentType.returnDoc:
        if (this.status === 'CANCELLED') return 0;
        if (this.returnType === 'TO_SUPPLIER') return -1;
        return this.condition === 'تالفة' ? 0 : 1;
    }
  }

  get editable(): boolean {
    return this.type !== DocumentType.transfer || this.status === 'PENDING';
  }
}

export class EditCheck {
  readonly ok: boolean;
  readonly itemId: string;
  readonly available: number;
  readonly needed: number;

  /// المستودع الذي لا يكفي رصيده أو المجمَّد — فارغ في الفحص القديم بالصنف وحده.
  readonly warehouse: string;

  /// رسالة رفضٍ جاهزة لغير نقص الرصيد (مستودعٌ مجمَّد، سندٌ تغيّر). فارغة ⇒ نقص رصيد.
  readonly error: string;

  constructor({
    ok,
    itemId = '',
    available = 0,
    needed = 0,
    warehouse = '',
    error = '',
  }: {
    readonly ok: boolean;
    readonly itemId?: string;
    readonly available?: number;
    readonly needed?: number;
    readonly warehouse?: string;
    readonly error?: string;
  }) {
    this.ok = ok;
    this.itemId = itemId;
    this.available = available;
    this.needed = needed;
    this.warehouse = warehouse;
    this.error = error;
  }
}

export class DocumentEdit {
  /// أثر مجموعة سطور على الأرصدة حسب اتجاه السند.
  static effect(lines: readonly DocumentLine[], sign: number): Record<string, number> {
    if (sign === 0) return {};
    const out: Record<string, number> = {};
    for (const l of lines) {
      if (l.itemId.length === 0) continue;
      out[l.itemId] = DocumentEdit._round((out[l.itemId] ?? 0) + sign * l.baseQty);
    }
    return out;
  }

  /// فرق التعديل = أثر السطور الجديدة − أثر السطور القديمة.
  static delta({
    context,
    before,
    after,
  }: {
    readonly context: DocumentContext;
    readonly before: readonly DocumentLine[];
    readonly after: readonly DocumentLine[];
  }): Record<string, number> {
    const sign = context.sign;
    const b = DocumentEdit.effect(before, sign);
    const a = DocumentEdit.effect(after, sign);
    const keys = new Set<string>([...Object.keys(b), ...Object.keys(a)]);
    const out: Record<string, number> = {};
    for (const k of keys) {
      const v = DocumentEdit._round((a[k] ?? 0) - (b[k] ?? 0));
      if (v !== 0) out[k] = v;
    }
    return out;
  }

  /// أثر الإلغاء: عكس أثر السند الحالي.
  static cancellation({
    context,
    lines,
  }: {
    readonly context: DocumentContext;
    readonly lines: readonly DocumentLine[];
  }): Record<string, number> {
    const eff = DocumentEdit.effect(lines, context.sign);
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(eff)) {
      out[k] = DocumentEdit._round(-v);
    }
    return out;
  }

  /// فحص أن التعديل لا يجعل رصيد أي صنف سالبًا.
  static check({
    delta,
    availableBaseQty,
  }: {
    readonly delta: Readonly<Record<string, number>>;
    readonly availableBaseQty: Readonly<Record<string, number>>;
  }): EditCheck {
    for (const [key, value] of Object.entries(delta)) {
      if (value >= 0) continue;
      const have = availableBaseQty[key] ?? 0;
      if (have + value < -1e-9) {
        return new EditCheck({
          ok: false,
          itemId: key,
          available: have,
          needed: -value,
        });
      }
    }
    return new EditCheck({ ok: true });
  }

  private static _round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}
