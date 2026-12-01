import { Ids } from '../../core/ids';
import { ESign } from '../../core/security/esign';
import { Entitlement as DomainEntitlement } from '../../domain/entitlements';
import { ESignPolicy } from '../../domain/esign_policy';
import {
  IssueLineCheck,
  IssueRules,
  IssueTarget,
  IssueVerdict,
  RuleDecision,
} from '../../domain/issue_rules';
import {
  MealPlanCalc,
  MealType,
  StandardMap,
  StdOverrides,
  StdTemplate,
  StdTune,
} from '../../domain/meal_plan';
import { RationPlanConfig } from '../../domain/official_rations';
import {
  BomItemEntry,
  DeductionKind,
  DispensePolicy,
  DispenseUnitMode,
  PlannedDeduction,
  RationDispenseEvaluation,
  SmartRationDispenserLogic,
} from '../../domain/ration_dispenser';
import { ruleDecisionMax } from '../../domain/rules_engine';
import { StockForecasting } from '../../domain/stock_forecast';
import { CarryAlert, FractionCarry } from '../../domain/unit_carry';
import { WarehouseLimits } from '../../domain/warehouse_limits';
import type {
  AppDatabase,
  Item,
  MealDispatch,
  MealDispatchLine,
  MealPlan,
  User,
} from '../db/app_database';
import {
  MealDispatchesCompanion,
  MealDispatchLinesCompanion,
} from '../db/app_database';
import { OrderingTerm, Value } from '../db/sqlite_driver';
import { AuditRepo } from './audit_repo';
import { CatalogRepo } from './catalog_repo';
import { DailyRepo } from './daily_repo';
import { duplicateIssues } from './issue_duplicates';
import { MealPlanRepo } from './meal_plan_repo';
import { DocLineInput, MovementsRepo } from './movements_repo';
import { SettingsRepo } from './settings_repo';

const _dartDateTryParseRe =
  /^([+-]?\d{4,6})-?(\d{2})-?(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;

function _tryParseDateTime(s: string): Date | null {
  const trimmed = s.trim();
  const m = _dartDateTryParseRe.exec(trimmed);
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
  const dt = new Date(y, mo - 1, d, hh, mm, ss);
  if (y >= 0 && y < 100) dt.setFullYear(y, mo - 1, d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function _compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/// صرفٌ سابق يعارض هذا الصرف.
export class DispatchDuplicate {
  readonly issueRef: string;

  /// بالأصناف والكميات نفسها (لا مجرّد الوجبة نفسها).
  readonly identical: boolean;
  readonly message: string;

  constructor({
    issueRef,
    message,
    identical,
  }: {
    readonly issueRef: string;
    readonly message: string;
    readonly identical: boolean;
  }) {
    this.issueRef = issueRef;
    this.message = message;
    this.identical = identical;
  }
}

export interface DispatchPreviewOptions {
  readonly facilityId: string;
  readonly facilityName: string;
  readonly facilityType: string;
  readonly date: string;
  readonly mealType: string;
  readonly warehouse: string;
  readonly headcount: number;
  readonly dayStrength: number;
  readonly policy: DispensePolicy;
  readonly plan: MealPlan | null;
  readonly bom: readonly BomItemEntry[];
  readonly evaluation: RationDispenseEvaluation | null;
  readonly verdicts: readonly IssueVerdict[];
  readonly ruleWarnings: readonly string[];
  readonly ruleLocks: readonly string[];
  readonly addCarried?: boolean;
  readonly carryAlerts?: readonly CarryAlert[];
  readonly unitMode?: DispenseUnitMode;
  readonly edits?: Readonly<Record<string, number>>;
  readonly editErrors?: readonly string[];
  readonly duplicates?: readonly DispatchDuplicate[];
  readonly blockedBy?: string | null;
  readonly error?: string | null;
}

/// تقييم صرف وجبةٍ قبل تنفيذه — كل ما تعرضه الشاشة وما يُعاد فحصه عند التنفيذ.
export class DispatchPreview {
  readonly facilityId: string;
  readonly facilityName: string;
  readonly facilityType: string;
  readonly date: string;
  readonly mealType: string;
  readonly warehouse: string;
  readonly headcount: number;
  readonly dayStrength: number;
  readonly policy: DispensePolicy;
  readonly plan: MealPlan | null;
  readonly bom: readonly BomItemEntry[];
  readonly evaluation: RationDispenseEvaluation | null;
  readonly verdicts: readonly IssueVerdict[];
  readonly ruleWarnings: readonly string[];
  readonly ruleLocks: readonly string[];

  /// هل دخل المرحَّل هذا الصرف («إضافة وتصفير الكسور»)؟ يُعاد التقييم عند التنفيذ به نفسه.
  readonly addCarried: boolean;

  /// ما تجمّع للمطبخ عبواتٍ كاملة من الكسور المرحّلة قبل هذا الصرف.
  readonly carryAlerts: readonly CarryAlert[];

  /// بأي وحدةٍ تُكتب سطور السند.
  readonly unitMode: DispenseUnitMode;

  /// الكميات التي عدّلها الأمين (بوحدة الأساس) — تُعاد بها إعادة التقييم عند التنفيذ.
  readonly edits: Readonly<Record<string, number>>;

  /// ما رُفض من تعديلات الكميات (صفر، أو فوق الرصيد).
  readonly editErrors: readonly string[];

  /// سندات صرفٍ سابقة لهذا المرفق في اليوم: الوجبة نفسها، أو الأصناف والكميات نفسها.
  readonly duplicates: readonly DispatchDuplicate[];

  /// منعٌ مطلق من قواعد الجهة — لا يتجاوزه توقيع.
  readonly blockedBy: string | null;

  /// ما منع التقييم أصلًا (لا خطة، لا قوة…).
  readonly error: string | null;

  constructor(options: DispatchPreviewOptions) {
    this.facilityId = options.facilityId;
    this.facilityName = options.facilityName;
    this.facilityType = options.facilityType;
    this.date = options.date;
    this.mealType = options.mealType;
    this.warehouse = options.warehouse;
    this.headcount = options.headcount;
    this.dayStrength = options.dayStrength;
    this.policy = options.policy;
    this.plan = options.plan;
    this.bom = options.bom;
    this.evaluation = options.evaluation;
    this.verdicts = options.verdicts;
    this.ruleWarnings = options.ruleWarnings;
    this.ruleLocks = options.ruleLocks;
    this.addCarried = options.addCarried ?? true;
    this.carryAlerts = options.carryAlerts ?? [];
    this.unitMode = options.unitMode ?? DispenseUnitMode.auto;
    this.edits = options.edits ?? {};
    this.editErrors = options.editErrors ?? [];
    this.duplicates = options.duplicates ?? [];
    this.blockedBy = options.blockedBy ?? null;
    this.error = options.error ?? null;
  }

  static failed(message: string): DispatchPreview {
    return new DispatchPreview({
      facilityId: '',
      facilityName: '',
      facilityType: '',
      date: '',
      mealType: '',
      warehouse: '',
      headcount: 0,
      dayStrength: 0,
      policy: DispensePolicy.defaults,
      plan: null,
      bom: [],
      evaluation: null,
      verdicts: [],
      ruleWarnings: [],
      ruleLocks: [],
      addCarried: true,
      carryAlerts: [],
      unitMode: DispenseUnitMode.auto,
      edits: {},
      editErrors: [],
      duplicates: [],
      blockedBy: null,
      error: message,
    });
  }

  /// البدائل التلقائية في هذا الصرف — تُعرض للأمين ليقبلها قبل التنفيذ.
  get substitutions(): PlannedDeduction[] {
    if (this.evaluation === null) return [];
    return this.evaluation.deductions.filter((d) => d.isSubstituted);
  }

  /// النقص في أصنافٍ تكميلية: يُصرف المتاح وحده — تحذيرٌ لا يمنع.
  get partials(): PlannedDeduction[] {
    if (this.evaluation === null) return [];
    return this.evaluation.deductions.filter(
      (d) => d.kind === DeductionKind.partial,
    );
  }

  get ok(): boolean {
    return this.error === null && this.evaluation !== null;
  }

  /// الدرجة الإجمالية: الأشدّ من أحكام السطور وقواعد الجهة.
  get decision(): RuleDecision {
    let d = IssueRules.overall(this.verdicts);
    if (this.ruleLocks.length > 0) {
      d = ruleDecisionMax(d, RuleDecision.hardLockRequiresOwnerSign);
    }
    if (this.ruleWarnings.length > 0) {
      d = ruleDecisionMax(d, RuleDecision.softWarningRequiresReason);
    }
    // تعديلٌ يدويٌّ للكمية وتكرارُ صرفٍ سابق: لا يمرّان بلا مبرر مكتوب.
    if (Object.keys(this.edits).length > 0 || this.duplicates.length > 0) {
      d = ruleDecisionMax(d, RuleDecision.softWarningRequiresReason);
    }
    return d;
  }

  /// يمكن التنفيذ (بمبرر أو توقيع إن لزما)؟
  get executable(): boolean {
    return (
      this.ok &&
      this.blockedBy === null &&
      this.editErrors.length === 0 &&
      this.evaluation!.canProceed &&
      Object.keys(this.evaluation!.totalsByItem).length > 0
    );
  }

  /// أسباب الدرجة مجموعةً للعرض.
  get decisionReasons(): string[] {
    const out: string[] = [];
    for (const v of this.verdicts) {
      for (const r of v.reasons) {
        out.push(`${v.itemName}: ${r}`);
      }
    }
    out.push(...this.ruleLocks, ...this.ruleWarnings);
    for (const d of this.duplicates) {
      out.push(d.message);
    }
    const totals = this.evaluation?.totalsByItem ?? {};
    for (const [key, val] of Object.entries(this.edits)) {
      if (Object.prototype.hasOwnProperty.call(totals, key)) {
        out.push(`كمية معدّلة يدويًا: ${this._nameOf(key)} إلى ${val}`);
      }
    }
    return out;
  }

  private _nameOf(id: string): string {
    return (
      this.evaluation?.deductions.find((d) => d.itemId === id)?.itemName ?? id
    );
  }
}

export class DispatchResult {
  readonly ok: boolean;
  readonly error: string;
  readonly issueRef: string;
  readonly dispatchId: string;

  constructor({
    ok,
    error = '',
    issueRef = '',
    dispatchId = '',
  }: {
    readonly ok: boolean;
    readonly error?: string;
    readonly issueRef?: string;
    readonly dispatchId?: string;
  }) {
    this.ok = ok;
    this.error = error;
    this.issueRef = issueRef;
    this.dispatchId = dispatchId;
  }
}

export interface WarehouseCarryEntry {
  readonly facilityName: string;
  readonly itemName: string;
  readonly carry: number;
  readonly unit: string;
}

class StaleDispatchError extends Error {
  constructor() {
    super('stale');
    this.name = 'StaleDispatchError';
  }
}

/// صرف الوجبات الذكي: من خطة الوجبات النشطة وقوة الوجبة إلى سند صرفٍ للمطبخ.
///
/// **لا يحرّك رصيدًا إلا بسند صرف** (`MovementsRepo.saveIssue`): الطلبيات لا
/// تحرّك مخزونًا، والسند هو ما يقرؤه دفتر الأرصدة وسجل المستندات والمزامنة.
/// وسجل الصرف (`meal_dispatches`) يُكتب معه في **معاملةٍ واحدة**، بعد إعادة
/// التقييم داخلها — فإن تغيّر رصيدٌ منذ عرض التقييم رُفض التنفيذ بدل أن يُخصم
/// غير ما رآه المستخدم.
export class MealDispatchRepo {
  /// ساعة الصرف — للاختبار وحده (يمنع الصرف بتاريخٍ قادم نسبةً إليها).
  static clock: () => Date = () => new Date();

  /// الإعداد المزامَن لسياسة الصرف.
  static readonly policyKey = 'rationPolicy';

  /// الإعداد المزامَن لربط المكوّنات القياسية بالأصناف.
  static readonly standardMapKey = 'standardRationMap';

  /// الإعداد المزامَن لمعيار الاستحقاق الرسمي ودورة الصرف والعبوات والتقريب.
  static readonly planConfigKey = 'rationPlanConfig';

  /// الإعداد المزامَن لتعديلات الجهة على كميات القوالب الجاهزة.
  static readonly overridesKey = 'standardOverrides';

  private _moves?: MovementsRepo;
  private _daily?: DailyRepo;
  private _plans?: MealPlanRepo;
  private _catalog?: CatalogRepo;
  private _settings?: SettingsRepo;

  constructor(readonly db: AppDatabase) {}

  private get moves(): MovementsRepo {
    return (this._moves ??= new MovementsRepo(this.db));
  }

  private get daily(): DailyRepo {
    return (this._daily ??= new DailyRepo(this.db));
  }

  private get plans(): MealPlanRepo {
    return (this._plans ??= new MealPlanRepo(this.db));
  }

  private get catalog(): CatalogRepo {
    return (this._catalog ??= new CatalogRepo(this.db));
  }

  private get settings(): SettingsRepo {
    return (this._settings ??= new SettingsRepo(this.db));
  }

  // ───────────────────────── الإعدادات

  async policy(): Promise<DispensePolicy> {
    return DispensePolicy.fromMap(
      await this.settings.read(MealDispatchRepo.policyKey),
    );
  }

  async savePolicy(
    p: DispensePolicy,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<string | null> {
    const err = p.validate();
    if (err !== null) return `✖ ${err}`;
    await this.settings.write(MealDispatchRepo.policyKey, p.toMap());
    await new AuditRepo(this.db).log({
      action: 'ration.policy',
      entityType: 'سياسة صرف الوجبات',
      summary: 'تعديل سياسة صرف الوجبات',
      details: p.toMap(),
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return null;
  }

  async standardMap(): Promise<StandardMap> {
    return StandardMap.fromMap(
      await this.settings.read(MealDispatchRepo.standardMapKey),
    );
  }

  async saveStandardMap(
    map: StandardMap,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<void> {
    await this.settings.write(MealDispatchRepo.standardMapKey, map.toMap());
    await new AuditRepo(this.db).log({
      action: 'ration.standard_map',
      entityType: 'المعايير القياسية',
      summary: `ربط المكوّنات القياسية بالأصناف (${map.linkedCount})`,
      details: { linked: map.linkedCount },
      actorEmail: actor,
    });
  }

  async rationPlanConfig(): Promise<RationPlanConfig> {
    return RationPlanConfig.fromMap(
      await this.settings.read(MealDispatchRepo.planConfigKey),
    );
  }

  async saveRationPlanConfig(
    c: RationPlanConfig,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<void> {
    await this.settings.write(MealDispatchRepo.planConfigKey, c.toMap());
    await new AuditRepo(this.db).log({
      action: 'ration.plan_config',
      entityType: 'معيار الاستحقاق',
      summary: `معيار الاستحقاق: ${c.standard?.label ?? 'يدوي'} — دورة ${c.cycle.label} — ${c.rounding.label}`,
      details: c.toMap(),
      actorEmail: actor,
    });
  }

  async standardOverrides(): Promise<StdOverrides> {
    return StdOverrides.fromMap(
      await this.settings.read(MealDispatchRepo.overridesKey),
    );
  }

  /// يحفظ تعديل قالبٍ واحد ([StdTune.none] ⇒ إعادة الافتراضي) ويُدقَّق.
  async saveTemplateTune(
    template: StdTemplate,
    tune: StdTune,
    { actor = '' }: { readonly actor?: string } = {},
  ): Promise<string | null> {
    const err = tune.validate();
    if (err !== null) return `✖ ${err}`;
    const next = (await this.standardOverrides()).with_(template, tune);
    await this.settings.write(MealDispatchRepo.overridesKey, next.toMap());
    await new AuditRepo(this.db).log({
      action: 'ration.template_tune',
      entityType: 'كميات القوالب',
      summary: tune.isDefault
        ? `إعادة كميات ${template.label} إلى الافتراضي`
        : `تعديل كميات ${template.label} (نسبة ${Math.round(tune.pct)}٪، ${Object.keys(tune.qty).length} كمية مخصّصة)`,
      details: { template: template.name, ...tune.toMap() },
      risk: AuditRepo.riskHigh,
      actorEmail: actor,
    });
    return null;
  }

  // ───────────────────────── المرحَّل وما صُرف

  /// بداية نافذة المرحَّل: أول الشهر أو بعد آخر جردٍ معتمد للمستودع.
  async carryWindow(warehouse: string, date: string): Promise<string> {
    const closed = await this.db
      .select(this.db.stocktakes)
      .where((t) => t.warehouse.equals(warehouse).and(t.status.equals('CLOSED')))
      .orderBy([(t) => OrderingTerm.desc(t.closedDate)])
      .limit(1)
      .getSingleOrNull();
    return FractionCarry.window(date, {
      lastStocktakeClosed: closed?.closedDate ?? '',
    });
  }

  /// المرحَّل للمطبخ من كل صنف حتى [date]: آخر `carryOut` له داخل النافذة.
  async carryOf(
    facilityId: string,
    warehouse: string,
    date: string,
  ): Promise<Record<string, number>> {
    const from = await this.carryWindow(warehouse, date);
    let heads = await this.db
      .select(this.db.mealDispatches)
      .where((t) =>
        t.facilityId
          .equals(facilityId)
          .and(t.warehouse.equals(warehouse))
          .and(t.date.isBiggerOrEqualValue(from))
          .and(t.date.isSmallerOrEqualValue(date)),
      )
      .orderBy([
        (t) => OrderingTerm.asc(t.date),
        (t) => OrderingTerm.asc(t.createdAt),
      ])
      .get();
    if (heads.length === 0) return {};
    // صرفٌ أُلغي سنده لم يحدث: لا يُرحَّل منه كسر.
    const refs = Array.from(
      new Set(heads.map((h) => h.issueRef).filter((r) => r.length > 0)),
    );
    const dead = new Set<string>();
    if (refs.length > 0) {
      const deadRows = await this.db
        .select(this.db.issues)
        .where((t) =>
          t.refNo
            .isIn(refs)
            .and(t.status.isIn(['DRAFT', 'ORDER', 'CANCELLED', 'REJECTED'])),
        )
        .get();
      for (const row of deadRows) {
        dead.add(row.refNo);
      }
    }
    heads = heads.filter((h) => !dead.has(h.issueRef));
    if (heads.length === 0) return {};
    const order = new Map<string, number>();
    heads.forEach((h, i) => order.set(h.id, i));
    const lines = await this.db
      .select(this.db.mealDispatchLines)
      .where((t) => t.dispatchId.isIn(Array.from(order.keys())))
      .get();
    lines.sort(
      (a, b) => (order.get(a.dispatchId) ?? 0) - (order.get(b.dispatchId) ?? 0),
    );
    const out: Record<string, number> = {};
    for (const l of lines) {
      out[l.itemId] = l.carryOut;
    }
    for (const key of Object.keys(out)) {
      if (out[key] <= 0) delete out[key];
    }
    return out;
  }

  /// ما صُرف للمرفق في اليوم من كل صنف بسندات صرفٍ نافذة (بوحدة الأساس).
  ///
  /// من سندات الصرف لا من سجل الوجبات: صرفٌ يدوي من شاشة الصرف يحسب على
  /// استحقاق اليوم كصرف الوجبات.
  async issuedTo(
    facilityId: string,
    date: string,
  ): Promise<Record<string, number>> {
    const rows = await this.db
      .select(this.db.issues)
      .where((t) =>
        t.facilityId
          .equals(facilityId)
          .and(t.date.equals(date))
          .and(t.status.isNotIn(['DRAFT', 'ORDER', 'CANCELLED', 'REJECTED'])),
      )
      .get();
    const out: Record<string, number> = {};
    for (const r of rows) {
      out[r.itemId] = (out[r.itemId] ?? 0) + r.baseQty;
    }
    return out;
  }

  recent({
    facilityId = '',
    limit = 50,
  }: {
    readonly facilityId?: string;
    readonly limit?: number;
  } = {}): Promise<MealDispatch[]> {
    const q = this.db.select(this.db.mealDispatches);
    if (facilityId.length > 0) q.where((t) => t.facilityId.equals(facilityId));
    q.orderBy([
      (t) => OrderingTerm.desc(t.date),
      (t) => OrderingTerm.desc(t.createdAt),
    ]);
    q.limit(limit);
    return q.get();
  }

  /// اسم الوجبة («الغداء») لسند صرفٍ كُتب من «صرف الوجبات»، أو فارغ لسندٍ عادي.
  async mealLabelOfIssue(issueRef: string): Promise<string> {
    if (issueRef.length === 0) return '';
    const row = await this.db
      .select(this.db.mealDispatches)
      .where((t) => t.issueRef.equals(issueRef))
      .getSingleOrNull();
    return row === null ? '' : MealType.label(row.mealType);
  }

  linesOf(dispatchId: string): Promise<MealDispatchLine[]> {
    return this.db
      .select(this.db.mealDispatchLines)
      .where((t) => t.dispatchId.equals(dispatchId))
      .get();
  }

  // ───────────────────────── التقييم

  /// يبني تقييم صرف وجبة. [headcount] `null` ⇒ قوة الوجبة المحفوظة أو قوة اليوم.
  async prepare({
    facilityId,
    date,
    mealType,
    warehouse,
    headcount = null,
    planId = '',
    policyOverride = null,
    addCarried = false,
    edits = {},
    unitMode = DispenseUnitMode.auto,
  }: {
    readonly facilityId: string;
    readonly date: string;
    readonly mealType: string;
    readonly warehouse: string;
    readonly headcount?: number | null;
    readonly planId?: string;
    readonly policyOverride?: DispensePolicy | null;
    readonly addCarried?: boolean;
    readonly edits?: Readonly<Record<string, number>>;
    readonly unitMode?: DispenseUnitMode;
  }): Promise<DispatchPreview> {
    if (facilityId.length === 0) {
      return DispatchPreview.failed('اختر المطبخ أو الفرن');
    }
    if (warehouse.length === 0) {
      return DispatchPreview.failed('اختر المستودع المصروف منه');
    }
    if (_tryParseDateTime(date) === null) {
      return DispatchPreview.failed('تاريخ غير صالح');
    }
    const now = MealDispatchRepo.clock();
    const today = `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (_compareCodeUnits(date, today) > 0) {
      // صرف الغد يخصم اليوم مخزونًا لم يُستهلك، ويُفتح به استحقاق يومٍ لم يبدأ.
      return DispatchPreview.failed(
        'لا صرف بتاريخٍ قادم — اختر اليوم أو تاريخًا سابقًا',
      );
    }
    const facility = (await this.catalog.facilities()).find(
      (f) => f.id === facilityId,
    );
    if (facility === undefined) {
      return DispatchPreview.failed('المرفق غير موجود');
    }

    const full =
      planId.length > 0
        ? await this.plans.byId(planId)
        : await this.plans.activeOn(date, { facilityId });
    if (full === null) {
      return DispatchPreview.failed(
        'لا خطة وجبات نشطة تغطي هذا اليوم لهذا المرفق',
      );
    }
    if (!full.span.contains(date)) {
      return DispatchPreview.failed('التاريخ خارج مدى الخطة');
    }
    const mealEntries = full.domainEntries.filter(
      (e) => e.entryDate === date && e.mealType === mealType,
    );
    if (mealEntries.length === 0) {
      return DispatchPreview.failed(
        `لا مكوّنات لوجبة ${MealType.label(mealType)} في الخطة «${full.plan.name}» لهذا اليوم`,
      );
    }

    const policy = policyOverride ?? (await this.policy());
    const calc = await this.daily.calculator();
    const meals = await this.daily.mealStrength(facilityId, date, { calc });
    const persons = headcount ?? meals.forMeal(mealType);
    if (persons <= 0) {
      return DispatchPreview.failed(
        'قوة الوجبة صفر — سجّل التفريدة أو أدخل عدد الحاضرين',
      );
    }
    if (persons > 100000 || Number.isNaN(persons)) {
      return DispatchPreview.failed('عدد الحاضرين غير معقول — راجع الرقم');
    }

    const balances = await this.moves.balances({ warehouse });
    const carry = await this.carryOf(facilityId, warehouse, date);
    const items: Record<string, Item> = {};
    for (const i of await this.catalog.items()) {
      items[i.id] = i;
    }
    const ents: Record<string, Awaited<ReturnType<DailyRepo['entitlements']>>[number]> = {};
    for (const e of await this.daily.entitlements()) {
      ents[e.itemId] = e;
    }

    const packOf = (itemId: string) => this._packOf(items[itemId]);

    const bom: BomItemEntry[] = [];
    for (const e of mealEntries) {
      const scale = ents[e.itemId];
      // الخطة تُخفِّف ولا تُشدِّد: سطرٌ تكميليٌّ في الخطة أو صنفٌ تكميليٌّ في المقرر ⇒ تكميلي.
      const critical = e.isCritical && (scale?.isCritical ?? true);
      let subId: string | null = null;
      let subName: string | null = null;
      let subUnit: string | null = null;
      let subQty: number | null = null;
      if (e.hasSubstitute) {
        subId = e.substituteItemId;
        subName = e.substituteItemName;
        subUnit = items[subId]?.baseUnit ?? e.substituteUnitName;
        subQty = e.substituteBaseQtyPerPerson;
      } else if (
        scale !== undefined &&
        scale.substituteItemId.length > 0 &&
        scale.substituteRatio > 0
      ) {
        subId = scale.substituteItemId;
        subName =
          scale.substituteItemName.length === 0
            ? (items[subId]?.name ?? null)
            : scale.substituteItemName;
        subUnit = items[subId]?.baseUnit ?? null;
        subQty = e.baseQtyPerPerson * scale.substituteRatio;
      }
      const pack = packOf(e.itemId);
      const subPack = subId === null ? { factor: 1.0, unit: '' } : packOf(subId);
      bom.push(
        new BomItemEntry({
          itemId: e.itemId,
          itemName: items[e.itemId]?.name ?? e.itemName,
          unit: items[e.itemId]?.baseUnit ?? e.unitName,
          qtyPerPerson: e.baseQtyPerPerson,
          currentStock: balances[e.itemId] ?? 0,
          isCritical: critical,
          substituteItemId: subId,
          substituteItemName: subName ?? subId,
          substituteUnit: subUnit,
          substituteQtyPerPerson: subQty,
          substituteStock: subId === null ? null : (balances[subId] ?? 0),
          carryIn: carry[e.itemId] ?? 0,
          packFactor: pack.factor,
          packUnit: pack.unit,
          substituteCarryIn: subId === null ? 0 : (carry[subId] ?? 0),
          substitutePackFactor: subPack.factor,
          substitutePackUnit: subPack.unit,
        }),
      );
    }

    const computed = SmartRationDispenserLogic.evaluateMealBom({
      bomItems: bom,
      headcount: persons,
      wastePercentage: policy.wasteFraction,
      policy,
      addCarried,
    });

    // ── تعديل الكميات: صنفٌ موجود في الصرف، بكميةٍ موجبة لا تتجاوز رصيده.
    const computedTotals = computed.totalsByItem;
    const okEdits: Record<string, number> = {};
    const editErrors: string[] = [];
    for (const [key, val] of Object.entries(edits)) {
      const was = computedTotals[key];
      if (was === undefined) continue;
      const name = items[key]?.name ?? key;
      if (Number.isNaN(val) || val <= 0) {
        editErrors.push(`كمية «${name}» يجب أن تكون أكبر من صفر`);
      } else if (val > (balances[key] ?? 0) + 1e-9) {
        editErrors.push(
          `كمية «${name}» (${val}) تتجاوز رصيد المستودع (${balances[key] ?? 0})`,
        );
      } else if (Math.abs(val - was) > 1e-9) {
        okEdits[key] = SmartRationDispenserLogic.round3(val);
      }
    }
    const evaluation = computed.withEdits(okEdits);

    // ── الدرجات الثلاث لكل صنفٍ يُخصم.
    const dayStrength = meals.dayTotal;
    const strengthNow = StockForecasting.currentStrength(calc, date);
    const planDaily = MealPlanCalc.dailyPerPerson(full.domainEntries, full.span);
    const limitRows = await this.db
      .select(this.db.warehouseStockLimits)
      .where((t) => t.warehouseName.equals(warehouse))
      .get();
    const limits: Record<string, (typeof limitRows)[number]> = {};
    for (const l of limitRows) {
      limits[l.itemId] = l;
    }
    const already = await this.issuedTo(facilityId, date);
    const verdicts: IssueVerdict[] = [];
    for (const [itemId, issuedVal] of Object.entries(evaluation.totalsByItem)) {
      const scale = ents[itemId];
      const scaleDaily =
        scale === undefined
          ? 0.0
          : new DomainEntitlement({
              itemId: scale.itemId,
              qtyPerPerson: scale.qtyPerPerson,
              measureFactor: scale.measureFactor,
            }).dailyBaseRate;
      const perPerson = planDaily[itemId] ?? scaleDaily;
      const levels = WarehouseLimits.supplyLevels({
        dailyPerPerson: perPerson,
        strength: strengthNow > 0 ? strengthNow : dayStrength,
        staticMin: limits[itemId]?.minStock ?? 0,
        supplyDays: policy.supplyDays,
        criticalDays: policy.criticalDays,
      });
      verdicts.push(
        IssueRules.judge(
          new IssueLineCheck({
            itemId,
            itemName: items[itemId]?.name ?? itemId,
            issuedBase: issuedVal,
            balanceBefore: balances[itemId] ?? 0,
            reorderLevel: levels.reorderLevel,
            criticalLevel: levels.criticalLevel,
            entitledBase:
              scaleDaily > 0 && dayStrength > 0
                ? IssueRules.round3(scaleDaily * dayStrength)
                : null,
            alreadyIssuedBase: already[itemId] ?? 0,
          }),
          { softExcessPct: policy.softExcessPct },
        ),
      );
    }

    const lines = this._docLines(evaluation, items, unitMode);
    const duplicates = await this._duplicatesOf({
      facilityId,
      facilityName: facility.name,
      facilityType: facility.fType,
      warehouse,
      date,
      mealType,
      totals: evaluation.totalsByItem,
    });
    const rules =
      lines.length === 0
        ? { blocked: null, locks: [] as string[], warnings: [] as string[] }
        : await this.moves.ruleCheck(warehouse, lines);

    return new DispatchPreview({
      facilityId,
      facilityName: facility.name,
      facilityType: facility.fType,
      date,
      mealType,
      warehouse,
      headcount: persons,
      dayStrength,
      policy,
      plan: full.plan,
      bom,
      evaluation,
      verdicts,
      ruleWarnings: rules.warnings,
      ruleLocks: rules.locks,
      blockedBy: rules.blocked,
      addCarried,
      carryAlerts: this._alertsOf(carry, items),
      unitMode,
      edits: okEdits,
      editErrors,
      duplicates,
    });
  }

  /// الوحدة الافتراضية للصنف: وحدة التقارير إن عُيّنت ومعرّفةٌ في وحداته، وإلا أكبرها.
  private _defaultUnitOf(it: Item): { readonly factor: number; readonly unit: string } {
    if (it.reportUnit.length > 0) {
      for (const u of this.catalog.unitsOf(it)) {
        if (u.name === it.reportUnit && u.factor > 0) {
          return { factor: u.factor, unit: u.name };
        }
      }
    }
    return this._packOf(it);
  }

  /// سندات هذا المرفق في اليوم التي تعارض الصرف: الوجبة نفسها صُرفت، أو الأصناف
  /// والكميات نفسها صُرفت (من «صرف الوجبات» أو من شاشة الصرف العادية).
  private async _duplicatesOf({
    facilityId,
    facilityName,
    facilityType,
    warehouse,
    date,
    mealType,
    totals,
  }: {
    readonly facilityId: string;
    readonly facilityName: string;
    readonly facilityType: string;
    readonly warehouse: string;
    readonly date: string;
    readonly mealType: string;
    readonly totals: Readonly<Record<string, number>>;
  }): Promise<DispatchDuplicate[]> {
    const out = new Map<string, DispatchDuplicate>();
    const label = `${facilityName} (${facilityType.toUpperCase() === 'KITCHEN' ? 'مطبخ' : 'فرن'})`;
    const identical = await duplicateIssues(this.db, {
      warehouse,
      date,
      baseTotals: totals,
      facilityId,
      recipientDisplay: label,
    });
    for (const d of identical) {
      out.set(
        d.refNo,
        new DispatchDuplicate({
          issueRef: d.refNo,
          identical: true,
          message: `صُرفت الأصناف نفسها بالكميات نفسها في التاريخ نفسه من المستودع نفسه إلى ${facilityName} (السند ${d.refNo})`,
        }),
      );
    }
    const sameMeal = await this.db
      .select(this.db.mealDispatches)
      .where((t) =>
        t.facilityId
          .equals(facilityId)
          .and(t.date.equals(date))
          .and(t.mealType.equals(mealType)),
      )
      .get();
    if (sameMeal.length > 0) {
      const refs = Array.from(
        new Set(sameMeal.map((h) => h.issueRef).filter((r) => r.length > 0)),
      );
      const live = new Set<string>();
      if (refs.length > 0) {
        const liveRows = await this.db
          .select(this.db.issues)
          .where((t) =>
            t.refNo
              .isIn(refs)
              .and(t.status.isNotIn(['DRAFT', 'ORDER', 'CANCELLED', 'REJECTED'])),
          )
          .get();
        for (const row of liveRows) {
          live.add(row.refNo);
        }
      }
      for (const h of sameMeal) {
        if (!live.has(h.issueRef) || out.has(h.issueRef)) continue;
        out.set(
          h.issueRef,
          new DispatchDuplicate({
            issueRef: h.issueRef,
            identical: false,
            message: `سبق صرف وجبة ${MealType.label(mealType)} إلى ${facilityName} في هذا اليوم (السند ${h.issueRef})`,
          }),
        );
      }
    }
    return Array.from(out.values());
  }

  /// عبوة صرف الصنف: أكبر وحداته معاملًا، وإلا وحدة الأساس.
  private _packOf(
    it: Item | undefined,
  ): { readonly factor: number; readonly unit: string } {
    if (it === undefined) return { factor: 1, unit: '' };
    let best = { factor: 1.0, unit: it.baseUnit };
    for (const u of this.catalog.unitsOf(it)) {
      if (u.factor > best.factor) best = { factor: u.factor, unit: u.name };
    }
    return best;
  }

  private _alertsOf(
    carry: Readonly<Record<string, number>>,
    items: Readonly<Record<string, Item>>,
  ): CarryAlert[] {
    return CarryAlert.from(carry, {
      packOf: (id) => {
        const it = items[id];
        const p = this._packOf(it);
        return {
          name: it?.name ?? id,
          unit: it?.baseUnit ?? '',
          factor: p.factor,
          packUnit: p.unit,
        };
      },
    });
  }

  /// ما تجمّع للمطبخ عبواتٍ كاملة من الكسور المرحّلة حتى [date] — يُنبَّه إليه
  /// الأمين عند فتح الصرف، قبل أن يُقيِّم.
  async carryAlerts(
    facilityId: string,
    warehouse: string,
    date: string,
  ): Promise<CarryAlert[]> {
    if (facilityId.length === 0 || warehouse.length === 0) return [];
    const carry = await this.carryOf(facilityId, warehouse, date);
    if (Object.keys(carry).length === 0) return [];
    const items: Record<string, Item> = {};
    for (const i of await this.catalog.items()) {
      items[i.id] = i;
    }
    return this._alertsOf(carry, items);
  }

  /// المرحَّل الحيّ لمطابخ مستودعٍ حتى [date] — يُعرض في الجرد: اعتماده يُصفّره.
  async carriesInWarehouse(
    warehouse: string,
    date: string,
  ): Promise<WarehouseCarryEntry[]> {
    if (warehouse.length === 0) return [];
    const dispatches = await this.db
      .select(this.db.mealDispatches)
      .where((t) => t.warehouse.equals(warehouse))
      .get();
    const facilities = new Map<string, string>();
    for (const h of dispatches) {
      facilities.set(h.facilityId, h.facilityName);
    }
    const items: Record<string, Item> = {};
    for (const i of await this.catalog.items()) {
      items[i.id] = i;
    }
    const out: WarehouseCarryEntry[] = [];
    for (const [fId, fName] of facilities.entries()) {
      const carry = await this.carryOf(fId, warehouse, date);
      for (const [itemId, val] of Object.entries(carry)) {
        out.push({
          facilityName: fName,
          itemName: items[itemId]?.name ?? itemId,
          carry: val,
          unit: items[itemId]?.baseUnit ?? '',
        });
      }
    }
    return out;
  }

  /// سطور سند الصرف: سطرٌ لكل صنف. بالعبوات الكاملة يُكتب بالعبوة (٢ كرتون)
  /// لا بالأساس (٤٨ علبة)، فيُطبع السند كما يُسلَّم.
  private _docLines(
    ev: RationDispenseEvaluation,
    items: Readonly<Record<string, Item>>,
    mode: DispenseUnitMode = DispenseUnitMode.auto,
  ): DocLineInput[] {
    const out: DocLineInput[] = [];
    for (const [itemId, totalVal] of Object.entries(ev.totalsByItem)) {
      if (mode !== DispenseUnitMode.auto) {
        const it = items[itemId];
        const first = ev.deductions.find((d) => d.itemId === itemId)!;
        const noteSet = new Set<string>();
        for (const d of ev.deductions) {
          if (d.itemId === itemId && d.actualDeducted > 0) noteSet.add(d.note);
        }
        const notes0 = Array.from(noteSet).join(' • ');
        const u =
          mode === DispenseUnitMode.itemDefault && it !== undefined
            ? this._defaultUnitOf(it)
            : { factor: 1.0, unit: it?.baseUnit ?? first.unit };
        out.push(
          new DocLineInput({
            itemId,
            itemCode: it?.code ?? '',
            itemName: it?.name ?? first.itemName,
            unitName: u.unit,
            factor: u.factor,
            qty: IssueRules.round3(totalVal / u.factor),
            notes: notes0,
          }),
        );
        continue;
      }
      const ds = ev.deductions.filter(
        (d) => d.itemId === itemId && d.actualDeducted > 0,
      );
      const it = items[itemId];
      const packs = ds.reduce((a, d) => a + d.packs, 0);
      const pack = ds.length === 0 ? '' : ds[0].packUnit;
      const packFactor = packs > 0 ? IssueRules.round3(totalVal / packs) : 1.0;
      const byPack =
        packs > 0 &&
        ds.every((d) => d.packs > 0) &&
        pack.length > 0 &&
        packFactor > 1;
      const notes = Array.from(new Set(ds.map((d) => d.note))).join(' • ');
      out.push(
        new DocLineInput({
          itemId,
          itemCode: it?.code ?? '',
          itemName: it?.name ?? ds[0].itemName,
          unitName: byPack ? pack : (it?.baseUnit ?? ds[0].unit),
          factor: byPack ? packFactor : 1,
          qty: byPack ? packs : totalVal,
          notes,
        }),
      );
    }
    return out;
  }

  // ───────────────────────── التنفيذ

  /// ينفّذ صرف الوجبة: سند صرفٍ مكتمل إلى المرفق + سجل الصرف، في معاملةٍ واحدة.
  ///
  /// • تنبيه ⇒ [reason] إلزامي (يُدقَّق `high`).
  /// • قفل ⇒ [reason] إلزامي **و** المُجيز يملك توقيع الآمر (`ESignPolicy.canSign`:
  ///   المالك أو منحٌ صريح، ولا يرثه المدير) **و** مفتاح التوقيع على هذا الجهاز؛
  ///   يُختم التجاوز بتوقيع `IMD2` على مرجع السند وسطوره (يُدقَّق `critical`).
  ///
  /// المُجيز [signer] — الآمر الذي تحقّق `AuthService.verifySigner` من كلمة مروره
  /// على جلسة الأمين (رقابة مزدوجة) — وإلا فالمنفِّذ نفسه [actor] إن ملك التوقيع.
  /// يُسجَّل الاثنان: من نفّذ ومن أجاز.
  async execute({
    preview,
    reason = '',
    actor = null,
    permissions = {},
    signer = null,
    signerPermissions = {},
  }: {
    readonly preview: DispatchPreview;
    readonly reason?: string;
    readonly actor?: User | null;
    readonly permissions?: Record<string, unknown>;
    readonly signer?: User | null;
    readonly signerPermissions?: Record<string, unknown>;
  }): Promise<DispatchResult> {
    if (!preview.executable) {
      return new DispatchResult({
        ok: false,
        error:
          preview.blockedBy ??
          (preview.error !== null
            ? `✖ ${preview.error}`
            : '✖ لا يمكن تنفيذ هذا الصرف — راجع العجز الأساسي'),
      });
    }
    const decision = preview.decision;
    const why = reason.trim();
    if (decision !== RuleDecision.pass && why.length < 5) {
      return new DispatchResult({
        ok: false,
        error: '✖ اكتب مبرّر التجاوز (خمسة أحرف على الأقل)',
      });
    }
    const actorEmail = actor?.email ?? '';
    const ref = await this.moves.nextRef('issues', 'ص-');
    let token = '';
    const authorizer = signer ?? actor;
    const authorizerEmail = authorizer?.email ?? '';
    if (decision === RuleDecision.hardLockRequiresOwnerSign) {
      const perms = signer !== null ? signerPermissions : permissions;
      if (
        authorizer === null ||
        !ESignPolicy.canSign({ role: authorizer.role, permissions: perms })
      ) {
        return new DispatchResult({
          ok: false,
          error:
            '✖ الصرف يمسّ المخزون الحرج أو يتجاوز السقف — يلزمه توقيع الآمر (المالك أو من مُنح «التوقيع الإلكتروني — اعتماد»)',
        });
      }
      const signed = await new ESign(this.db).sign({
        docRef: ref,
        payload: MealDispatchRepo._overridePayload(
          preview,
          why,
          authorizerEmail,
          actorEmail,
        ),
      });
      if (signed === null) {
        return new DispatchResult({
          ok: false,
          error:
            '✖ لا مفتاح توقيعٍ للآمر على هذا الجهاز — أنشئه من الإعدادات ▸ التوقيع الإلكتروني',
        });
      }
      token = signed;
    }

    const dispatchId = Ids.next('mdp');
    let failure: string | null = null;
    try {
      await this.db.transaction(async () => {
        // إعادة التقييم داخل المعاملة: ما يُخصم هو ما عُرض، أو لا شيء.
        const fresh = await this.prepare({
          facilityId: preview.facilityId,
          date: preview.date,
          mealType: preview.mealType,
          warehouse: preview.warehouse,
          headcount: preview.headcount,
          planId: preview.plan?.id ?? '',
          policyOverride: preview.policy,
          addCarried: preview.addCarried,
          edits: preview.edits,
          unitMode: preview.unitMode,
        });
        if (
          !fresh.executable ||
          !MealDispatchRepo._sameTotals(
            fresh.evaluation!.totalsByItem,
            preview.evaluation!.totalsByItem,
          )
        ) {
          throw new StaleDispatchError();
        }
        if (fresh.decision > decision) throw new StaleDispatchError();
        const items: Record<string, Item> = {};
        for (const i of await this.catalog.items()) {
          items[i.id] = i;
        }
        const lines = this._docLines(fresh.evaluation!, items, fresh.unitMode);
        const label = `${fresh.facilityName} (${fresh.facilityType.toUpperCase() === 'KITCHEN' ? 'مطبخ' : 'فرن'})`;
        const res = await this.moves.saveIssue({
          warehouse: fresh.warehouse,
          recipientDisplay: label,
          date: fresh.date,
          lines,
          targetType: IssueTarget.facility,
          facilityId: fresh.facilityId,
          soldierCount: fresh.headcount,
          durationDays: 1,
          refNo: ref,
          notes:
            `صرف وجبة ${MealType.label(fresh.mealType)} من خطة «${fresh.plan?.name ?? ''}» ` +
            `(${Math.round(fresh.headcount)} فردًا)${why.length === 0 ? '' : ` — المبرر: ${why}`}`,
          createdBy: actorEmail,
          actor,
          allowRuleLocks: token.length > 0,
        });
        if (!res.ok) {
          failure = res.error;
          throw new StaleDispatchError();
        }
        await this.db.into(this.db.mealDispatches).insert(
          MealDispatchesCompanion.insert({
            id: dispatchId,
            issueRef: Value.of(res.refNo),
            planId: Value.of(fresh.plan?.id ?? ''),
            planName: Value.of(fresh.plan?.name ?? ''),
            facilityId: Value.of(fresh.facilityId),
            facilityName: Value.of(fresh.facilityName),
            warehouse: Value.of(fresh.warehouse),
            date: Value.of(fresh.date),
            mealType: Value.of(fresh.mealType),
            headcount: Value.of(fresh.headcount),
            wastePct: Value.of(fresh.policy.wastePct),
            wholePacks: Value.of(fresh.policy.wholePacks),
            decision: Value.of(MealDispatchRepo._decisionCode(decision)),
            reason: Value.of(why),
            warnings: Value.of(
              JSON.stringify([
                ...fresh.evaluation!.warnings,
                ...fresh.decisionReasons,
              ]),
            ),
            overrideBy: Value.of(token.length === 0 ? '' : authorizerEmail),
            overrideToken: Value.of(token),
            createdBy: Value.of(actorEmail),
          }),
        );
        for (let i = 0; i < fresh.evaluation!.deductions.length; i++) {
          const d = fresh.evaluation!.deductions[i];
          await this.db.into(this.db.mealDispatchLines).insert(
            MealDispatchLinesCompanion.insert({
              id: Ids.natural('mdl', [dispatchId, i]),
              dispatchId,
              itemId: Value.of(d.itemId),
              itemName: Value.of(d.itemName),
              unitName: Value.of(d.unit),
              requiredBase: Value.of(d.requiredQty),
              issuedBase: Value.of(d.actualDeducted),
              carryIn: Value.of(d.carryIn),
              carryOut: Value.of(d.carryOut),
              kind: Value.of(d.kind),
              isCritical: Value.of(d.isCritical),
              substituteForId: Value.of(d.substituteForId),
              substituteForName: Value.of(d.substituteForName),
              note: Value.of(d.note),
            }),
          );
        }
      });
    } catch (err) {
      if (err instanceof StaleDispatchError) {
        return new DispatchResult({
          ok: false,
          error:
            failure ??
            '✖ تغيّر الرصيد أو الخطة منذ التقييم — أعد التقييم ثم نفّذ',
        });
      }
      throw err;
    }

    const details: Record<string, unknown> = {
      dispatchId,
      issueRef: ref,
      planId: preview.plan?.id ?? '',
      date: preview.date,
      meal: preview.mealType,
      decision: MealDispatchRepo._decisionCode(decision),
      reasons: preview.decisionReasons,
      substitutions: preview.evaluation!.deductions
        .filter((d) => d.isSubstituted)
        .map((d) => `${d.substituteForName} ← ${d.itemName}`),
      executedBy: actorEmail,
      unitMode: preview.unitMode,
    };
    if (why.length > 0) details['reason'] = why;
    if (token.length > 0) details['signedBy'] = authorizerEmail;
    if (preview.addCarried) details['addedCarried'] = true;
    if (Object.keys(preview.edits).length > 0) {
      details['editedQty'] = preview.edits;
    }
    if (preview.duplicates.length > 0) {
      details['duplicateOf'] = preview.duplicates.map((d) => d.issueRef);
    }

    const risk =
      decision === RuleDecision.pass
        ? 'sensitive'
        : decision === RuleDecision.softWarningRequiresReason
          ? AuditRepo.riskHigh
          : 'critical';

    await new AuditRepo(this.db).log({
      action:
        token.length > 0
          ? 'ration.dispatch.override'
          : decision === RuleDecision.pass
            ? 'ration.dispatch'
            : 'ration.dispatch.soft',
      entityType: 'صرف الوجبات',
      summary:
        `صرف وجبة ${MealType.label(preview.mealType)} إلى ${preview.facilityName} ` +
        `(${Math.round(preview.headcount)} فردًا) بالسند ${ref}`,
      details,
      risk,
      actorEmail,
    });
    return new DispatchResult({ ok: true, issueRef: ref, dispatchId });
  }

  private static _decisionCode(d: RuleDecision): string {
    switch (d) {
      case RuleDecision.pass:
        return 'pass';
      case RuleDecision.softWarningRequiresReason:
        return 'soft';
      case RuleDecision.hardLockRequiresOwnerSign:
        return 'hard';
    }
  }

  /// ما يُوقَّع عليه عند تجاوز القفل: السند كما سيُصرف وسبب التجاوز.
  private static _overridePayload(
    p: DispatchPreview,
    reason: string,
    actor: string,
    executor: string,
  ): Record<string, unknown> {
    const lines: Record<string, number> = {};
    for (const [k, v] of Object.entries(p.evaluation!.totalsByItem)) {
      lines[k] = v;
    }
    return {
      kind: 'meal-dispatch-override',
      facility: p.facilityId,
      warehouse: p.warehouse,
      date: p.date,
      meal: p.mealType,
      headcount: p.headcount,
      lines,
      reasons: p.decisionReasons,
      reason,
      by: actor,
      executedBy: executor,
    };
  }

  private static _sameTotals(
    a: Readonly<Record<string, number>>,
    b: Readonly<Record<string, number>>,
  ): boolean {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      const o = b[key];
      if (o === undefined || Math.abs(o - a[key]) > 1e-6) return false;
    }
    return true;
  }
}
