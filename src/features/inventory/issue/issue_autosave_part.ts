import { SharedPreferences } from '../../../core/security/shared_prefs';
import { imdSetText } from '../../../core/ui/imd_form';
import { showImdToast } from '../../../core/ui/imd_widgets';
import { DailyRepo, type DailyEntitlement } from '../../../data/repos/daily_repo';
import { imdToday } from '../doc_kit';
import {
  issueTryParseDouble,
  type IssueBaseState,
  type IssueRow,
} from './issue_base_part';
import { issueRefreshBal, issueWhsForCamp } from './issue_beneficiary_part';

/// تحميل النموذج والحفظ التلقائي واستعادة المسودة.
///
/// نقلٌ حرفيّ من `_IssueAutosave`.

export function issueSwitchTab(s: IssueBaseState, t: string): void {
  s.tab = t;
  s.notify();
  if (t === 'form') void issueLoadForm(s);
}

// ───────────────────────── النموذج ─────────────────────────
/// `issFetchAll()` + `issRenderForm()`
export async function issueLoadForm(s: IssueBaseState): Promise<void> {
  s.ready = false;
  s.notify();
  const perm = s.getPerm();
  const items = await s.catalog.items();
  const units = await s.catalog.units();
  const whs = (await s.catalog.warehouses()).filter((w) => perm.canWh(w.name));
  const facs = await s.catalog.facilities();
  const daily = new DailyRepo(s.db);
  const entsList = await daily.entitlements();
  const ents: Record<string, DailyEntitlement> = {};
  for (const e of entsList) ents[e.itemId] = e;
  const groups = await daily.entitlementGroups();
  const calc = await daily.calculator();
  const ref = await s.moves.nextRef('issues', 'ص-');
  if (!s.isMounted()) return;

  s.items = items;
  s.units = units;
  s.whs = whs;
  s.facs = facs;
  s.ents = ents;
  s.groups = groups;
  s.calc = calc;
  s.date = imdToday();
  s.strDate = imdToday();
  s.ref = ref;
  s.parent = '';
  s.ben = '';
  s.fac = '';
  s.custom.text = '';
  s.receiver.text = '';
  imdSetText(s.days, '1');
  s.notes.text = '';
  s.strength = 0;
  s.nextDue = '—';
  s.nextDueColor = null;
  for (const r of s.rows) {
    r.dispose();
  }
  s.rows.length = 0;
  s.rows.push(s.newRow());
  const defaultWhs = issueWhsForCamp(s, '');
  s.wh = defaultWhs.length > 0 ? defaultWhs[0].name : '';
  if (s.type === 2) s.strength = 0;
  s.ready = true;
  s.notify();

  await issueRefreshBal(s);
  await issueRestoreAutosave(s);
}

export function issueScheduleAutosave(s: IssueBaseState): void {
  if (!s.ready || s.restoringAutosave || s.tab !== 'form') return;
  if (s.autosaveTimer !== null) {
    clearTimeout(s.autosaveTimer);
    s.autosaveTimer = null;
  }
  s.autosaveTimer = setTimeout(() => {
    void issueSaveAutosave(s);
  }, 500);
  if (s.autosavedAt !== null && s.isMounted()) {
    s.autosavedAt = null;
    s.notify();
  }
}

export async function issueSaveAutosave(s: IssueBaseState): Promise<void> {
  if (!s.ready || s.restoringAutosave || s.busy || s.tab !== 'form') return;
  const snapshot: Record<string, unknown> = {
    ...issueCaptureDocSnapshot(s),
    savedAt: new Date().toISOString(),
  };
  await s.settingsRepo.writeIssueRecovery(s.autosaveUser, snapshot);
  if (s.isMounted()) {
    s.autosavedAt = new Date();
    s.notify();
  }
}

/// لقطة بيانات سند الصرف الحالي — للحفظ التلقائي وتعليق السند في تبويب.
export function issueCaptureDocSnapshot(
  s: IssueBaseState,
): Record<string, unknown> {
  return {
    type: s.type,
    ref: s.ref,
    warehouse: s.wh,
    date: s.date,
    parent: s.parent,
    beneficiary: s.ben,
    facility: s.fac,
    custom: s.custom.text,
    receiver: s.receiver.text,
    strengthDate: s.strDate,
    days: s.days.text,
    notes: s.notes.text,
    strength: s.strength,
    rows: s.rows.map((row) => ({
      item: row.itemId,
      unit: row.unit,
      qty: row.qty.text,
      notes: row.notes.text,
      cylinder: row.cy,
      noAuto: row.noAuto,
    })),
  };
}

/// يكتب لقطةً محفوظةً (تلقائية أو من تبويبٍ معلّق) رجوعًا إلى حقول النموذج.
export function issueApplySnapshot(
  s: IssueBaseState,
  data: Record<string, unknown>,
): void {
  const rawType = data['type'];
  s.type =
    typeof rawType === 'number' && Number.isFinite(rawType)
      ? Math.trunc(rawType)
      : s.type;
  // «وحدات متعددة» (3) حُذف من الشاشة: مسودةٌ محفوظةٌ عليه تعود إلى «وحدة مستفيدة».
  if (s.type === 3) s.type = 0;
  s.ref = `${data['ref'] ?? s.ref}`;
  s.wh = `${data['warehouse'] ?? s.wh}`;
  s.date = `${data['date'] ?? s.date}`;
  s.parent = `${data['parent'] ?? ''}`;
  s.ben = `${data['beneficiary'] ?? ''}`;
  s.fac = `${data['facility'] ?? ''}`;
  imdSetText(s.custom, `${data['custom'] ?? ''}`);
  imdSetText(s.receiver, `${data['receiver'] ?? ''}`);
  s.strDate = `${data['strengthDate'] ?? s.date}`;
  imdSetText(s.days, `${data['days'] ?? '1'}`);
  imdSetText(s.notes, `${data['notes'] ?? ''}`);
  const rawStr = data['strength'];
  s.strength =
    typeof rawStr === 'number' && Number.isFinite(rawStr) ? rawStr : 0;

  for (const row of s.rows) {
    row.dispose();
  }
  const savedRows = data['rows'];
  const rebuilt: IssueRow[] = [];
  if (Array.isArray(savedRows)) {
    for (const value of savedRows) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        continue;
      }
      const rec = value as Record<string, unknown>;
      const row = s.newRow({
        itemId: `${rec['item'] ?? ''}`,
        unit: `${rec['unit'] ?? ''}`,
        qty: issueTryParseDouble(`${rec['qty'] ?? ''}`),
        notes: `${rec['notes'] ?? ''}`,
        noAuto: rec['noAuto'] === true,
      });
      row.cy = `${rec['cylinder'] ?? 'EXCHANGE'}`;
      rebuilt.push(row);
    }
  }
  s.rows.length = 0;
  s.rows.push(...rebuilt);
  if (s.rows.length === 0) s.rows.push(s.newRow());
  s.notify();
}

/// النموذج ما يزال على حاله الافتراضية الفارغة تمامًا — لم يكتب المستخدم
/// حرفًا ولم يختر شيئًا بعد. هذا هو الشرط الوحيد الآمن لتطبيق استعادة
/// المسودة: أي تغييرٍ آخر يعني أن المستخدم بدأ عملًا لا يصحّ إسقاطه.
export function issueIsPristine(s: IssueBaseState): boolean {
  if (s.rows.length !== 1) return false;
  const r = s.rows[0];
  if (r.itemId.length > 0 || r.unit.length > 0) return false;
  if (r.qty.text.length > 0 || r.notes.text.length > 0) return false;
  if (r.noAuto) return false;
  if (
    s.custom.text.length > 0 ||
    s.receiver.text.length > 0 ||
    s.notes.text.length > 0
  ) {
    return false;
  }
  if (s.parent.length > 0 || s.ben.length > 0 || s.fac.length > 0) return false;
  if (s.days.text.length > 0 && s.days.text !== '1') return false;
  return true;
}

export async function issueRestoreAutosave(s: IssueBaseState): Promise<void> {
  let data: Record<string, unknown> | null =
    await s.settingsRepo.readIssueRecovery(s.autosaveUser);
  if (data === null) {
    // ترحيل مرةٍ واحدة: مسودةٌ قديمة في SharedPreferences تُنقل إلى القاعدة
    // المشفّرة ثم تُمسح من الملف النصي.
    const prefs = await SharedPreferences.getInstance();
    const raw = prefs.getString(s.legacyAutosaveKey);
    if (raw !== null) {
      await prefs.remove(s.legacyAutosaveKey);
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = { ...(parsed as Record<string, unknown>) };
          await s.settingsRepo.writeIssueRecovery(s.autosaveUser, data);
        }
      } catch {
        data = null;
      }
    }
  }
  if (data === null || !s.isMounted()) return;
  // فلا تُطبَّق الاستعادة إلا والنموذج ما يزال على حاله الافتراضية الفارغة تمامًا.
  if (!issueIsPristine(s)) return;
  s.restoringAutosave = true;
  try {
    issueApplySnapshot(s, data);
    await issueRefreshBal(s);
    const savedAtRaw = `${data['savedAt'] ?? ''}`;
    const parsedTime = savedAtRaw.length > 0 ? Date.parse(savedAtRaw) : Number.NaN;
    const savedAt = Number.isNaN(parsedTime) ? null : new Date(parsedTime);
    if (s.isMounted()) {
      s.autosavedAt = savedAt;
      s.notify();
      showImdToast('استُعيدت مسودة الصرف المحفوظة تلقائيًا');
    }
  } finally {
    s.restoringAutosave = false;
  }
}
