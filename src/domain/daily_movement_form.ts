/// نموذج «تقرير الحركة اليومية بالمخزن» الرسمي — للمخزن الرئيسي والفرعي.
///
/// **ورقةٌ واحدة بشكلين.** المخزن الرئيسي يُغذّي المعسكرات والمخازن الأخرى،
/// فتقريره ثلاثة أبواب بهذا الترتيب: التحويل المخزني منه، ثم المنصرف، ثم الوارد
/// إليه. والمخزن الفرعي (معسكر) يستهلك ما يصله، فتقريره المنصرف أولًا، ويُضاف
/// إليه الوارد (تحويلٌ مستلَم أو توريد) والتحويل منه **إن وُجد فقط** — جدولٌ
/// فارغ يشغل ورقةً بلا خبر.
///
/// البناء منطقٌ خالص يُختبر بلا قاعدة ولا واجهة: الخطأ فيه كميةٌ خاطئة أمام
/// القيادة لا خللُ عرض. وما يتغيّر بين يومٍ ويوم — المخزن والتاريخ والتواقيع
/// وبيانات البرقية — **متغيّرات** ([DailyFormVars]) لا نصوصٌ في الكود.

/// شكل النموذج.
export enum DailyFormKind {
  /// المخزن الرئيسي: تحويل ← منصرف ← وارد.
  main = 'main',

  /// مخزنٌ فرعي (معسكر): منصرف، ثم وارد وتحويل إن وُجدا.
  sub = 'sub',
}

export function dailyFormKindLabel(kind: DailyFormKind): string {
  return kind === DailyFormKind.main ? 'مخزن رئيسي' : 'مخزن فرعي';
}

export namespace DailyFormKind {
  export function label(kind: DailyFormKind): string {
    return dailyFormKindLabel(kind);
  }
}

/// شكل الورقة المطبوعة (قرار المالك 2026-10-25): الأبواب بالأرصدة هو الشكل
/// الرئيسي، والشكلان السابقان باقيان.
export enum DailyShape {
  sectionedLedger = 'sectionedLedger',
  sections = 'sections',
  ledger = 'ledger',
}

export function dailyShapeLabel(shape: DailyShape): string {
  switch (shape) {
    case DailyShape.sectionedLedger:
      return 'الأبواب بالأرصدة (الرئيسي)';
    case DailyShape.sections:
      return 'الأبواب بلا أرصدة';
    case DailyShape.ledger:
      return 'كشف بالأرصدة (جدول واحد)';
  }
}

export namespace DailyShape {
  export const values: readonly DailyShape[] = [
    DailyShape.sectionedLedger,
    DailyShape.sections,
    DailyShape.ledger,
  ];

  export function label(shape: DailyShape): string {
    return dailyShapeLabel(shape);
  }
}

export interface DailyMoveLineOptions {
  /// `IN` توريد · `OUT` صرف · `TRANSFER` تحويل (المرتجعات والافتتاحي خارج النموذج).
  readonly type: string;
  readonly date: string;
  readonly refNo: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  /// مخزن الحركة (المُرسِل في التحويل).
  readonly warehouse: string;
  readonly destWarehouse?: string;
  /// المورّد في التوريد، والجهة المستفيدة في الصرف.
  readonly party?: string;
  readonly status?: string;
  readonly notes?: string;
}

/// حركةٌ واحدة كما يحتاجها النموذج — بلا ارتباطٍ بجدول.
export class DailyMoveLine {
  readonly type: string;
  readonly date: string;
  readonly refNo: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  readonly warehouse: string;
  readonly destWarehouse: string;
  readonly party: string;
  readonly status: string;
  readonly notes: string;

  constructor(options: DailyMoveLineOptions) {
    this.type = options.type;
    this.date = options.date;
    this.refNo = options.refNo;
    this.itemName = options.itemName;
    this.unitName = options.unitName;
    this.qty = options.qty;
    this.warehouse = options.warehouse;
    this.destWarehouse = options.destWarehouse ?? '';
    this.party = options.party ?? '';
    this.status = options.status ?? 'COMPLETED';
    this.notes = options.notes ?? '';
  }
}

export interface DailyFormRowOptions {
  readonly n: number;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  readonly party: string;
  readonly notes?: string;
  readonly warehouse?: string;
}

/// سطرٌ في أحد جداول النموذج.
export class DailyFormRow {
  readonly n: number;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  /// مخزن الحركة — عمودٌ في تقرير «جميع المخازن».
  readonly warehouse: string;
  /// الجهة المحوَّل إليها / المنصرف إليها / المورّد.
  readonly party: string;
  readonly notes: string;

  constructor(options: DailyFormRowOptions) {
    this.n = options.n;
    this.itemName = options.itemName;
    this.unitName = options.unitName;
    this.qty = options.qty;
    this.party = options.party;
    this.notes = options.notes ?? '';
    this.warehouse = options.warehouse ?? '';
  }
}

export enum DailyFormTableKind {
  transferOut = 'transferOut',
  issued = 'issued',
  received = 'received',
}

export function dailyFormTableKindTitlePrefix(kind: DailyFormTableKind): string {
  switch (kind) {
    case DailyFormTableKind.transferOut:
      return 'التحويل المخزني من';
    case DailyFormTableKind.issued:
      return 'المنصرف من';
    case DailyFormTableKind.received:
      return 'الوارد إلى';
  }
}

export function dailyFormTableKindPartyHeader(kind: DailyFormTableKind): string {
  switch (kind) {
    case DailyFormTableKind.transferOut:
      return 'تحويل إلى';
    case DailyFormTableKind.issued:
      return 'منصرف إلى';
    case DailyFormTableKind.received:
      return 'المورد / المصدر';
  }
}

export namespace DailyFormTableKind {
  export const values: readonly DailyFormTableKind[] = [
    DailyFormTableKind.transferOut,
    DailyFormTableKind.issued,
    DailyFormTableKind.received,
  ];

  /// بادئة عنوان الباب: «التحويل المخزني من المخزن الرئيسي».
  export function titlePrefix(kind: DailyFormTableKind): string {
    return dailyFormTableKindTitlePrefix(kind);
  }

  /// عنوان عمود الجهة.
  export function partyHeader(kind: DailyFormTableKind): string {
    return dailyFormTableKindPartyHeader(kind);
  }
}

/// جدولٌ من جداول النموذج.
export class DailyFormTable {
  readonly kind: DailyFormTableKind;
  readonly rows: readonly DailyFormRow[];

  constructor({
    kind,
    rows,
  }: {
    readonly kind: DailyFormTableKind;
    readonly rows: readonly DailyFormRow[];
  }) {
    this.kind = kind;
    this.rows = rows;
  }

  get isEmpty(): boolean {
    return this.rows.length === 0;
  }
}

/// خانة توقيع: المسمّى الوظيفي وتحته الرتبة والاسم.
export class DailySign {
  readonly role: string;
  readonly name: string;

  constructor(role: string, name = '') {
    this.role = role;
    this.name = name;
  }

  toMap(): Record<string, unknown> {
    return { role: this.role, name: this.name };
  }

  static fromMap(m: Record<string, unknown>): DailySign {
    return new DailySign(`${m['role'] ?? ''}`, `${m['name'] ?? ''}`);
  }
}

export interface DailyFormVarsOptions {
  /// «برقية صادرة برقم».
  readonly cableNo?: string;
  /// «درجة السرية».
  readonly secrecy?: string;
  /// «درجة الأسبقية».
  readonly priority?: string;
  /// «المرفقات».
  readonly attachments?: string;
  /// التواقيع: (المسمّى، الاسم والرتبة) من اليمين إلى اليسار.
  readonly mainSigns?: readonly DailySign[];
  readonly subSigns?: readonly DailySign[];
  /// كشف الأرصدة: هل عمودا «المتبقي» قبل «ملاحظات» (وإلا فبعدها)؟ لم يعد له أثر
  /// منذ أُزيل عمود الملاحظات من الأشكال الثلاثة (2026-10-25)، ويُقرأ ويُحفظ كما هو.
  readonly remainingBeforeNotes?: boolean;
  /// تواقيع مخزنٍ بعينه (اسمه ⇒ خاناته) — تغلب تواقيع شكله (الرئيسي/الفرعي).
  readonly warehouseSigns?: Readonly<Record<string, readonly DailySign[]>>;
}

/// متغيّرات النموذج — تُحفظ في الإعدادات وتُعدَّل من نافذة «بيانات النموذج».
export class DailyFormVars {
  static readonly defaultMainSigns: readonly DailySign[] = [
    new DailySign('أمين المخزن'),
    new DailySign('ركن إمداد الفرقة'),
    new DailySign('رئيس شعبة الإمداد والتموين'),
  ];

  static readonly defaultSubSigns: readonly DailySign[] = [
    new DailySign('ركن إمداد المعسكر'),
    new DailySign('ركن إمداد الفرقة'),
    new DailySign('رئيس شعبة الإمداد والتموين'),
  ];

  readonly cableNo: string;
  readonly secrecy: string;
  readonly priority: string;
  readonly attachments: string;
  readonly mainSigns: readonly DailySign[];
  readonly subSigns: readonly DailySign[];
  readonly remainingBeforeNotes: boolean;
  readonly warehouseSigns: Readonly<Record<string, readonly DailySign[]>>;

  constructor(options: DailyFormVarsOptions = {}) {
    this.cableNo = options.cableNo ?? '';
    this.secrecy = options.secrecy ?? 'سري';
    this.priority = options.priority ?? 'عاجل';
    this.attachments = options.attachments ?? '';
    this.mainSigns = options.mainSigns ?? DailyFormVars.defaultMainSigns;
    this.subSigns = options.subSigns ?? DailyFormVars.defaultSubSigns;
    this.remainingBeforeNotes = options.remainingBeforeNotes ?? false;
    this.warehouseSigns = options.warehouseSigns ?? {};
  }

  signsOf(kind: DailyFormKind): readonly DailySign[] {
    return kind === DailyFormKind.main ? this.mainSigns : this.subSigns;
  }

  /// تواقيع تقرير [warehouse]: خاناته المضبوطة له إن وُجدت، وإلا خانات شكله.
  signsFor(warehouse: string, kind: DailyFormKind): readonly DailySign[] {
    const key = warehouse.trim();
    return Object.prototype.hasOwnProperty.call(this.warehouseSigns, key)
      ? this.warehouseSigns[key]
      : this.signsOf(kind);
  }

  copyWith(options: DailyFormVarsOptions = {}): DailyFormVars {
    return new DailyFormVars({
      cableNo: options.cableNo ?? this.cableNo,
      secrecy: options.secrecy ?? this.secrecy,
      priority: options.priority ?? this.priority,
      attachments: options.attachments ?? this.attachments,
      mainSigns: options.mainSigns ?? this.mainSigns,
      subSigns: options.subSigns ?? this.subSigns,
      remainingBeforeNotes:
        options.remainingBeforeNotes ?? this.remainingBeforeNotes,
      warehouseSigns: options.warehouseSigns ?? this.warehouseSigns,
    });
  }

  toMap(): Record<string, unknown> {
    const whMap: Record<string, Record<string, unknown>[]> = {};
    for (const [k, v] of Object.entries(this.warehouseSigns)) {
      whMap[k] = v.map((s) => s.toMap());
    }
    return {
      cableNo: this.cableNo,
      secrecy: this.secrecy,
      priority: this.priority,
      attachments: this.attachments,
      mainSigns: this.mainSigns.map((s) => s.toMap()),
      subSigns: this.subSigns.map((s) => s.toMap()),
      remainingBeforeNotes: this.remainingBeforeNotes,
      warehouseSigns: whMap,
    };
  }

  /// يقرأ ما حُفظ؛ الناقص أو التالف يرجع إلى الافتراضي لا يُسقط الشاشة.
  static fromMap(m: Record<string, unknown>): DailyFormVars {
    const signs = (
      raw: unknown,
      fallback: readonly DailySign[],
    ): readonly DailySign[] => {
      if (!Array.isArray(raw)) return fallback;
      // قائمةٌ محفوظة فارغة = «ورقةٌ بلا توقيع» اختارها المستخدم، لا نقصٌ يُرمَّم.
      const out: DailySign[] = [];
      for (const e of raw) {
        if (e != null && typeof e === 'object' && !Array.isArray(e)) {
          out.push(DailySign.fromMap(e as Record<string, unknown>));
        }
      }
      return out;
    };

    const str = (key: string, fallback: string): string => {
      const v = m[key];
      return typeof v === 'string' ? v : fallback;
    };

    const whSigns: Record<string, readonly DailySign[]> = {};
    const rawWh = m['warehouseSigns'];
    if (rawWh != null && typeof rawWh === 'object' && !Array.isArray(rawWh)) {
      for (const [k, v] of Object.entries(rawWh as Record<string, unknown>)) {
        const trimmed = `${k}`.trim();
        if (trimmed.length > 0 && Array.isArray(v)) {
          whSigns[trimmed] = signs(v, []);
        }
      }
    }

    return new DailyFormVars({
      cableNo: str('cableNo', ''),
      secrecy: str('secrecy', 'سري'),
      priority: str('priority', 'عاجل'),
      attachments: str('attachments', ''),
      mainSigns: signs(m['mainSigns'], DailyFormVars.defaultMainSigns),
      subSigns: signs(m['subSigns'], DailyFormVars.defaultSubSigns),
      remainingBeforeNotes: m['remainingBeforeNotes'] === true,
      warehouseSigns: whSigns,
    });
  }
}

/// النموذج مبنيًّا ليومٍ ومخزنٍ بعينهما.
export class DailyMovementForm {
  readonly kind: DailyFormKind;
  readonly warehouse: string;
  /// `YYYY-MM-DD`.
  readonly day: string;
  /// الجداول بترتيب الطباعة، **وفيها الفارغ** حين يكون بابًا إلزاميًّا للشكل.
  readonly tables: readonly DailyFormTable[];

  constructor({
    kind,
    warehouse,
    day,
    tables,
  }: {
    readonly kind: DailyFormKind;
    readonly warehouse: string;
    readonly day: string;
    readonly tables: readonly DailyFormTable[];
  }) {
    this.kind = kind;
    this.warehouse = warehouse;
    this.day = day;
    this.tables = tables;
  }

  get isEmpty(): boolean {
    return this.tables.every((t) => t.isEmpty);
  }

  get rowCount(): number {
    return this.tables.reduce((n, t) => n + t.rows.length, 0);
  }
}

interface AccRow {
  readonly item: string;
  readonly unit: string;
  qty: number;
  readonly note: string;
}

export class DailyMovementFormBuilder {
  private constructor() {}

  /// الحالات التي لا أثر لها على المخزن: لا تدخل تقريرًا يُوقَّع.
  private static readonly _inactive: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);

  /// تحويلٌ لم يُستلَم بعد: خرج من المُرسِل ولم يدخل المستلِم.
  private static readonly _pending = 'PENDING';

  /// يدخل رصيد المستلِم باستلامه فقط — كما في حساب الأرصدة.
  private static readonly _received = 'RECEIVED';

  /// يحدّد الشكل الأنسب: الرئيسي إن كان المخزن هو المعيَّن رئيسيًّا، وإلا فرعي.
  static kindFor({
    warehouse,
    mainWarehouse,
  }: {
    readonly warehouse: string;
    readonly mainWarehouse: string | null | undefined;
  }): DailyFormKind {
    return mainWarehouse != null &&
      mainWarehouse.trim().length > 0 &&
      mainWarehouse.trim() === warehouse.trim()
      ? DailyFormKind.main
      : DailyFormKind.sub;
  }

  /// يبني نموذج [day] للمخزن [warehouse].
  ///
  /// [kind] يُفرض من المستخدم، وإلا حُدّد من [mainWarehouse]. [merge] يجمع
  /// السطور المتطابقة (الصنف والوحدة والجهة والملاحظة) في سطرٍ واحد بمجموع
  /// كمياتها — فصنفٌ صُرف لجهةٍ على سندين يظهر مرةً واحدة كما في الورق.
  static build({
    day,
    warehouse,
    moves,
    kind,
    merge = true,
  }: {
    readonly day: string;
    readonly warehouse: string;
    readonly moves: Iterable<DailyMoveLine>;
    readonly kind: DailyFormKind;
    readonly merge?: boolean;
  }): DailyMovementForm {
    const wh = warehouse.trim();
    const dayMoves: DailyMoveLine[] = [];
    for (const m of moves) {
      if (
        DailyMovementFormBuilder._dayOf(m.date) === day &&
        !DailyMovementFormBuilder._inactive.has(m.status)
      ) {
        dayMoves.push(m);
      }
    }

    // خارجٌ من هذا المخزن بالتحويل — بما فيه ما لم يُستلَم بعد.
    const out = dayMoves.filter(
      (m) => m.type === 'TRANSFER' && m.warehouse.trim() === wh,
    );

    const issued = dayMoves.filter(
      (m) => m.type === 'OUT' && m.warehouse.trim() === wh,
    );

    // الوارد: توريدٌ إلى المخزن، وتحويلٌ **مستلَم** من غيره.
    const received = dayMoves.filter(
      (m) =>
        (m.type === 'IN' && m.warehouse.trim() === wh) ||
        (m.type === 'TRANSFER' &&
          m.destWarehouse.trim() === wh &&
          m.warehouse.trim() !== wh &&
          m.status === DailyMovementFormBuilder._received),
    );

    const table = (
      k: DailyFormTableKind,
      src: readonly DailyMoveLine[],
    ): DailyFormTable =>
      new DailyFormTable({
        kind: k,
        rows: DailyMovementFormBuilder._rows(k, src, merge),
      });

    const transferOut = table(DailyFormTableKind.transferOut, out);
    const issuedT = table(DailyFormTableKind.issued, issued);
    const receivedT = table(DailyFormTableKind.received, received);

    const tables: DailyFormTable[] =
      kind === DailyFormKind.main
        ? // الرئيسي: الأبواب الثلاثة دائمًا، فالورقة الفارغة تقول «لا حركة» صراحةً.
          [transferOut, issuedT, receivedT]
        : // الفرعي: المنصرف دائمًا، وغيره إن وُجد.
          [
            issuedT,
            ...(receivedT.isEmpty ? [] : [receivedT]),
            ...(transferOut.isEmpty ? [] : [transferOut]),
          ];

    return new DailyMovementForm({
      kind,
      warehouse: wh,
      day,
      tables,
    });
  }

  private static _dayOf(date: string): string {
    return date.length >= 10 ? date.substring(0, 10) : date;
  }

  private static _rows(
    kind: DailyFormTableKind,
    src: readonly DailyMoveLine[],
    merge: boolean,
  ): DailyFormRow[] {
    const party = (m: DailyMoveLine): string => {
      switch (kind) {
        case DailyFormTableKind.transferOut: {
          const d = m.destWarehouse.trim();
          return d.length === 0 ? '—' : d;
        }
        case DailyFormTableKind.issued: {
          const p = m.party.trim();
          return p.length === 0 ? '—' : p;
        }
        case DailyFormTableKind.received: {
          // تحويلٌ وارد: المصدر مخزنٌ آخر. توريدٌ: المورّد.
          if (m.type === 'TRANSFER') return m.warehouse.trim();
          const p = m.party.trim();
          return p.length === 0 ? '—' : p;
        }
      }
    };

    const note = (m: DailyMoveLine): string => {
      const base = m.notes.trim();
      if (
        m.type === 'TRANSFER' &&
        m.status === DailyMovementFormBuilder._pending &&
        kind === DailyFormTableKind.transferOut
      ) {
        return base.length === 0 ? 'قيد الاستلام' : `${base} — قيد الاستلام`;
      }
      return base;
    };

    // ترتيب الجهات كما ظهرت أولًا (وجهةٌ واحدة متتابعة)، وداخل كل جهة
    // ترتيب الإدخال — كما يُقرأ التحويل ورقيًّا مجموعًا بوجهته.
    const order: string[] = [];
    const groups = new Map<string, DailyMoveLine[]>();
    for (const m of src) {
      const p = party(m);
      let list = groups.get(p);
      if (list === undefined) {
        order.push(p);
        list = [];
        groups.set(p, list);
      }
      list.push(m);
    }

    const rows: DailyFormRow[] = [];
    for (const p of order) {
      const seen = new Map<string, number>();
      const acc: AccRow[] = [];
      for (const m of groups.get(p)!) {
        const n = note(m);
        const key = `${m.itemName.trim()}|${m.unitName.trim()}|${n}`;
        const at = merge ? seen.get(key) : undefined;
        if (at !== undefined) {
          acc[at].qty += m.qty;
        } else {
          seen.set(key, acc.length);
          acc.push({
            item: m.itemName.trim(),
            unit: m.unitName.trim(),
            qty: m.qty,
            note: n,
          });
        }
      }
      for (const a of acc) {
        rows.push(
          new DailyFormRow({
            n: rows.length + 1,
            itemName: a.item,
            unitName: a.unit,
            qty: DailyMovementFormBuilder._round(a.qty),
            party: p,
            notes: a.note,
          }),
        );
      }
    }
    return rows;
  }

  /// يمحو ذيل الجمع العشري (0.30000000000000004) دون المساس بالكسور الحقيقية.
  private static _round(v: number): number {
    return Math.round(v * 1000) / 1000;
  }

  /// تقرير «جميع المخازن»: نماذج المخازن مدموجةً بابًا بباب بترتيب الرئيسي، وكل
  /// سطرٍ يحمل مخزنه ([DailyFormRow.warehouse]) ويُعاد ترقيمه في بابه.
  static combine(
    day: string,
    forms: readonly DailyMovementForm[],
  ): DailyMovementForm {
    const tables: DailyFormTable[] = [];
    for (const k of DailyFormTableKind.values) {
      const rows: DailyFormRow[] = [];
      for (const f of forms) {
        for (const t of f.tables) {
          if (t.kind !== k) continue;
          for (const r of t.rows) {
            rows.push(
              new DailyFormRow({
                n: rows.length + 1,
                itemName: r.itemName,
                unitName: r.unitName,
                qty: r.qty,
                party: r.party,
                notes: r.notes,
                warehouse: f.warehouse,
              }),
            );
          }
        }
      }
      tables.push(new DailyFormTable({ kind: k, rows }));
    }
    return new DailyMovementForm({
      kind: DailyFormKind.main,
      warehouse: '',
      day,
      tables,
    });
  }
}
