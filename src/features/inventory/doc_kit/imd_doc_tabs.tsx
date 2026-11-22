import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdIcon } from '../../../core/ui/imd_icon';
import { type ImdColors, ImdSizes } from '../../../core/ui/imd_tokens';

/// سندٌ معلّقٌ داخل الجلسة الحالية: لقطة بيانات [T] بانتظار العودة إليها.
/// (لا يُحفظ فعليًا؛ يضيع بإغلاق الشاشة أو البرنامج.)
export class ImdDocTab<T> {
  readonly id: number;
  readonly label: string;
  readonly snapshot: T;

  constructor({
    id,
    label,
    snapshot,
  }: {
    readonly id: number;
    readonly label: string;
    readonly snapshot: T;
  }) {
    this.id = id;
    this.label = label;
    this.snapshot = snapshot;
  }
}

export interface ImdDocTabsBarProps<T> {
  readonly activeLabel: string;
  readonly suspended: readonly ImdDocTab<T>[];
  readonly onSelect: (id: number) => void;
  readonly onClose: (id: number) => void;
  readonly colors?: ImdColors;
}

/// شريط تبويبات السندات المفتوحة/المعلّقة داخل الجلسة — يظهر فقط عند وجود
/// أكثر من سندٍ واحد؛ كل تبويبٍ معلّق له زرّ إغلاقٍ لتجاهله.
export function ImdDocTabsBar<T>({
  activeLabel,
  suspended,
  onSelect,
  onClose,
  colors,
}: ImdDocTabsBarProps<T>) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  if (suspended.length === 0) return null;

  const renderChip = ({
    key,
    active,
    label,
    onTap,
    onDismiss,
  }: {
    readonly key: string;
    readonly active: boolean;
    readonly label: string;
    readonly onTap?: () => void;
    readonly onDismiss?: () => void;
  }) => (
    <div
      key={key}
      role="tab"
      aria-selected={active}
      tabIndex={onTap ? 0 : -1}
      onClick={onTap}
      onKeyDown={(e) => {
        if (onTap && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onTap();
        }
      }}
      className={`inline-flex shrink-0 items-center ${onTap ? 'cursor-pointer' : ''}`}
      style={{
        marginInlineStart: 6,
        height: ImdSizes.compactField,
        paddingInline: 10,
        backgroundColor: active ? c.accentSoft.css : c.surface.css,
        border: `1px solid ${active ? c.accent.css : c.faint.css}`,
        borderRadius: 999,
      }}
    >
      <ImdIcon name="file" size={12} color={active ? c.accent : c.muted} />
      <span
        className="ms-[5px]"
        style={{
          fontSize: 11.5,
          fontWeight: 600,
          color: active ? c.accent.css : c.text2.css,
        }}
      >
        {label}
      </span>
      {onDismiss && (
        <button
          type="button"
          aria-label="إغلاق التبويب"
          title="إغلاق التبويب"
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
          className="ms-1.5 inline-flex cursor-pointer items-center border-0 bg-transparent p-0"
        >
          <ImdIcon name="x" size={11} color={c.muted} />
        </button>
      )}
    </div>
  );

  return (
    <div style={{ paddingBottom: 8 }}>
      <div
        role="tablist"
        className="flex items-center overflow-x-auto whitespace-nowrap"
      >
        {renderChip({ key: 'active', active: true, label: activeLabel })}
        {suspended.map((t) =>
          renderChip({
            key: `tab-${t.id}`,
            active: false,
            label: t.label,
            onTap: () => onSelect(t.id),
            onDismiss: () => onClose(t.id),
          }),
        )}
      </div>
    </div>
  );
}
