import {
  boolColumn,
  Constant,
  currentDateAndTime,
  dateTimeColumn,
  DriftTable,
  realColumn,
  textColumn,
  type CompanionInput,
  type GeneratedColumn,
} from '../sqlite_driver';

/// حصر القوة اليومي (التفريدة)
export interface Strength extends Record<string, unknown> {
  readonly id: string;
  readonly unitId: string;
  readonly unitName: string;
  readonly campId: string;
  readonly campName: string;
  readonly strengthDate: string;
  readonly soldierCount: number;
  readonly officerCount: number;
  readonly total: number;
  readonly pct: number;
  readonly mode: string;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export class StrengthsTable extends DriftTable<Strength> {
  readonly actualTableName = 'strengths';

  readonly id = textColumn('id');
  readonly unitId = textColumn('unitId');
  readonly unitName = textColumn('unitName').withDefault(Constant(''));
  readonly campId = textColumn('campId').withDefault(Constant(''));
  readonly campName = textColumn('campName').withDefault(Constant(''));
  readonly strengthDate = textColumn('strengthDate'); // yyyy-MM-dd
  readonly soldierCount = realColumn('soldierCount').withDefault(Constant(0));
  readonly officerCount = realColumn('officerCount').withDefault(Constant(0));
  readonly total = realColumn('total').withDefault(Constant(0));
  readonly pct = realColumn('pct').withDefault(Constant(0));
  readonly mode = textColumn('mode').withDefault(Constant('detail')); // camp | detail
  readonly createdBy = textColumn('createdBy').withDefault(Constant(''));
  readonly createdAt = dateTimeColumn('createdAt').withDefault(currentDateAndTime);

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface StrengthsCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  unitId?: CompanionInput<string>;
  unitName?: CompanionInput<string>;
  campId?: CompanionInput<string>;
  campName?: CompanionInput<string>;
  strengthDate?: CompanionInput<string>;
  soldierCount?: CompanionInput<number>;
  officerCount?: CompanionInput<number>;
  total?: CompanionInput<number>;
  pct?: CompanionInput<number>;
  mode?: CompanionInput<string>;
  createdBy?: CompanionInput<string>;
  createdAt?: CompanionInput<Date>;
}

export interface StrengthsCompanionInsert extends StrengthsCompanionFields {
  id: CompanionInput<string>;
  unitId: CompanionInput<string>;
  strengthDate: CompanionInput<string>;
}

export function StrengthsCompanion(
  data: StrengthsCompanionFields = {},
): StrengthsCompanionFields {
  return data;
}

StrengthsCompanion.insert = function insert(
  data: StrengthsCompanionInsert,
): StrengthsCompanionInsert {
  return data;
};

export interface KitchenLog extends Record<string, unknown> {
  readonly id: string;
  readonly facilityId: string;
  readonly facilityName: string;
  readonly date: string;
  readonly mealType: string;
  readonly strength: number;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly qty: number;
  readonly baseQty: number;
  readonly expectedBase: number;
  readonly varianceBase: number;
  readonly notes: string;
  readonly createdAt: Date;
}

export class KitchenLogsTable extends DriftTable<KitchenLog> {
  readonly actualTableName = 'kitchen_logs';

  readonly id = textColumn('id');
  readonly facilityId = textColumn('facilityId');
  readonly facilityName = textColumn('facilityName').withDefault(Constant(''));
  readonly date = textColumn('date');
  readonly mealType = textColumn('mealType').withDefault(Constant('LUNCH'));
  readonly strength = realColumn('strength').withDefault(Constant(0));
  readonly itemId = textColumn('itemId').withDefault(Constant(''));
  readonly itemName = textColumn('itemName').withDefault(Constant(''));
  readonly unitName = textColumn('unitName').withDefault(Constant(''));
  readonly qty = realColumn('qty').withDefault(Constant(0));
  readonly baseQty = realColumn('baseQty').withDefault(Constant(0));
  readonly expectedBase = realColumn('expectedBase').withDefault(Constant(0));
  readonly varianceBase = realColumn('varianceBase').withDefault(Constant(0));
  readonly notes = textColumn('notes').withDefault(Constant(''));
  readonly createdAt = dateTimeColumn('createdAt').withDefault(currentDateAndTime);

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface KitchenLogsCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  facilityId?: CompanionInput<string>;
  facilityName?: CompanionInput<string>;
  date?: CompanionInput<string>;
  mealType?: CompanionInput<string>;
  strength?: CompanionInput<number>;
  itemId?: CompanionInput<string>;
  itemName?: CompanionInput<string>;
  unitName?: CompanionInput<string>;
  qty?: CompanionInput<number>;
  baseQty?: CompanionInput<number>;
  expectedBase?: CompanionInput<number>;
  varianceBase?: CompanionInput<number>;
  notes?: CompanionInput<string>;
  createdAt?: CompanionInput<Date>;
}

export interface KitchenLogsCompanionInsert extends KitchenLogsCompanionFields {
  id: CompanionInput<string>;
  facilityId: CompanionInput<string>;
  date: CompanionInput<string>;
}

export function KitchenLogsCompanion(
  data: KitchenLogsCompanionFields = {},
): KitchenLogsCompanionFields {
  return data;
}

KitchenLogsCompanion.insert = function insert(
  data: KitchenLogsCompanionInsert,
): KitchenLogsCompanionInsert {
  return data;
};

/// نسب الاستحقاق: كمية شهرية للفرد بوحدة مختارة
export interface Entitlement extends Record<string, unknown> {
  readonly itemId: string;
  readonly itemName: string;
  readonly qtyPerPerson: number;
  readonly measureUnitName: string;
  readonly measureFactor: number;
  readonly notes: string;
  readonly updatedAt: Date | null;
  readonly isCritical: boolean;
  readonly substituteItemId: string;
  readonly substituteItemName: string;
  readonly substituteRatio: number;
}

export class EntitlementsTable extends DriftTable<Entitlement> {
  readonly actualTableName = 'entitlements';

  readonly itemId = textColumn('itemId');
  readonly itemName = textColumn('itemName').withDefault(Constant(''));
  readonly qtyPerPerson = realColumn('qtyPerPerson').withDefault(Constant(0)); // للشهر
  readonly measureUnitName = textColumn('measureUnitName').withDefault(Constant(''));
  readonly measureFactor = realColumn('measureFactor').withDefault(Constant(1));
  readonly notes = textColumn('notes').withDefault(Constant('')); // v3: ملاحظة أو شرط المقرر
  readonly updatedAt = dateTimeColumn('updatedAt').nullable();

  /// v28: أساسيٌّ حرج — نقصه بلا بديل يوقف صرف الوجبة.
  readonly isCritical = boolColumn('isCritical').withDefault(Constant(true));

  /// v28: البديل القياسي ومعامله
  readonly substituteItemId = textColumn('substituteItemId').withDefault(Constant(''));
  readonly substituteItemName = textColumn('substituteItemName').withDefault(Constant(''));
  readonly substituteRatio = realColumn('substituteRatio').withDefault(Constant(0));

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.itemId];
  }
}

export interface EntitlementsCompanionFields extends Record<string, unknown> {
  itemId?: CompanionInput<string>;
  itemName?: CompanionInput<string>;
  qtyPerPerson?: CompanionInput<number>;
  measureUnitName?: CompanionInput<string>;
  measureFactor?: CompanionInput<number>;
  notes?: CompanionInput<string>;
  updatedAt?: CompanionInput<Date | null>;
  isCritical?: CompanionInput<boolean>;
  substituteItemId?: CompanionInput<string>;
  substituteItemName?: CompanionInput<string>;
  substituteRatio?: CompanionInput<number>;
}

export interface EntitlementsCompanionInsert extends EntitlementsCompanionFields {
  itemId: CompanionInput<string>;
}

export function EntitlementsCompanion(
  data: EntitlementsCompanionFields = {},
): EntitlementsCompanionFields {
  return data;
}

EntitlementsCompanion.insert = function insert(
  data: EntitlementsCompanionInsert,
): EntitlementsCompanionInsert {
  return data;
};

/// v9: خطة الوجبات — ما يُطبخ في كل يوم ووجبة، وكم لكل فرد.
export interface MealPlan extends Record<string, unknown> {
  readonly id: string;
  readonly name: string;
  readonly planType: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly status: string;
  readonly facilityId: string;
  readonly facilityName: string;
  readonly warehouse: string;
  readonly notes: string;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date | null;
}

export class MealPlansTable extends DriftTable<MealPlan> {
  readonly actualTableName = 'meal_plans';

  readonly id = textColumn('id');
  readonly name = textColumn('name');
  /// WEEKLY | BIWEEKLY | MONTHLY | CUSTOM
  readonly planType = textColumn('planType').withDefault(Constant('WEEKLY'));
  readonly startDate = textColumn('startDate').withDefault(Constant(''));
  readonly endDate = textColumn('endDate').withDefault(Constant(''));
  /// DRAFT | ACTIVE | ARCHIVED
  readonly status = textColumn('status').withDefault(Constant('DRAFT'));
  readonly facilityId = textColumn('facilityId').withDefault(Constant(''));
  readonly facilityName = textColumn('facilityName').withDefault(Constant(''));
  readonly warehouse = textColumn('warehouse').withDefault(Constant(''));
  readonly notes = textColumn('notes').withDefault(Constant(''));
  readonly createdBy = textColumn('createdBy').withDefault(Constant(''));
  readonly createdAt = dateTimeColumn('createdAt').withDefault(currentDateAndTime);
  readonly updatedAt = dateTimeColumn('updatedAt').nullable();

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface MealPlansCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  name?: CompanionInput<string>;
  planType?: CompanionInput<string>;
  startDate?: CompanionInput<string>;
  endDate?: CompanionInput<string>;
  status?: CompanionInput<string>;
  facilityId?: CompanionInput<string>;
  facilityName?: CompanionInput<string>;
  warehouse?: CompanionInput<string>;
  notes?: CompanionInput<string>;
  createdBy?: CompanionInput<string>;
  createdAt?: CompanionInput<Date>;
  updatedAt?: CompanionInput<Date | null>;
}

export interface MealPlansCompanionInsert extends MealPlansCompanionFields {
  id: CompanionInput<string>;
  name: CompanionInput<string>;
}

export function MealPlansCompanion(data: MealPlansCompanionFields): MealPlansCompanionFields {
  return data;
}

MealPlansCompanion.insert = function insert(
  data: MealPlansCompanionInsert,
): MealPlansCompanionInsert {
  return data;
};

/// صنف واحد في وجبة واحدة من يوم واحد.
export interface MealPlanEntry extends Record<string, unknown> {
  readonly id: string;
  readonly planId: string;
  readonly entryDate: string;
  readonly mealType: string;
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly factor: number;
  readonly qtyPerPerson: number;
  readonly notes: string;
  readonly isCritical: boolean;
  readonly substituteItemId: string;
  readonly substituteItemName: string;
  readonly substituteUnitName: string;
  readonly substituteFactor: number;
  readonly substituteQtyPerPerson: number;
  readonly stdKey: string;
}

export class MealPlanEntriesTable extends DriftTable<MealPlanEntry> {
  readonly actualTableName = 'meal_plan_entries';

  readonly id = textColumn('id');
  readonly planId = textColumn('planId');
  readonly entryDate = textColumn('entryDate').withDefault(Constant(''));
  /// BREAKFAST | LUNCH | DINNER | SNACK
  readonly mealType = textColumn('mealType').withDefault(Constant('LUNCH'));
  readonly itemId = textColumn('itemId').withDefault(Constant(''));
  readonly itemCode = textColumn('itemCode').withDefault(Constant(''));
  readonly itemName = textColumn('itemName').withDefault(Constant(''));
  readonly unitName = textColumn('unitName').withDefault(Constant(''));
  readonly factor = realColumn('factor').withDefault(Constant(1));
  readonly qtyPerPerson = realColumn('qtyPerPerson').withDefault(Constant(0));
  readonly notes = textColumn('notes').withDefault(Constant(''));

  /// v28: درجة المكوّن في الوجبة (BOM) وبديله فيها بكميته للفرد بوحدته.
  readonly isCritical = boolColumn('isCritical').withDefault(Constant(true));
  readonly substituteItemId = textColumn('substituteItemId').withDefault(Constant(''));
  readonly substituteItemName = textColumn('substituteItemName').withDefault(Constant(''));
  readonly substituteUnitName = textColumn('substituteUnitName').withDefault(Constant(''));
  readonly substituteFactor = realColumn('substituteFactor').withDefault(Constant(1));
  readonly substituteQtyPerPerson = realColumn('substituteQtyPerPerson').withDefault(Constant(0));

  /// v28: المكوّن القياسي الذي وُلّد منه السطر (`StandardRations`)، فارغ لما أُدخل يدويًا.
  readonly stdKey = textColumn('stdKey').withDefault(Constant(''));

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface MealPlanEntriesCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  planId?: CompanionInput<string>;
  entryDate?: CompanionInput<string>;
  mealType?: CompanionInput<string>;
  itemId?: CompanionInput<string>;
  itemCode?: CompanionInput<string>;
  itemName?: CompanionInput<string>;
  unitName?: CompanionInput<string>;
  factor?: CompanionInput<number>;
  qtyPerPerson?: CompanionInput<number>;
  notes?: CompanionInput<string>;
  isCritical?: CompanionInput<boolean>;
  substituteItemId?: CompanionInput<string>;
  substituteItemName?: CompanionInput<string>;
  substituteUnitName?: CompanionInput<string>;
  substituteFactor?: CompanionInput<number>;
  substituteQtyPerPerson?: CompanionInput<number>;
  stdKey?: CompanionInput<string>;
}

export interface MealPlanEntriesCompanionInsert extends MealPlanEntriesCompanionFields {
  id: CompanionInput<string>;
  planId: CompanionInput<string>;
}

export function MealPlanEntriesCompanion(
  data: MealPlanEntriesCompanionFields = {},
): MealPlanEntriesCompanionFields {
  return data;
}

MealPlanEntriesCompanion.insert = function insert(
  data: MealPlanEntriesCompanionInsert,
): MealPlanEntriesCompanionInsert {
  return data;
};

/// v28: قوة الوجبة في مطبخ/فرن ليوم
export interface MealHeadcountRow extends Record<string, unknown> {
  readonly id: string;
  readonly facilityId: string;
  readonly facilityName: string;
  readonly date: string;
  readonly mealType: string;
  readonly headcount: number;
  readonly notes: string;
  readonly createdBy: string;
  readonly updatedAt: Date;
}

export class MealHeadcountsTable extends DriftTable<MealHeadcountRow> {
  readonly actualTableName = 'meal_headcounts';

  readonly id = textColumn('id');
  readonly facilityId = textColumn('facilityId');
  readonly facilityName = textColumn('facilityName').withDefault(Constant(''));
  readonly date = textColumn('date');
  /// BREAKFAST | LUNCH | DINNER
  readonly mealType = textColumn('mealType');
  readonly headcount = realColumn('headcount').withDefault(Constant(0));
  readonly notes = textColumn('notes').withDefault(Constant(''));
  readonly createdBy = textColumn('createdBy').withDefault(Constant(''));
  readonly updatedAt = dateTimeColumn('updatedAt').withDefault(currentDateAndTime);

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface MealHeadcountsCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  facilityId?: CompanionInput<string>;
  facilityName?: CompanionInput<string>;
  date?: CompanionInput<string>;
  mealType?: CompanionInput<string>;
  headcount?: CompanionInput<number>;
  notes?: CompanionInput<string>;
  createdBy?: CompanionInput<string>;
  updatedAt?: CompanionInput<Date>;
}

export interface MealHeadcountsCompanionInsert extends MealHeadcountsCompanionFields {
  id: CompanionInput<string>;
  facilityId: CompanionInput<string>;
  date: CompanionInput<string>;
  mealType: CompanionInput<string>;
}

export function MealHeadcountsCompanion(
  data: MealHeadcountsCompanionFields = {},
): MealHeadcountsCompanionFields {
  return data;
}

MealHeadcountsCompanion.insert = function insert(
  data: MealHeadcountsCompanionInsert,
): MealHeadcountsCompanionInsert {
  return data;
};

/// v28: سجل صرف الوجبات — رأسٌ لكل وجبةٍ صُرفت من الخطة إلى مطبخ.
export interface MealDispatch extends Record<string, unknown> {
  readonly id: string;
  readonly issueRef: string;
  readonly planId: string;
  readonly planName: string;
  readonly facilityId: string;
  readonly facilityName: string;
  readonly warehouse: string;
  readonly date: string;
  readonly mealType: string;
  readonly headcount: number;
  readonly wastePct: number;
  readonly wholePacks: boolean;
  readonly decision: string;
  readonly reason: string;
  readonly warnings: string;
  readonly overrideBy: string;
  readonly overrideToken: string;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export class MealDispatchesTable extends DriftTable<MealDispatch> {
  readonly actualTableName = 'meal_dispatches';

  readonly id = textColumn('id');
  readonly issueRef = textColumn('issueRef').withDefault(Constant(''));
  readonly planId = textColumn('planId').withDefault(Constant(''));
  readonly planName = textColumn('planName').withDefault(Constant(''));
  readonly facilityId = textColumn('facilityId').withDefault(Constant(''));
  readonly facilityName = textColumn('facilityName').withDefault(Constant(''));
  readonly warehouse = textColumn('warehouse').withDefault(Constant(''));
  readonly date = textColumn('date').withDefault(Constant(''));
  readonly mealType = textColumn('mealType').withDefault(Constant('LUNCH'));
  readonly headcount = realColumn('headcount').withDefault(Constant(0));
  readonly wastePct = realColumn('wastePct').withDefault(Constant(0));
  readonly wholePacks = boolColumn('wholePacks').withDefault(Constant(false));
  /// `pass` | `soft` | `hard` — درجة قرار المحرّك (`RuleDecision`).
  readonly decision = textColumn('decision').withDefault(Constant('pass'));
  readonly reason = textColumn('reason').withDefault(Constant(''));
  /// تحذيرات المحرّك كما عُرضت (JSON قائمة نصوص).
  readonly warnings = textColumn('warnings').withDefault(Constant('[]'));
  readonly overrideBy = textColumn('overrideBy').withDefault(Constant(''));
  readonly overrideToken = textColumn('overrideToken').withDefault(Constant(''));
  readonly createdBy = textColumn('createdBy').withDefault(Constant(''));
  readonly createdAt = dateTimeColumn('createdAt').withDefault(currentDateAndTime);

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface MealDispatchesCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  issueRef?: CompanionInput<string>;
  planId?: CompanionInput<string>;
  planName?: CompanionInput<string>;
  facilityId?: CompanionInput<string>;
  facilityName?: CompanionInput<string>;
  warehouse?: CompanionInput<string>;
  date?: CompanionInput<string>;
  mealType?: CompanionInput<string>;
  headcount?: CompanionInput<number>;
  wastePct?: CompanionInput<number>;
  wholePacks?: CompanionInput<boolean>;
  decision?: CompanionInput<string>;
  reason?: CompanionInput<string>;
  warnings?: CompanionInput<string>;
  overrideBy?: CompanionInput<string>;
  overrideToken?: CompanionInput<string>;
  createdBy?: CompanionInput<string>;
  createdAt?: CompanionInput<Date>;
}

export interface MealDispatchesCompanionInsert extends MealDispatchesCompanionFields {
  id: CompanionInput<string>;
}

export function MealDispatchesCompanion(
  data: MealDispatchesCompanionFields = {},
): MealDispatchesCompanionFields {
  return data;
}

MealDispatchesCompanion.insert = function insert(
  data: MealDispatchesCompanionInsert,
): MealDispatchesCompanionInsert {
  return data;
};

/// v28: سطر صرف وجبة — صنفٌ واحد بحاجته وما صُرف منه ومرحَّله. الكميات بوحدة الأساس.
export interface MealDispatchLine extends Record<string, unknown> {
  readonly id: string;
  readonly dispatchId: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly requiredBase: number;
  readonly issuedBase: number;
  readonly carryIn: number;
  readonly carryOut: number;
  readonly kind: string;
  readonly isCritical: boolean;
  readonly substituteForId: string;
  readonly substituteForName: string;
  readonly note: string;
}

export class MealDispatchLinesTable extends DriftTable<MealDispatchLine> {
  readonly actualTableName = 'meal_dispatch_lines';

  readonly id = textColumn('id');
  readonly dispatchId = textColumn('dispatchId');
  readonly itemId = textColumn('itemId').withDefault(Constant(''));
  readonly itemName = textColumn('itemName').withDefault(Constant(''));
  readonly unitName = textColumn('unitName').withDefault(Constant(''));
  readonly requiredBase = realColumn('requiredBase').withDefault(Constant(0));
  readonly issuedBase = realColumn('issuedBase').withDefault(Constant(0));
  readonly carryIn = realColumn('carryIn').withDefault(Constant(0));
  readonly carryOut = realColumn('carryOut').withDefault(Constant(0));
  /// `full` | `substitute` | `partial` | `carried` (`DeductionKind`).
  readonly kind = textColumn('kind').withDefault(Constant('full'));
  readonly isCritical = boolColumn('isCritical').withDefault(Constant(true));
  readonly substituteForId = textColumn('substituteForId').withDefault(Constant(''));
  readonly substituteForName = textColumn('substituteForName').withDefault(Constant(''));
  readonly note = textColumn('note').withDefault(Constant(''));

  override get primaryKey(): readonly GeneratedColumn<unknown>[] {
    return [this.id];
  }
}

export interface MealDispatchLinesCompanionFields extends Record<string, unknown> {
  id?: CompanionInput<string>;
  dispatchId?: CompanionInput<string>;
  itemId?: CompanionInput<string>;
  itemName?: CompanionInput<string>;
  unitName?: CompanionInput<string>;
  requiredBase?: CompanionInput<number>;
  issuedBase?: CompanionInput<number>;
  carryIn?: CompanionInput<number>;
  carryOut?: CompanionInput<number>;
  kind?: CompanionInput<string>;
  isCritical?: CompanionInput<boolean>;
  substituteForId?: CompanionInput<string>;
  substituteForName?: CompanionInput<string>;
  note?: CompanionInput<string>;
}

export interface MealDispatchLinesCompanionInsert extends MealDispatchLinesCompanionFields {
  id: CompanionInput<string>;
  dispatchId: CompanionInput<string>;
}

export function MealDispatchLinesCompanion(
  data: MealDispatchLinesCompanionFields = {},
): MealDispatchLinesCompanionFields {
  return data;
}

MealDispatchLinesCompanion.insert = function insert(
  data: MealDispatchLinesCompanionInsert,
): MealDispatchLinesCompanionInsert {
  return data;
};
