import { isoDay, nf } from '../../../core/ui/imd_format';
import { showImdToast } from '../../../core/ui/imd_widgets';
import type { Item, Warehouse } from '../../../data/db/app_database';
import {
  GroupAllocator,
  type EntitlementGroup,
} from '../../../domain/entitlement_groups';
import { Entitlement, EntitlementFill } from '../../../domain/entitlements';
import { IssueRules } from '../../../domain/issue_rules';
import {
  issueNum,
  issueTryParseInt,
  type IssueBaseState,
  type IssueRow,
} from './issue_base_part';

/// الرصيد والمستفيد والقوة والاستحقاق وحساب الأسطر.
///
/// نقلٌ حرفيّ من `_IssueBeneficiary`.

export async function issueRefreshBal(s: IssueBaseState): Promise<void> {
  // بلا مستودع محدد: إجمالي مستودعات نطاق المستخدم من دفتر الحركات نفسه —
  // لا عمود `items.qty` القديم الذي لا يعرف المستودعات ولا الحركات.
  const b = await s.moves.balances({
    warehouse: s.wh,
    scope: s.getPerm().scope,
  });
  if (!s.isMounted()) return;
  s.whBal = b;
  s.notify();
}

/// `issWhOptionsFor(campId)` — المستودعات التي تغذي المعسكر، وإلا الكل.
export function issueWhsForCamp(s: IssueBaseState, campId: string): Warehouse[] {
  if (campId.length === 0) return s.whs;
  const f = s.whs.filter((w) => issueFeeds(s, w, campId));
  return f.length > 0 ? f : s.whs;
}

export function issueFeeds(
  s: IssueBaseState,
  w: Warehouse,
  campId: string,
): boolean {
  return w.feedsAllCamps || s.catalog.campsOf(w).includes(campId);
}

export function issueFindItem(s: IssueBaseState, id: string): Item | null {
  return s.items.find((x) => x.id === id) ?? null;
}

export function issueSetType(s: IssueBaseState, t: number): void {
  s.type = t;
  if (t === 2) {
    s.strength = 0;
    s.nextDue = '—';
    s.nextDueColor = null;
  }
  s.notify();
  s.scheduleAutosave();
  void issueFetchStrength(s);
}

export function issueOnParent(s: IssueBaseState, pid: string): void {
  s.parent = pid;
  const opts = issueWhsForCamp(s, pid);
  if (!opts.some((w) => w.name === s.wh)) {
    s.wh = opts.length > 0 ? opts[0].name : '';
  }
  s.ben = '';
  s.strength = 0;
  s.nextDue = '—';
  s.nextDueColor = null;
  s.notify();
  s.scheduleAutosave();
  void issueRefreshBal(s);
}

export async function issueOnBen(s: IssueBaseState, uid: string): Promise<void> {
  s.ben = uid;
  s.notify();
  s.scheduleAutosave();
  if (s.type !== 0) return;
  if (uid.length === 0) {
    s.strength = 0;
    s.nextDue = '—';
    s.nextDueColor = null;
    s.notify();
    return;
  }
  await issueFetchStrength(s);
  await issueCheckNextDue(s, uid);
}

/// `issFetchStrength()` (نسخة strength-fix.js)
export async function issueFetchStrength(s: IssueBaseState): Promise<void> {
  if (s.type !== 0 && s.type !== 1) return;
  const calc = s.calc;
  if (calc === null) return;
  const date = s.strDate.length > 0 ? s.strDate : s.date;
  let total: number;
  if (s.type === 0) {
    if (s.ben.length === 0) return;
    total = calc.unitStrengthOn(s.ben, date);
  } else {
    if (s.fac.length === 0) return;
    total = calc.facilityStrengthOn(s.fac, date);
  }
  s.strength = total;
  s.notify();
  issueRecalcAll(s);
}

/// `issCheckNextDue(unitId)` — الحساب في [IssueRules.nextDue].
export async function issueCheckNextDue(
  s: IssueBaseState,
  unitId: string,
): Promise<void> {
  const rows = [...(await s.moves.completedIssuesOfUnit(unitId))];
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (!s.isMounted()) return;
  const due = IssueRules.nextDue(
    rows.map((v) => ({
      date: v.date.length > 0 ? v.date : isoDay(v.createdAt),
      durationDays: v.durationDays,
    })),
    new Date(),
  );
  const c = s.getColors();
  if (!due.hasHistory) {
    s.nextDue = 'لا يوجد صرف سابق';
    s.nextDueColor = c.success;
    s.notify();
    return;
  }
  const date = due.date;
  if (date === null) return;
  const str = isoDay(date);
  if (due.overdue) {
    s.nextDue = `⚠️ متأخر! كان يجب الصرف في ${str}`;
    s.nextDueColor = c.danger;
  } else if (due.dueToday) {
    s.nextDue = `📢 اليوم! موعد الصرف ${str}`;
    s.nextDueColor = c.warn;
  } else {
    s.nextDue = `📅 ${str} (بعد ${due.daysLeft} يوم)`;
    s.nextDueColor = c.success;
  }
  s.notify();
}

/// `issCalculateRowEntitlement(row)` — (المقرر الشهري بوحدة الأساس ÷ 30) × القوة × الأيام ÷ معامل وحدة السطر.
/// يعيد `true` إن ضبط الكمية من الاستحقاق، و`false` إن لم ينطبق الاحتساب
/// (فيتولّى نداءُ التحويل بالمعامل ضبطَها بدل تركها على حالها).
export function issueCalcRow(s: IssueBaseState, r: IssueRow): boolean {
  if (r.itemId.length === 0 || s.strength <= 0) return false;
  // عضو مجموعة استحقاق: لا مقرر له بذاته — يُوزَّع مستحق مجموعته على أصنافها في السند.
  const group = s.groups.groupOf(r.itemId);
  if (group !== null) {
    const it = issueFindItem(s, r.itemId);
    if (it === null || it.isAsset) return false;
    issueRegroup(s, { only: group });
    return true;
  }
  const ent = s.ents[r.itemId];
  const it = issueFindItem(s, r.itemId);
  // الأصل الثابت لا يُحتسب بالقوة والأيام: عهدةٌ تُصرف بعددها.
  if (ent === undefined || ent.qtyPerPerson === 0 || it === null || it.isAsset) {
    return false;
  }
  const qty = IssueRules.entitledQty({
    monthlyPerPerson: ent.qtyPerPerson,
    measureFactor: s.catalog.factorOf(it, ent.measureUnitName),
    strength: s.strength,
    days: issueTryParseInt(s.days.text) ?? 1,
    lineFactor: s.catalog.factorOf(it, r.unit),
  });
  if (qty === null) return false;
  r.qty.text = issueNum(qty);
  return true;
}

/// يوزّع مستحق كل مجموعة استحقاق على أصنافها **الموجودة في السند** بطريقتها
/// ورصيد المستودع، فيساوي مجموعُ ما يُصرف منها — بوحدة المجموعة — مستحقَّها.
/// [only] يحصر الإعادة في مجموعةٍ واحدة. يعيد وصف نقص كل مجموعةٍ لم يغطّها رصيدها.
export function issueRegroup(
  s: IssueBaseState,
  { only = null }: { readonly only?: EntitlementGroup | null } = {},
): string[] {
  const short: string[] = [];
  if (s.strength <= 0) return short;
  const days = issueTryParseInt(s.days.text) ?? 1;
  const targetGroups = only === null ? s.groups.groups : [only];
  for (const g of targetGroups) {
    if (g.monthlyPerPerson <= 0) continue;
    const rows = new Map<string, IssueRow>();
    for (const r of s.rows) {
      if (g.memberOf(r.itemId) !== null && !rows.has(r.itemId)) {
        rows.set(r.itemId, r);
      }
    }
    if (rows.size === 0) continue;
    const a = GroupAllocator.allocate(g, g.dueFor(s.strength, days), {
      stock: s.whBal,
      only: new Set(rows.keys()),
    });
    const byItem: Record<string, number> = {};
    for (const l of a.lines) byItem[l.itemId] = l.baseQty;
    for (const [id, r] of rows.entries()) {
      const it = issueFindItem(s, id);
      if (it === null) continue;
      r.qty.text = issueNum(
        IssueRules.round3((byItem[id] ?? 0) / s.catalog.factorOf(it, r.unit)),
      );
    }
    if (a.shortage > 0) {
      short.push(`${g.name}: نقص ${nf(a.shortage)} ${g.unitName} من ${nf(a.due)}`);
    }
  }
  return short;
}

/// يملأ جدول الصرف بكل الأصناف المستحقة دفعة واحدة، بدل إضافتها يدويًا صنفًا
/// صنفًا: مقرر كل صنفٍ ليس في مجموعة (الاستحقاق اليومي للفرد × القوة × المدة)،
/// ومستحق كل مجموعة موزَّعًا على أصنافها برصيد المستودع ([EntitlementFill]).
export function issueAutoFillFromEntitlements(s: IssueBaseState): void {
  if (s.strength <= 0) {
    showImdToast(
      '✖ لا توجد قوة محسوبة — حدد الجهة المستفيدة وتاريخ حصر القوة أولًا، أو أدخل إجمالي القوة يدويًا',
      { error: true },
    );
    return;
  }
  const days = issueTryParseInt(s.days.text) ?? 1;
  const entries = Object.values(s.ents).filter((e) => e.qtyPerPerson > 0);
  if (
    entries.length === 0 &&
    s.groups.groups.every((g) => g.monthlyPerPerson <= 0)
  ) {
    showImdToast(
      '✖ لا توجد استحقاقات مقررة بعد — اضبطها من شاشة «الاستحقاقات والمقررات»',
      { error: true },
    );
    return;
  }
  const fill = EntitlementFill.compute({
    entitlements: entries.map(
      (e) =>
        new Entitlement({
          itemId: e.itemId,
          qtyPerPerson: e.qtyPerPerson,
          measureUnitName: e.measureUnitName,
          measureFactor: e.measureFactor,
        }),
    ),
    groups: s.groups,
    strength: s.strength,
    days,
    stock: s.whBal,
    exists: (id) => {
      const it = issueFindItem(s, id);
      return it !== null && !it.isAsset;
    },
  });

  let added = 0;
  for (const r of s.rows) {
    r.dispose();
  }
  s.rows.length = 0;
  for (const l of fill.lines) {
    const it = issueFindItem(s, l.itemId);
    if (it === null) continue;
    const uName = l.unitName.length > 0 ? l.unitName : it.baseUnit;
    s.rows.push(s.newRow({ itemId: it.id, unit: uName, qty: l.qty, noAuto: true }));
    added++;
  }
  if (s.rows.length === 0) s.rows.push(s.newRow());
  s.notify();

  const short = fill.shortages;
  showImdToast(
    short.length === 0
      ? `✔ احتُسب ${added} صنفًا تلقائيًا — راجع الكميات قبل التنفيذ`
      : `⚠ احتُسب ${added} صنفًا — رصيد المستودع لا يغطي: ${short.join('؛ ')}`,
    { error: short.length > 0 },
  );
}

export function issueRecalcAll(s: IssueBaseState): void {
  for (const r of s.rows) {
    if (s.groups.groupOf(r.itemId) === null) issueCalcRow(s, r);
  }
  issueRegroup(s);
  s.notify();
}
