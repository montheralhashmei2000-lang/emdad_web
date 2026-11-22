/// تنبيهات المخزون: الأصناف تحت الحد الأدنى، والدفعات القريبة من انتهاء صلاحيتها.
///
/// قاعدة «تحت الحد» كانت مكتوبة في ست شاشات (الأصناف، الأرصدة، الرئيسية،
/// صحة النظام، …) بصيغ متقاربة. هنا تُكتب مرة واحدة.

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

/// صنف تحت حده الأدنى (أو عنده تمامًا).
export class LowStockAlert {
  readonly itemId: string;
  readonly balance: number;
  readonly minQty: number;

  constructor({
    itemId,
    balance,
    minQty,
  }: {
    readonly itemId: string;
    readonly balance: number;
    readonly minQty: number;
  }) {
    this.itemId = itemId;
    this.balance = balance;
    this.minQty = minQty;
  }

  /// المطلوب لبلوغ الحد الأدنى.
  get shortfall(): number {
    return this.minQty - this.balance;
  }

  /// نفد الصنف كليًا.
  get outOfStock(): boolean {
    return this.balance <= 0;
  }
}

/// دفعة واردة لها تاريخ صلاحية (سطر من سند وارد معتمد).
export class ExpiryLot {
  readonly warehouse: string;
  readonly itemId: string;

  /// تاريخ الاستلام (yyyy-MM-dd) — يحدد ترتيب خروج الدفعات.
  readonly receivedOn: string;

  /// تاريخ الانتهاء (yyyy-MM-dd)؛ فارغ = بلا صلاحية.
  readonly expiryDate: string;
  readonly baseQty: number;
  readonly refNo: string;

  constructor({
    warehouse,
    itemId,
    receivedOn,
    expiryDate,
    baseQty,
    refNo = '',
  }: {
    readonly warehouse: string;
    readonly itemId: string;
    readonly receivedOn: string;
    readonly expiryDate: string;
    readonly baseQty: number;
    readonly refNo?: string;
  }) {
    this.warehouse = warehouse;
    this.itemId = itemId;
    this.receivedOn = receivedOn;
    this.expiryDate = expiryDate;
    this.baseQty = baseQty;
    this.refNo = refNo;
  }
}

/// كمية من دفعة ما زالت في المستودع، وتنتهي صلاحيتها قريبًا أو انتهت.
export class ExpiryAlert {
  readonly lot: ExpiryLot;

  /// الكمية المقدَّرة الباقية من هذه الدفعة بالوحدة الأساسية.
  readonly remainingQty: number;

  /// سالب = انتهت منذ هذا العدد من الأيام.
  readonly daysLeft: number;

  constructor({
    lot,
    remainingQty,
    daysLeft,
  }: {
    readonly lot: ExpiryLot;
    readonly remainingQty: number;
    readonly daysLeft: number;
  }) {
    this.lot = lot;
    this.remainingQty = remainingQty;
    this.daysLeft = daysLeft;
  }

  get expired(): boolean {
    return this.daysLeft < 0;
  }
}

export class StockAlerts {
  private constructor() {}

  /// هل رصيد الصنف تحت حده الأدنى؟ الحد صفر = لا حد.
  static isLow(balance: number, minQty: number): boolean {
    return minQty > 0 && balance <= minQty;
  }

  /// الأصناف التي بلغت حدها الأدنى، الأشد نقصًا (نسبةً إلى حدها) أولًا.
  static lowStock(
    items: Iterable<{ readonly id: string; readonly minQty: number }>,
    balances: Readonly<Record<string, number>>,
  ): LowStockAlert[] {
    const out: LowStockAlert[] = [];
    for (const it of items) {
      const bal = balances[it.id] ?? 0;
      if (StockAlerts.isLow(bal, it.minQty)) {
        out.push(new LowStockAlert({ itemId: it.id, balance: bal, minQty: it.minQty }));
      }
    }
    out.sort((a, b) => a.balance / a.minQty - b.balance / b.minQty);
    return out;
  }

  /// الدفعات التي ما زال منها شيء في المستودع وتنتهي خلال [withinDays] يومًا أو انتهت.
  ///
  /// لا يُسجَّل في السندات من أي دفعة صُرف، فيُقدَّر الباقي على قاعدة «الوارد
  /// أولًا يُصرف أولًا»: رصيد الصنف في المستودع يُنسب إلى أحدث الدفعات، وما زاد
  /// عنه يُعدّ مصروفًا من الأقدم. فالدفعة القديمة التي استُهلكت لا تُنبِّه.
  /// والرصيد الذي لا تغطيه دفعات مؤرَّخة (افتتاحي، أو وارد بلا صلاحية) لا
  /// يُنسب إلى أي دفعة.
  static expiring({
    lots,
    balances,
    today,
    withinDays = 30,
  }: {
    readonly lots: Iterable<ExpiryLot>;
    readonly balances: Readonly<Record<string, Readonly<Record<string, number>>>>;
    readonly today: Date;
    readonly withinDays?: number;
  }): ExpiryAlert[] {
    const dayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const byKey = new Map<string, ExpiryLot[]>();
    for (const l of lots) {
      const key = `${l.warehouse}|${l.itemId}`;
      let list = byKey.get(key);
      if (!list) {
        list = [];
        byKey.set(key, list);
      }
      list.push(l);
    }
    const out: ExpiryAlert[] = [];
    for (const group of byKey.values()) {
      const first = group[0];
      let left = balances[first.warehouse]?.[first.itemId] ?? 0;
      if (left <= 0) continue;
      // الأحدث استلامًا أولًا: هو الباقي على الرف.
      group.sort((a, b) => compareCodeUnits(b.receivedOn, a.receivedOn));
      for (const lot of group) {
        if (left <= 1e-9) break;
        const take = lot.baseQty < left ? lot.baseQty : left;
        left -= take;
        const exp = tryParseLocalDate(lot.expiryDate);
        if (exp == null || take <= 0) continue;
        const expUtc = Date.UTC(exp.getFullYear(), exp.getMonth(), exp.getDate());
        const daysLeft = Math.round((expUtc - dayUtc) / 86_400_000);
        if (daysLeft <= withinDays) {
          out.push(
            new ExpiryAlert({
              lot,
              remainingQty: StockAlerts._round(take),
              daysLeft,
            }),
          );
        }
      }
    }
    out.sort((a, b) => a.daysLeft - b.daysLeft);
    return out;
  }

  private static _round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}
