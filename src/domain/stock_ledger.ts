/// رصيد كل مستودع على حدة — نقل مطابق لـ stock-ledger.js.
/// رصيد الصنف في مستودع = الرصيد الافتتاحي لذلك المستودع
///   + الوارد + المرتجع الصالح من الوحدات + التحويلات المستلمة إليه
///   − المنصرف − المرتجع إلى الموردين − التحويلات الصادرة منه.
/// المسودات والأوامر المعلقة والملغاة والمرفوضة لا تدخل في الحساب.

import { CylAction } from './cylinders';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

export enum MovementKind {
  opening = 'opening',
  receipt = 'receipt',
  issue = 'issue',
  transferOut = 'transferOut',
  transferIn = 'transferIn',
  returnFromUnit = 'returnFromUnit',
  returnToSupplier = 'returnToSupplier',
  adjustment = 'adjustment',
}

export class MovementRecord {
  readonly kind: MovementKind;
  readonly warehouse: string;
  readonly destWarehouse: string;
  readonly itemId: string;
  readonly baseQty: number;
  readonly status: string;
  readonly condition: string;
  readonly date: string;

  /// عملية الأصناف القابلة للتعبئة (الأسطوانات) — فارغة لغيرها.
  readonly cylinderAction: string;

  constructor({
    kind,
    warehouse,
    itemId,
    baseQty,
    destWarehouse = '',
    status = 'COMPLETED',
    condition = 'صالحة',
    date = '',
    cylinderAction = '',
  }: {
    readonly kind: MovementKind;
    readonly warehouse: string;
    readonly itemId: string;
    readonly baseQty: number;
    readonly destWarehouse?: string;
    readonly status?: string;
    readonly condition?: string;
    readonly date?: string;
    readonly cylinderAction?: string;
  }) {
    this.kind = kind;
    this.warehouse = warehouse;
    this.destWarehouse = destWarehouse;
    this.itemId = itemId;
    this.baseQty = baseQty;
    this.status = status;
    this.condition = condition;
    this.date = date;
    this.cylinderAction = cylinderAction;
  }

  /// هل تُغيّر هذه الحركة **عدد** الأسطوانات في المستودع؟
  ///
  /// الأسطوانة أصل ثابت: تدخل جديدة مرة واحدة، وما بعدها تعبئة أو استبدال —
  /// الأسطوانة نفسها تخرج فارغة وتعود ممتلئة فلا يتغيّر عددها. كان النظام
  /// يضيف كل توريد إلى الرصيد فينتفخ عدد الأسطوانات مع كل تعبئة.
  ///
  /// والإرسال للتعبئة كذلك: الأسطوانة تبقى ملك المستودع وهي عند المورد (انظر `CylAction.countNeutral` و`CylinderPosition`).
  get changesCount(): boolean {
    return !CylAction.countNeutral.has(this.cylinderAction);
  }

  static readonly inactiveStatuses: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);

  get isActive(): boolean {
    return !MovementRecord.inactiveStatuses.has(this.status);
  }
}

export class StockCheck {
  readonly ok: boolean;
  readonly itemId: string;
  readonly available: number;
  readonly requested: number;

  constructor({
    ok,
    itemId = '',
    available = 0,
    requested = 0,
  }: {
    readonly ok: boolean;
    readonly itemId?: string;
    readonly available?: number;
    readonly requested?: number;
  }) {
    this.ok = ok;
    this.itemId = itemId;
    this.available = available;
    this.requested = requested;
  }
}

export class StockLedger {
  readonly movements: readonly MovementRecord[];

  constructor(movements: readonly MovementRecord[]) {
    this.movements = movements;
  }

  /// خريطة: اسم المستودع ← (معرّف الصنف ← الرصيد)
  build(): Record<string, Record<string, number>> {
    const map: Record<string, Record<string, number>> = {};

    const add = (wh: string, item: string, qty: number): void => {
      if (wh.length === 0 || item.length === 0 || qty === 0) return;
      let byItem = map[wh];
      if (!byItem) {
        byItem = {};
        map[wh] = byItem;
      }
      byItem[item] = StockLedger._round((byItem[item] ?? 0) + qty);
    };

    for (const m of this.movements) {
      switch (m.kind) {
        case MovementKind.opening:
          add(m.warehouse, m.itemId, m.baseQty);
          break;
        case MovementKind.receipt:
          if (m.isActive && m.changesCount) add(m.warehouse, m.itemId, m.baseQty);
          break;
        case MovementKind.issue:
          if (m.isActive && m.changesCount) add(m.warehouse, m.itemId, -m.baseQty);
          break;
        case MovementKind.returnFromUnit:
          if (m.isActive && m.condition !== 'تالفة') add(m.warehouse, m.itemId, m.baseQty);
          break;
        case MovementKind.returnToSupplier:
          if (m.isActive) add(m.warehouse, m.itemId, -m.baseQty);
          break;
        // تسوية جرد معتمدة: الفرق موجب (زيادة) أو سالب (عجز).
        case MovementKind.adjustment:
          if (m.isActive) add(m.warehouse, m.itemId, m.baseQty);
          break;
        case MovementKind.transferOut:
        case MovementKind.transferIn:
          if (m.status === 'REJECTED' || m.status === 'CANCELLED') break;
          add(m.warehouse, m.itemId, -m.baseQty);
          if (m.status === 'RECEIVED') add(m.destWarehouse, m.itemId, m.baseQty);
          break;
      }
    }
    return map;
  }

  /// أرصدة مستودع واحد، أو الإجمالي عند تمرير null (مع إمكانية حصره بنطاق المستخدم).
  balances({
    warehouse = null,
    scope = null,
  }: {
    readonly warehouse?: string | null;
    readonly scope?: readonly string[] | null;
  } = {}): Record<string, number> {
    const all = this.build();
    if (warehouse != null && warehouse.length > 0) {
      return { ...(all[warehouse] ?? {}) };
    }
    const out: Record<string, number> = {};
    for (const [wh, items] of Object.entries(all)) {
      if (scope != null && !scope.includes(wh)) continue;
      for (const [item, qty] of Object.entries(items)) {
        out[item] = StockLedger._round((out[item] ?? 0) + qty);
      }
    }
    return out;
  }

  balanceOf(
    itemId: string,
    {
      warehouse = null,
      scope = null,
    }: {
      readonly warehouse?: string | null;
      readonly scope?: readonly string[] | null;
    } = {},
  ): number {
    return this.balances({ warehouse, scope })[itemId] ?? 0;
  }

  /// فحص كفاية الرصيد قبل الصرف أو التحويل أو الإرجاع للمورد.
  check({
    warehouse,
    requiredBaseQty,
  }: {
    readonly warehouse: string;
    readonly requiredBaseQty: Readonly<Record<string, number>>;
  }): StockCheck {
    const bal = this.balances({ warehouse });
    for (const [key, value] of Object.entries(requiredBaseQty)) {
      const have = bal[key] ?? 0;
      if (value > have + 1e-9) {
        return new StockCheck({
          ok: false,
          itemId: key,
          available: have,
          requested: value,
        });
      }
    }
    return new StockCheck({ ok: true });
  }

  private static _round(v: number): number {
    const r = dartRound(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  }
}
