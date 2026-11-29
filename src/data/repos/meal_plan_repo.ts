import { Ids } from '../../core/ids';
import { EntitlementGroups } from '../../domain/entitlement_groups';
import {
  DishMealSet,
  DishMenu,
  DishPlanEngine,
  DishPlanResult,
  DishRate,
} from '../../domain/meal_dishes';
import {
  DateSpan,
  MealEntry,
  MealPlanCalc,
  MealPlanRules,
  MealPlanStatus,
  MealPlanType,
  MealRequirement,
  MealType,
  StandardMap,
  StandardMealPlan,
  StandardPlanBuilder,
  StdCatalogItem,
  StdIngredient,
  StdOverrides,
  StdPlanKind,
  StdTemplate,
} from '../../domain/meal_plan';
import { OfficialCapCheck } from '../../domain/official_rations';
import type {
  AppDatabase,
  Item,
  MealPlan,
  MealPlanEntry,
} from '../db/app_database';
import { MealPlanEntriesCompanion, MealPlansCompanion } from '../db/app_database';
import { OrderingTerm, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { SettingsRepo } from './settings_repo';

const _dartTryParseRe =
  /^([+-]?\d{4,6})-?(\d{2})-?(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;

function _tryParseDateTime(s: string): Date | null {
  const trimmed = s.trim();
  const m = _dartTryParseRe.exec(trimmed);
  if (m === null) return null;
  if (m[8]) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  const hh = m[4] ? Number.parseInt(m[4], 10) : 0;
  const mm = m[5] ? Number.parseInt(m[5], 10) : 0;
  const ss = m[6] ? Number.parseInt(m[6], 10) : 0;
  const date = new Date(y, mo - 1, d, hh, mm, ss);
  if (y >= 0 && y < 100) {
    date.setFullYear(y, mo - 1, d);
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

function _parseDateTime(s: string): Date {
  const d = _tryParseDateTime(s);
  if (d === null) throw new RangeError(`Invalid date format: ${s}`);
  return d;
}

function _addDays(d: Date, days: number): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  if (d.getFullYear() >= 0 && d.getFullYear() < 100) {
    out.setFullYear(d.getFullYear(), d.getMonth(), d.getDate() + days);
  }
  return out;
}

function _diffDays(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.trunc((utcA - utcB) / 86400000);
}

function _dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function _compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function _isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/// خطة مع مدخلاتها.
export class MealPlanFull {
  readonly plan: MealPlan;
  readonly entries: readonly MealPlanEntry[];

  constructor({
    plan,
    entries,
  }: {
    readonly plan: MealPlan;
    readonly entries: readonly MealPlanEntry[];
  }) {
    this.plan = plan;
    this.entries = entries;
  }

  get span(): DateSpan {
    return new DateSpan(this.plan.startDate, this.plan.endDate);
  }

  get domainEntries(): MealEntry[] {
    return this.entries.map(
      (e) =>
        new MealEntry({
          entryDate: e.entryDate,
          mealType: e.mealType,
          itemId: e.itemId,
          qtyPerPerson: e.qtyPerPerson,
          factor: e.factor,
          itemName: e.itemName,
          unitName: e.unitName,
          isCritical: e.isCritical,
          substituteItemId: e.substituteItemId,
          substituteItemName: e.substituteItemName,
          substituteUnitName: e.substituteUnitName,
          substituteFactor: e.substituteFactor,
          substituteQtyPerPerson: e.substituteQtyPerPerson,
        }),
    );
  }
}

export class MealPlanResult {
  readonly ok: boolean;
  readonly error: string;
  readonly planId: string;

  constructor({
    ok,
    error = '',
    planId = '',
  }: {
    readonly ok: boolean;
    readonly error?: string;
    readonly planId?: string;
  }) {
    this.ok = ok;
    this.error = error;
    this.planId = planId;
  }
}

export class GeneratedPlanResult {
  readonly result: MealPlanResult;
  readonly unlinked: readonly StdIngredient[];
  readonly lines: number;

  constructor(
    result: MealPlanResult,
    {
      unlinked = [],
      lines = 0,
    }: {
      readonly unlinked?: readonly StdIngredient[];
      readonly lines?: number;
    } = {},
  ) {
    this.result = result;
    this.unlinked = unlinked;
    this.lines = lines;
  }
}

export interface DishPlanRecord {
  readonly set: DishMealSet;
  readonly slots: Record<string, string[]>;
}

export interface DishPlanWriteOutcome {
  readonly result: MealPlanResult;
  readonly lines: number;
  readonly built: DishPlanResult | null;
}

/// خطط الوجبات: بناؤها وتنشيطها واستنساخها، وحساب احتياجها من القوة المسجّلة.
export class MealPlanRepo {
  constructor(readonly db: AppDatabase) {}

  // ───────────────────────── قراءة

  async plans({
    status = '',
    scope = null,
  }: {
    readonly status?: string;
    readonly scope?: readonly string[] | null;
  } = {}): Promise<MealPlan[]> {
    const q = this.db.select(this.db.mealPlans);
    if (status.length > 0) q.where((t) => t.status.equals(status));
    if (scope !== null) {
      q.where((t) => t.warehouse.isIn(scope).or(t.warehouse.equals('')));
    }
    q.orderBy([(t) => OrderingTerm.desc(t.startDate)]);
    return q.get();
  }

  async byId(id: string): Promise<MealPlanFull | null> {
    const rows = await this.db
      .select(this.db.mealPlans)
      .where((t) => t.id.equals(id))
      .get();
    if (rows.length === 0) return null;
    return new MealPlanFull({
      plan: rows[0],
      entries: await this.entries(id),
    });
  }

  async entries(planId: string): Promise<MealPlanEntry[]> {
    const rows = await this.db
      .select(this.db.mealPlanEntries)
      .where((t) => t.planId.equals(planId))
      .get();
    // الترتيب بالتاريخ ثم بترتيب الوجبة في اليوم لا بأبجدية رمزها: الفطور قبل
    // الغداء قبل العشاء، وترتيب الحروف يضع العشاء أولًا.
    rows.sort((a, b) => {
      const d = _compareCodeUnits(a.entryDate, b.entryDate);
      if (d !== 0) return d;
      return (
        MealType.all.indexOf(a.mealType) - MealType.all.indexOf(b.mealType)
      );
    });
    return rows;
  }

  /// الخطة النشطة التي تغطي [date] لهذا المرفق — مصدرُ احتياج اليوم.
  async activeOn(
    date: string,
    { facilityId = '' }: { readonly facilityId?: string } = {},
  ): Promise<MealPlanFull | null> {
    const rows = await this.db
      .select(this.db.mealPlans)
      .where((t) => t.status.equals(MealPlanStatus.active))
      .get();
    // خطةٌ لهذا المرفق بعينه تغلب الخطة العامة (لكل المرافق) المتداخلة معها —
    // وإلا اختارت الأولى في القاعدة أيُّهما اتفق.
    let general: MealPlan | null = null;
    for (const p of rows) {
      if (
        facilityId.length > 0 &&
        p.facilityId.length > 0 &&
        p.facilityId !== facilityId
      ) {
        continue;
      }
      if (!new DateSpan(p.startDate, p.endDate).contains(date)) continue;
      if (facilityId.length > 0 && p.facilityId === facilityId) {
        return new MealPlanFull({ plan: p, entries: await this.entries(p.id) });
      }
      general ??= p;
    }
    return general === null
      ? null
      : new MealPlanFull({
          plan: general,
          entries: await this.entries(general.id),
        });
  }

  // ───────────────────────── كتابة

  async savePlan({
    id = null,
    name,
    planType,
    span,
    facilityId = '',
    facilityName = '',
    warehouse = '',
    notes = '',
    actor = '',
  }: {
    readonly id?: string | null;
    readonly name: string;
    readonly planType: string;
    readonly span: DateSpan;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly warehouse?: string;
    readonly notes?: string;
    readonly actor?: string;
  }): Promise<MealPlanResult> {
    for (const error of [
      MealPlanRules.validateName(name),
      MealPlanRules.validateSpan(span),
    ]) {
      if (error !== null) {
        return new MealPlanResult({ ok: false, error: `✖ ${error}` });
      }
    }

    const planId = id ?? Ids.next('mpl');
    const existing = id === null ? null : await this.byId(id);
    await this.db.into(this.db.mealPlans).insertOnConflictUpdate(
      MealPlansCompanion.insert({
        id: planId,
        name: name.trim(),
        planType: Value.of(planType),
        startDate: Value.of(span.start),
        endDate: Value.of(span.end),
        status: Value.of(existing?.plan.status ?? MealPlanStatus.draft),
        facilityId: Value.of(facilityId),
        facilityName: Value.of(facilityName),
        warehouse: Value.of(warehouse),
        notes: Value.of(notes),
        createdBy: Value.of(existing?.plan.createdBy ?? actor),
        updatedAt: Value.of(id === null ? null : new Date()),
      }),
    );

    // تضييق المدى يترك مدخلات خارجه معلَّقة: تُحذف هنا، وإلا احتُسبت في
    // الاحتياج وهي في يوم لا تعرضه الشاشة.
    if (existing !== null) {
      await this.db
        .delete(this.db.mealPlanEntries)
        .where((t) =>
          t.planId
            .equals(planId)
            .and(
              t.entryDate
                .isSmallerThanValue(span.start)
                .or(t.entryDate.isBiggerThanValue(span.end)),
            ),
        )
        .go();
    }

    await new AuditRepo(this.db).log({
      action: id === null ? 'mealplan.create' : 'mealplan.update',
      entityType: 'خطة وجبات',
      summary: `${id === null ? 'إنشاء' : 'تعديل'} خطة «${name.trim()}»`,
      details: { planId, from: span.start, to: span.end },
      actorEmail: actor,
    });
    return new MealPlanResult({ ok: true, planId });
  }

  /// إضافة صنف إلى وجبة يوم. التكرار يُجمَّع في سطر واحد لا يُضاعَف.
  async addEntry({
    planId,
    entryDate,
    mealType,
    itemId,
    itemCode,
    itemName,
    unitName,
    factor,
    qtyPerPerson,
    notes = '',
    isCritical = true,
    substituteItemId = '',
    substituteItemName = '',
    substituteUnitName = '',
    substituteFactor = 1,
    substituteQtyPerPerson = 0,
  }: {
    readonly planId: string;
    readonly entryDate: string;
    readonly mealType: string;
    readonly itemId: string;
    readonly itemCode: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly factor: number;
    readonly qtyPerPerson: number;
    readonly notes?: string;
    readonly isCritical?: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteUnitName?: string;
    readonly substituteFactor?: number;
    readonly substituteQtyPerPerson?: number;
  }): Promise<MealPlanResult> {
    const full = await this.byId(planId);
    if (full === null) {
      return new MealPlanResult({ ok: false, error: '✖ الخطة غير موجودة' });
    }
    const dateError = MealPlanRules.validateEntryDate(entryDate, full.span);
    if (dateError !== null) {
      return new MealPlanResult({ ok: false, error: `✖ ${dateError}` });
    }
    if (qtyPerPerson <= 0) {
      return new MealPlanResult({
        ok: false,
        error: '✖ الكمية للفرد أكبر من صفر',
      });
    }
    const subError = MealPlanRules.validateSubstitute({
      itemId,
      substituteItemId,
      substituteQtyPerPerson,
    });
    if (subError !== null) {
      return new MealPlanResult({ ok: false, error: `✖ ${subError}` });
    }
    const hasSub = substituteItemId.length > 0;

    const twin = full.entries.filter(
      (e) =>
        e.entryDate === entryDate &&
        e.mealType === mealType &&
        e.itemId === itemId,
    );
    if (twin.length > 0) {
      const first = twin[0];
      await this.db
        .update(this.db.mealPlanEntries)
        .where((t) => t.id.equals(first.id))
        .write(
          MealPlanEntriesCompanion({
            qtyPerPerson: Value.of(first.qtyPerPerson + qtyPerPerson),
            // التكرار يجمع الكمية؛ ودرجةٌ أو بديلٌ جديدان يُكتبان إن ذُكرا.
            isCritical: Value.of(isCritical || first.isCritical),
            substituteItemId: hasSub
              ? Value.of(substituteItemId)
              : Value.absent(),
            substituteItemName: hasSub
              ? Value.of(substituteItemName)
              : Value.absent(),
            substituteUnitName: hasSub
              ? Value.of(substituteUnitName)
              : Value.absent(),
            substituteFactor: hasSub
              ? Value.of(substituteFactor)
              : Value.absent(),
            substituteQtyPerPerson: hasSub
              ? Value.of(
                  first.substituteItemId === substituteItemId
                    ? first.substituteQtyPerPerson + substituteQtyPerPerson
                    : substituteQtyPerPerson,
                )
              : Value.absent(),
          }),
        );
      return new MealPlanResult({ ok: true, planId });
    }

    await this.db.into(this.db.mealPlanEntries).insert(
      MealPlanEntriesCompanion.insert({
        id: Ids.next('mpe'),
        planId,
        entryDate: Value.of(entryDate),
        mealType: Value.of(mealType),
        itemId: Value.of(itemId),
        itemCode: Value.of(itemCode),
        itemName: Value.of(itemName),
        unitName: Value.of(unitName),
        factor: Value.of(factor),
        qtyPerPerson: Value.of(qtyPerPerson),
        notes: Value.of(notes),
        isCritical: Value.of(isCritical),
        substituteItemId: Value.of(substituteItemId),
        substituteItemName: Value.of(hasSub ? substituteItemName : ''),
        substituteUnitName: Value.of(hasSub ? substituteUnitName : ''),
        substituteFactor: Value.of(hasSub ? substituteFactor : 1),
        substituteQtyPerPerson: Value.of(hasSub ? substituteQtyPerPerson : 0),
      }),
    );
    return new MealPlanResult({ ok: true, planId });
  }

  /// يغيّر درجة سطرٍ وبديله دون كميته — `substituteItemId` فارغ يُزيل البديل.
  async updateEntryBom({
    entryId,
    isCritical,
    substituteItemId = '',
    substituteItemName = '',
    substituteUnitName = '',
    substituteFactor = 1,
    substituteQtyPerPerson = 0,
  }: {
    readonly entryId: string;
    readonly isCritical: boolean;
    readonly substituteItemId?: string;
    readonly substituteItemName?: string;
    readonly substituteUnitName?: string;
    readonly substituteFactor?: number;
    readonly substituteQtyPerPerson?: number;
  }): Promise<MealPlanResult> {
    const row = await this.db
      .select(this.db.mealPlanEntries)
      .where((t) => t.id.equals(entryId))
      .getSingleOrNull();
    if (row === null) {
      return new MealPlanResult({ ok: false, error: '✖ السطر غير موجود' });
    }
    const err = MealPlanRules.validateSubstitute({
      itemId: row.itemId,
      substituteItemId,
      substituteQtyPerPerson,
    });
    if (err !== null) {
      return new MealPlanResult({ ok: false, error: `✖ ${err}` });
    }
    const hasSub = substituteItemId.length > 0;
    await this.db
      .update(this.db.mealPlanEntries)
      .where((t) => t.id.equals(entryId))
      .write(
        MealPlanEntriesCompanion({
          isCritical: Value.of(isCritical),
          substituteItemId: Value.of(substituteItemId),
          substituteItemName: Value.of(hasSub ? substituteItemName : ''),
          substituteUnitName: Value.of(hasSub ? substituteUnitName : ''),
          substituteFactor: Value.of(hasSub ? substituteFactor : 1),
          substituteQtyPerPerson: Value.of(hasSub ? substituteQtyPerPerson : 0),
        }),
      );
    return new MealPlanResult({ ok: true, planId: row.planId });
  }

  /// يولّد خطةً قياسية (يومية أو أسبوعية أو شهرية) بأصناف الجهة المربوطة.
  ///
  /// تُنشأ **مسودة** بسطورها في معاملةٍ واحدة — فلا تبقى خطةٌ بلا نصف وجباتها —
  /// ثم تُراجَع وتُنشَّط كأي خطة. المكوّن غير المربوط لا يُولَّد له سطر، ويُعاد
  /// في [GeneratedPlanResult.unlinked] ليُقال للمستخدم ما سقط.
  async generateStandard({
    kind,
    template = StdTemplate.standard,
    name,
    startDate,
    map,
    facilityId = '',
    facilityName = '',
    warehouse = '',
    actor = '',
  }: {
    readonly kind: StdPlanKind;
    readonly template?: StdTemplate;
    readonly name: string;
    readonly startDate: string;
    readonly map: StandardMap;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly warehouse?: string;
    readonly actor?: string;
  }): Promise<GeneratedPlanResult> {
    const start = _tryParseDateTime(startDate);
    if (start === null) {
      return new GeneratedPlanResult(
        new MealPlanResult({ ok: false, error: '✖ تاريخ البداية غير صالح' }),
      );
    }
    // سقف جدول الاستحقاق التفصيلي يحرس الخطط الطويلة (StdCapGuard).
    const days = StandardMealPlan.generate(kind, start, {
      template,
      overrides: StdOverrides.fromMap(
        await new SettingsRepo(this.db).read('standardOverrides'),
      ),
      caps: OfficialCapCheck.capsFor(kind.days),
    });
    const itemsMap = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      itemsMap.set(i.id, i);
    }
    const built = StandardPlanBuilder.build({
      days,
      map,
      groups: await this._groups(),
      itemOf: (id) => {
        const it = itemsMap.get(id);
        return it === undefined
          ? null
          : new StdCatalogItem({
              id: it.id,
              code: it.code,
              name: it.name,
              baseUnit: it.baseUnit,
            });
      },
    });
    if (built.entries.length === 0) {
      return new GeneratedPlanResult(
        new MealPlanResult({
          ok: false,
          error: '✖ لا مكوّن مربوطٌ بصنف — اربط المكوّنات القياسية أولًا',
        }),
        { unlinked: built.unlinked },
      );
    }
    const span = new DateSpan(days[0].date, days[days.length - 1].date);
    let created: MealPlanResult = new MealPlanResult({ ok: false });
    await this.db.transaction(async () => {
      created = await this.savePlan({
        name,
        planType:
          kind === StdPlanKind.weekly
            ? MealPlanType.weekly
            : MealPlanType.custom,
        span,
        facilityId,
        facilityName,
        warehouse,
        notes: `مولَّدة من ${template.label} — ${kind.label} (مقترحة، راجِع الكميات قبل التنشيط)`,
        actor,
      });
      if (!created.ok) return;
      for (const g of built.entries) {
        const e = g.entry;
        await this.db.into(this.db.mealPlanEntries).insert(
          MealPlanEntriesCompanion.insert({
            id: Ids.next('mpe'),
            planId: created.planId,
            entryDate: Value.of(e.entryDate),
            mealType: Value.of(e.mealType),
            itemId: Value.of(e.itemId),
            itemCode: Value.of(g.itemCode),
            itemName: Value.of(e.itemName),
            unitName: Value.of(e.unitName),
            factor: Value.of(1),
            qtyPerPerson: Value.of(e.qtyPerPerson),
            isCritical: Value.of(e.isCritical),
            substituteItemId: Value.of(e.substituteItemId),
            substituteItemName: Value.of(e.substituteItemName),
            substituteUnitName: Value.of(e.substituteUnitName),
            substituteFactor: Value.of(1),
            substituteQtyPerPerson: Value.of(e.substituteQtyPerPerson),
            stdKey: Value.of(g.stdKey),
          }),
        );
      }
    });
    if (created.ok) {
      await new AuditRepo(this.db).log({
        action: 'mealplan.generate',
        entityType: 'خطة وجبات',
        summary: `توليد ${template.label} ${kind.label} «${name.trim()}» (${built.entries.length} سطرًا)`,
        details: {
          planId: created.planId,
          kind: kind.name,
          template: template.name,
          from: span.start,
          to: span.end,
          unlinked: built.unlinked.map((u) => u.key),
        },
        actorEmail: actor,
      });
    }
    return new GeneratedPlanResult(created, {
      unlinked: built.unlinked,
      lines: built.entries.length,
    });
  }

  /// يطبّق قالبًا جاهزًا على خطةٍ قائمة: أيام القالب على مدى الخطة بدورة الأسبوع.
  ///
  /// [replace] `true` ⇒ تُحذف وجبات الخطة كلها ثم تُكتب من القالب؛ وإلا تُملأ
  /// **الأيام الخالية وحدها** فلا يُمسّ يومٌ بُني يدويًّا. الخطة المؤرشفة لا تُعدَّل.
  /// معاملةٌ واحدة: لا تبقى خطةٌ نصفها من القالب ونصفها محذوف.
  async applyTemplate({
    planId,
    template,
    map,
    replace = false,
    actor = '',
  }: {
    readonly planId: string;
    readonly template: StdTemplate;
    readonly map: StandardMap;
    readonly replace?: boolean;
    readonly actor?: string;
  }): Promise<GeneratedPlanResult> {
    const full = await this.byId(planId);
    if (full === null) {
      return new GeneratedPlanResult(
        new MealPlanResult({ ok: false, error: '✖ الخطة غير موجودة' }),
      );
    }
    if (full.plan.status === MealPlanStatus.archived) {
      return new GeneratedPlanResult(
        new MealPlanResult({
          ok: false,
          error: '✖ الخطة مؤرشفة — استنسخها ثم طبّق القالب',
        }),
      );
    }
    const start = _tryParseDateTime(full.plan.startDate);
    if (start === null || full.span.days <= 0) {
      return new GeneratedPlanResult(
        new MealPlanResult({ ok: false, error: '✖ مدى الخطة غير صالح' }),
      );
    }
    const busy = replace
      ? new Set<string>()
      : new Set<string>(full.entries.map((e) => e.entryDate));
    const days = StandardMealPlan.forSpan(template, start, full.span.days, {
      overrides: StdOverrides.fromMap(
        await new SettingsRepo(this.db).read('standardOverrides'),
      ),
      caps: OfficialCapCheck.capsFor(full.span.days),
    }).filter((d) => !busy.has(d.date));
    if (days.length === 0) {
      return new GeneratedPlanResult(
        new MealPlanResult({
          ok: false,
          error: '✖ لا يوم خالٍ في الخطة — اختر «استبدال الوجبات كلها»',
        }),
      );
    }
    const itemsMap = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      itemsMap.set(i.id, i);
    }
    const built = StandardPlanBuilder.build({
      days,
      map,
      groups: await this._groups(),
      itemOf: (id) => {
        const it = itemsMap.get(id);
        return it === undefined
          ? null
          : new StdCatalogItem({
              id: it.id,
              code: it.code,
              name: it.name,
              baseUnit: it.baseUnit,
            });
      },
    });
    if (built.entries.length === 0) {
      return new GeneratedPlanResult(
        new MealPlanResult({
          ok: false,
          error: '✖ لا مكوّن مربوطٌ بصنف — اربط المكوّنات القياسية أولًا',
        }),
        { unlinked: built.unlinked },
      );
    }
    await this.db.transaction(async () => {
      if (replace) {
        await this.db
          .delete(this.db.mealPlanEntries)
          .where((t) => t.planId.equals(planId))
          .go();
      }
      for (const g of built.entries) {
        const e = g.entry;
        await this.db.into(this.db.mealPlanEntries).insert(
          MealPlanEntriesCompanion.insert({
            id: Ids.next('mpe'),
            planId,
            entryDate: Value.of(e.entryDate),
            mealType: Value.of(e.mealType),
            itemId: Value.of(e.itemId),
            itemCode: Value.of(g.itemCode),
            itemName: Value.of(e.itemName),
            unitName: Value.of(e.unitName),
            factor: Value.of(1),
            qtyPerPerson: Value.of(e.qtyPerPerson),
            isCritical: Value.of(e.isCritical),
            substituteItemId: Value.of(e.substituteItemId),
            substituteItemName: Value.of(e.substituteItemName),
            substituteUnitName: Value.of(e.substituteUnitName),
            substituteFactor: Value.of(1),
            substituteQtyPerPerson: Value.of(e.substituteQtyPerPerson),
            stdKey: Value.of(g.stdKey),
          }),
        );
      }
      await this.db
        .update(this.db.mealPlans)
        .where((t) => t.id.equals(planId))
        .write(MealPlansCompanion({ updatedAt: Value.of(new Date()) }));
    });
    await new AuditRepo(this.db).log({
      action: 'mealplan.template',
      entityType: 'خطة وجبات',
      summary: `تطبيق ${template.label} على خطة «${full.plan.name}» (${replace ? 'استبدال الكل' : 'الأيام الخالية'} — ${built.entries.length} سطرًا)`,
      details: {
        planId,
        template: template.name,
        replace,
        days: days.length,
        unlinked: built.unlinked.map((u) => u.key),
      },
      risk: replace ? AuditRepo.riskHigh : AuditRepo.riskNormal,
      actorEmail: actor,
    });
    return new GeneratedPlanResult(new MealPlanResult({ ok: true, planId }), {
      unlinked: built.unlinked,
      lines: built.entries.length,
    });
  }

  // ───────────────────────── الأطباق الأساسية (2026-10-25)

  /// الإعداد المزامَن للأطباق والقائمة الأسبوعية وأوزان التوابع.
  static readonly dishMenuKey = 'mealDishes';

  /// خطط الأطباق: معرّف الخطة ⇒ مجموعة وجباتها وأطباق كل (يوم|وجبة).
  static readonly dishPlansKey = 'dishPlans';

  async dishMenu(): Promise<DishMenu> {
    return DishMenu.fromMap(
      await new SettingsRepo(this.db).read(MealPlanRepo.dishMenuKey),
    );
  }

  async saveDishMenu(
    menu: DishMenu,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<void> {
    await new SettingsRepo(this.db).write(
      MealPlanRepo.dishMenuKey,
      menu.toMap(),
    );
    await new AuditRepo(this.db).log({
      action: 'mealplan.dishes',
      entityType: 'أطباق الوجبات',
      summary: `حفظ الأطباق الأساسية (${menu.dishes.length}) والقائمة الأسبوعية (${Object.keys(menu.weekly).length} خانة)`,
      actorEmail: actor,
    });
  }

  private async _groups(): Promise<EntitlementGroups> {
    return EntitlementGroups.fromList(
      await new SettingsRepo(this.db).read('entitlementGroups'),
    );
  }

  /// المقررات الفعّالة كما يحتاجها محرّك الأطباق: كل صنفٍ له مقرر وليس في مجموعة
  /// (بوحدة أساسه)، وكل مجموعةٍ لها مقرر (بوحدتها) — ما يحتسبه الصرف نفسه.
  async dishRates(): Promise<DishRate[]> {
    const groups = await this._groups();
    const members = groups.memberIds;
    const itemsMap = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      itemsMap.set(i.id, i);
    }
    const out: DishRate[] = [];
    for (const e of await this.db.select(this.db.entitlements).get()) {
      const it = itemsMap.get(e.itemId);
      if (e.qtyPerPerson > 0 && !members.has(e.itemId) && it !== undefined) {
        out.push(
          new DishRate({
            key: e.itemId,
            name: it.name,
            monthly: e.qtyPerPerson * (e.measureFactor <= 0 ? 1 : e.measureFactor),
            unit: it.baseUnit,
          }),
        );
      }
    }
    for (const g of groups.groups) {
      if (g.monthlyPerPerson > 0) {
        out.push(
          new DishRate({
            key: g.key,
            name: g.name,
            monthly: g.monthlyPerPerson,
            unit: g.unitName,
          }),
        );
      }
    }
    return out;
  }

  /// خطة الأطباق لـ[planId] (مجموعة وجباتها وخاناتها)، أو `null` لخطةٍ لم تُبنَ منها.
  async dishPlan(planId: string): Promise<DishPlanRecord | null> {
    const raw = (
      await new SettingsRepo(this.db).read(MealPlanRepo.dishPlansKey)
    )[planId];
    if (!_isRecord(raw)) return null;
    const slots: Record<string, string[]> = {};
    if (_isRecord(raw['slots'])) {
      for (const [k, v] of Object.entries(raw['slots'])) {
        if (Array.isArray(v)) slots[k] = v.map((x) => `${x}`);
      }
    }
    return { set: DishMealSet.byName(raw['set']), slots };
  }

  private _saveDishPlan(
    planId: string,
    set: DishMealSet,
    slots: Record<string, string[]>,
  ): Promise<void> {
    return new SettingsRepo(this.db).update(MealPlanRepo.dishPlansKey, (m) => {
      m[planId] = { set: set.name, slots };
    });
  }

  /// يبني سطور خطة الأطباق ويكتبها **بدل** سطورها كلها، في معاملةٍ واحدة.
  private async _writeDishPlan(
    planId: string,
    span: DateSpan,
    set: DishMealSet,
    slots: Record<string, string[]>,
  ): Promise<{ readonly lines: number; readonly built: DishPlanResult }> {
    const itemsMap = new Map<string, Item>();
    for (const i of await this.db.select(this.db.items).get()) {
      itemsMap.set(i.id, i);
    }
    const built = DishPlanEngine.build({
      dates: span.dates,
      set,
      slots,
      menu: await this.dishMenu(),
      rates: await this.dishRates(),
      groups: await this._groups(),
      map: StandardMap.fromMap(
        await new SettingsRepo(this.db).read('standardRationMap'),
      ),
      itemOf: (id) => {
        const it = itemsMap.get(id);
        return it === undefined
          ? null
          : new StdCatalogItem({
              id: it.id,
              code: it.code,
              name: it.name,
              baseUnit: it.baseUnit,
            });
      },
    });
    await this.db.transaction(async () => {
      await this.db
        .delete(this.db.mealPlanEntries)
        .where((t) => t.planId.equals(planId))
        .go();
      for (const g of built.entries) {
        const e = g.entry;
        await this.db.into(this.db.mealPlanEntries).insert(
          MealPlanEntriesCompanion.insert({
            id: Ids.next('mpe'),
            planId,
            entryDate: Value.of(e.entryDate),
            mealType: Value.of(e.mealType),
            itemId: Value.of(e.itemId),
            itemCode: Value.of(g.itemCode),
            itemName: Value.of(e.itemName),
            unitName: Value.of(e.unitName),
            factor: Value.of(1),
            qtyPerPerson: Value.of(e.qtyPerPerson),
            isCritical: Value.of(e.isCritical),
            stdKey: Value.of(g.stdKey),
          }),
        );
      }
      await this._saveDishPlan(planId, set, slots);
      await this.db
        .update(this.db.mealPlans)
        .where((t) => t.id.equals(planId))
        .write(MealPlansCompanion({ updatedAt: Value.of(new Date()) }));
    });
    return { lines: built.entries.length, built };
  }

  /// خطةٌ جديدة من القائمة الأسبوعية: كل يومٍ أطباقُ يوم دورته، والكميات من الاستحقاق.
  async generateFromDishes({
    days,
    set,
    name,
    startDate,
    facilityId = '',
    facilityName = '',
    warehouse = '',
    actor = '',
  }: {
    readonly days: number;
    readonly set: DishMealSet;
    readonly name: string;
    readonly startDate: string;
    readonly facilityId?: string;
    readonly facilityName?: string;
    readonly warehouse?: string;
    readonly actor?: string;
  }): Promise<DishPlanWriteOutcome> {
    const start = _tryParseDateTime(startDate);
    if (start === null || days <= 0) {
      return {
        result: new MealPlanResult({
          ok: false,
          error: '✖ تاريخ البداية أو المدة غير صالح',
        }),
        lines: 0,
        built: null,
      };
    }
    if ((await this.dishRates()).length === 0) {
      return {
        result: new MealPlanResult({
          ok: false,
          error:
            '✖ لا مقررات فعّالة — اضبط نسب الاستحقاق أو مجموعاتها أولًا (منها تُحسب الكميات)',
        }),
        lines: 0,
        built: null,
      };
    }
    const menu = await this.dishMenu();
    const span = new DateSpan(
      DateSpan.ymd(start),
      DateSpan.ymd(_addDays(start, days - 1)),
    );
    const slots = DishPlanEngine.slotsFromWeekly(span.dates, set.meals, menu);
    if (Object.keys(slots).length === 0) {
      return {
        result: new MealPlanResult({
          ok: false,
          error: '✖ القائمة الأسبوعية فارغة — اختر أطباق الأيام أولًا',
        }),
        lines: 0,
        built: null,
      };
    }
    const created = await this.savePlan({
      name,
      planType: days === 7 ? MealPlanType.weekly : MealPlanType.custom,
      span,
      facilityId,
      facilityName,
      warehouse,
      notes: `من قائمة الأطباق الأسبوعية — ${set.label} (الكميات من الاستحقاق موزَّعًا)`,
      actor,
    });
    if (!created.ok) return { result: created, lines: 0, built: null };
    const w = await this._writeDishPlan(created.planId, span, set, slots);
    await new AuditRepo(this.db).log({
      action: 'mealplan.generate',
      entityType: 'خطة وجبات',
      summary: `توليد خطة «${name.trim()}» من قائمة الأطباق — ${set.label} (${w.lines} سطرًا)`,
      details: {
        planId: created.planId,
        set: set.name,
        from: span.start,
        to: span.end,
        unserved: [...w.built.unserved],
      },
      actorEmail: actor,
    });
    return { result: created, lines: w.lines, built: w.built };
  }

  /// يغيّر أطباق (يوم|وجبة) في خطة أطباق ثم يعيد حساب الخطة كلها: مستحق المكوّن
  /// يُعاد توزيعه على مرات تقديمه الجديدة. الخطة المؤرشفة لا تُعدَّل.
  async setDishSlot({
    planId,
    date,
    meal,
    dishIds,
    actor = '',
  }: {
    readonly planId: string;
    readonly date: string;
    readonly meal: string;
    readonly dishIds: readonly string[];
    readonly actor?: string;
  }): Promise<DishPlanWriteOutcome> {
    const full = await this.byId(planId);
    const plan = await this.dishPlan(planId);
    if (full === null || plan === null) {
      return {
        result: new MealPlanResult({ ok: false, error: '✖ ليست خطة أطباق' }),
        lines: 0,
        built: null,
      };
    }
    if (full.plan.status === MealPlanStatus.archived) {
      return {
        result: new MealPlanResult({
          ok: false,
          error: '✖ الخطة مؤرشفة — استنسخها ثم عدّلها',
        }),
        lines: 0,
        built: null,
      };
    }
    const slots: Record<string, string[]> = { ...plan.slots };
    const key = DishPlanEngine.slotKey(date, meal);
    if (dishIds.length === 0) {
      delete slots[key];
    } else {
      slots[key] = [...dishIds];
    }
    const w = await this._writeDishPlan(planId, full.span, plan.set, slots);
    await new AuditRepo(this.db).log({
      action: 'mealplan.dish_slot',
      entityType: 'خطة وجبات',
      summary: `تغيير الطبق الأساسي في خطة «${full.plan.name}» — ${date} ${MealType.label(meal)}`,
      details: { planId, date, meal, dishes: [...dishIds] },
      actorEmail: actor,
    });
    return {
      result: new MealPlanResult({ ok: true, planId }),
      lines: w.lines,
      built: w.built,
    };
  }

  async deleteEntry(entryId: string): Promise<void> {
    await this.db
      .delete(this.db.mealPlanEntries)
      .where((t) => t.id.equals(entryId))
      .go();
  }

  /// نسخ وجبات يوم إلى يوم آخر — أكثر ما يُختصر به بناء خطة شهرية.
  async copyDay({
    planId,
    from,
    to,
  }: {
    readonly planId: string;
    readonly from: string;
    readonly to: string;
  }): Promise<number> {
    const full = await this.byId(planId);
    if (full === null || !full.span.contains(to)) return 0;
    const source = full.entries.filter((e) => e.entryDate === from);
    if (source.length === 0) return 0;
    await this.db.transaction(async () => {
      await this.db
        .delete(this.db.mealPlanEntries)
        .where((t) => t.planId.equals(planId).and(t.entryDate.equals(to)))
        .go();
      for (const e of source) {
        await this.db.into(this.db.mealPlanEntries).insert(
          MealPlanEntriesCompanion.insert({
            id: Ids.next('mpe'),
            planId,
            entryDate: Value.of(to),
            mealType: Value.of(e.mealType),
            itemId: Value.of(e.itemId),
            itemCode: Value.of(e.itemCode),
            itemName: Value.of(e.itemName),
            unitName: Value.of(e.unitName),
            factor: Value.of(e.factor),
            qtyPerPerson: Value.of(e.qtyPerPerson),
            notes: Value.of(e.notes),
            isCritical: Value.of(e.isCritical),
            substituteItemId: Value.of(e.substituteItemId),
            substituteItemName: Value.of(e.substituteItemName),
            substituteUnitName: Value.of(e.substituteUnitName),
            substituteFactor: Value.of(e.substituteFactor),
            substituteQtyPerPerson: Value.of(e.substituteQtyPerPerson),
            stdKey: Value.of(e.stdKey),
          }),
        );
      }
    });
    return source.length;
  }

  /// استنساخ خطة إلى مدى جديد — تُزاح تواريخ المدخلات بفارق البداية.
  async duplicate({
    sourceId,
    newName,
    newStart,
    actor = '',
  }: {
    readonly sourceId: string;
    readonly newName: string;
    readonly newStart: string;
    readonly actor?: string;
  }): Promise<MealPlanResult> {
    const src = await this.byId(sourceId);
    if (src === null) {
      return new MealPlanResult({
        ok: false,
        error: '✖ الخطة المصدر غير موجودة',
      });
    }
    const start = _tryParseDateTime(newStart);
    const oldStart = _tryParseDateTime(src.plan.startDate);
    if (start === null || oldStart === null) {
      return new MealPlanResult({
        ok: false,
        error: '✖ تاريخ البداية غير صالح',
      });
    }
    const shift = _diffDays(start, oldStart);
    const span = new DateSpan(
      newStart,
      MealPlanRules.ymd(_addDays(_parseDateTime(src.plan.endDate), shift)),
    );

    const created = await this.savePlan({
      name: newName,
      planType: src.plan.planType,
      span,
      facilityId: src.plan.facilityId,
      facilityName: src.plan.facilityName,
      warehouse: src.plan.warehouse,
      notes: src.plan.notes,
      actor,
    });
    if (!created.ok) return created;

    await this.db.transaction(async () => {
      for (const e of src.entries) {
        const shifted = _addDays(_parseDateTime(e.entryDate), shift);
        await this.db.into(this.db.mealPlanEntries).insert(
          MealPlanEntriesCompanion.insert({
            id: Ids.next('mpe'),
            planId: created.planId,
            entryDate: Value.of(MealPlanRules.ymd(shifted)),
            mealType: Value.of(e.mealType),
            itemId: Value.of(e.itemId),
            itemCode: Value.of(e.itemCode),
            itemName: Value.of(e.itemName),
            unitName: Value.of(e.unitName),
            factor: Value.of(e.factor),
            qtyPerPerson: Value.of(e.qtyPerPerson),
            notes: Value.of(e.notes),
            isCritical: Value.of(e.isCritical),
            substituteItemId: Value.of(e.substituteItemId),
            substituteItemName: Value.of(e.substituteItemName),
            substituteUnitName: Value.of(e.substituteUnitName),
            substituteFactor: Value.of(e.substituteFactor),
            substituteQtyPerPerson: Value.of(e.substituteQtyPerPerson),
            stdKey: Value.of(e.stdKey),
          }),
        );
      }
    });
    return created;
  }

  /// تنشيط خطة. يُرفض إن غطّت خطةٌ نشطة أخرى المدى نفسه على المرفق نفسه.
  ///
  /// خطتان نشطتان على مطبخ واحد في يوم واحد تعنيان احتياجين متناقضين لليوم
  /// نفسه — ولا يعرف أحد أيهما يُطبخ.
  async activate(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<MealPlanResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new MealPlanResult({ ok: false, error: '✖ الخطة غير موجودة' });
    }
    if (full.entries.length === 0) {
      return new MealPlanResult({
        ok: false,
        error: '✖ لا تُنشَّط خطة بلا وجبات',
      });
    }
    const others = await this.plans({ status: MealPlanStatus.active });
    for (const p of others) {
      if (p.id === id) continue;
      if (p.facilityId !== full.plan.facilityId) continue;
      if (new DateSpan(p.startDate, p.endDate).overlaps(full.span)) {
        return new MealPlanResult({
          ok: false,
          error: `✖ الخطة «${p.name}» نشطة على المدى نفسه — أرشِفها أولًا`,
        });
      }
    }
    await this._setStatus(id, MealPlanStatus.active, {
      actor,
      verb: 'تنشيط',
    });
    return new MealPlanResult({ ok: true, planId: id });
  }

  archive(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<void> {
    return this._setStatus(id, MealPlanStatus.archived, {
      actor,
      verb: 'أرشفة',
    });
  }

  async delete(
    id: string,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<MealPlanResult> {
    const full = await this.byId(id);
    if (full === null) {
      return new MealPlanResult({ ok: false, error: '✖ الخطة غير موجودة' });
    }
    if (full.plan.status === MealPlanStatus.active) {
      return new MealPlanResult({
        ok: false,
        error: '✖ لا تُحذف خطة نشطة — أرشِفها أولًا',
      });
    }
    await this.db.transaction(async () => {
      await this.db
        .delete(this.db.mealPlanEntries)
        .where((t) => t.planId.equals(id))
        .go();
      await this.db
        .delete(this.db.mealPlans)
        .where((t) => t.id.equals(id))
        .go();
      // خانات أطباقها (إن كانت خطة أطباق) تُحذف معها.
      await new SettingsRepo(this.db).update(MealPlanRepo.dishPlansKey, (m) => {
        delete m[id];
      });
    });
    await new AuditRepo(this.db).log({
      action: 'mealplan.delete',
      entityType: 'خطة وجبات',
      summary: `حذف خطة «${full.plan.name}»`,
      details: { planId: id },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return new MealPlanResult({ ok: true, planId: id });
  }

  private async _setStatus(
    id: string,
    status: string,
    { actor, verb }: { readonly actor: string; readonly verb: string },
  ): Promise<void> {
    await this.db
      .update(this.db.mealPlans)
      .where((t) => t.id.equals(id))
      .write(
        MealPlansCompanion({
          status: Value.of(status),
          updatedAt: Value.of(new Date()),
        }),
      );
    await new AuditRepo(this.db).log({
      action: `mealplan.${status}`,
      entityType: 'خطة وجبات',
      summary: `${verb} خطة الوجبات`,
      details: { planId: id, status },
      actorEmail: actor,
    });
  }

  // ───────────────────────── الاحتياج

  /// قوة كل يوم في المدى: مجموع سجلات التفريدة لذلك اليوم.
  ///
  /// تُقرأ من `strengths` مباشرة لأن الخطة تحتاج القوة يومًا بيوم، لا إجمالًا
  /// ولا متوسطًا.
  async personsByDay(span: DateSpan): Promise<Record<string, number>> {
    const rows = await this.db
      .select(this.db.strengths)
      .where((t) =>
        t.strengthDate
          .isBiggerOrEqualValue(span.start)
          .and(t.strengthDate.isSmallerOrEqualValue(span.end)),
      )
      .get();
    const out: Record<string, number> = {};
    for (const r of rows) {
      // سطور «المعسكر» تُجمع مع تفصيل وحداته لو أُخذ الاثنان، فيتضاعف العدد.
      if (r.mode === 'camp') continue;
      out[r.strengthDate] = (out[r.strengthDate] ?? 0) + _dartRound(r.total);
    }
    if (Object.keys(out).length === 0) {
      for (const r of rows) {
        out[r.strengthDate] = (out[r.strengthDate] ?? 0) + _dartRound(r.total);
      }
    }
    return out;
  }

  /// احتياج الخطة كاملةً من القوة المسجّلة فعلًا.
  async requirements(
    planId: string,
    { within = null }: { readonly within?: DateSpan | null } = {},
  ): Promise<MealRequirement[]> {
    const full = await this.byId(planId);
    if (full === null) return [];
    const persons = await this.personsByDay(within ?? full.span);
    return MealPlanCalc.requirements({
      entries: full.domainEntries,
      personsByDay: persons,
      within,
    });
  }
}
