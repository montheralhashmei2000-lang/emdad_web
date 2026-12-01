/// كشف الحركة اليومية **بالأرصدة**: لكل صنفٍ تحرّك في اليوم، ما بقي له قبل
/// الحركة وما حدث وما بقي بعدها.
///
/// هذا الملف نسخةٌ **حرفية** من حساب الأرصدة (`MovementsRepo._balanceRows`
/// و`StockLedger`) على سطرٍ واحد من حركات اليوم: كل ما يزيد رصيد المستودع أو
/// ينقصه هنا يفعل ذلك هناك بالشرط نفسه — وإلا لخرج في الورقة رصيدٌ يخالف
/// شاشة الأرصدة. وفي ذلك:
///
/// * التوريد يزيد، إلا **عودة الأسطوانات من التعبئة** فلا تغيّر العدد.
/// * الصرف ينقص، إلا **الاستبدال والإرسال للتعبئة** فالأسطوانة باقية ملك المستودع.
/// * المرتجع من وحدة يزيد، إلا **التالف** فلا يدخل المستودع؛ والمرتجع لمورّد ينقص.
/// * التحويل ينقص من المُرسِل منذ إنشائه، ويزيد عند المستلِم **باستلامه فقط**.
/// * تسوية الجرد تُضاف بإشارتها.
///
/// الحركة التي لا تغيّر الرصيد (تعبئة، استبدال، تالف) **تظهر في الورقة** بكميتها
/// ونوعها وأثرها صفر، فمن يقرأ يرى ما جرى لا ما تغيّر فقط.
///
/// منطقٌ خالص يُختبر بلا قاعدة ولا واجهة.

import { CylAction } from './cylinders';

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// يمحو ذيل الجمع العشري دون المساس بالكسور الحقيقية.
function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/// نوع السند الذي جاءت منه الحركة.
export enum LedgerKind {
  receipt = 'receipt',
  issue = 'issue',
  transfer = 'transfer',
  returnFromUnit = 'returnFromUnit',
  returnToSupplier = 'returnToSupplier',
  adjustment = 'adjustment',
}

/// باب الحركة في الشكل الثالث (الأبواب بالأرصدة): التحويل المخزني منه، ثم
/// المنصرف، ثم الوارد إليه، ثم ما سواها (المرتجعات وتسويات الجرد) إن وُجد.
export enum LedgerSection {
  transferOut = 'transferOut',
  issued = 'issued',
  received = 'received',
  other = 'other',
}

export function ledgerSectionTitlePrefix(section: LedgerSection): string {
  switch (section) {
    case LedgerSection.transferOut:
      return 'التحويل المخزني من';
    case LedgerSection.issued:
      return 'المنصرف من';
    case LedgerSection.received:
      return 'الوارد إلى';
    case LedgerSection.other:
      return 'حركات أخرى (مرتجعات وتسويات) في';
  }
}

export namespace LedgerSection {
  /// بادئة عنوان الباب: «التحويل المخزني من المخزن الرئيسي».
  export function titlePrefix(section: LedgerSection): string {
    return ledgerSectionTitlePrefix(section);
  }
}

export interface LedgerItemOptions {
  readonly id: string;
  readonly name: string;
  readonly baseUnit?: string;
  readonly reportUnit?: string;
  readonly unitFactors?: Readonly<Record<string, number>>;
}

/// الصنف كما يحتاجه الكشف: اسمه ووحدة عرض رصيده.
export class LedgerItem {
  readonly id: string;
  readonly name: string;
  readonly baseUnit: string;
  /// وحدة عرض الرصيد (فارغة = الأساسية) — كما في `displayBalance`.
  readonly reportUnit: string;
  /// معامل كل وحدة من وحدات الصنف إلى الأساسية.
  readonly unitFactors: Readonly<Record<string, number>>;

  constructor(options: LedgerItemOptions) {
    this.id = options.id;
    this.name = options.name;
    this.baseUnit = options.baseUnit ?? '';
    this.reportUnit = options.reportUnit ?? '';
    this.unitFactors = options.unitFactors ?? {};
  }

  /// رصيدٌ مخزَّن بالوحدة الأساسية، معروضًا بوحدة العرض.
  display(baseQty: number): { readonly qty: number; readonly unit: string } {
    if (this.reportUnit.length === 0 || this.reportUnit === this.baseUnit) {
      return { qty: round3(baseQty), unit: this.baseUnit };
    }
    const f = this.unitFactors[this.reportUnit];
    if (f === undefined) return { qty: round3(baseQty), unit: this.baseUnit };
    return { qty: round3(baseQty / (f <= 0 ? 1 : f)), unit: this.reportUnit };
  }
}

export interface LedgerLineOptions {
  readonly kind: LedgerKind;
  readonly itemId: string;
  readonly itemName: string;
  /// وحدة السند وكميته كما كُتبا فيه.
  readonly unitName: string;
  readonly qty: number;
  /// الكمية بالوحدة الأساسية — ما يدخل حساب الرصيد.
  readonly baseQty: number;
  /// مستودع السند (المُرسِل في التحويل).
  readonly warehouse: string;
  readonly destWarehouse?: string;
  /// المورّد، أو الجهة المستفيدة، أو الجهة المُرجِعة/المُرجَع إليها.
  readonly party?: string;
  readonly status?: string;
  readonly notes?: string;
  readonly cylinderAction?: string;
  /// مرتجعٌ تالف: يخرج من العهدة ولا يدخل المستودع.
  readonly damaged?: boolean;
  readonly refNo?: string;
}

/// حركةٌ واحدة مجرَّدة من جدولها.
export class LedgerLine {
  readonly kind: LedgerKind;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  readonly baseQty: number;
  readonly warehouse: string;
  readonly destWarehouse: string;
  readonly party: string;
  readonly status: string;
  readonly notes: string;
  readonly cylinderAction: string;
  readonly damaged: boolean;
  readonly refNo: string;

  constructor(options: LedgerLineOptions) {
    this.kind = options.kind;
    this.itemId = options.itemId;
    this.itemName = options.itemName;
    this.unitName = options.unitName;
    this.qty = options.qty;
    this.baseQty = options.baseQty;
    this.warehouse = options.warehouse;
    this.destWarehouse = options.destWarehouse ?? '';
    this.party = options.party ?? '';
    this.status = options.status ?? 'COMPLETED';
    this.notes = options.notes ?? '';
    this.cylinderAction = options.cylinderAction ?? '';
    this.damaged = options.damaged ?? false;
    this.refNo = options.refNo ?? '';
  }
}

export interface DailyLedgerRowOptions {
  readonly n: number;
  readonly itemName: string;
  readonly prevQty: number;
  readonly prevUnit: string;
  readonly moveQty: number;
  readonly moveUnit: string;
  readonly moveType: string;
  readonly notes: string;
  readonly remainQty: number;
  readonly remainUnit: string;
  readonly deltaBase: number;
  readonly section?: LedgerSection;
  readonly warehouse?: string;
}

/// سطرٌ في الكشف.
export class DailyLedgerRow {
  readonly n: number;
  readonly itemName: string;
  /// المتبقي **قبل هذه الحركة** (للأولى من الصنف: متبقي اليوم السابق).
  readonly prevQty: number;
  readonly prevUnit: string;
  readonly moveQty: number;
  readonly moveUnit: string;
  /// «منصرف إلى …» / «وارد من …» / «تحويل إلى …» / «مرتجع من …» / «تالف من …».
  readonly moveType: string;
  readonly notes: string;
  /// المتبقي **بعد هذه الحركة**.
  readonly remainQty: number;
  readonly remainUnit: string;
  /// أثر الحركة على الرصيد بالوحدة الأساسية (صفر للتعبئة والاستبدال والتالف).
  readonly deltaBase: number;
  /// باب الحركة في الشكل الثالث.
  readonly section: LedgerSection;
  /// مخزن الحركة — يُطبع عمودًا في تقرير «جميع المخازن».
  readonly warehouse: string;

  constructor(options: DailyLedgerRowOptions) {
    this.n = options.n;
    this.itemName = options.itemName;
    this.prevQty = options.prevQty;
    this.prevUnit = options.prevUnit;
    this.moveQty = options.moveQty;
    this.moveUnit = options.moveUnit;
    this.moveType = options.moveType;
    this.notes = options.notes;
    this.remainQty = options.remainQty;
    this.remainUnit = options.remainUnit;
    this.deltaBase = options.deltaBase;
    this.section = options.section ?? LedgerSection.other;
    this.warehouse = options.warehouse ?? '';
  }

  /// السطر نفسه برقمٍ آخر (ترقيم الباب في الشكل الثالث).
  renumbered(to: number): DailyLedgerRow {
    return new DailyLedgerRow({
      n: to,
      itemName: this.itemName,
      prevQty: this.prevQty,
      prevUnit: this.prevUnit,
      moveQty: this.moveQty,
      moveUnit: this.moveUnit,
      moveType: this.moveType,
      notes: this.notes,
      remainQty: this.remainQty,
      remainUnit: this.remainUnit,
      deltaBase: this.deltaBase,
      section: this.section,
      warehouse: this.warehouse,
    });
  }
}

export class DailyLedger {
  readonly day: string;
  readonly warehouse: string;
  readonly rows: readonly DailyLedgerRow[];

  constructor({
    day,
    warehouse,
    rows,
  }: {
    readonly day: string;
    readonly warehouse: string;
    readonly rows: readonly DailyLedgerRow[];
  }) {
    this.day = day;
    this.warehouse = warehouse;
    this.rows = rows;
  }

  get isEmpty(): boolean {
    return this.rows.length === 0;
  }
}

class LedgerEffect {
  readonly line: LedgerLine;
  readonly label: string;
  /// أثره على الرصيد بالوحدة الأساسية.
  readonly delta: number;
  readonly qty: number;
  /// ترتيبه داخل الصنف: الزيادات أولًا ثم الحركات المحايدة ثم النقصان — فلا
  /// يظهر رصيدٌ سالب مؤقت لمجرد أن الصرف سُجّل قبل التوريد في اليوم نفسه.
  readonly rank: number;
  readonly note: string;

  constructor(
    line: LedgerLine,
    label: string,
    delta: number,
    qty: number,
    rank: number,
    note: string,
  ) {
    this.line = line;
    this.label = label;
    this.delta = delta;
    this.qty = qty;
    this.rank = rank;
    this.note = note;
  }

  static create(
    line: LedgerLine,
    label: string,
    delta: number,
    qty: number,
    { rank, pendingNote = '' }: { readonly rank: number; readonly pendingNote?: string },
  ): LedgerEffect {
    return new LedgerEffect(
      line,
      label,
      delta,
      qty,
      rank,
      LedgerEffect._joinNote(line.notes, pendingNote),
    );
  }

  /// باب الحركة من نوع سندها واتجاهها.
  get section(): LedgerSection {
    switch (this.line.kind) {
      case LedgerKind.receipt:
        return LedgerSection.received;
      case LedgerKind.issue:
        return LedgerSection.issued;
      // التحويل الخارج ينقص الرصيد، والوارد المستلَم يزيده.
      case LedgerKind.transfer:
        return this.delta < 0 ? LedgerSection.transferOut : LedgerSection.received;
      case LedgerKind.returnFromUnit:
      case LedgerKind.returnToSupplier:
      case LedgerKind.adjustment:
        return LedgerSection.other;
    }
  }

  plus(o: LedgerEffect): LedgerEffect {
    return new LedgerEffect(
      this.line,
      this.label,
      this.delta + o.delta,
      this.qty + o.qty,
      this.rank,
      this.note,
    );
  }

  private static _joinNote(a: string, b: string): string {
    const x = a.trim();
    if (b.length === 0) return x;
    return x.length === 0 ? b : `${x} — ${b}`;
  }
}

export class DailyLedgerBuilder {
  private constructor() {}

  private static readonly _inactive: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);
  private static readonly _transferDead: ReadonlySet<string> = new Set([
    'REJECTED',
    'CANCELLED',
  ]);
  private static readonly _received = 'RECEIVED';
  private static readonly _pending = 'PENDING';

  /// يبني كشف [day] للمستودع [warehouse].
  ///
  /// [lines] حركات اليوم (يُصفّى منها ما لا يخصّ المستودع)، و[prevBase] رصيد كل
  /// صنفٍ بالوحدة الأساسية **أول اليوم** (الافتتاحي + كل ما قبله). [merge] يجمع
  /// سطرَين متطابقَين (الصنف والنوع والجهة والوحدة والملاحظة) في سطرٍ واحد.
  static build({
    day,
    warehouse,
    lines,
    prevBase,
    items = {},
    merge = true,
  }: {
    readonly day: string;
    readonly warehouse: string;
    readonly lines: Iterable<LedgerLine>;
    readonly prevBase: Readonly<Record<string, number>>;
    readonly items?: Readonly<Record<string, LedgerItem>>;
    readonly merge?: boolean;
  }): DailyLedger {
    const wh = warehouse.trim();
    const byItem = new Map<string, LedgerEffect[]>();
    const order: string[] = [];

    for (const l of lines) {
      const e = DailyLedgerBuilder._effectOf(l, wh);
      if (e === null) continue;
      let list = byItem.get(l.itemId);
      if (list === undefined) {
        order.push(l.itemId);
        list = [];
        byItem.set(l.itemId, list);
      }
      list.push(e);
    }

    const nameOf = (id: string): string => {
      const fromItems = items[id]?.name ?? '';
      if (fromItems.length > 0) return fromItems;
      const first = byItem.get(id)![0].line.itemName.trim();
      return first.length === 0 ? '—' : first;
    };

    order.sort((a, b) => compareCodeUnits(nameOf(a), nameOf(b)));

    const rows: DailyLedgerRow[] = [];
    for (const id of order) {
      const itemEffects = byItem.get(id)!;
      const item =
        items[id] ??
        new LedgerItem({
          id,
          name: nameOf(id),
          baseUnit: itemEffects[0].line.unitName,
        });
      const effects = [...itemEffects].sort((a, b) =>
        a.rank !== b.rank
          ? a.rank - b.rank
          : compareCodeUnits(a.line.refNo, b.line.refNo),
      );

      const merged: LedgerEffect[] = [];
      const at = new Map<string, number>();
      for (const e of effects) {
        const key = `${e.label}|${e.line.unitName.trim()}|${e.note}|${e.rank}`;
        const idx = merge ? at.get(key) : undefined;
        if (idx !== undefined) {
          merged[idx] = merged[idx].plus(e);
        } else {
          at.set(key, merged.length);
          merged.push(e);
        }
      }

      let bal = prevBase[id] ?? 0.0;
      for (const e of merged) {
        const before = bal;
        bal = round3(bal + e.delta);
        const p = item.display(before);
        const r = item.display(bal);
        const moveUnitTrimmed = e.line.unitName.trim();
        rows.push(
          new DailyLedgerRow({
            n: rows.length + 1,
            itemName: item.name,
            prevQty: p.qty,
            prevUnit: p.unit,
            moveQty: round3(e.qty),
            moveUnit:
              moveUnitTrimmed.length === 0 ? item.baseUnit : moveUnitTrimmed,
            moveType: e.label,
            notes: e.note,
            remainQty: r.qty,
            remainUnit: r.unit,
            deltaBase: round3(e.delta),
            section: e.section,
            warehouse: wh,
          }),
        );
      }
    }

    return new DailyLedger({ day, warehouse: wh, rows });
  }

  /// أثر الحركة على [wh]، أو `null` إن لم تخصّه أو كانت غير نافذة.
  private static _effectOf(l: LedgerLine, wh: string): LedgerEffect | null {
    const party = l.party.trim().length === 0 ? '—' : l.party.trim();
    const act = l.cylinderAction;
    const cyl = (): string => (act.length === 0 ? '' : ` (${CylAction.label(act)})`);

    switch (l.kind) {
      case LedgerKind.receipt:
        if (
          l.warehouse.trim() !== wh ||
          DailyLedgerBuilder._inactive.has(l.status)
        ) {
          return null;
        }
        if (act === CylAction.refill) {
          // عودة من التعبئة: العدد لا يتغيّر.
          return LedgerEffect.create(l, `عودة من التعبئة — ${party}`, 0, l.qty, {
            rank: 4,
          });
        }
        return LedgerEffect.create(l, `وارد من ${party}${cyl()}`, l.baseQty, l.qty, {
          rank: 0,
        });

      case LedgerKind.issue: {
        if (
          l.warehouse.trim() !== wh ||
          DailyLedgerBuilder._inactive.has(l.status)
        ) {
          return null;
        }
        const neutral =
          CylAction.countNeutral.has(act) && act !== CylAction.refill;
        return LedgerEffect.create(
          l,
          `منصرف إلى ${party}${cyl()}`,
          neutral ? 0 : -l.baseQty,
          l.qty,
          { rank: neutral ? 4 : 5 },
        );
      }

      case LedgerKind.adjustment: {
        if (
          l.warehouse.trim() !== wh ||
          DailyLedgerBuilder._inactive.has(l.status)
        ) {
          return null;
        }
        if (l.baseQty === 0) return null;
        const up = l.baseQty > 0;
        return LedgerEffect.create(
          l,
          up ? 'تسوية جرد — زيادة' : 'تسوية جرد — عجز',
          l.baseQty,
          Math.abs(l.qty),
          { rank: up ? 3 : 8 },
        );
      }

      case LedgerKind.returnFromUnit:
        if (
          l.warehouse.trim() !== wh ||
          DailyLedgerBuilder._inactive.has(l.status)
        ) {
          return null;
        }
        if (l.damaged) {
          return LedgerEffect.create(l, `تالف من ${party}`, 0, l.qty, { rank: 4 });
        }
        return LedgerEffect.create(
          l,
          `مرتجع من ${party}${cyl()}`,
          l.baseQty,
          l.qty,
          { rank: 1 },
        );

      case LedgerKind.returnToSupplier:
        if (
          l.warehouse.trim() !== wh ||
          DailyLedgerBuilder._inactive.has(l.status)
        ) {
          return null;
        }
        return LedgerEffect.create(l, `مرتجع إلى ${party}`, -l.baseQty, l.qty, {
          rank: 7,
        });

      case LedgerKind.transfer: {
        if (DailyLedgerBuilder._transferDead.has(l.status)) return null;
        const dest =
          l.destWarehouse.trim().length === 0 ? '—' : l.destWarehouse.trim();
        if (l.warehouse.trim() === wh && l.destWarehouse.trim() !== wh) {
          // ينقص من المُرسِل منذ إنشاء السند، ولو لم يُستلَم بعد.
          const pend = l.status === DailyLedgerBuilder._pending;
          return LedgerEffect.create(
            l,
            `تحويل إلى ${dest}${cyl()}`,
            -l.baseQty,
            l.qty,
            { rank: 6, pendingNote: pend ? 'قيد الاستلام' : '' },
          );
        }
        if (l.destWarehouse.trim() === wh && l.warehouse.trim() !== wh) {
          // يزيد عند المستلِم باستلامه فقط (كما في حساب الأرصدة).
          if (l.status !== DailyLedgerBuilder._received) return null;
          const src =
            l.warehouse.trim().length === 0 ? '—' : l.warehouse.trim();
          return LedgerEffect.create(
            l,
            `وارد من ${src}${cyl()}`,
            l.baseQty,
            l.qty,
            { rank: 2 },
          );
        }
        return null;
      }
    }
  }
}

export type DailySectionedLedgerEntry = readonly [
  LedgerSection,
  readonly DailyLedgerRow[],
];

/// الشكل الثالث «الأبواب بالأرصدة»: أبواب الشكل الرسمي (التحويل ثم المنصرف ثم
/// الوارد) وفي كل بابٍ أعمدة كشف الأرصدة (المتبقي السابق · حركة اليوم · المتبقي).
///
/// **الأرصدة من الكشف نفسه لا من حسابٍ ثانٍ:** كل سطرٍ يحمل متبقيه قبل الحركة
/// وبعدها من تسلسل حركات الصنف في يومه، ثم يوضع في بابه. فصنفٌ حُوِّل منه ثم
/// صُرف يظهر في البابين، ومتبقي الأول هو سابق الثاني كما في كشف الأرصدة.
export class DailySectionedLedger {
  readonly day: string;
  /// المخزن، أو فارغ لـ«جميع المخازن».
  readonly warehouse: string;
  /// الأبواب بترتيب الطباعة، **وفيها الفارغ** متى كان بابًا إلزاميًّا للشكل.
  readonly sections: readonly DailySectionedLedgerEntry[];

  constructor({
    day,
    warehouse,
    sections,
  }: {
    readonly day: string;
    readonly warehouse: string;
    readonly sections: readonly DailySectionedLedgerEntry[];
  }) {
    this.day = day;
    this.warehouse = warehouse;
    this.sections = sections;
  }

  get isEmpty(): boolean {
    return this.sections.every(([, rows]) => rows.length === 0);
  }

  /// [mainOrder] ترتيب المخزن الرئيسي (والجميع): الأبواب الثلاثة دائمًا. وإلا
  /// فترتيب الفرعي: المنصرف دائمًا، وغيره إن وُجد. والحركات الأخرى إن وُجدت.
  static of(
    rows: readonly DailyLedgerRow[],
    {
      day,
      warehouse,
      mainOrder,
    }: {
      readonly day: string;
      readonly warehouse: string;
      readonly mainOrder: boolean;
    },
  ): DailySectionedLedger {
    const pick = (s: LedgerSection): DailyLedgerRow[] => {
      const out: DailyLedgerRow[] = [];
      for (const r of rows) {
        if (r.section === s) out.push(r.renumbered(out.length + 1));
      }
      return out;
    };

    const t = pick(LedgerSection.transferOut);
    const i = pick(LedgerSection.issued);
    const r = pick(LedgerSection.received);
    const o = pick(LedgerSection.other);

    const sections: DailySectionedLedgerEntry[] = mainOrder
      ? [
          [LedgerSection.transferOut, t],
          [LedgerSection.issued, i],
          [LedgerSection.received, r],
        ]
      : [
          [LedgerSection.issued, i],
          ...(r.length > 0 ? ([[LedgerSection.received, r]] as const) : []),
          ...(t.length > 0 ? ([[LedgerSection.transferOut, t]] as const) : []),
        ];
    if (o.length > 0) {
      sections.push([LedgerSection.other, o]);
    }

    return new DailySectionedLedger({
      day,
      warehouse,
      sections,
    });
  }
}
