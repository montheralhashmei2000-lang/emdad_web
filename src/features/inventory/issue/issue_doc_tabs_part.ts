import { ImdDocTab } from '../doc_kit';
import type { IssueBaseState } from './issue_base_part';
import { issueRefreshBal } from './issue_beneficiary_part';
import {
  issueApplySnapshot,
  issueCaptureDocSnapshot,
  issueLoadForm,
} from './issue_autosave_part';

/// تبويبات السندات المعلّقة داخل الجلسة.
///
/// نقلٌ حرفيّ من `_IssueDocTabs`.

export function issueActiveTabLabel(s: IssueBaseState): string {
  return s.ref.length > 0 ? s.ref : 'سند بلا رقم';
}

/// زر «سند جديد»: يعلّق السند الحالي في تبويبٍ جانبي ويفتح سندًا فارغًا.
export function issueOpenNewTab(s: IssueBaseState): void {
  const snap = issueCaptureDocSnapshot(s);
  s.suspended.push(
    new ImdDocTab<Record<string, unknown>>({
      id: s.activeTabId,
      label: issueActiveTabLabel(s),
      snapshot: snap,
    }),
  );
  s.activeTabId = s.tabSeq++;
  s.tab = 'form';
  s.notify();
  void issueLoadForm(s);
}

export function issueSwitchDocTab(s: IssueBaseState, id: number): void {
  if (id === s.activeTabId) return;
  const idx = s.suspended.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const [target] = s.suspended.splice(idx, 1);
  const current = new ImdDocTab<Record<string, unknown>>({
    id: s.activeTabId,
    label: issueActiveTabLabel(s),
    snapshot: issueCaptureDocSnapshot(s),
  });
  for (let i = s.suspended.length - 1; i >= 0; i--) {
    if (s.suspended[i].id === target.id) s.suspended.splice(i, 1);
  }
  s.suspended.push(current);
  s.activeTabId = target.id;
  s.tab = 'form';
  s.notify();
  issueApplySnapshot(s, target.snapshot);
  void issueRefreshBal(s);
}

export function issueCloseDocTab(s: IssueBaseState, id: number): void {
  for (let i = s.suspended.length - 1; i >= 0; i--) {
    if (s.suspended[i].id === id) s.suspended.splice(i, 1);
  }
  s.notify();
}
