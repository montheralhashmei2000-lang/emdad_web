import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdEmptyStateNoData } from '../../../core/ui/imd_empty_state';
import { ImdCheckbox, ImdChipsRow } from '../../../core/ui/imd_form';
import { nf } from '../../../core/ui/imd_format';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
} from '../../../core/ui/imd_widgets';
import type { StocktakeLine } from '../../../data/db/app_database';
import { StocktakeRepo } from '../../../data/repos/stocktake_repo';
import {
  dartRound3,
  stocktakeDecisions,
  stocktakeReasons,
  stocktakeSg,
  stocktakeStatuses,
  stocktakeStatusTone,
  type StocktakeAnalysisEdit,
  type StocktakeAnalysisState,
} from './stocktake_consts';

export interface StocktakeAnalysisTabProps {
  readonly state: StocktakeAnalysisState;
}

/// تبويب تحليل الفروقات — يحتفظ بتعديلات السبب والقرار قبل حفظها.
export function StocktakeAnalysisTab({ state: s }: StocktakeAnalysisTabProps) {
  const c = useImdColors();
  const [edits, setEdits] = useState<Record<string, StocktakeAnalysisEdit>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const valueOf = (l: StocktakeLine): StocktakeAnalysisEdit =>
    edits[l.id] ?? [l.reason, l.decision.length === 0 ? 'ADJUST' : l.decision];

  const o = s.order;
  const open = o?.status === 'COUNTING' && s.canWrite;
  const counted = s.lines.filter((l) => l.countedQty !== null);
  const withVar = counted.filter((l) => s.varOf(l) !== 0);
  const rows = s.lines.filter(
    (l) => !s.onlyVar || (l.countedQty !== null && s.varOf(l) !== 0),
  );

  const renderRow = (l: StocktakeLine): ReactNode[] => {
    const units = s.unitsOf(l);
    const has = l.countedQty !== null;
    const book = StocktakeRepo.split(l.systemQty, units);
    const actual: Record<string, number> = has
      ? StocktakeRepo.split(l.countedQty!, units)
      : {};
    const v = s.varOf(l);
    const [reason, decision] = valueOf(l);

    const diff = (d: number | null): ReactNode => (
      <span
        style={{
          fontWeight: d !== null && d !== 0 ? 700 : 400,
          color:
            d === null || d === 0
              ? c.text.css
              : d > 0
                ? c.success.css
                : c.danger.css,
        }}
      >
        {d === null ? '—' : stocktakeSg(d)}
      </span>
    );

    const cells: ReactNode[] = [
      <div key="item" className="flex flex-wrap items-center gap-1.5">
        <span style={{ fontWeight: 700 }}>{l.itemCode}</span>
        <span>{l.itemName}</span>
        {l.discovered && <ImdChip label="مكتشف" tone={ImdTone.code} />}
      </div>,
    ];

    for (let i = 0; i < 2; i++) {
      if (i >= units.length) {
        cells.push(
          <span key={`u-${i}`}>—</span>,
          <span key={`b-${i}`} />,
          <span key={`a-${i}`} />,
          <span key={`d-${i}`} />,
        );
        continue;
      }
      const u = units[i];
      const b = book[u.name] ?? 0;
      const a = actual[u.name] ?? 0;
      cells.push(
        <span key={`u-${i}`}>{u.name}</span>,
        <span key={`b-${i}`}>{nf(b)}</span>,
        <span key={`a-${i}`}>{has ? nf(a) : '—'}</span>,
        <span key={`d-${i}`}>{diff(has ? dartRound3(a - b) : null)}</span>,
      );
    }

    const smallestUnit = units[units.length - 1];
    cells.push(
      v === null ? (
        <ImdChip key="var" label="لم يُعد" tone={ImdTone.pend} />
      ) : (
        <span
          key="var"
          style={{
            fontWeight: 700,
            color:
              v === 0 ? c.text.css : v > 0 ? c.success.css : c.danger.css,
          }}
        >
          {`${stocktakeSg(v)} ${smallestUnit.name}`}
        </span>
      ),
      <ImdSelect<string>
        key="reason"
        dense={true}
        hint="—"
        items={stocktakeReasons.map(
          (r) => [r, r.length === 0 ? '—' : r] as const,
        )}
        value={reason}
        onChanged={
          open
            ? (val) =>
                setEdits((prev) => ({
                  ...prev,
                  [l.id]: [val ?? '', decision],
                }))
            : null
        }
      />,
      <ImdSelect<string>
        key="decision"
        dense={true}
        items={Object.entries(stocktakeDecisions).map(
          ([k, label]) => [k, label] as const,
        )}
        value={decision}
        onChanged={
          open
            ? (val) =>
                setEdits((prev) => ({
                  ...prev,
                  [l.id]: [reason, val ?? 'ADJUST'],
                }))
            : null
        }
      />,
    );

    return cells;
  };

  const hasEdits = Object.keys(edits).length > 0;

  return (
    <div className="flex flex-col items-stretch">
      <ImdPanel>
        <div className="flex flex-col items-stretch">
          <div className="flex flex-wrap items-end gap-[10px]">
            {s.orderPicker({ onlyOpen: false })}
            <ImdButtonOutline
              label="طباعة محضر الجرد"
              icon="printer"
              onPressed={() => {
                void s.printOrder('full');
              }}
            />
            <ImdButtonOutline
              label="تقرير الفروقات"
              icon="printer"
              onPressed={() => {
                void s.printOrder('variance');
              }}
            />
            <ImdCheckbox
              value={s.onlyVar}
              label="الأصناف التي بها فروقات فقط"
              onChanged={(v) => s.setOnlyVar(v)}
            />
          </div>
          <div className="h-[10px]" />
          <ImdChipsRow bottom={0}>
            <ImdChip
              label={`المعدود: ${nf(counted.length)} / ${nf(s.lines.length)}`}
              tone={ImdTone.ok}
            />
            <ImdChip
              label={`بها فروقات: ${nf(withVar.length)}`}
              tone={withVar.length === 0 ? ImdTone.ok : ImdTone.err}
            />
            <ImdChip
              label={`لم تُعد: ${nf(s.lines.length - counted.length)}`}
              tone={ImdTone.pend}
            />
            {o !== null && (
              <ImdChip
                label={stocktakeStatuses[o.status] ?? ''}
                tone={stocktakeStatusTone(o.status)}
              />
            )}
          </ImdChipsRow>
        </div>
      </ImdPanel>

      {s.cur.length === 0 ? (
        <ImdEmptyStateNoData
          title="اختر أمر الجرد لعرض الفروقات"
          message="الفروقات تُحسب بمقارنة المعدود بالرصيد الدفتري، فاختر أمر الجرد من القائمة أعلاه لعرضها."
        />
      ) : (
        <ImdTable
          minWidth={1100}
          columns={[
            new ImdCol('الصنف'),
            new ImdCol('و١'),
            new ImdCol('دفتري ١', { numeric: true }),
            new ImdCol('فعلي ١', { numeric: true }),
            new ImdCol('الفرق ١', { numeric: true }),
            new ImdCol('و٢'),
            new ImdCol('دفتري ٢', { numeric: true }),
            new ImdCol('فعلي ٢', { numeric: true }),
            new ImdCol('الفرق ٢', { numeric: true }),
            new ImdCol('الفرق (أساس)', { numeric: true }),
            new ImdCol('السبب', { auto: false, width: 150 }),
            new ImdCol('القرار', { auto: false, width: 140 }),
          ]}
          rowKeys={rows.map((l) => l.id)}
          pageSize={50}
          empty="لا توجد أصناف للعرض"
          rows={rows.map((l) => renderRow(l))}
        />
      )}

      <div className="h-[12px]" />
      <div className="flex justify-start">
        <ImdButton
          label="حفظ الأسباب والقرارات"
          icon="save"
          onPressed={
            open && hasEdits
              ? async () => {
                  await s.saveAnalysis(edits);
                  if (mountedRef.current) setEdits({});
                }
              : null
          }
        />
      </div>
    </div>
  );
}
