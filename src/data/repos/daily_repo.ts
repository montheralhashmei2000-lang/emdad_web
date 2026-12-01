import { Ids } from '../../core/ids';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import {
  MealHeadcount,
  StrengthCalculator,
  StrengthRecord,
  UnitNode,
} from '../../domain/strength';
import type {
  AppDatabase,
  BeneficiaryUnit,
  Entitlement,
  KitchenLog,
  Strength,
} from '../db/app_database';
import {
  EntitlementsCompanion,
  KitchenLogsCompanion,
  MealHeadcountsCompanion,
  StrengthsCompanion,
} from '../db/app_database';
import { Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { facilityIdsOf } from './catalog_repo';
import { SettingsRepo } from './settings_repo';
import { ArgumentError } from './users_repo';

/// مرادف متوافق مع مستهلكي المراحل السابقة.
export type DailyEntitlement = Entitlement;

/// العمليات اليومية: تسجيل القوة (التفريدة)، سجل التشغيل والطهي، ونسب الاستحقاق.
///
/// القاعدة المحورية المنقولة من النسخة الحالية: **القوة تُقرأ ليوم التاريخ المحدد
/// فقط**، ولا تُجمع سجلات أيام أخرى، ولا يُجمع المعسكر مع وحداته.
/// سطر واحد في تفريدة اليوم (وحدة فرعية أو إجمالي المعسكر).
export class StrengthEntry {
  readonly unitId: string;
  readonly unitName: string;
  readonly campName: string;

  /// «القوة الفعلية».
  readonly soldierCount: number;

  /// «الزيادة» المحسوبة من النسبة.
  readonly officerCount: number;
  readonly pct: number;

  /// camp = إجمالي المعسكر، detail = تفصيل الوحدات.
  readonly mode: string;

  constructor({
    unitId,
    unitName = '',
    campName = '',
    soldierCount,
    officerCount = 0,
    pct = 0,
    mode = 'detail',
  }: {
    readonly unitId: string;
    readonly unitName?: string;
    readonly campName?: string;
    readonly soldierCount: number;
    readonly officerCount?: number;
    readonly pct?: number;
    readonly mode?: string;
  }) {
    this.unitId = unitId;
    this.unitName = unitName;
    this.campName = campName;
    this.soldierCount = soldierCount;
    this.officerCount = officerCount;
    this.pct = pct;
    this.mode = mode;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class DailyRepo {
  constructor(readonly db: AppDatabase) {}

  // ---------------------------------------------------------------- القوة

  async strengths({
    date,
    campId,
  }: {
    readonly date?: string | null;
    readonly campId?: string | null;
  } = {}): Promise<Strength[]> {
    const q = this.db.select(this.db.strengths);
    if (date != null && date.length > 0) {
      q.where((t) => t.strengthDate.equals(date));
    }
    if (campId != null && campId.length > 0) {
      q.where((t) => t.campId.equals(campId));
    }
    return q.get();
  }

  /// يبني حاسبة القوة من كامل السجلات وشجرة الوحدات.
  async calculator(): Promise<StrengthCalculator> {
    const rows = await this.db.select(this.db.strengths).get();
    const units = await this.db.select(this.db.beneficiaryUnits).get();
    return DailyRepo.calculatorFrom(rows, units);
  }

  static calculatorFrom(
    rows: readonly Strength[],
    units: readonly BeneficiaryUnit[],
  ): StrengthCalculator {
    return new StrengthCalculator({
      records: rows.map(
        (s) =>
          new StrengthRecord({
            unitId: s.unitId,
            campId: s.campId,
            date: s.strengthDate,
            total: s.total,
            mode: s.mode,
          }),
      ),
      units: units.map(
        (u) =>
          new UnitNode({
            id: u.id,
            parentId: u.parentId,
            isCamp: u.isCamp,
            facilityIds: facilityIdsOf(u),
            name: u.name,
          }),
      ),
    });
  }

  /// يحفظ سجل قوة ليوم محدد. السجل الواحد يُعرَّف بـ (الوحدة + التاريخ)،
  /// فإعادة الإدخال لنفس اليوم تستبدل القيمة ولا تضيف سجلًا ثانيًا.
  async saveStrength({
    unitId,
    unitName,
    campId,
    campName,
    date,
    soldierCount,
    officerCount = 0,
    pct = 0,
    mode = 'detail',
    createdBy = '',
  }: {
    readonly unitId: string;
    readonly unitName: string;
    readonly campId: string;
    readonly campName: string;
    readonly date: string;
    readonly soldierCount: number;
    readonly officerCount?: number;
    readonly pct?: number;
    readonly mode?: string;
    readonly createdBy?: string;
  }): Promise<void> {
    const total = soldierCount + officerCount;
    const existing = await this.db
      .select(this.db.strengths)
      .where((t) => t.unitId.equals(unitId).and(t.strengthDate.equals(date)))
      .limit(1)
      .get();
    const id = existing.length > 0 ? existing[0].id : Ids.next('st');
    await this.db.into(this.db.strengths).insertOnConflictUpdate(
      StrengthsCompanion.insert({
        id,
        unitId,
        unitName: Value.of(unitName),
        campId: Value.of(campId),
        campName: Value.of(campName),
        strengthDate: date,
        soldierCount: Value.of(soldierCount),
        officerCount: Value.of(officerCount),
        total: Value.of(total),
        pct: Value.of(pct),
        mode: Value.of(mode),
        createdBy: Value.of(createdBy),
      }),
    );
  }

  /// حفظ تفريدة معسكر ليوم كامل (`tfSave()`): تُحذف سجلات اليوم كلها للمعسكر
  /// ثم تُكتب السجلات الجديدة، فلا تبقى وحدة محذوفة من التفريدة السابقة.
  async saveCampStrength({
    campId,
    date,
    rows,
    createdBy = '',
  }: {
    readonly campId: string;
    readonly date: string;
    readonly rows: readonly StrengthEntry[];
    readonly createdBy?: string;
  }): Promise<void> {
    await this.db.transaction(async () => {
      await this.deleteCampStrength({ campId, date });
      for (const r of rows) {
        await this.db.into(this.db.strengths).insert(
          StrengthsCompanion.insert({
            id: Ids.next('st'),
            unitId: r.unitId,
            unitName: Value.of(r.unitName),
            campId: Value.of(campId),
            campName: Value.of(r.campName),
            strengthDate: date,
            soldierCount: Value.of(r.soldierCount),
            officerCount: Value.of(r.officerCount),
            total: Value.of(r.soldierCount + r.officerCount),
            pct: Value.of(r.pct),
            mode: Value.of(r.mode),
            createdBy: Value.of(createdBy),
          }),
        );
      }
    });
  }

  deleteCampStrength({
    campId,
    date,
  }: {
    readonly campId: string;
    readonly date: string;
  }): Promise<number> {
    return this.db
      .delete(this.db.strengths)
      .where((t) => t.campId.equals(campId).and(t.strengthDate.equals(date)))
      .go();
  }

  deleteStrength(id: string): Promise<number> {
    return this.db
      .delete(this.db.strengths)
      .where((t) => t.id.equals(id))
      .go();
  }

  // ------------------------------------------------- سجل التشغيل والطهي

  async kitchenLogs({
    date,
    facilityId,
  }: {
    readonly date?: string | null;
    readonly facilityId?: string | null;
  } = {}): Promise<KitchenLog[]> {
    const q = this.db.select(this.db.kitchenLogs);
    if (date != null && date.length > 0) q.where((t) => t.date.equals(date));
    if (facilityId != null && facilityId.length > 0) {
      q.where((t) => t.facilityId.equals(facilityId));
    }
    return q.get();
  }

  /// سجلات الطهي على مدى (شاملًا طرفيه)، ولمرفقٍ إن حُدِّد — لمؤشر الانحراف.
  kitchenLogsBetween(
    from: string,
    to: string,
    { facilityId = '' }: { readonly facilityId?: string } = {},
  ): Promise<KitchenLog[]> {
    const q = this.db
      .select(this.db.kitchenLogs)
      .where((t) =>
        t.date.isBiggerOrEqualValue(from).and(t.date.isSmallerOrEqualValue(to)),
      );
    if (facilityId.length > 0) q.where((t) => t.facilityId.equals(facilityId));
    return q.get();
  }

  async saveKitchenLog({
    id,
    facilityId,
    facilityName,
    date,
    mealType,
    strength,
    itemId,
    itemName,
    unitName,
    qty,
    baseQty,
    expectedBase = 0,
    notes = '',
  }: {
    readonly id?: string | null;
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
    readonly expectedBase?: number;
    readonly notes?: string;
  }): Promise<void> {
    await this.db.into(this.db.kitchenLogs).insertOnConflictUpdate(
      KitchenLogsCompanion.insert({
        id: id ?? Ids.next('kl'),
        facilityId,
        facilityName: Value.of(facilityName),
        date,
        mealType: Value.of(mealType),
        strength: Value.of(strength),
        itemId: Value.of(itemId),
        itemName: Value.of(itemName),
        unitName: Value.of(unitName),
        qty: Value.of(qty),
        baseQty: Value.of(baseQty),
        expectedBase: Value.of(expectedBase),
        varianceBase: Value.of(baseQty - expectedBase),
        notes: Value.of(notes),
      }),
    );
  }

  deleteKitchenLog(id: string): Promise<number> {
    return this.db
      .delete(this.db.kitchenLogs)
      .where((t) => t.id.equals(id))
      .go();
  }

  // --------------------------------------------------- نسب الاستحقاق

  /// ينفّذ [body] في معاملةٍ واحدة (حفظ عدة أسطر سجلٍّ معًا أو لا شيء).
  atomic<T>(body: () => Promise<T>): Promise<T> {
    return this.db.transaction(body);
  }

  entitlements(): Promise<Entitlement[]> {
    return this.db.select(this.db.entitlements).get();
  }

  /// الإعداد المزامَن لمجموعات الاستحقاق (صنف التفريدة ⇦ أصناف المخزن).
  static readonly groupsKey = 'entitlementGroups';

  async entitlementGroups(): Promise<EntitlementGroups> {
    return EntitlementGroups.fromList(
      await new SettingsRepo(this.db).read(DailyRepo.groupsKey),
    );
  }

  /// يحفظ المجموعات بعد التحقق ويُدقَّق — سببُ الرفض نصًّا، أو `null`.
  async saveEntitlementGroups(
    groups: EntitlementGroups,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<string | null> {
    const err = groups.validate();
    if (err !== null) return `✖ ${err}`;
    await new SettingsRepo(this.db).write(DailyRepo.groupsKey, {
      groups: groups.toList(),
    });
    await new AuditRepo(this.db).log({
      action: 'entitlement.groups',
      entityType: 'مجموعات الاستحقاق',
      summary:
        `مجموعات الاستحقاق: ${groups.groups.length} — ` +
        groups.groups.map((g) => `${g.name} (${g.members.length})`).join('، '),
      details: { groups: groups.toList() },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return null;
  }

  /// [isCritical] وبيانات البديل `null` ⇒ تبقى كما هي (الإدراج الأول يأخذ
  /// الافتراضي: حرج بلا بديل) — قالب Excel وغيره لا يعرفونها فلا يمحونها.
  saveEntitlement({
    itemId,
    itemName,
    qtyPerPerson,
    measureUnitName,
    measureFactor,
    notes = '',
    isCritical = null,
    substituteItemId = null,
    substituteItemName = null,
    substituteRatio = null,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly qtyPerPerson: number;
    readonly measureUnitName: string;
    readonly measureFactor: number;
    readonly notes?: string;
    readonly isCritical?: boolean | null;
    readonly substituteItemId?: string | null;
    readonly substituteItemName?: string | null;
    readonly substituteRatio?: number | null;
  }): Promise<void> {
    // كميةٌ سالبة أو غير عددية تُفسد كل استحقاقٍ يُبنى عليها، ومعاملٌ صفريٌّ يقسم بصفر.
    const qty =
      Number.isNaN(qtyPerPerson) || !Number.isFinite(qtyPerPerson) || qtyPerPerson < 0
        ? 0.0
        : qtyPerPerson;
    const factor =
      Number.isNaN(measureFactor) || !Number.isFinite(measureFactor) || measureFactor <= 0
        ? 1.0
        : measureFactor;
    // البديل لا يكون الصنف نفسه، ولا معاملًا سالبًا.
    const subId = substituteItemId === itemId ? '' : substituteItemId;
    const ratio =
      subId == null
        ? substituteRatio
        : subId.length === 0
          ? 0.0
          : clamp(substituteRatio ?? 0, 0.0, 1000.0);

    return this.db.into(this.db.entitlements).insertOnConflictUpdate(
      EntitlementsCompanion.insert({
        itemId,
        itemName: Value.of(itemName),
        qtyPerPerson: Value.of(qty),
        measureUnitName: Value.of(measureUnitName),
        measureFactor: Value.of(factor),
        notes: Value.of(notes),
        updatedAt: Value.of(new Date()),
        isCritical: isCritical != null ? Value.of(isCritical) : Value.absent(),
        substituteItemId: subId != null ? Value.of(subId) : Value.absent(),
        substituteItemName:
          subId == null
            ? Value.absent()
            : Value.of(subId.length === 0 ? '' : (substituteItemName ?? '')),
        substituteRatio: ratio != null ? Value.of(ratio) : Value.absent(),
      }),
    );
  }

  // ------------------------------------------------- قوة الوجبات (v28)

  /// الأعداد المدخَلة لوجبات مرفقٍ في يوم (الوجبة ⇦ العدد).
  async mealHeadcounts(
    facilityId: string,
    date: string,
  ): Promise<Record<string, number>> {
    const rows = await this.db
      .select(this.db.mealHeadcounts)
      .where((t) => t.facilityId.equals(facilityId).and(t.date.equals(date)))
      .get();
    const out: Record<string, number> = {};
    for (const r of rows) {
      out[r.mealType] = r.headcount;
    }
    return out;
  }

  /// قوة وجبات مرفقٍ في يوم: المدخَل لكل وجبة، وإلا قوة اليوم من التفريدة.
  async mealStrength(
    facilityId: string,
    date: string,
    { calc }: { readonly calc?: StrengthCalculator } = {},
  ): Promise<MealHeadcount> {
    const c = calc ?? (await this.calculator());
    return c.facilityMealsOn(
      facilityId,
      date,
      await this.mealHeadcounts(facilityId, date),
    );
  }

  /// يحفظ أعداد الوجبات: `null` لوجبة ⇒ يُحذف عددها فتعود إلى قوة اليوم.
  ///
  /// المعرّف حتميٌّ من (المرفق، اليوم، الوجبة): جهازان يُدخلانه يصلان إلى الصف نفسه.
  async saveMealHeadcounts({
    facilityId,
    facilityName,
    date,
    byMeal,
    createdBy = '',
  }: {
    readonly facilityId: string;
    readonly facilityName: string;
    readonly date: string;
    readonly byMeal: Readonly<Record<string, number | null | undefined>>;
    readonly createdBy?: string;
  }): Promise<void> {
    for (const v of Object.values(byMeal)) {
      const err = MealHeadcount.validate(v ?? null);
      if (err !== null) throw new ArgumentError(err);
    }
    await this.db.transaction(async () => {
      for (const [mealType, val] of Object.entries(byMeal)) {
        const id = Ids.natural('mhc', [facilityId, date, mealType]);
        if (val == null) {
          await this.db
            .delete(this.db.mealHeadcounts)
            .where((t) => t.id.equals(id))
            .go();
          continue;
        }
        await this.db.into(this.db.mealHeadcounts).insertOnConflictUpdate(
          MealHeadcountsCompanion.insert({
            id,
            facilityId,
            facilityName: Value.of(facilityName),
            date,
            mealType,
            headcount: Value.of(val),
            createdBy: Value.of(createdBy),
            updatedAt: Value.of(new Date()),
          }),
        );
      }
    });
  }

  deleteEntitlement(itemId: string): Promise<number> {
    return this.db
      .delete(this.db.entitlements)
      .where((t) => t.itemId.equals(itemId))
      .go();
  }
}
