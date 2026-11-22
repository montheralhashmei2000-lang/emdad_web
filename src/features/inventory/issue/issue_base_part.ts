import { VoucherData } from '../../../core/print/voucher_print';
import type { AuthService } from '../../../core/security/auth_service';
import type { Perm } from '../../../core/security/perm';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import { ImdTextController } from '../../../core/ui/imd_form';
import type { ImdColor, ImdColors } from '../../../core/ui/imd_tokens';
import type {
  AppDatabase,
  BeneficiaryUnit,
  Facility,
  Item,
  Warehouse,
} from '../../../data/db/app_database';
import { CatalogRepo } from '../../../data/repos/catalog_repo';
import type { DailyEntitlement } from '../../../data/repos/daily_repo';
import { MovementsRepo } from '../../../data/repos/movements_repo';
import { SettingsRepo } from '../../../data/repos/settings_repo';
import { EntitlementGroups } from '../../../domain/entitlement_groups';
import type { StrengthCalculator } from '../../../domain/strength';
import { ImdDocTab, imdToday } from '../doc_kit';

let _issueRowSeq = 1;

export function issueNum(v: number): string {
  return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
}

export function issueTryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function issueTryParseInt(s: string): number | null {
  const t = s.trim();
  if (!/^-?\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
}

/// سطر صنفٍ في سند الصرف.
export class IssueRow {
  itemId: string;
  unit: string;
  readonly qty: ImdTextController;
  readonly notes: ImdTextController;
  cy: string;
  noAuto: boolean;
  readonly onEdit?: () => void;
  readonly key: string;

  private readonly _onChanged: () => void;

  constructor({
    itemId = '',
    unit = '',
    qty = null,
    notes = '',
    noAuto = false,
    onEdit,
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly qty?: number | null;
    readonly notes?: string;
    readonly noAuto?: boolean;
    readonly onEdit?: () => void;
  } = {}) {
    this.itemId = itemId;
    this.unit = unit;
    this.cy = 'EXCHANGE';
    this.noAuto = noAuto;
    this.onEdit = onEdit;
    this.key = `iss_row_${_issueRowSeq++}`;
    this.qty = new ImdTextController(qty === null ? '' : issueNum(qty));
    this.notes = new ImdTextController(notes);
    this._onChanged = () => {
      this.onEdit?.();
    };
    this.qty.addListener(this._onChanged);
    this.notes.addListener(this._onChanged);
  }

  dispose(): void {
    this.qty.removeListener(this._onChanged);
    this.notes.removeListener(this._onChanged);
    this.qty.dispose();
    this.notes.dispose();
  }
}

/// حالة الشاشة المشتركة بين أجزاء شاشة الصرف التسعة: الحقول والمستودعات ومسار المسودة.
///
/// نقلٌ حرفيّ من `_IssueBase` — وحدة تحكّم مشتركة تمنع الإغلاقات القديمة
/// وتفادي أي استيراد دائري بين الأجزاء.
export class IssueBaseState {
  readonly db: AppDatabase;
  readonly catalog: CatalogRepo;
  readonly moves: MovementsRepo;
  readonly settingsRepo: SettingsRepo;

  getAuth: () => AuthService | null;
  getPerm: () => Perm;
  getColors: () => ImdColors;
  isMounted: () => boolean;
  notify: () => void;

  /// يُربط من [issueScheduleAutosave] عند تهيئة وحدة التحكّم.
  scheduleAutosave: () => void = () => {};

  /// يُربط من [issueIsPristine] للاختبار (`debugIsPristine`).
  debugIsPristine: () => boolean = () => false;

  tab = 'form';

  // ISS
  type = 0;
  items: Item[] = [];
  units: BeneficiaryUnit[] = [];
  whs: Warehouse[] = [];
  facs: Facility[] = [];
  ents: Record<string, DailyEntitlement> = {};

  /// مجموعات الاستحقاق: صنف التفريدة الواحد وأصنافه في المخزن.
  groups: EntitlementGroups = EntitlementGroups.none;
  calc: StrengthCalculator | null = null;
  whBal: Record<string, number> = {};
  strength = 0;
  ready = false;
  busy = false;

  // النموذج
  wh = '';
  date = imdToday();
  ref = '';
  nextDue = '—';
  nextDueColor: ImdColor | null = null;
  parent = '';
  ben = '';
  fac = '';
  readonly custom = new ImdTextController();

  /// اسم المستلم ورتبته (اختياري) — يُطبع في إشعار الاستلام ويسمّي عهدة الأصول.
  readonly receiver = new ImdTextController();
  strDate = imdToday();
  readonly days = new ImdTextController('1');
  readonly notes = new ImdTextController();
  readonly rows: IssueRow[] = [];
  autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  autosavedAt: Date | null = null;
  restoringAutosave = false;

  // سندات معلّقة داخل الجلسة (تبويب «سند جديد»)
  readonly suspended: ImdDocTab<Record<string, unknown>>[] = [];
  tabSeq = 1;
  activeTabId = 0;

  constructor(
    db: AppDatabase,
    deps: {
      readonly getAuth: () => AuthService | null;
      readonly getPerm: () => Perm;
      readonly getColors: () => ImdColors;
      readonly isMounted: () => boolean;
      readonly notify: () => void;
    },
  ) {
    this.db = db;
    this.catalog = new CatalogRepo(db);
    this.moves = new MovementsRepo(db);
    this.settingsRepo = new SettingsRepo(db);
    this.getAuth = deps.getAuth;
    this.getPerm = deps.getPerm;
    this.getColors = deps.getColors;
    this.isMounted = deps.isMounted;
    this.notify = deps.notify;
  }

  get autosaveUser(): string {
    return this.getAuth()?.currentUser?.id ?? 'local';
  }

  /// مفتاح التخزين القديم في SharedPreferences (ملفٌّ نصيٌّ مقروء) — للترحيل
  /// والمسح فقط. المسودة الآن في القاعدة المشفّرة ([SettingsRepo.readIssueRecovery]).
  get legacyAutosaveKey(): string {
    return `imdad.issue.recovery.${this.autosaveUser}`;
  }

  async clearAutosave(): Promise<void> {
    await this.settingsRepo.clearIssueRecovery(this.autosaveUser);
    const prefs = await SharedPreferences.getInstance();
    await prefs.remove(this.legacyAutosaveKey);
  }

  /// أمر صرف **أصول ثابتة**: كل صنفٍ مختار فيه أصلٌ ثابت (بطاقة الصنف).
  ///
  /// يُعرف من الأصناف وحدها فلا يُختار باليد: لا قوة ولا مدة إعاشة ولا احتساب
  /// استحقاق ولا «موعد الصرف القادم» — تلك لصرف الإعاشة، والأصل عهدةٌ تُسلَّم.
  /// سندٌ بلا أصنافٍ بعد يبقى صرف إعاشة كما كان.
  get assetIssue(): boolean {
    const assetIds = new Set<string>();
    for (const i of this.items) {
      if (i.isAsset) assetIds.add(i.id);
    }
    return VoucherData.isAssetVoucher(
      this.rows.map((r) => r.itemId),
      assetIds,
    );
  }

  /// سندٌ يخلط أصولًا ثابتة بأصناف إعاشة — يُنبَّه إليه في الفحص السريع.
  get mixedAssets(): boolean {
    const assets = new Set<string>();
    for (const i of this.items) {
      if (i.isAsset) assets.add(i.id);
    }
    const ids = new Set<string>();
    for (const r of this.rows) {
      if (r.itemId.length > 0) ids.add(r.itemId);
    }
    if (ids.size === 0) return false;
    let hasAsset = false;
    let allAssets = true;
    for (const id of ids) {
      if (assets.has(id)) hasAsset = true;
      else allAssets = false;
    }
    return hasAsset && !allAssets;
  }

  newRow({
    itemId = '',
    unit = '',
    qty = null,
    notes = '',
    noAuto = false,
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly qty?: number | null;
    readonly notes?: string;
    readonly noAuto?: boolean;
  } = {}): IssueRow {
    return new IssueRow({
      itemId,
      unit,
      qty,
      notes,
      noAuto,
      onEdit: () => this.scheduleAutosave(),
    });
  }
}
