import {
  AssetCustodyMove,
  AssetHolderKind,
  AssetHolding,
  assetHoldings,
} from '../../domain/asset_register';
import { AssetLife, AssetRules, AssetType } from '../../domain/assets';
// MISSING: lib/domain/destruction.dart (المرحلة 11)
import { DestructionStatus } from '../../domain/destruction';
import {
  AppDatabase,
  ItemsCompanion,
  type Facility,
  type Item,
} from '../db/app_database';
import { Value } from '../db/sqlite_driver';
import { MovementsRepo } from './movements_repo';
import { SettingsRepo } from './settings_repo';

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// سطر صنفٍ «أصل ثابت» في السجل.
export class AssetItemRow {
  readonly item: Item;

  /// الموجود في المستودعات: المستودع ⇒ الكمية (وحدة الأساس).
  readonly byWarehouse: Record<string, number> = {};

  /// في عهدة الوحدات والمطابخ والأفران.
  inCustody = 0;

  /// أُتلف بمحاضر معتمدة.
  destroyed = 0;

  /// تاريخ أول دخولٍ (توريد أو رصيد افتتاحي) — منه يُحسب العمر.
  firstDate = '';

  constructor(item: Item) {
    this.item = item;
  }

  get inStock(): number {
    return Object.values(this.byWarehouse).reduce((s, v) => s + v, 0.0);
  }

  /// ما يملكه الجهاز من الأصل: في المستودعات وفي العهد.
  get total(): number {
    return this.inStock + this.inCustody;
  }

  get value(): number {
    return this.total * this.item.unitValue;
  }

  get life(): AssetLife {
    return AssetRules.lifeOf({
      acquisitionDate: this.firstDate,
      lifespanMonths: this.item.lifespanMonths,
    });
  }
}

export interface AssetMoveOptions {
  readonly date: string;
  readonly kind: string;
  readonly ref: string;
  readonly warehouse: string;
  readonly party: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  readonly status: string;
}

/// حركة مستندٍ على أصل — لسجل حركات الأصول.
export class AssetMove {
  readonly date: string;

  /// تسمية الحركة: توريد، صرف، تحويل، مرتجع، رصيد افتتاحي، إتلاف، تسوية جرد.
  readonly kind: string;
  readonly ref: string;
  readonly warehouse: string;
  readonly party: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;

  /// موجبٌ ما زاد في المستودع، سالبٌ ما خرج منه.
  readonly qty: number;
  readonly status: string;

  constructor(options: AssetMoveOptions) {
    this.date = options.date;
    this.kind = options.kind;
    this.ref = options.ref;
    this.warehouse = options.warehouse;
    this.party = options.party;
    this.itemId = options.itemId;
    this.itemName = options.itemName;
    this.unitName = options.unitName;
    this.qty = options.qty;
    this.status = options.status;
  }
}

/// السجل كاملًا: الأصول بأرصدتها، ومن في عهدته ماذا.
export class AssetRegister {
  readonly items: readonly AssetItemRow[];
  readonly holdings: readonly AssetHolding[];

  constructor(items: readonly AssetItemRow[], holdings: readonly AssetHolding[]) {
    this.items = items;
    this.holdings = holdings;
  }
}

/// سجل الأصول الثابتة **مشتقًّا من السندات**: لا يُدخَل الأصل هنا بل بسند توريد،
/// ولا يُسلَّم هنا بل بسند صرف — وهذا يقرأ ما صار.
export class AssetRegisterRepo {
  readonly db: AppDatabase;

  static readonly typesKey = 'assetTypes';

  private static readonly _inactiveStatuses: ReadonlySet<string> = new Set([
    'DRAFT',
    'ORDER',
    'CANCELLED',
    'REJECTED',
  ]);

  constructor(db: AppDatabase) {
    this.db = db;
  }

  /// الحالات التي تمسّ الرصيد (بقية الحالات مسودةٌ أو ملغاة).
  private static _active(s: string): boolean {
    return !AssetRegisterRepo._inactiveStatuses.has(s);
  }

  async assetItems(): Promise<Item[]> {
    const rows = await this.db
      .select(this.db.items)
      .where((t) => t.isAsset.equals(true))
      .get();
    rows.sort((a, b) => compareCodeUnits(a.name, b.name));
    return rows;
  }

  /// السجل: لكل أصلٍ موجوده في كل مستودع (من الأرصدة نفسها)، وما في العهد،
  /// وما أُتلف. [scope] نطاق المستخدم (`null` ⇒ الكل): العهد تُحسب من صرف
  /// مستودعات نطاقه وحدها.
  async load(options?: { readonly scope?: readonly string[] | null }): Promise<AssetRegister> {
    const scope = options?.scope ?? null;
    const items = await this.assetItems();
    if (items.length === 0) return new AssetRegister([], []);
    const ids = new Set(items.map((i) => i.id));
    const rows = new Map<string, AssetItemRow>();
    for (const i of items) {
      rows.set(i.id, new AssetItemRow(i));
    }
    const inScope = (wh: string): boolean => scope === null || scope.includes(wh);

    const byWh = await new MovementsRepo(this.db).balancesByWarehouse({ scope });
    for (const [wh, balances] of Object.entries(byWh)) {
      for (const [itemId, qty] of Object.entries(balances)) {
        const r = rows.get(itemId);
        if (r !== undefined && Math.abs(qty) > 1e-9) {
          r.byWarehouse[wh] = qty;
        }
      }
    }

    for (const r of await this.db
      .select(this.db.receipts)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (AssetRegisterRepo._active(r.status) && inScope(r.warehouse)) {
        AssetRegisterRepo._first(rows.get(r.itemId), r.date);
      }
    }
    for (const o of await this.db
      .select(this.db.openingBalances)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (inScope(o.warehouse)) {
        AssetRegisterRepo._first(rows.get(o.itemId), o.date);
      }
    }

    const destroyedIds = new Set(
      (
        await this.db
          .select(this.db.destructions)
          .where((t) => t.status.equals(DestructionStatus.completed))
          .get()
      ).map((d) => d.id),
    );
    for (const a of await this.db
      .select(this.db.adjustments)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (
        a.status === DestructionStatus.completed &&
        destroyedIds.has(a.sessionId) &&
        inScope(a.warehouse)
      ) {
        rows.get(a.itemId)!.destroyed += -a.baseQty;
      }
    }

    const holdings = assetHoldings(await this._custodyMoves(ids, inScope));
    for (const h of holdings) {
      const row = rows.get(h.itemId);
      if (row !== undefined) row.inCustody += h.qty;
    }
    return new AssetRegister([...rows.values()], holdings);
  }

  private static _first(r: AssetItemRow | undefined, date: string): void {
    if (r === undefined || date.length === 0) return;
    if (r.firstDate.length === 0 || compareCodeUnits(date, r.firstDate) < 0) {
      r.firstDate = date;
    }
  }

  /// حركات العهدة: الصرف المعتمد للجهات، والمرتجع منها.
  private async _custodyMoves(
    ids: Set<string>,
    inScope: (wh: string) => boolean,
  ): Promise<AssetCustodyMove[]> {
    const facilities = new Map<string, Facility>();
    for (const f of await this.db.select(this.db.facilities).get()) {
      facilities.set(f.id, f);
    }
    const units = new Map<string, { readonly id: string; readonly name: string }>();
    for (const u of await this.db.select(this.db.beneficiaryUnits).get()) {
      units.set(u.id, u);
    }

    const out: AssetCustodyMove[] = [];
    for (const i of await this.db
      .select(this.db.issues)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (i.status !== 'COMPLETED' || !inScope(i.warehouse)) continue;
      let kind: string;
      let id: string;
      let name: string;
      switch (i.targetType) {
        case 1: {
          kind = AssetHolderKind.facility;
          id = i.facilityId;
          const fac = facilities.get(i.facilityId);
          name = fac === undefined ? i.recipientDisplay : AssetRegisterRepo.facilityLabel(fac);
          break;
        }
        case 0:
          kind = AssetHolderKind.unit;
          id = i.unitId;
          name = units.get(i.unitId)?.name ?? i.recipientDisplay;
          break;
        case 3:
          kind = AssetHolderKind.unit;
          id = i.beneficiaryUnitId;
          name = i.beneficiaryUnitName;
          break;
        default:
          kind = AssetHolderKind.other;
          id = '';
          name = i.recipientDisplay;
          break;
      }
      out.push(
        new AssetCustodyMove({
          itemId: i.itemId,
          holderKind: kind,
          holderId: id,
          holderName: name,
          baseQty: i.baseQty,
          receiver: i.receiverName,
          date: i.date,
          ref: i.refNo,
        }),
      );
    }

    for (const r of await this.db
      .select(this.db.returns)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (r.type !== 'FROM_UNIT' || !AssetRegisterRepo._active(r.status) || !inScope(r.warehouse)) {
        continue;
      }
      const unit = units.get(r.beneficiaryUnitId);
      out.push(
        new AssetCustodyMove({
          itemId: r.itemId,
          holderKind: unit !== undefined ? AssetHolderKind.unit : AssetHolderKind.other,
          holderId: unit !== undefined ? r.beneficiaryUnitId : '',
          holderName:
            unit?.name ??
            (r.beneficiaryUnitName.length > 0 ? r.beneficiaryUnitName : r.party),
          baseQty: -r.baseQty,
          date: r.date,
          ref: r.refNo,
        }),
      );
    }
    return out;
  }

  /// «مطبخ الأولى (مطبخ)» / «فرن …(فرن)».
  static facilityLabel(f: Facility): string {
    return `${f.name} (${f.fType.toUpperCase() === 'KITCHEN' ? 'مطبخ' : 'فرن'})`;
  }

  /// كل حركات الأصول (أو أصلٍ واحد [itemId]) بكل حالاتها، الأحدث أولًا.
  async moves(options?: {
    readonly itemId?: string;
    readonly scope?: readonly string[] | null;
  }): Promise<AssetMove[]> {
    const itemId = options?.itemId ?? '';
    const scope = options?.scope ?? null;
    const items = await this.assetItems();
    const ids = itemId.length > 0 ? new Set([itemId]) : new Set(items.map((i) => i.id));
    if (ids.size === 0) return [];
    const inScope = (wh: string): boolean => scope === null || scope.includes(wh);
    const destructions = new Map<string, { readonly id: string; readonly reason: string }>();
    for (const d of await this.db.select(this.db.destructions).get()) {
      destructions.set(d.id, d);
    }

    const out: AssetMove[] = [];
    for (const r of await this.db
      .select(this.db.receipts)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(r.warehouse)) continue;
      out.push(
        new AssetMove({
          date: r.date,
          kind: 'توريد',
          ref: r.refNo,
          warehouse: r.warehouse,
          party: r.supplier,
          itemId: r.itemId,
          itemName: r.itemName,
          unitName: r.unitName,
          qty: r.qty,
          status: r.status,
        }),
      );
    }
    for (const i of await this.db
      .select(this.db.issues)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(i.warehouse)) continue;
      const who = [
        i.recipientDisplay,
        ...(i.receiverName.length > 0 ? [`المستلم: ${i.receiverName}`] : []),
      ].join(' — ');
      out.push(
        new AssetMove({
          date: i.date,
          kind: 'صرف',
          ref: i.refNo,
          warehouse: i.warehouse,
          party: who,
          itemId: i.itemId,
          itemName: i.itemName,
          unitName: i.unitName,
          qty: -i.qty,
          status: i.status,
        }),
      );
    }
    for (const t of await this.db
      .select(this.db.transfers)
      .where((col) => col.itemId.isIn(ids))
      .get()) {
      if (!inScope(t.warehouse) && !inScope(t.destWarehouse)) continue;
      out.push(
        new AssetMove({
          date: t.date,
          kind: 'تحويل',
          ref: t.refNo,
          warehouse: t.warehouse,
          party: `إلى ${t.destWarehouse}`,
          itemId: t.itemId,
          itemName: t.itemName,
          unitName: t.unitName,
          qty: -t.qty,
          status: t.status,
        }),
      );
    }
    for (const r of await this.db
      .select(this.db.returns)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(r.warehouse)) continue;
      const fromUnit = r.type === 'FROM_UNIT';
      out.push(
        new AssetMove({
          date: r.date,
          kind: fromUnit ? 'مرتجع من جهة' : 'مرتجع لمورد',
          ref: r.refNo,
          warehouse: r.warehouse,
          party: r.party,
          itemId: r.itemId,
          itemName: r.itemName,
          unitName: r.unitName,
          qty: fromUnit ? r.qty : -r.qty,
          status: r.status,
        }),
      );
    }
    for (const o of await this.db
      .select(this.db.openingBalances)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(o.warehouse)) continue;
      out.push(
        new AssetMove({
          date: o.date,
          kind: 'رصيد افتتاحي',
          ref: '',
          warehouse: o.warehouse,
          party: '',
          itemId: o.itemId,
          itemName: o.itemName,
          unitName: '',
          qty: o.qty,
          status: 'COMPLETED',
        }),
      );
    }
    for (const a of await this.db
      .select(this.db.adjustments)
      .where((t) => t.itemId.isIn(ids))
      .get()) {
      if (!inScope(a.warehouse)) continue;
      const d = destructions.get(a.sessionId);
      out.push(
        new AssetMove({
          date: a.date,
          kind: d !== undefined ? 'إتلاف' : 'تسوية جرد',
          ref: a.refNo,
          warehouse: a.warehouse,
          party: d?.reason ?? a.reason,
          itemId: a.itemId,
          itemName: a.itemName,
          unitName: a.unitName,
          qty: a.qty,
          status: a.status,
        }),
      );
    }
    out.sort((a, b) => compareCodeUnits(b.date, a.date));
    return out;
  }

  // ───────── أنواع الأصول المضافة (إعدادٌ مزامَن: معيار الجهة كلها)

  async customTypes(): Promise<string[]> {
    const raw = (await new SettingsRepo(this.db).read(AssetRegisterRepo.typesKey))['custom'];
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    for (const e of raw) {
      const s = `${e}`.trim();
      if (s.length > 0) out.push(s);
    }
    return out;
  }

  /// كل الأنواع: المضمَّنة ثم المضافة.
  async allTypes(): Promise<string[]> {
    const custom = await this.customTypes();
    return [...AssetType.all, ...custom.filter((t) => !AssetType.all.includes(t))];
  }

  async addType(name: string): Promise<void> {
    const n = name.trim();
    if (
      n.length === 0 ||
      AssetType.all.includes(n) ||
      Object.values(AssetType.labels).includes(n)
    ) {
      return;
    }
    await new SettingsRepo(this.db).update<void>(AssetRegisterRepo.typesKey, (m) => {
      const existing = Array.isArray(m['custom']) ? m['custom'] : [];
      const list = existing.map((e) => `${e}`);
      if (!list.includes(n)) list.push(n);
      m['custom'] = list;
    });
  }

  /// حذف نوعٍ مضاف من القائمة — الأصناف التي تحمله تبقى عليه وتعرضه كما كُتب.
  async removeType(name: string): Promise<void> {
    await new SettingsRepo(this.db).update<void>(AssetRegisterRepo.typesKey, (m) => {
      const existing = Array.isArray(m['custom']) ? m['custom'] : [];
      m['custom'] = existing.map((e) => `${e}`).filter((e) => e !== name);
    });
  }

  /// أصنافٌ مخزنية بعد: تعيين صنفٍ أصلًا ثابتًا (أو العكس) من السجل نفسه.
  async markAsset(
    itemId: string,
    options: {
      readonly isAsset: boolean;
      readonly assetType?: string;
      readonly lifespanMonths?: number | null;
      readonly unitValue?: number | null;
    },
  ): Promise<void> {
    const { isAsset, assetType = '', lifespanMonths = null, unitValue = null } = options;
    await this.db
      .update(this.db.items)
      .where((t) => t.id.equals(itemId))
      .write(
        ItemsCompanion({
          isAsset: Value.of(isAsset),
          assetType: Value.of(
            isAsset ? (assetType.length === 0 ? AssetType.equipment : assetType) : '',
          ),
          lifespanMonths:
            lifespanMonths === null ? Value.absent() : Value.of(lifespanMonths),
          unitValue: unitValue === null ? Value.absent() : Value.of(unitValue),
        }),
      );
  }
}
