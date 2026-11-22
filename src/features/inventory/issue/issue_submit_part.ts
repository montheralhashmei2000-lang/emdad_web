import {
  VoucherData,
  VoucherKind,
  VoucherLine,
  VoucherPrint,
} from '../../../core/print/voucher_print';
import {
  askVoucherPrint,
  type VoucherPrintOptions,
} from '../../../core/print/voucher_print_dialog';
import { Perm } from '../../../core/security/perm';
import { isoDay, nf } from '../../../core/ui/imd_format';
import { imdConfirm, showImdToast } from '../../../core/ui/imd_widgets';
import { CylAction } from '../../../domain/cylinders';
import {
  IssueHeader,
  IssueRules,
  issueTargetOf,
} from '../../../domain/issue_rules';
import { IssueRecipientKind, StoreKind } from '../../../domain/voucher_context';
import { ImdCheck, imdDuplicateCount } from '../doc_kit';
import { issueLoadForm } from './issue_autosave_part';
import { issueTryParseInt, type IssueBaseState } from './issue_base_part';
import { issueBalError, issueCollect } from './issue_rows_part';

/// الفحص السريع وترويسة السند والتنفيذ والطباعة.
///
/// نقلٌ حرفيّ من `_IssueSubmit`.

function parseLocalIsoOrNow(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (m) {
    return new Date(
      Number.parseInt(m[1], 10),
      Number.parseInt(m[2], 10) - 1,
      Number.parseInt(m[3], 10),
    );
  }
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? new Date() : new Date(ms);
}

export function issueBenName(s: IssueBaseState): string {
  const u = s.units.find((x) => x.id === s.ben) ?? null;
  return u?.name ?? '';
}

export function issueFacLabel(s: IssueBaseState): string {
  const f = s.facs.find((x) => x.id === s.fac) ?? null;
  return f === null
    ? ''
    : `${f.name} (${f.fType.toUpperCase() === 'KITCHEN' ? 'مطبخ' : 'فرن'})`;
}

/// رأس السند الحالي لقواعد [IssueRules].
export function issueHeader(s: IssueBaseState): IssueHeader {
  return new IssueHeader({
    target: issueTargetOf(s.type),
    warehouse: s.wh,
    date: s.date,
    unitId: s.ben,
    unitName: issueBenName(s),
    facilityId: s.fac,
    facilityLabel: issueFacLabel(s),
    customRecipient: s.custom.text,
  });
}

/// `issValidateLive()`
export function issueValidate(s: IssueBaseState): ImdCheck[] {
  const items: ImdCheck[] = [];
  for (const p of IssueRules.headerProblems(issueHeader(s), {
    today: new Date(),
  })) {
    items.push(new ImdCheck(p.isError ? 'err' : 'warn', p.title, p.detail));
  }
  const c = issueCollect(s);
  if (c.err.length > 0) {
    items.push(
      new ImdCheck('err', 'مشكلة في السطور', c.err.replace(/^✖\s*/, '')),
    );
  }
  if (c.rows.length === 0) {
    items.push(
      new ImdCheck(
        'warn',
        'لا توجد أصناف بعد',
        'أضف صنفًا واحدًا على الأقل قبل التنفيذ.',
      ),
    );
  }
  const dups = imdDuplicateCount(
    c.rows,
    (r) => `${r.itemId}|${r.unitName}|${r.beneficiaryUnitId}`,
  );
  if (dups > 0) {
    items.push(
      new ImdCheck(
        'warn',
        'سطور مكررة',
        `${nf(dups)} سطرًا يكرّر الصنف والوحدة والجهة نفسها — راجعها قبل التنفيذ.`,
      ),
    );
  }
  if (s.mixedAssets) {
    items.push(
      new ImdCheck(
        'warn',
        'أصول ثابتة مع أصناف إعاشة',
        'السند يخلط أصولًا ثابتة بأصناف إعاشة فيُطبع أمرَ إعاشة بقوته ومدته — افصل الأصول في أمر صرفٍ مستقل.',
      ),
    );
  }
  const bal = issueBalError(s, c.rows);
  if (bal.length > 0) {
    items.push(
      new ImdCheck('err', 'الرصيد لا يكفي', bal.replace(/^✖\s*/, '')),
    );
  }
  if (c.rows.length > 0) {
    const totalBase = c.rows.reduce((a, b) => a + b.baseQty, 0);
    items.push(
      new ImdCheck(
        'ok',
        'ملخص سريع',
        `عدد السطور: ${nf(c.rows.length)} — إجمالي الخصم المتوقع: ${nf(totalBase)}`,
      ),
    );
  }
  return items;
}

/// `issSubmit(moveStatus)`
export async function issueSubmit(
  s: IssueBaseState,
  status: string,
): Promise<void> {
  const perm = s.getPerm();
  if (!perm.guard('issue', status === 'DRAFT' ? 'create' : 'approve')) return;
  if (s.wh.length > 0 && !perm.canWh(s.wh)) {
    showImdToast(Perm.scopeBlock(s.wh));
    return;
  }
  const frozen = await s.moves.frozenMessage(s.wh);
  if (!s.isMounted()) return;
  if (frozen !== null) {
    showImdToast(frozen);
    return;
  }
  const header = issueHeader(s);
  const problems = IssueRules.headerProblems(header, { today: new Date() });
  if (problems.length > 0) {
    showImdToast(problems[0].message);
    return;
  }
  if (s.ref.length === 0) {
    showImdToast('✖ المرجع غير جاهز — أعد فتح الشاشة');
    return;
  }
  const target = header.recipient;
  const c = issueCollect(s);
  if (c.err.length > 0) {
    showImdToast(c.err);
    return;
  }
  if (c.rows.length === 0) {
    showImdToast('✖ أضف صنفًا واحدًا على الأقل');
    return;
  }
  const bal = issueBalError(s, c.rows);
  if (status === 'COMPLETED' && bal.length > 0) {
    showImdToast(bal);
    return;
  }
  // لقطة السند قبل تفريغ النموذج: بعد التنفيذ تُعرض طباعته محفوظًا (بنسخه).
  const snapshot = status === 'COMPLETED' ? issueSnapshot(s, { party: target }) : null;
  let executed = false;
  s.busy = true;
  s.notify();
  try {
    if (await s.moves.hasRefConflict('issues', s.ref, 'REJECTED')) {
      if (s.isMounted()) {
        showImdToast('✖ يوجد سند صرف سابق بنفس المرجع — استخدم مرجعًا مختلفًا');
      }
      return;
    }
    if (!s.isMounted()) return;
    // صرفٌ مكرّر بالخطأ يخصم المخزون مرتين ولا يظهر في فحصٍ آخر: تنبيهٌ يطلب تأكيدًا صريحًا.
    if (status === 'COMPLETED') {
      const dups = await s.moves.duplicateIssueRefs({
        warehouse: s.wh,
        date: s.date,
        lines: c.rows,
        facilityId: s.type === 1 ? s.fac : '',
        unitId: s.type === 0 ? s.ben : '',
        recipientDisplay: target,
        excludeRef: s.ref,
      });
      if (dups.length > 0) {
        if (!s.isMounted()) return;
        const again = await imdConfirm(
          `⚠ تنبيه: صُرفت الأصناف نفسها بالكميات نفسها في التاريخ نفسه من المستودع نفسه إلى الجهة نفسها (السند ${dups.map((d) => d.refNo).join('، ')}).\nهل تريد تنفيذ صرفٍ مكرّر؟`,
        );
        if (!again) return;
      }
    }
    if (!s.isMounted()) return;
    if (
      status === 'COMPLETED' &&
      !(await imdConfirm(
        'اعتماد سند الصرف النهائي؟\nسيتم خصم الكميات من المستودع مباشرة.',
      ))
    ) {
      return;
    }
    if (!s.isMounted()) return;
    const actor = s.getAuth()?.currentUser ?? null;
    const res = await s.moves.saveIssue({
      warehouse: s.wh,
      recipientDisplay: target,
      date: s.date,
      lines: c.rows,
      targetType: s.type,
      unitId: s.type === 0 ? s.ben : '',
      facilityId: s.type === 1 ? s.fac : '',
      // صرف الأصول لا يحمل قوةً ولا مدة: لا يُحسب على الوحدة في تقارير الإعاشة.
      soldierCount: s.assetIssue ? 0 : s.strength,
      durationDays: s.assetIssue ? 1 : (issueTryParseInt(s.days.text) ?? 1),
      refNo: s.ref,
      notes: s.notes.text.trim(),
      receiverName: s.receiver.text.trim(),
      status,
      createdBy: actor?.email ?? '',
      actor,
    });
    if (!s.isMounted()) return;
    if (!res.ok) {
      showImdToast(res.error);
      return;
    }
    await s.clearAutosave();
    s.autosavedAt = null;
    if (!s.isMounted()) return;
    showImdToast(
      status === 'COMPLETED'
        ? '🎉 تم تنفيذ أمر الصرف وخصم الرصيد بنجاح'
        : status === 'ORDER'
          ? '📤 أُرسل أمر التوجيه للمستودع'
          : '💾 حُفظت المسودة',
    );
    executed = status === 'COMPLETED';
    await issueLoadForm(s);
  } finally {
    if (s.isMounted()) {
      s.busy = false;
      s.notify();
    }
  }
  // بعد التنفيذ: نُسخ المستودع والمستلم والسائق تُطبع من السند **المحفوظ**
  if (
    executed &&
    snapshot !== null &&
    s.isMounted() &&
    s.getPerm().has('issue', 'print')
  ) {
    const options = await askVoucherPrint(s.db, VoucherKind.issue, {
      afterSave: true,
    });
    if (options !== null && s.isMounted()) {
      await issuePrintSnapshot(s, snapshot, options, {
        saved: true,
        status: 'COMPLETED',
      });
    }
  }
}

/// بيانات السند الحالي للطباعة، أو `null` إن لم يكن فيه صنف.
///
/// [party] الجهة كما حُفظت في السند (للطباعة بعد الحفظ)؛ وإلا فكما تُعرض.
export function issueSnapshot(
  s: IssueBaseState,
  { party }: { readonly party?: string } = {},
): VoucherData | null {
  const c = issueCollect(s);
  if (c.rows.length === 0) return null;
  let recipient: string;
  if (party !== undefined) {
    recipient = party;
  } else {
    switch (s.type) {
      case 0: {
        const u = s.units.find((x) => x.id === s.ben) ?? null;
        recipient = u ? `${u.code} — ${u.name}` : '—';
        break;
      }
      case 1: {
        const lbl = issueFacLabel(s);
        recipient = lbl.length === 0 ? '—' : lbl;
        break;
      }
      case 2: {
        const t = s.custom.text.trim();
        recipient = t.length === 0 ? '—' : t;
        break;
      }
      default:
        recipient = '—';
        break;
    }
  }
  const assets = s.assetIssue;
  const days = assets ? 1 : (issueTryParseInt(s.days.text) ?? 1);
  const start = parseLocalIsoOrNow(s.date);
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + (days - 1),
  );
  const facType = s.facs.find((f) => f.id === s.fac)?.fType ?? '';
  const mainWhs = new Set<string>();
  for (const w of s.whs) {
    if (w.isMain) mainWhs.add(w.name);
  }

  return new VoucherData({
    title: 'أمر صرف مخزني',
    kind: VoucherKind.issue,
    refNo: s.ref,
    date: s.date,
    endDate: isoDay(end),
    warehouse: s.wh,
    party: recipient,
    notes: s.notes.text.trim(),
    receiver: s.receiver.text.trim(),
    strength: assets ? '' : nf(s.strength),
    days: assets ? '' : nf(days),
    assets,
    recipientKind: IssueRecipientKind.fromTarget(s.type, {
      facilityType: facType,
    }),
    fromStore: StoreKind.of(s.wh, mainWhs),
    lines: c.rows.map(
      (l) =>
        new VoucherLine({
          itemName: l.itemName,
          unitName: l.unitName,
          qty: l.qty,
          itemCode: l.itemCode,
          notes: l.notes,
          operation: CylAction.label(l.cylinderAction),
          beneficiary: l.beneficiaryUnitName,
        }),
    ),
  });
}

/// طباعة النموذج الحالي (مسودة غير محفوظة) بالورق والنسخ المختارة.
export async function issuePrint(s: IssueBaseState): Promise<void> {
  if (!s.getPerm().guard('issue', 'print')) return;
  const snapshot = issueSnapshot(s);
  if (snapshot === null) {
    showImdToast('✖ لا توجد أصناف للطباعة');
    return;
  }
  const options = await askVoucherPrint(s.db, VoucherKind.issue);
  if (options === null || !s.isMounted()) return;
  await issuePrintSnapshot(s, snapshot, options);
}

export async function issuePrintSnapshot(
  s: IssueBaseState,
  d: VoucherData,
  options: VoucherPrintOptions,
  {
    saved = false,
    status = '',
  }: { readonly saved?: boolean; readonly status?: string } = {},
): Promise<void> {
  try {
    await VoucherPrint.print({
      db: s.db,
      title: d.title,
      kind: d.kind,
      refNo: d.refNo,
      date: d.date,
      endDate: d.endDate,
      warehouse: d.warehouse,
      party: d.party,
      notes: d.notes,
      receiver: d.receiver,
      strength: d.strength,
      days: d.days,
      assets: d.assets,
      recipientKind: d.recipientKind,
      fromStore: d.fromStore,
      lines: d.lines,
      saved,
      status,
      options,
    });
  } catch (e) {
    if (s.isMounted()) {
      showImdToast(`✖ تعذّرت الطباعة: ${e}`, { error: true });
    }
  }
}
