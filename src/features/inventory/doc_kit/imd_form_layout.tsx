import {
  Children,
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { nf } from '../../../core/ui/imd_format';
import { ImdEmojiText, ImdIcon } from '../../../core/ui/imd_icon';
import { ImdFit, ImdStatusList } from '../../../core/ui/imd_layout';
import { ImdBp, ImdColor, type ImdColors, ImdSizes } from '../../../core/ui/imd_tokens';
import {
  ImdCompact,
  imdFieldDecoration,
  ImdSelect,
  type ImdTabItem,
  ImdTap,
  useImdCompact,
} from '../../../core/ui/imd_widgets';
import { ImdSoftCard } from './imd_guides';

export interface ImdFormGridProps {
  readonly children?: ReactNode;
}

/// شبكة حقول بيانات السند: أعمدةٌ متجاوبة — أربعةٌ على سطح المكتب (>900px)
/// وعمودان على الجوال، بفجوةٍ ضيقة كفجوة جدول الإدخال ([ImdSizes.compactGap]
/// و[ImdSizes.compactRowGap]). الفورمة كثيفةٌ لا فسيحة، فلا تُنافس الجدول
/// نفسه على مساحة الشاشة.
export function ImdFormGrid({ children }: ImdFormGridProps) {
  const cols = ImdBp.of().mobile ? 2 : 4;
  const items = Children.toArray(children);

  return (
    <div
      className="grid items-start"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        columnGap: ImdSizes.compactGap,
        rowGap: ImdSizes.compactRowGap,
      }}
    >
      {items.map((ch, i) => (
        <div key={i} className="min-w-0">
          {ch}
        </div>
      ))}
    </div>
  );
}

export interface ImdCollapsibleSectionProps {
  readonly title: string;
  readonly child?: ReactNode;
  readonly children?: ReactNode;
  readonly icon?: string;
  readonly colors?: ImdColors;
}

/// قسمٌ قابلٌ للطي لتعليمات/ملاحظات السند — مطويٌّ افتراضيًّا فلا يشغل
/// مساحةً رأسية، وعند التوسيع يظهر بعرضٍ كامل أسفل رأسه.
export function ImdCollapsibleSection({
  title,
  child,
  children,
  icon = 'file',
  colors,
}: ImdCollapsibleSectionProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col items-stretch">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex cursor-pointer items-center rounded-lg border-0 bg-transparent text-start"
        style={{ paddingBlock: 6 }}
      >
        <ImdIcon name={icon} size={14} color={c.muted} />
        <span
          className="ms-1.5 min-w-0 flex-1 truncate"
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: c.text2.css,
          }}
        >
          {title}
        </span>
        <ImdIcon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={c.muted} />
      </button>
      {open && <div style={{ paddingTop: 4 }}>{children ?? child}</div>}
    </div>
  );
}

export interface ImdRowLabelProps {
  readonly text: string;
  readonly colors?: ImdColors;
}

/// عنوان حقل صغير داخل صفوف الأصناف (`label style="font-size:11px"` بحد أدنى 15 وهامش 4).
export function ImdRowLabel({ text, colors }: ImdRowLabelProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const compact = useImdCompact();

  return (
    <div
      className="truncate"
      style={{
        paddingBottom: compact ? 2 : 4,
        fontSize: compact ? 10.5 : 11,
        fontWeight: 600,
        color: c.text2.css,
        lineHeight: compact ? 1.2 : 1.6,
      }}
    >
      {text}
    </div>
  );
}

export interface ImdRvRowProps {
  readonly child?: ReactNode;
  readonly children?: ReactNode;
  readonly index?: number;
  readonly trailing?: ReactNode;
  readonly colors?: ImdColors;
}

/// بطاقة سطر صنف: كتلة واحدة تجمع كل بيانات الصنف.
///
/// [index] رقم السطر يُعرض في زاويته، و[trailing] سطر معلومات أسفله (مكافئ
/// الكمية بالوحدة الأساسية مثلًا). الترقيم يفصل الأصناف بصريًا حين تكثر، وقد
/// صار ألزم بعد أن صارت الأسطر تُجمَّع وتُعاد توزيعها تلقائيًا.
export function ImdRvRow({
  child,
  children,
  index,
  trailing,
  colors,
}: ImdRvRowProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const content = children ?? child;

  // **البطاقة تُعلن كثافتها فتتبعها حقولها كلها** — فلا يُمرَّر `compact`
  // إلى كل حقلٍ في خمس شاشات، ولا يُنسى في أوّل حقلٍ يُضاف بعدها.
  return (
    <ImdCompact>
      <div
        className="flex flex-col items-stretch"
        style={{
          marginBottom: ImdSizes.compactRowGap,
          padding: '6px 8px',
          backgroundColor: c.surface.css,
          border: `1px solid ${c.line.css}`,
          borderRadius: 10,
        }}
      >
        {index === undefined ? (
          content
        ) : (
          <div className="flex items-start">
            <div style={{ paddingInlineEnd: 6, paddingTop: 16 }}>
              <div
                className="flex items-center justify-center"
                style={{
                  width: 22,
                  height: 22,
                  backgroundColor: c.accentSoft.css,
                  borderRadius: 8,
                  fontSize: 11,
                  fontWeight: 900,
                  color: c.accent.css,
                }}
              >
                {nf(index)}
              </div>
            </div>
            <div className="min-w-0 flex-1">{content}</div>
          </div>
        )}
        {trailing !== undefined && trailing !== null && trailing}
      </div>
    </ImdCompact>
  );
}

export type ImdLabeledExtra = readonly [label: string, field: ReactNode];

export interface ImdEntryRowGridProps {
  readonly item: ReactNode;
  readonly unit: ReactNode;
  readonly qty: ReactNode;
  readonly itemLabel?: string;
  readonly unitLabel?: string;
  readonly qtyLabel?: string;
  /// سطر معلوماتٍ تحت الصنف (الرصيد المتاح مثلًا).
  readonly meta?: string | null;
  /// حقلٌ يسبق الوحدة ويشاركها صفَّها — «الوحدة المستفيدة» في الصرف الموجَّه.
  readonly leading?: ImdLabeledExtra | null;
  /// حقولٌ ثانوية في صفٍّ تحت الأساسية.
  readonly extras?: readonly ImdLabeledExtra[];
  /// أزرار آخر السطر (حذف، نسخ) — تحاذي الحقول لا عناوينها.
  readonly actions?: readonly ReactNode[];
}

const ENTRY_UNIT_W = 96;
const ENTRY_QTY_W = 78;
const ENTRY_ONE_ROW_MIN =
  130 + ENTRY_UNIT_W + ENTRY_QTY_W + 3 * ImdSizes.compactGap + 40;

/// شبكة حقول سطر الصنف على الجوال — الصنف ووحدته وكميته في صفٍّ واحد.
export function ImdEntryRowGrid({
  item,
  unit,
  qty,
  itemLabel = 'الصنف',
  unitLabel = 'الوحدة',
  qtyLabel = 'الكمية',
  meta,
  leading,
  extras = [],
  actions = [],
}: ImdEntryRowGridProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(480);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const labeled = (label: string, field: ReactNode) => (
    <div className="flex flex-col items-stretch">
      <ImdRowLabel text={label} />
      {field}
    </div>
  );

  /// الأزرار تحت عنوانٍ شفّاف: يحجز ارتفاع العنوان فتحاذي الأزرارُ الحقولَ
  /// مهما تغيّر ارتفاع العنوان بالكثافة — بدل حشوةٍ علويةٍ برقمٍ مُقدَّر.
  const actionsColumn = (
    <div className="flex shrink-0 flex-col">
      <div className="opacity-0" aria-hidden="true">
        <ImdRowLabel text=" " />
      </div>
      <div className="inline-flex items-center">
        {actions.map((a, i) => (
          <Fragment key={i}>{a}</Fragment>
        ))}
      </div>
    </div>
  );

  const itemColumn = (
    <div className="flex flex-col items-stretch">
      <ImdRowLabel text={itemLabel} />
      {item}
      {meta !== undefined && meta !== null && meta.length > 0 && (
        <ImdRowMeta text={meta} />
      )}
    </div>
  );

  const oneRow = (leading === undefined || leading === null) && width >= ENTRY_ONE_ROW_MIN;

  return (
    <div ref={hostRef} className="flex flex-col items-stretch">
      {oneRow ? (
        <div
          className="flex items-start"
          style={{ columnGap: ImdSizes.compactGap }}
        >
          <div className="min-w-0 flex-1">{itemColumn}</div>
          <div className="shrink-0" style={{ width: ENTRY_UNIT_W }}>
            {labeled(unitLabel, unit)}
          </div>
          <div className="shrink-0" style={{ width: ENTRY_QTY_W }}>
            {labeled(qtyLabel, qty)}
          </div>
          {actions.length > 0 && actionsColumn}
        </div>
      ) : (
        <>
          <div
            className="flex items-start"
            style={{ columnGap: ImdSizes.compactGap }}
          >
            <div className="min-w-0 flex-1">{itemColumn}</div>
            {actions.length > 0 && actionsColumn}
          </div>
          <div
            className="flex items-start"
            style={{
              marginTop: ImdSizes.compactGap,
              columnGap: ImdSizes.compactGap,
            }}
          >
            {leading !== undefined && leading !== null && (
              <div className="min-w-0 flex-1">
                {labeled(leading[0], leading[1])}
              </div>
            )}
            <div className="min-w-0 flex-1">{labeled(unitLabel, unit)}</div>
            <div className="min-w-0 flex-1">{labeled(qtyLabel, qty)}</div>
          </div>
        </>
      )}
      {extras.length > 0 && (
        <div
          className="flex items-start"
          style={{
            marginTop: ImdSizes.compactGap,
            columnGap: ImdSizes.compactGap,
          }}
        >
          {extras.map(([label, field], i) => (
            <div key={`${i}-${label}`} className="min-w-0 flex-1">
              {labeled(label, field)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface ImdRowMetaProps {
  readonly text: string;
  readonly colors?: ImdColors;
}

/// بياناتٌ ثانوية لسطر الصنف تُعرض تحته بخطٍّ أصغر.
export function ImdRowMeta({ text, colors }: ImdRowMetaProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const compact = useImdCompact();

  return (
    <div
      style={{
        paddingTop: compact ? 3 : 6,
        minHeight: compact ? 13 : 16,
      }}
    >
      <ImdEmojiText
        text={text}
        iconSize={compact ? 11 : 12}
        maxLines={1}
        style={{
          fontSize: compact ? 10.5 : 11.5,
          fontWeight: 500,
          color: c.muted.css,
        }}
      />
    </div>
  );
}

export interface ImdCyBoxProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly (readonly [string, string])[];
  readonly onChanged: (value: string) => void;
  readonly colors?: ImdColors;
}

/// صندوق عملية الأصناف القابلة للتعبئة.
export function ImdCyBox({
  label,
  value,
  options,
  onChanged,
  colors,
}: ImdCyBoxProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      style={{
        marginTop: 10,
        padding: '6px 8px',
        backgroundColor: c.noteBg.css,
        border: `1px solid ${c.noteBorder.css}`,
        borderRadius: 10,
      }}
    >
      <ImdEmojiText
        text={label}
        style={{
          fontSize: 12,
          fontWeight: 500,
          color: c.noteText.css,
        }}
      />
      <ImdFit width={180}>
        <ImdSelect<string>
          value={value}
          items={options}
          onChanged={(v) => onChanged(v ?? value)}
        />
      </ImdFit>
    </div>
  );
}

/// عنصر فحص (`paintValidationBox`).
export class ImdCheck {
  readonly level: string; // ok | warn | err
  readonly title: string;
  readonly desc: string;

  constructor(level: string, title: string, desc: string) {
    this.level = level;
    this.title = title;
    this.desc = desc;
  }
}

export interface ImdValidationBoxProps {
  readonly title: string;
  readonly items: readonly ImdCheck[];
  readonly colors?: ImdColors;
}

/// `paintValidationBox(elId, title, items)`
export function ImdValidationBox({
  title,
  items,
  colors,
}: ImdValidationBoxProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  if (items.length === 0) {
    return (
      <ImdSoftCard colors={c}>
        <div className="flex flex-col items-start">
          <div style={{ paddingBottom: 6 }}>
            <ImdEmojiText
              text={`✅ ${title}`}
              style={{ fontWeight: 900, color: c.text.css }}
            />
          </div>
          <span style={{ fontSize: 12.5, color: c.muted.css }}>
            لا توجد ملاحظات حرجة حاليًا — تقدر تكمل بثقة.
          </span>
        </div>
      </ImdSoftCard>
    );
  }

  return (
    <ImdSoftCard colors={c}>
      <div className="flex flex-col items-stretch">
        <div
          style={{
            paddingBottom: 8,
            fontWeight: 900,
            color: c.text.css,
          }}
        >
          {title}
        </div>
        <ImdStatusList
          items={items.map((it) => [
            it.level === 'err' ? 'err' : it.level === 'warn' ? 'warn' : '',
            it.title,
            it.desc,
          ] as const)}
          colors={c}
        />
      </div>
    </ImdSoftCard>
  );
}

export interface ImdTargetPillsProps<T> {
  readonly tabs: readonly ImdTabItem<T>[];
  readonly value: T;
  readonly onChanged: (value: T) => void;
  readonly colors?: ImdColors;
}

/// مقاطع نوع التوجيه (الزر النشط أبيض بظل خفيف).
export function ImdTargetPills<T>({
  tabs,
  value,
  onChanged,
  colors,
}: ImdTargetPillsProps<T>) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(600);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const perRow = Math.max(
    1,
    Math.min(Math.max(1, tabs.length), Math.floor((width + 6) / (90 + 6))),
  );
  const rows: (readonly ImdTabItem<T>[])[] = [];
  for (let i = 0; i < tabs.length; i += perRow) {
    rows.push(tabs.slice(i, i + perRow));
  }

  return (
    <div
      ref={hostRef}
      role="tablist"
      data-imd-target-pills="true"
      data-imd-target-value={String(value)}
      style={{
        marginBottom: 10,
        padding: 4,
        backgroundColor: c.subtle.css,
        borderRadius: 10,
      }}
    >
      <div className="flex flex-col gap-1.5">
        {rows.map((slice, rowIdx) => (
          <div key={rowIdx} className="flex gap-1.5">
            {slice.map((t) => {
              const on = t.value === value;
              return (
                <div key={String(t.value)} className="min-w-0 flex-1">
                  <ImdTap
                    onTap={() => onChanged(t.value)}
                    selected={on}
                    radius={8}
                    className="w-full"
                  >
                    <span
                      role="tab"
                      aria-selected={on}
                      className="inline-flex w-full items-center justify-center gap-1.5"
                      style={{
                        minHeight: ImdSizes.touchMin,
                        padding: '7px 10px',
                        backgroundColor: on ? c.surface.css : 'transparent',
                        borderRadius: 8,
                        boxShadow: on
                          ? `0 1px 3px ${c.shadowHairline.css}`
                          : undefined,
                      }}
                    >
                      {t.icon && (
                        <ImdIcon
                          name={t.icon}
                          size={14}
                          color={on ? c.text : c.text2}
                        />
                      )}
                      <span
                        className="truncate text-center"
                        style={{
                          fontSize: 12.5,
                          fontWeight: 500,
                          color: on ? c.text.css : c.text2.css,
                        }}
                      >
                        {t.label}
                      </span>
                    </span>
                  </ImdTap>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface ImdReadonlyFieldProps {
  readonly text: string;
  readonly bg?: ImdColor | string;
  readonly color?: ImdColor | string;
  readonly weight?: number | string;
  readonly colors?: ImdColors;
}

/// حقل للقراءة فقط بخلفية مخصصة (`readonly style="background:…;font-weight:…"`).
export function ImdReadonlyField({
  text,
  bg,
  color,
  weight = 900,
  colors,
}: ImdReadonlyFieldProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const compact = useImdCompact();
  const deco = imdFieldDecoration({ readOnly: true, colors: c });
  const bgCss =
    bg === undefined ? c.fieldFill.css : bg instanceof ImdColor ? bg.css : bg;
  const fgCss =
    color === undefined
      ? c.muted.css
      : color instanceof ImdColor
        ? color.css
        : color;

  return (
    <div
      className="flex w-full items-center"
      style={{
        ...deco.containerStyle(false),
        minHeight: compact ? ImdSizes.compactField : ImdSizes.touchMin,
        backgroundColor: bgCss,
      }}
    >
      <span
        className="min-w-0 flex-1 truncate"
        style={{
          fontSize: compact ? 13 : 14,
          fontWeight: weight,
          color: fgCss,
        }}
      >
        {text}
      </span>
    </div>
  );
}
