import {
  CylAction,
  CylHolderKind,
  CylMove,
  CylMoveKind,
  CylinderPosition,
} from '../../domain/cylinders';
import { OpeningBreakdown } from '../../domain/opening_breakdown';
import {
  AppDatabase,
  type BeneficiaryUnit,
  type Facility,
  type Issue,
  type Item,
} from '../db/app_database';
import { OrderingTerm } from '../db/sqlite_driver';

/// موقف الأسطوانات من السندات: المستودعات بحالاتها، والعهد لدى الوحدات والمطابخ.
export class CylindersRepo {
  readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  /// الأصناف القابلة للتعبئة.
  async items(): Promise<Item[]> {
    return this.db
      .select(this.db.items)
      .where((t) => t.isRefillable.equals(true))
      .orderBy([(t) => OrderingTerm.asc(t.code)])
      .get();
  }

  /// [scope] نطاق مستودعات المستخدم (`null` ⇒ الكل): تُحسب حركات مستودعاته وحدها،
  /// ومنها ما صرفته عهدةً.
  async position(options?: {
    readonly scope?: readonly string[] | null;
  }): Promise<CylinderPosition> {
    const scope = options?.scope ?? null;
    const ids = (await this.items()).map((i) => i.id);
    if (ids.length === 0) return CylinderPosition.from([]);
    const inScope = (wh: string): boolean => scope === null || scope.includes(wh);

    const units = await this.db.select(this.db.beneficiaryUnits).get();
    const facilities = await this.db.select(this.db.facilities).get();
    const unitByName = new Map<string, BeneficiaryUnit>();
    for (const u of units) {
      unitByName.set(u.name.trim(), u);
    }
    const facilityByName = new Map<string, Facility>();
    for (const f of facilities) {
      facilityByName.set(f.name.trim(), f);
    }

    const moves: CylMove[] = [];
    for (const o of await this.db
      .select(this.db.openingBalances)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(o.warehouse)) continue;
      // الافتتاحي المفصَّل: الممتلئة والفارغة بحالتيهما، وما زاد عنهما «غير مسجلة».
      const b = OpeningBreakdown.decode(o.breakdown);
      const parts: Array<readonly [string, number]> = b.hasCylinders
        ? [
            [CylAction.receiveFull, b.full ?? 0],
            [CylAction.receiveEmpty, b.empty ?? 0],
            ['', o.qty - b.cylinderTotal],
          ]
        : [['', o.qty]];
      for (const [action, q] of parts) {
        if (Math.abs(q) < 1e-9) continue;
        moves.push(
          new CylMove({
            kind: CylMoveKind.opening,
            itemId: o.itemId,
            warehouse: o.warehouse,
            qty: q,
            action,
            date: o.date,
            at: o.createdAt,
          }),
        );
      }
    }

    for (const a of await this.db
      .select(this.db.adjustments)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(a.warehouse)) continue;
      moves.push(
        new CylMove({
          kind: CylMoveKind.adjustment,
          itemId: a.itemId,
          warehouse: a.warehouse,
          qty: a.baseQty,
          status: a.status,
          date: a.date,
          at: a.createdAt,
        }),
      );
    }

    for (const r of await this.db
      .select(this.db.receipts)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(r.warehouse)) continue;
      moves.push(
        new CylMove({
          kind: CylMoveKind.receipt,
          itemId: r.itemId,
          warehouse: r.warehouse,
          qty: r.baseQty,
          action: r.cylinderAction,
          status: r.status,
          date: r.date,
          at: r.createdAt,
        }),
      );
    }

    for (const i of await this.db
      .select(this.db.issues)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(i.warehouse)) continue;
      const h = CylindersRepo._issueHolder(i);
      moves.push(
        new CylMove({
          kind: CylMoveKind.issue,
          itemId: i.itemId,
          warehouse: i.warehouse,
          qty: i.baseQty,
          action: i.cylinderAction,
          status: i.status,
          date: i.date,
          at: i.createdAt,
          holderKey: h.key,
          holderName: h.name,
          holderKind: h.kind,
        }),
      );
    }

    for (const t of await this.db
      .select(this.db.transfers)
      .where((col) => col.itemId.isIn(ids))
      .get()) {
      const from = inScope(t.warehouse);
      const to = inScope(t.destWarehouse);
      if (!from && !to) continue;
      moves.push(
        new CylMove({
          kind: CylMoveKind.transfer,
          itemId: t.itemId,
          // مستودع خارج النطاق يُحسب باسمه ثم يُحذف من العرض: حركة واحدة تمس الطرفين.
          warehouse: t.warehouse,
          destWarehouse: t.destWarehouse,
          qty: t.baseQty,
          action: t.cylinderAction,
          status: t.status,
          date: t.date,
          at: t.createdAt,
        }),
      );
    }

    for (const r of await this.db
      .select(this.db.returns)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(r.warehouse)) continue;
      if (r.type === 'TO_SUPPLIER') {
        moves.push(
          new CylMove({
            kind: CylMoveKind.returnToSupplier,
            itemId: r.itemId,
            warehouse: r.warehouse,
            qty: r.baseQty,
            action: r.cylinderAction,
            status: r.status,
            date: r.date,
            at: r.createdAt,
          }),
        );
        continue;
      }
      // صاحب العهدة: بمعرّف الوحدة إن حُفظ (v11)، وإلا بمطابقة الاسم مطبخًا أو وحدةً.
      let key = `name:${r.party.trim()}`;
      let kind = CylHolderKind.other;
      let name = r.party;
      if (r.beneficiaryUnitId.length > 0) {
        key = `unit:${r.beneficiaryUnitId}`;
        kind = CylHolderKind.unit;
        name = r.beneficiaryUnitName.length > 0 ? r.beneficiaryUnitName : r.party;
      } else {
        const f = facilityByName.get(r.party.trim());
        const u = unitByName.get(r.party.trim());
        if (f !== undefined) {
          key = `facility:${f.id}`;
          kind = CylHolderKind.facility;
        } else if (u !== undefined) {
          key = `unit:${u.id}`;
          kind = CylHolderKind.unit;
        }
      }
      moves.push(
        new CylMove({
          kind: CylMoveKind.returnFromUnit,
          itemId: r.itemId,
          warehouse: r.warehouse,
          qty: r.baseQty,
          action: r.cylinderAction,
          status: r.status,
          date: r.date,
          at: r.createdAt,
          holderKey: key,
          holderName: name,
          holderKind: kind,
          damaged: r.condition === 'تالفة',
        }),
      );
    }

    const p = CylinderPosition.from(moves);
    if (scope !== null) {
      for (const byWh of Object.values(p.stock)) {
        for (const wh of Object.keys(byWh)) {
          if (!scope.includes(wh)) {
            delete byWh[wh];
          }
        }
      }
    }
    return p;
  }

  private static _issueHolder(i: Issue): {
    readonly key: string;
    readonly name: string;
    readonly kind: CylHolderKind;
  } {
    if (i.targetType === 3 && i.beneficiaryUnitId.length > 0) {
      return {
        key: `unit:${i.beneficiaryUnitId}`,
        name: i.beneficiaryUnitName,
        kind: CylHolderKind.unit,
      };
    }
    if (i.targetType === 0 && i.unitId.length > 0) {
      return {
        key: `unit:${i.unitId}`,
        name: i.recipientDisplay,
        kind: CylHolderKind.unit,
      };
    }
    if (i.targetType === 1 && i.facilityId.length > 0) {
      return {
        key: `facility:${i.facilityId}`,
        name: i.recipientDisplay,
        kind: CylHolderKind.facility,
      };
    }
    return {
      key: `name:${i.recipientDisplay.trim()}`,
      name: i.recipientDisplay,
      kind: CylHolderKind.other,
    };
  }
}
