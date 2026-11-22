/// الأسطوانات (والأصناف القابلة للتعبئة عمومًا): أين كل أسطوانة، وهل هي ممتلئة أم فارغة.
///
/// الأسطوانة **صنف** يُعدّ بالكمية، لا أصل ثابت برقم تسلسلي: تُشترى بالعشرات،
/// وتتنقل بين المستودعات، وتُصرف عهدةً وتُسترجع، وتذهب للتعبئة وتعود. هذا كله
/// عمل سندات الحركة. لكنها **ليست مادة تُستهلك**: ما يُستهلك هو الغاز، والأسطوانة
/// تبقى — ممتلئة أو فارغة، في مستودع أو عند مورد أو عهدةً لدى مطبخ أو وحدة.
///
/// عدد أسطوانات المستودع يحسبه دفتر الأرصدة (`StockLedger`) كأي صنف. هذا الملف
/// يقسّم ذلك العدد على حالاته، ويتتبع ما خرج منه عهدةً، من السندات نفسها.

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const EPOCH_ZERO_MS = (() => {
  const d = new Date(0);
  d.setFullYear(0, 0, 1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
})();

/// عمليات الأسطوانات كما تُحفظ في `cylinder_action` لكل سطر سند.
export class CylAction {
  private constructor() {}

  // ── الوارد
  /// شراء أسطوانات جديدة ممتلئة.
  static readonly receiveFull = 'RECEIVE_FULL';

  /// شراء أسطوانات جديدة فارغة.
  static readonly receiveEmpty = 'RECEIVE_EMPTY';

  /// عودة أسطوانات المستودع من التعبئة ممتلئة — العدد لا يتغير.
  static readonly refill = 'REFILL';

  // ── الصرف
  /// تسليم أسطوانات ممتلئة عهدةً (لوحدة أو مطبخ) — تخرج من عدد المستودع إلى عهدته.
  static readonly issueFull = 'ISSUE_FULL';

  /// تسليم أسطوانات فارغة عهدةً.
  static readonly issueEmpty = 'ISSUE_EMPTY';

  /// استبدال: المستلم يعيد فارغة ويأخذ ممتلئة — العدد لا يتغير في الطرفين.
  static readonly exchange = 'EXCHANGE';

  /// إرسال الفارغة إلى المورد لتعبئتها — تبقى ملك المستودع حتى تعود.
  static readonly sendRefill = 'SEND_REFILL';

  /// استهلاك داخلي (صرف نهائي): تخرج الأسطوانة من رصيد المستودع دون عهدة.
  static readonly consume = 'CONSUME';

  // ── التحويل والمرتجع
  static readonly transferFull = 'TRANSFER_FULL';
  static readonly transferEmpty = 'TRANSFER_EMPTY';
  static readonly returnFull = 'RETURN_FULL';
  static readonly returnEmpty = 'RETURN_EMPTY';

  /// عمليات لا تغيّر **عدد** أسطوانات المستودع (تغيّر حالتها أو مكانها المؤقت فقط).
  static readonly countNeutral: ReadonlySet<string> = new Set([
    CylAction.refill,
    CylAction.exchange,
    CylAction.sendRefill,
  ]);

  static readonly receiveOptions: readonly (readonly [string, string])[] = [
    [CylAction.receiveFull, 'شراء جديد — ممتلئة'],
    [CylAction.receiveEmpty, 'شراء جديد — فارغة'],
    [CylAction.refill, 'عودة من التعبئة (فارغة ← ممتلئة)'],
  ];

  static readonly issueOptions: readonly (readonly [string, string])[] = [
    [CylAction.exchange, 'استبدال: يعيد فارغة ويأخذ ممتلئة'],
    [CylAction.issueFull, 'تسليم عهدة — ممتلئة'],
    [CylAction.issueEmpty, 'تسليم عهدة — فارغة'],
    [CylAction.sendRefill, 'إرسال الفارغة للمورد للتعبئة'],
    [CylAction.consume, 'استهلاك داخلي — صرف نهائي'],
  ];

  static readonly transferOptions: readonly (readonly [string, string])[] = [
    [CylAction.transferFull, 'ممتلئة'],
    [CylAction.transferEmpty, 'فارغة'],
  ];

  static readonly returnOptions: readonly (readonly [string, string])[] = [
    [CylAction.returnEmpty, 'فارغة'],
    [CylAction.returnFull, 'ممتلئة'],
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [CylAction.receiveFull]: 'شراء ممتلئة',
    [CylAction.receiveEmpty]: 'شراء فارغة',
    [CylAction.refill]: 'عودة من التعبئة',
    [CylAction.issueFull]: 'عهدة ممتلئة',
    [CylAction.issueEmpty]: 'عهدة فارغة',
    [CylAction.exchange]: 'استبدال',
    [CylAction.sendRefill]: 'إرسال للتعبئة',
    [CylAction.consume]: 'استهلاك داخلي',
    [CylAction.transferFull]: 'تحويل ممتلئة',
    [CylAction.transferEmpty]: 'تحويل فارغة',
    [CylAction.returnFull]: 'إرجاع ممتلئة',
    [CylAction.returnEmpty]: 'إرجاع فارغة',
  };

  static label(v: string): string {
    return CylAction.labels[v] ?? v;
  }
}

/// حالات الأسطوانة داخل المستودع.
export enum CylState {
  full = 'full',
  empty = 'empty',

  /// أُرسلت للمورد لتعبئتها ولم تعد بعد — ما زالت ملك المستودع.
  atRefill = 'atRefill',

  /// حالتها غير مسجلة: رصيد افتتاحي بلا تفصيل، أو تسوية جرد، أو سندات قبل تتبع الحالة.
  unknown = 'unknown',
}

export enum CylMoveKind {
  opening = 'opening',
  adjustment = 'adjustment',
  receipt = 'receipt',
  issue = 'issue',
  transfer = 'transfer',
  returnFromUnit = 'returnFromUnit',
  returnToSupplier = 'returnToSupplier',
}

export enum CylHolderKind {
  unit = 'unit',
  facility = 'facility',
  other = 'other',
}

export interface CylMoveOptions {
  readonly kind: CylMoveKind;
  readonly itemId: string;
  readonly warehouse: string;
  readonly qty: number;
  readonly action?: string;
  readonly status?: string;
  readonly destWarehouse?: string;
  readonly holderKey?: string;
  readonly holderName?: string;
  readonly holderKind?: CylHolderKind;
  readonly damaged?: boolean;
  readonly date?: string;
  readonly at?: Date | null;
}

/// حركة واحدة تمس أسطوانات، مجرّدة من جداولها.
export class CylMove {
  readonly kind: CylMoveKind;
  readonly itemId: string;
  readonly warehouse: string;
  readonly qty: number;
  readonly action: string;
  readonly status: string;
  readonly destWarehouse: string;

  /// صاحب العهدة (للصرف والمرتجع من وحدة): مفتاح ثابت واسم للعرض.
  readonly holderKey: string;
  readonly holderName: string;
  readonly holderKind: CylHolderKind;

  /// مرتجع تالف: يخرج من العهدة ولا يدخل رصيد المستودع.
  readonly damaged: boolean;

  /// تاريخ السند (yyyy-MM-dd) ولحظة إنشائه — بهما تُرتّب الحركات.
  readonly date: string;
  readonly at: Date | null;

  constructor(options: CylMoveOptions) {
    this.kind = options.kind;
    this.itemId = options.itemId;
    this.warehouse = options.warehouse;
    this.qty = options.qty;
    this.action = options.action ?? '';
    this.status = options.status ?? 'COMPLETED';
    this.destWarehouse = options.destWarehouse ?? '';
    this.holderKey = options.holderKey ?? '';
    this.holderName = options.holderName ?? '';
    this.holderKind = options.holderKind ?? CylHolderKind.unit;
    this.damaged = options.damaged ?? false;
    this.date = options.date ?? '';
    this.at = options.at ?? null;
  }
}

/// أسطوانات صنف في مستودع، موزعة على حالاتها.
export class CylStock {
  full = 0;
  empty = 0;
  atRefill = 0;
  unknown = 0;

  /// محوَّلة من هذا المستودع ولم يؤكَّد استلامها بعد (خرجت من عدده).
  inTransit = 0;

  /// ما يطابق رصيد المستودع في دفتر الأرصدة.
  get total(): number {
    return this.full + this.empty + this.atRefill + this.unknown;
  }

  _get(s: CylState): number {
    switch (s) {
      case CylState.full:
        return this.full;
      case CylState.empty:
        return this.empty;
      case CylState.atRefill:
        return this.atRefill;
      case CylState.unknown:
        return this.unknown;
    }
  }

  _add(s: CylState, q: number): void {
    switch (s) {
      case CylState.full:
        this.full += q;
        break;
      case CylState.empty:
        this.empty += q;
        break;
      case CylState.atRefill:
        this.atRefill += q;
        break;
      case CylState.unknown:
        this.unknown += q;
        break;
    }
  }

  /// يأخذ [q] من الحالة [s]، وما نقص منها يؤخذ من «غير المسجلة»: أسطوانات ما
  /// قبل تتبع الحالة تُستهلك أولًا دون أن يختل المجموع عن دفتر الأرصدة.
  _take(s: CylState, q: number): void {
    const have = this._get(s);
    if (s === CylState.unknown || have >= q) {
      this._add(s, -q);
      return;
    }
    const fromS = have > 0 ? have : 0.0;
    this._add(s, -fromS);
    this.unknown -= q - fromS;
  }
}

/// عهدة لدى جهة (وحدة أو مطبخ): **عدد** الأسطوانات بيدها.
///
/// لا تُتتبع حالتها هناك: الغاز يُستهلك عند الجهة بلا سند، فالممتلئة تصير
/// فارغة ولا يعلم النظام متى. حالة ممتلئة/فارغة تُعرف حيث تمر الأسطوانة بسند —
/// في المستودعات. أما العهدة فعددٌ يُسلَّم ويُسترجع.
export class CylCustody {
  readonly kind: CylHolderKind;
  readonly name: string;
  count = 0;

  constructor(kind: CylHolderKind, name: string) {
    this.kind = kind;
    this.name = name;
  }
}

/// موقف الأسطوانات: لكل صنف، في كل مستودع وعند كل صاحب عهدة.
export class CylinderPosition {
  readonly stock: Record<string, Record<string, CylStock>> = {};
  readonly custody: Record<string, Record<string, CylCustody>> = {};

  private static readonly _inactive: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);

  private constructor() {}

  private _wh(item: string, wh: string): CylStock {
    let byWh = this.stock[item];
    if (byWh === undefined) {
      byWh = {};
      this.stock[item] = byWh;
    }
    let st = byWh[wh];
    if (st === undefined) {
      st = new CylStock();
      byWh[wh] = st;
    }
    return st;
  }

  private _holder(m: CylMove): CylCustody {
    let byHolder = this.custody[m.itemId];
    if (byHolder === undefined) {
      byHolder = {};
      this.custody[m.itemId] = byHolder;
    }
    let c = byHolder[m.holderKey];
    if (c === undefined) {
      c = new CylCustody(m.holderKind, m.holderName);
      byHolder[m.holderKey] = c;
    }
    return c;
  }

  private static _stateOf(action: string): CylState {
    switch (action) {
      case CylAction.receiveFull:
      case CylAction.issueFull:
      case CylAction.transferFull:
      case CylAction.returnFull:
        return CylState.full;
      case CylAction.receiveEmpty:
      case CylAction.issueEmpty:
      case CylAction.transferEmpty:
      case CylAction.returnEmpty:
        return CylState.empty;
      default:
        return CylState.unknown;
    }
  }

  /// الحركات تُرتّب زمنيًا أولًا: عدد المستودع لا يتأثر بالترتيب، أما توزيعه على
  /// الحالات فيتأثر — صرفٌ من مستودع فرعي قبل احتساب التحويل الذي أوصل إليه
  /// أسطواناته يأخذ من «غير المسجّلة» بدل الممتلئة.
  static from(moves: Iterable<CylMove>): CylinderPosition {
    const p = new CylinderPosition();
    const ordered = [...moves].sort((a, b) => {
      const byDate = compareCodeUnits(a.date, b.date);
      if (byDate !== 0) return byDate;
      const atA = a.at ? a.at.getTime() : EPOCH_ZERO_MS;
      const atB = b.at ? b.at.getTime() : EPOCH_ZERO_MS;
      return atA < atB ? -1 : atA > atB ? 1 : 0;
    });

    for (const m of ordered) {
      if (m.qty === 0 || m.itemId.length === 0) continue;
      const q = m.qty;
      switch (m.kind) {
        case CylMoveKind.opening:
        case CylMoveKind.adjustment:
          if (m.kind === CylMoveKind.adjustment && CylinderPosition._inactive.has(m.status)) {
            break;
          }
          if (q >= 0) {
            // الافتتاحي المفصَّل (v31) يحمل حالته: شراء ممتلئة/فارغة؛ وإلا «غير مسجلة».
            p._wh(m.itemId, m.warehouse)._add(CylinderPosition._stateOf(m.action), q);
          } else {
            p._wh(m.itemId, m.warehouse)._take(CylState.unknown, -q);
          }
          break;
        case CylMoveKind.receipt: {
          if (CylinderPosition._inactive.has(m.status)) break;
          const s = p._wh(m.itemId, m.warehouse);
          if (m.action === CylAction.refill) {
            // تعود ممتلئة: من «عند المورد» أولًا، ثم من الفارغة (تعبئة لم يُسجَّل إرسالها).
            let left = q;
            const fromRefill = Math.min(Math.max(s.atRefill, 0), left);
            s.atRefill -= fromRefill;
            left -= fromRefill;
            if (left > 0) s._take(CylState.empty, left);
            s.full += q;
          } else {
            s._add(CylinderPosition._stateOf(m.action), q);
          }
          break;
        }
        case CylMoveKind.issue: {
          if (CylinderPosition._inactive.has(m.status)) break;
          const s = p._wh(m.itemId, m.warehouse);
          switch (m.action) {
            case CylAction.exchange:
              // المستلم يعيد فارغة ويأخذ ممتلئة: عدد عهدته لا يتغير.
              s._take(CylState.full, q);
              s.empty += q;
              break;
            case CylAction.consume:
              // صرف نهائي: تخرج من المستودع ولا تصير عهدة لأحد.
              s._take(CylState.full, q);
              break;
            case CylAction.sendRefill:
              s._take(CylState.empty, q);
              s.atRefill += q;
              break;
            default: {
              // تسليم عهدة (والسندات القديمة بلا عملية تُعدّ تسليمًا ممتلئًا).
              const st = m.action === CylAction.issueEmpty ? CylState.empty : CylState.full;
              s._take(st, q);
              if (m.holderKey.length > 0) p._holder(m).count += q;
              break;
            }
          }
          break;
        }
        case CylMoveKind.transfer: {
          if (m.status === 'REJECTED' || m.status === 'CANCELLED') break;
          const st = CylinderPosition._stateOf(m.action);
          p._wh(m.itemId, m.warehouse)._take(st, q);
          if (m.status === 'RECEIVED') {
            p._wh(m.itemId, m.destWarehouse)._add(st, q);
          } else {
            p._wh(m.itemId, m.warehouse).inTransit += q;
          }
          break;
        }
        case CylMoveKind.returnFromUnit: {
          if (CylinderPosition._inactive.has(m.status)) break;
          // المرتجع يصل فارغًا ما لم يُذكر غير ذلك: هذا حال العهدة العائدة غالبًا.
          const st = m.action === CylAction.returnFull ? CylState.full : CylState.empty;
          if (!m.damaged) p._wh(m.itemId, m.warehouse)._add(st, q);
          if (m.holderKey.length > 0) p._holder(m).count -= q;
          break;
        }
        case CylMoveKind.returnToSupplier:
          if (CylinderPosition._inactive.has(m.status)) break;
          p._wh(m.itemId, m.warehouse)._take(
            m.action === CylAction.returnFull ? CylState.full : CylState.empty,
            q,
          );
          break;
      }
    }
    return p;
  }

  /// إجمالي حالة في كل المستودعات لصنف.
  totalFor(itemId: string): CylStock {
    const t = new CylStock();
    const byWh = this.stock[itemId];
    if (byWh !== undefined) {
      for (const s of Object.values(byWh)) {
        t.full += s.full;
        t.empty += s.empty;
        t.atRefill += s.atRefill;
        t.unknown += s.unknown;
        t.inTransit += s.inTransit;
      }
    }
    return t;
  }

  /// إجمالي العهد لصنف.
  custodyTotal(itemId: string): number {
    const byHolder = this.custody[itemId];
    if (byHolder === undefined) return 0;
    return Object.values(byHolder).reduce((a, c) => a + c.count, 0);
  }
}
