import { nf } from '../../../core/ui/imd_format';
import { showImdToast } from '../../../core/ui/imd_widgets';
import type { ItemUnit } from '../../../data/repos/catalog_repo';
import { DocLineInput, MovementsRepo } from '../../../data/repos/movements_repo';
import { IssueRules } from '../../../domain/issue_rules';
import { LineQty, consolidateLines } from '../../../domain/line_consolidation';
import {
  issueNum,
  issueTryParseDouble,
  type IssueBaseState,
  type IssueRow,
} from './issue_base_part';
import { issueCalcRow, issueFindItem } from './issue_beneficiary_part';

/// معالجة أسطر الأصناف: الاختيار والتجميع والمسح.
///
/// نقلٌ حرفيّ من `_IssueRows`.

export function issueOnItem(s: IssueBaseState, r: IssueRow, id: string): void {
  const it = issueFindItem(s, id);
  r.itemId = id;
  const units: readonly ItemUnit[] = it === null ? [] : s.catalog.unitsOf(it);
  r.unit = units.find((u) => u.isBase)?.name ?? (units.length > 0 ? units[0].name : '');
  issueCalcRow(s, r);
  if (it !== null && !r.noAuto && s.rows[s.rows.length - 1] === r) {
    s.rows.push(s.newRow());
  }
  s.notify();
}

/// `issCollect()`
export function issueCollect(
  s: IssueBaseState,
): { readonly rows: DocLineInput[]; readonly err: string } {
  const rows: DocLineInput[] = [];
  for (const r of s.rows) {
    if (r.itemId.length === 0) continue;
    const it = issueFindItem(s, r.itemId);
    if (it === null) continue;
    const qty = issueTryParseDouble(r.qty.text) ?? 0;
    if (qty <= 0) {
      return { rows, err: `✖ أدخل كمية صالحة للصنف ${it.name}` };
    }
    const factor = s.catalog.factorOf(it, r.unit);
    const have = s.whBal[it.id] ?? 0;
    if (
      s.wh.length > 0 &&
      IssueRules.shortage([[it.id, qty * factor]], s.whBal) !== null
    ) {
      return {
        rows,
        err: `✖ رصيد «${it.name}» في مستودع «${s.wh}» لا يكفي (${nf(have)} متاح)`,
      };
    }
    rows.push(
      new DocLineInput({
        itemId: it.id,
        itemCode: it.code,
        itemName: it.name,
        unitName: r.unit,
        factor,
        qty,
        notes: r.notes.text.trim(),
        cylinderAction: it.isRefillable ? r.cy : '',
      }),
    );
  }
  return { rows, err: '' };
}

/// مجموع الخصم لكل صنف مقابل رصيد المستودع (`stockErrorFromMap`).
export function issueBalError(
  s: IssueBaseState,
  rows: readonly DocLineInput[],
): string {
  const short = IssueRules.shortage(
    rows.map((r) => [r.itemId, r.baseQty] as const),
    s.whBal,
  );
  return short === null
    ? ''
    : MovementsRepo.stockError(
        issueFindItem(s, short.itemId),
        s.wh,
        short.available,
        short.requested,
      );
}

/// التجميع التلقائي وإعادة التوزيع على الوحدات — يحل محل زر «دمج التكرار».
///
/// يُستدعى عند مغادرة حقل الكمية وعند إضافة سطر جديد. الصنف الواحد للجهة
/// الواحدة يُجمع ولو اختلفت وحداته، ثم يُعاد توزيعه من الأكبر إلى الأصغر.
export function issueAutoConsolidate(s: IssueBaseState): void {
  const complete: IssueRow[] = [];
  const pending: IssueRow[] = [];
  for (const r of s.rows) {
    const it = issueFindItem(s, r.itemId);
    const qty = issueTryParseDouble(r.qty.text) ?? 0;
    if (it === null || r.unit.length === 0 || qty <= 0) {
      pending.push(r);
    } else {
      complete.push(r);
    }
  }
  if (complete.length < 2) return;

  // عملية الأسطوانة لا يصح خلطها، فتدخل في مفتاح المجموعة.
  const keyOf = (r: IssueRow): string => {
    const it = issueFindItem(s, r.itemId)!;
    return `${r.itemId}|${it.isRefillable ? r.cy : ''}`;
  };

  const notesOf: Record<string, string> = {};
  for (const r of complete) {
    const k = keyOf(r);
    if ((notesOf[k] ?? '').length === 0) notesOf[k] = r.notes.text;
  }

  const consolidated = consolidateLines(
    complete.map(
      (r) =>
        new LineQty({
          groupKey: keyOf(r),
          unitName: r.unit,
          factor: s.catalog.factorOf(issueFindItem(s, r.itemId)!, r.unit),
          qty: Number(r.qty.text.trim()),
        }),
    ),
  );

  const before = complete.map(
    (r) => `${keyOf(r)}|${r.unit}|${r.qty.text.trim()}`,
  );
  const after = consolidated.map(
    (l) => `${l.groupKey}|${l.unitName}|${issueNum(l.qty)}`,
  );
  if (before.join('§') === after.join('§')) return;

  for (const r of complete) {
    r.dispose();
  }
  s.rows.length = 0;
  for (const l of consolidated) {
    const parts = l.groupKey.split('|');
    const row = s.newRow({
      itemId: parts[0],
      unit: l.unitName,
      qty: l.qty,
      notes: notesOf[l.groupKey] ?? '',
      noAuto: true,
    });
    row.cy = parts[1].length === 0 ? 'EXCHANGE' : parts[1];
    s.rows.push(row);
  }
  s.rows.push(...pending);
  if (s.rows.length === 0) s.rows.push(s.newRow());
  s.notify();
}

/// `issScanGo()`
export function issueScan(s: IssueBaseState, code: string): void {
  const it = s.items.find((x) => x.barcode === code || x.code === code) ?? null;
  if (it === null) {
    showImdToast('✖ الباركود/الكود غير معرّف');
    return;
  }
  for (const r of s.rows) {
    if (r.itemId === it.id) {
      r.qty.text = issueNum((issueTryParseDouble(r.qty.text) ?? 0) + 1);
      issueAutoConsolidate(s);
      s.notify();
      return;
    }
  }
  const row = s.newRow({ qty: 1 });
  s.rows.push(row);
  issueOnItem(s, row, it.id);
  showImdToast(`➕ أُضيف: ${it.name}`);
}
