import { Fragment, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { isoDay, nf } from '../../../core/ui/imd_format';
import { ImdIcon } from '../../../core/ui/imd_icon';
import { ImdRbar } from '../../../core/ui/imd_layout';
import { ImdColor, type ImdColors, imdShadow, ImdSizes } from '../../../core/ui/imd_tokens';

export interface ImdDocCardProps {
  readonly head: readonly ReactNode[];
  readonly body?: ReactNode;
  readonly actions?: readonly ReactNode[];
  readonly colors?: ImdColors;
}

/// بطاقة مستند (مسودة/أمر/سند) برأسٍ يحمل رقمه وحالته.
export function ImdDocCard({ head, body, actions, colors }: ImdDocCardProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const shadows = imdShadow(c);

  return (
    <div
      className="flex flex-col items-stretch"
      style={{
        marginBottom: 10,
        padding: 12,
        backgroundColor: c.surface.css,
        border: `1px solid ${c.line.css}`,
        borderRadius: ImdSizes.radius,
        boxShadow:
          shadows.length > 0 ? shadows.map((s) => s.css).join(', ') : undefined,
      }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {head.map((item, i) => (
          <Fragment key={i}>{item}</Fragment>
        ))}
      </div>
      {body !== undefined && body !== null && (
        <div style={{ paddingTop: 8 }}>{body}</div>
      )}
      {actions !== undefined && actions.length > 0 && (
        <div style={{ paddingTop: 10 }}>
          <ImdRbar bottom={0}>{actions}</ImdRbar>
        </div>
      )}
    </div>
  );
}

export interface ImdDocWarehouseProps {
  readonly name: string;
  readonly icon?: string;
  readonly colors?: ImdColors;
}

/// مستودع بأيقونة صغيرة في رأس البطاقة (`<span style="color:var(--mut);font-size:12px">🏬 …</span>`).
export function ImdDocWarehouse({
  name,
  icon = 'warehouse',
  colors,
}: ImdDocWarehouseProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  return (
    <span className="inline-flex items-center">
      <ImdIcon name={icon} size={13} color={c.muted} />
      <span
        className="ms-1"
        style={{
          color: c.muted.css,
          fontSize: 12,
        }}
      >
        {name}
      </span>
    </span>
  );
}

export type ImdDocLineTuple = readonly [name: string, qty: number, unit: string];

export interface ImdDocLinesProps {
  readonly lines: readonly ImdDocLineTuple[];
  readonly qtyColor?: ImdColor | string;
  readonly negative?: boolean;
  readonly colors?: ImdColors;
}

/// نص أصناف المستند: «اسم <b>كمية</b> وحدة · …».
export function ImdDocLines({
  lines,
  qtyColor,
  negative = false,
  colors,
}: ImdDocLinesProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const qtyCss =
    qtyColor === undefined
      ? undefined
      : qtyColor instanceof ImdColor
        ? qtyColor.css
        : qtyColor;

  return (
    <div style={{ fontSize: 13, lineHeight: 1.9, color: c.text.css }}>
      {lines.map(([name, qty, unit], i) => (
        <Fragment key={`${i}-${name}`}>
          {i > 0 && <span>{' · '}</span>}
          <span>{`${name} `}</span>
          <span style={{ fontWeight: 700, color: qtyCss }}>
            {`${negative ? '-' : ''}${nf(qty)}`}
          </span>
          <span>{` ${unit}`}</span>
        </Fragment>
      ))}
    </div>
  );
}

/// الوقت الحالي بتاريخ اليوم المحلي (`todayISO()`).
export function imdToday(): string {
  return isoDay(new Date());
}

/// `isFutureDate(v)`
export function imdIsFuture(v: string): boolean {
  return v.length > 0 && v > imdToday();
}

/// `duplicateCountBy(rows, keyFn)`
export function imdDuplicateCount<T>(
  rows: readonly T[],
  key: (row: T) => string,
): number {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    if (k.length === 0) continue;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  let dupes = 0;
  for (const v of m.values()) {
    if (v > 1) dupes++;
  }
  return dupes;
}
