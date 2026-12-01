import {
  LedgerItem,
  LedgerKind,
  LedgerLine,
} from '../../domain/daily_movement_ledger';
import type { AppDatabase } from '../db/app_database';
import { Variable } from '../db/sqlite_driver';
import { CatalogRepo, unitsOfItem } from './catalog_repo';

/// ما يلزم كشفَ الحركة اليومية بالأرصدة: حركات اليوم، ورصيد أول اليوم، وبطاقات الأصناف.
export class DailyLedgerData {
  readonly lines: readonly LedgerLine[];

  /// رصيد كل صنفٍ في المستودع أول اليوم، بالوحدة الأساسية.
  readonly prevBase: Readonly<Record<string, number>>;
  readonly items: Readonly<Record<string, LedgerItem>>;

  constructor({
    lines,
    prevBase,
    items,
  }: {
    readonly lines: readonly LedgerLine[];
    readonly prevBase: Readonly<Record<string, number>>;
    readonly items: Readonly<Record<string, LedgerItem>>;
  }) {
    this.lines = lines;
    this.prevBase = prevBase;
    this.items = items;
  }
}

/// قراءات [DailyLedger] — الحساب نفسه في `domain/daily_movement_ledger.ts`.
export class DailyLedgerRepo {
  constructor(readonly db: AppDatabase) {}

  private static readonly _inactive = "('DRAFT','ORDER','CANCELLED','REJECTED')";

  async load({
    day,
    warehouse,
  }: {
    readonly day: string;
    readonly warehouse: string;
  }): Promise<DailyLedgerData> {
    const items = await new CatalogRepo(this.db).items();
    const card: Record<string, LedgerItem> = {};
    const names: Record<string, string> = {};
    for (const i of items) {
      names[i.id] = i.name;
      const unitFactors: Record<string, number> = {};
      for (const u of unitsOfItem(i)) {
        unitFactors[u.name] = u.factor;
      }
      card[i.id] = new LedgerItem({
        id: i.id,
        name: i.name,
        baseUnit: i.baseUnit,
        reportUnit: i.reportUnit,
        unitFactors,
      });
    }
    return new DailyLedgerData({
      lines: await this.linesOf({ day, warehouse, names }),
      prevBase: await this.balancesBefore({ day, warehouse }),
      items: card,
    });
  }

  /// حركات [day] التي تمسّ [warehouse]: سنداتُه، والتحويلاتُ منه وإليه.
  async linesOf({
    day,
    warehouse,
    names = {},
  }: {
    readonly day: string;
    readonly warehouse: string;
    readonly names?: Readonly<Record<string, string>>;
  }): Promise<LedgerLine[]> {
    // التاريخ قد يحمل وقتًا بعده، فالمطابقة بالبادئة لا بالمساواة.
    const like = `${day}%`;
    const nameOf = (id: string, stored: string): string =>
      stored.length > 0 ? stored : (names[id] ?? '');

    const receipts = await this.db
      .select(this.db.receipts)
      .where((t) => t.warehouse.equals(warehouse).and(t.date.like(like)))
      .get();
    const issues = await this.db
      .select(this.db.issues)
      .where((t) => t.warehouse.equals(warehouse).and(t.date.like(like)))
      .get();
    const transfers = await this.db
      .select(this.db.transfers)
      .where((t) =>
        t.warehouse
          .equals(warehouse)
          .or(t.destWarehouse.equals(warehouse))
          .and(t.date.like(like)),
      )
      .get();
    const returns = await this.db
      .select(this.db.returns)
      .where((t) => t.warehouse.equals(warehouse).and(t.date.like(like)))
      .get();
    const adjustments = await this.db
      .select(this.db.adjustments)
      .where((t) => t.warehouse.equals(warehouse).and(t.date.like(like)))
      .get();

    const out: LedgerLine[] = [];
    for (const r of receipts) {
      out.push(
        new LedgerLine({
          kind: LedgerKind.receipt,
          itemId: r.itemId,
          itemName: nameOf(r.itemId, r.itemName),
          unitName: r.unitName,
          qty: r.qty,
          baseQty: r.baseQty,
          warehouse: r.warehouse,
          party: r.supplier,
          status: r.status,
          notes: r.notes,
          cylinderAction: r.cylinderAction,
          refNo: r.refNo,
        }),
      );
    }
    for (const i of issues) {
      out.push(
        new LedgerLine({
          kind: LedgerKind.issue,
          itemId: i.itemId,
          itemName: nameOf(i.itemId, i.itemName),
          unitName: i.unitName,
          qty: i.qty,
          baseQty: i.baseQty,
          warehouse: i.warehouse,
          party:
            i.beneficiaryUnitName.length > 0
              ? i.beneficiaryUnitName
              : i.recipientDisplay,
          status: i.status,
          notes: i.notes,
          cylinderAction: i.cylinderAction,
          refNo: i.refNo,
        }),
      );
    }
    for (const t of transfers) {
      out.push(
        new LedgerLine({
          kind: LedgerKind.transfer,
          itemId: t.itemId,
          itemName: nameOf(t.itemId, t.itemName),
          unitName: t.unitName,
          qty: t.qty,
          baseQty: t.baseQty,
          warehouse: t.warehouse,
          destWarehouse: t.destWarehouse,
          status: t.status,
          notes: t.notes,
          cylinderAction: t.cylinderAction,
          refNo: t.refNo,
        }),
      );
    }
    for (const r of returns) {
      out.push(
        new LedgerLine({
          kind:
            r.type === 'TO_SUPPLIER'
              ? LedgerKind.returnToSupplier
              : LedgerKind.returnFromUnit,
          itemId: r.itemId,
          itemName: nameOf(r.itemId, r.itemName),
          unitName: r.unitName,
          qty: r.qty,
          baseQty: r.baseQty,
          warehouse: r.warehouse,
          party:
            r.beneficiaryUnitName.length > 0 ? r.beneficiaryUnitName : r.party,
          status: r.status,
          notes: r.notes,
          cylinderAction: r.cylinderAction,
          // نفس شرط حساب الأرصدة: «تالفة» لا تدخل المستودع.
          damaged: r.type !== 'TO_SUPPLIER' && r.condition === 'تالفة',
          refNo: r.refNo,
        }),
      );
    }
    for (const a of adjustments) {
      out.push(
        new LedgerLine({
          kind: LedgerKind.adjustment,
          itemId: a.itemId,
          itemName: nameOf(a.itemId, a.itemName),
          unitName: a.unitName,
          qty: a.qty,
          baseQty: a.baseQty,
          warehouse: a.warehouse,
          status: a.status,
          notes: a.notes.length > 0 ? a.notes : a.reason,
          refNo: a.refNo,
        }),
      );
    }
    return out;
  }

  /// رصيد كل صنفٍ في [warehouse] **أول** [day]: الافتتاحي (المؤرَّخ حتى [day]
  /// أو بلا تاريخ) وكل حركةٍ **قبل** [day].
  ///
  /// نسخةٌ من استعلام `MovementsRepo._balanceRows` الشروطُ فيها هي نفسها
  /// حرفيًّا، وزيادةُ شرط التاريخ وحده — يحرسه `daily_movement_ledger_repo_test`
  /// بمقارنته بـ`MovementsRepo.balances` عند يومٍ بعد كل الحركات.
  async balancesBefore({
    day,
    warehouse,
  }: {
    readonly day: string;
    readonly warehouse: string;
  }): Promise<Record<string, number>> {
    const sql = `
      SELECT item, ROUND(SUM(q), 3) AS total FROM (
        SELECT item_id AS item, qty AS q FROM opening_balances
          WHERE warehouse = ?1 AND (date = '' OR substr(date,1,10) <= ?2)
        UNION ALL
        SELECT item_id, base_qty FROM receipts
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2
            AND status NOT IN ${DailyLedgerRepo._inactive} AND cylinder_action <> 'REFILL'
        UNION ALL
        SELECT item_id, -base_qty FROM issues
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2
            AND status NOT IN ${DailyLedgerRepo._inactive} AND cylinder_action NOT IN ('EXCHANGE','SEND_REFILL')
        UNION ALL
        SELECT item_id, base_qty FROM adjustments
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2 AND status NOT IN ${DailyLedgerRepo._inactive}
        UNION ALL
        SELECT item_id, base_qty FROM "returns"
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2
            AND type <> 'TO_SUPPLIER' AND condition <> 'تالفة' AND status NOT IN ${DailyLedgerRepo._inactive}
        UNION ALL
        SELECT item_id, -base_qty FROM "returns"
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2
            AND type = 'TO_SUPPLIER' AND status NOT IN ${DailyLedgerRepo._inactive}
        UNION ALL
        SELECT item_id, -base_qty FROM transfers
          WHERE warehouse = ?1 AND substr(date,1,10) < ?2 AND status NOT IN ('REJECTED','CANCELLED')
        UNION ALL
        SELECT item_id, base_qty FROM transfers
          WHERE dest_warehouse = ?1 AND substr(date,1,10) < ?2 AND status = 'RECEIVED'
      )
      WHERE item <> '' AND q <> 0
      GROUP BY item
    `;
    const rows = await this.db
      .customSelect(sql, {
        variables: [Variable.withString(warehouse), Variable.withString(day)],
      })
      .get();
    const out: Record<string, number> = {};
    for (const r of rows) {
      const item = r.read<string>('item');
      const total = Number(r.read<number>('total'));
      out[item] = Math.round(total * 1000) / 1000;
    }
    return out;
  }
}
