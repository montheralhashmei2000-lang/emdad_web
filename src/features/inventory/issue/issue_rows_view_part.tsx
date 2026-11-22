import type { ReactNode } from 'react';
import { ImdFld, imdSetText } from '../../../core/ui/imd_form';
import { nf } from '../../../core/ui/imd_format';
import {
  ImdBtnKind,
  ImdCol,
  ImdIconButton,
  ImdSelect,
} from '../../../core/ui/imd_widgets';
import { displayBalance, type ItemUnit } from '../../../data/repos/catalog_repo';
import { CylAction } from '../../../domain/cylinders';
import { convertQty } from '../../../domain/line_consolidation';
import {
  ImdEntryBalanceCell,
  ImdEntryRowGrid,
  ImdEntryTable,
  ImdItemPicker,
  ImdRowMeta,
  ImdRvRow,
  ImdUnitPicker,
} from '../doc_kit';
import {
  issueNum,
  issueTryParseDouble,
  type IssueBaseState,
  type IssueRow,
} from './issue_base_part';
import { issueCalcRow, issueFindItem } from './issue_beneficiary_part';
import { issueAutoConsolidate, issueOnItem } from './issue_rows_part';

/// عرض أسطر الصرف: تلميح الوحدة الأساسية وجدول سطح المكتب.
///
/// نقلٌ حرفيّ من `_IssueRowsView`.

export interface IssueRowFields {
  readonly refill: boolean;
  readonly balance: ReactNode;
  readonly picker: ReactNode;
  readonly unit: ReactNode;
  readonly qty: ReactNode;
  readonly notes: ReactNode;
  readonly cy: ReactNode;
  readonly delete: ReactNode;
}

/// مكافئ الكمية بالوحدة الأساسية — يجعل التجميع التلقائي وإعادة التوزيع
/// مرئيَّين للمستخدم بدل أن يتغيّر الرقم أمامه بلا تفسير.
export function issueBaseHint(s: IssueBaseState, r: IssueRow): ReactNode {
  const it = issueFindItem(s, r.itemId);
  if (it === null || r.unit.length === 0) return null;
  const qty = issueTryParseDouble(r.qty.text) ?? 0;
  const f = s.catalog.factorOf(it, r.unit);
  if (qty <= 0 || f === 1) return null;
  return (
    <ImdRowMeta
      text={`= ${nf(Math.round(qty * f * 1000) / 1000)} ${it.baseUnit}`}
    />
  );
}

/// الحقول التفاعلية لسطر صنفٍ واحد — بلا عنوانٍ فوقها ولا تخطيط: المصدر
/// الوحيد لمنطق الإدخال، يستهلكه عرض الجوال (بطاقةٌ معنونة) وجدول سطح
/// المكتب (خليةٌ عاريةٌ تحت رأسٍ مشترك) بلا تكرار سطرٍ واحد.
export function issueRowFields(s: IssueBaseState, r: IssueRow): IssueRowFields {
  const it = issueFindItem(s, r.itemId);
  const units: readonly ItemUnit[] = it === null ? [] : s.catalog.unitsOf(it);
  const shown = it === null ? null : displayBalance(it, s.whBal[it.id] ?? 0);

  const picker = (
    <ImdItemPicker
      items={s.items}
      value={r.itemId}
      detailOf={(i) => `رصيد ${nf(s.whBal[i.id] ?? 0)}`}
      onChanged={(v) => {
        issueOnItem(s, r, v);
        s.scheduleAutosave();
      }}
    />
  );

  const balance = (
    <ImdEntryBalanceCell
      text={shown === null ? '' : `${nf(shown.qty)} ${shown.unit}`}
    />
  );

  const unit = (
    <ImdUnitPicker
      units={units.map((u) => u.name)}
      value={r.unit}
      onChanged={(v) => {
        s.scheduleAutosave();
        const next = v;
        const previous = r.unit;
        const qty = issueTryParseDouble(r.qty.text) ?? 0;
        r.unit = next;
        // الاستحقاق أولى إن انطبق؛ وإلا تُحوَّل الكمية بمعامل الوحدتين
        // (١١٠٠ كجم ⇒ ٢٧٫٥ كيسًا) بدل بقاء الرقم على حاله.
        if (issueCalcRow(s, r)) {
          s.notify();
          return;
        }
        const item = issueFindItem(s, r.itemId);
        if (
          item !== null &&
          qty > 0 &&
          previous.length > 0 &&
          next.length > 0 &&
          next !== previous
        ) {
          imdSetText(
            r.qty,
            issueNum(
              convertQty(
                qty,
                s.catalog.factorOf(item, previous),
                s.catalog.factorOf(item, next),
              ),
            ),
          );
        }
        s.notify();
      }}
    />
  );

  // مغادرة الحقل تجمع الأصناف المكررة تلقائيًا وتعيد توزيع الوحدات.
  const qty = (
    <div
      className="w-full"
      onBlur={() => {
        issueAutoConsolidate(s);
      }}
    >
      <ImdFld
        controller={r.qty}
        number={true}
        onChanged={() => s.notify()}
      />
    </div>
  );

  const notes = (
    <ImdFld controller={r.notes} hint="ملاحظات على هذا الصنف..." />
  );

  const refill = it !== null && it.isRefillable;
  const cy = (
    <ImdSelect<string>
      value={r.cy}
      items={CylAction.issueOptions}
      onChanged={(v) => {
        r.cy = v ?? r.cy;
        s.notify();
        s.scheduleAutosave();
      }}
    />
  );

  const del = (
    <ImdIconButton
      icon="x"
      tooltip="حذف السطر"
      kind={ImdBtnKind.danger}
      onPressed={() => {
        const idx = s.rows.indexOf(r);
        if (idx >= 0) {
          s.rows.splice(idx, 1);
          r.dispose();
        }
        if (s.rows.length === 0) s.rows.push(s.newRow());
        s.notify();
        s.scheduleAutosave();
      }}
    />
  );

  return {
    refill,
    balance,
    picker,
    unit,
    qty,
    notes,
    cy,
    delete: del,
  };
}

/// عرض الجوال لسطر صنفٍ واحد (نقلٌ حرفيّ من `_IssueScreenState._rowView`).
export function IssueMobileRowView({
  state,
  index,
  row,
}: {
  readonly state: IssueBaseState;
  readonly index: number;
  readonly row: IssueRow;
}) {
  const it = issueFindItem(state, row.itemId);
  // الرصيد يُعرض بوحدة العرض المختارة في بطاقة الصنف لا بالأساسية دائمًا.
  const shown =
    it === null ? null : displayBalance(it, state.whBal[it.id] ?? 0);
  const meta =
    it === null || shown === null
      ? ''
      : state.wh.length > 0
        ? `رصيد «${state.wh}»: ${nf(shown.qty)} ${shown.unit}`
        : `المتاح: ${nf(shown.qty)} ${shown.unit}`;
  const f = issueRowFields(state, row);

  return (
    <ImdRvRow index={index} trailing={issueBaseHint(state, row)}>
      <div className="flex flex-col items-stretch">
        <ImdEntryRowGrid
          item={f.picker}
          meta={meta}
          unit={f.unit}
          qty={f.qty}
          extras={f.refill ? [['نوع العملية', f.cy]] : []}
          actions={[f.delete]}
        />
        <div style={{ paddingTop: 4 }}>
          <ImdFld controller={row.notes} hint="ملاحظات على هذا الصنف..." />
        </div>
      </div>
    </ImdRvRow>
  );
}

/// عرض سطح المكتب: الجدول الكثيف المشترك — الأسلوب نفسه في كل السندات.
export function IssueDesktopTable({ state }: { readonly state: IssueBaseState }) {
  const fields = state.rows.map((r) => issueRowFields(state, r));
  const anyRefill = fields.some((f) => f.refill);

  const columns: ImdCol[] = [
    new ImdCol('الصنف', { flex: 3 }),
    new ImdCol('الرصيد', { width: 96 }),
    new ImdCol('الوحدة', { width: 112 }),
    new ImdCol('الكمية', { width: 88 }),
  ];
  if (anyRefill) columns.push(new ImdCol('نوع العملية', { width: 150 }));
  columns.push(new ImdCol('ملاحظة', { flex: 2 }));
  columns.push(new ImdCol('', { width: 56 }));

  return (
    <ImdEntryTable
      columns={columns}
      rowKeys={state.rows.map((r) => r.key)}
      rows={fields.map((f) => {
        const rowCells: ReactNode[] = [
          ImdEntryTable.cell(f.picker),
          ImdEntryTable.cell(f.balance),
          ImdEntryTable.cell(f.unit),
          ImdEntryTable.cell(f.qty),
        ];
        if (anyRefill) rowCells.push(ImdEntryTable.cell(f.refill ? f.cy : null));
        rowCells.push(ImdEntryTable.cell(f.notes));
        rowCells.push(ImdEntryTable.cell(f.delete));
        return rowCells;
      })}
    />
  );
}
