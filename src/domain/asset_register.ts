/// سجل الأصول الثابتة مشتقًّا من حركات المخزون: الأصل صنفٌ «أصل ثابت» يدخل
/// بسند توريد، ويخرج بسند صرفٍ إلى وحدةٍ أو مطبخٍ أو فرن (فيصير عهدةً لديها)،
/// ويعود بمرتجع، ويُتلف بمحضر. فلا يُكتب في السجل شيءٌ باليد يختلف عن السندات.
///
/// نقيٌّ بلا قاعدة ولا واجهة.

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dartRound(x: number): number {
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5);
}

/// نوع الجهة التي في عهدتها الأصل.
export class AssetHolderKind {
  private constructor() {}

  static readonly unit = 'unit';
  static readonly facility = 'facility';
  static readonly other = 'other';

  static readonly labels: Readonly<Record<string, string>> = {
    [AssetHolderKind.unit]: 'وحدة مستفيدة',
    [AssetHolderKind.facility]: 'مطبخ / فرن',
    [AssetHolderKind.other]: 'جهة أخرى',
  };

  static label(k: string): string {
    return AssetHolderKind.labels[k] ?? k;
  }
}

export interface AssetCustodyMoveOptions {
  readonly itemId: string;
  readonly holderKind: string;
  readonly holderName: string;
  readonly baseQty: number;
  readonly holderId?: string;
  readonly receiver?: string;
  readonly date?: string;
  readonly ref?: string;
}

/// حركة عهدة: صرفٌ يزيد ما لدى الجهة، ومرتجعٌ ينقصه — بوحدة الأساس.
export class AssetCustodyMove {
  readonly itemId: string;
  readonly holderKind: string;
  readonly holderId: string;
  readonly holderName: string;

  /// موجبٌ للصرف، سالبٌ للمرتجع.
  readonly baseQty: number;

  /// اسم المستلم بشخصه (من سند الصرف).
  readonly receiver: string;
  readonly date: string;
  readonly ref: string;

  constructor(options: AssetCustodyMoveOptions) {
    this.itemId = options.itemId;
    this.holderKind = options.holderKind;
    this.holderId = options.holderId ?? '';
    this.holderName = options.holderName;
    this.baseQty = options.baseQty;
    this.receiver = options.receiver ?? '';
    this.date = options.date ?? '';
    this.ref = options.ref ?? '';
  }
}

export interface AssetHoldingOptions {
  readonly holderKind: string;
  readonly holderId: string;
  readonly holderName: string;
  readonly itemId: string;
}

/// ما في عهدة جهةٍ من صنفٍ واحد.
export class AssetHolding {
  readonly holderKind: string;
  readonly holderId: string;
  readonly holderName: string;
  readonly itemId: string;
  qty = 0;
  lastDate = '';

  /// مراجع سندات الصرف والمرتجع بالترتيب.
  readonly refs: string[] = [];

  /// المستلمون بأسمائهم كما قُيّدوا في سندات الصرف.
  readonly receivers = new Set<string>();

  constructor(options: AssetHoldingOptions) {
    this.holderKind = options.holderKind;
    this.holderId = options.holderId;
    this.holderName = options.holderName;
    this.itemId = options.itemId;
  }

  /// مفتاح الجهة: نوعها ومعرّفها، وإلا اسمها.
  get holderKey(): string {
    return `${this.holderKind}|${this.holderId.length > 0 ? this.holderId : this.holderName.trim()}`;
  }
}

/// يجمع حركات العهدة إلى ما لدى كل جهةٍ من كل صنف (ما بقي منه موجبًا).
///
/// المرتجع بلا معرّف جهةٍ يُنسب إلى الجهة **باسمها** إن كانت في عهدتها من
/// الصنف نفسه، وإلا إلى «جهة أخرى» بالاسم (فيظهر سالبًا لا يُخفى ويُراجع).
export function assetHoldings(moves: Iterable<AssetCustodyMove>): AssetHolding[] {
  const by = new Map<string, AssetHolding>();
  const sorted = [...moves].sort((a, b) => compareCodeUnits(a.date, b.date));
  for (const m of sorted) {
    let key = `${m.holderKind}|${m.holderId.length > 0 ? m.holderId : m.holderName.trim()}|${m.itemId}`;
    if (m.baseQty < 0 && m.holderId.length === 0) {
      let same: AssetHolding | undefined;
      for (const h of by.values()) {
        if (h.itemId === m.itemId && h.holderName.trim() === m.holderName.trim()) {
          same = h;
          break;
        }
      }
      if (same !== undefined) key = `${same.holderKey}|${m.itemId}`;
    }
    let h = by.get(key);
    if (h === undefined) {
      h = new AssetHolding({
        holderKind: m.holderKind,
        holderId: m.holderId,
        holderName: m.holderName,
        itemId: m.itemId,
      });
      by.set(key, h);
    }
    h.qty = dartRound((h.qty + m.baseQty) * 1000) / 1000;
    if (compareCodeUnits(m.date, h.lastDate) > 0) h.lastDate = m.date;
    if (m.ref.length > 0 && !h.refs.includes(m.ref)) h.refs.push(m.ref);
    if (m.receiver.trim().length > 0) h.receivers.add(m.receiver.trim());
  }
  const out: AssetHolding[] = [];
  for (const h of by.values()) {
    if (Math.abs(h.qty) > 1e-9) out.push(h);
  }
  out.sort((a, b) => {
    const byName = compareCodeUnits(a.holderName, b.holderName);
    return byName !== 0 ? byName : compareCodeUnits(a.itemId, b.itemId);
  });
  return out;
}
