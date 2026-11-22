import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdIcon } from '../../../core/ui/imd_icon';
import { ImdGridRows } from '../../../core/ui/imd_layout';
import { ImdBp, type ImdColors, imdShadow, ImdSizes } from '../../../core/ui/imd_tokens';
import { ImdAlert, ImdTone } from '../../../core/ui/imd_widgets';

export interface ImdSoftCardProps {
  readonly children?: ReactNode;
  readonly child?: ReactNode;
  readonly className?: string;
  readonly colors?: ImdColors;
}

/// بطاقةٌ خفيفة بخلفيةٍ باهتة — تُصدَّر بها رؤوس شاشات السندات.
export function ImdSoftCard({
  children,
  child,
  className = '',
  colors,
}: ImdSoftCardProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const mobile = ImdBp.of().mobile;
  const shadows = imdShadow(c);

  return (
    <div
      className={className}
      style={{
        padding: mobile ? 12 : '14px 16px',
        backgroundColor: c.surface.css,
        border: `1px solid ${c.line.css}`,
        borderRadius: ImdSizes.radius,
        boxShadow:
          shadows.length > 0 ? shadows.map((s) => s.css).join(', ') : undefined,
      }}
    >
      {children ?? child}
    </div>
  );
}

export interface ImdWorkflowStepsProps {
  readonly steps: readonly string[];
  /// الخطوة الأرجح التالية بناءً على اكتمال النموذج.
  readonly activeIndex?: number;
  /// إرشادُ كل خطوة — يُعرض منه إرشاد [activeIndex] وحده. الخطوة الأخيرة
  /// تعني «جاهز» فتُعرض بنبرة نجاح لا معلومة.
  readonly hints?: readonly string[];
  readonly colors?: ImdColors;
}

/// `.workflow-steps > .wstep`
///
/// بلا [activeIndex] شريطُ خطواتٍ ساكن كما كان. ومعه تُعلَّم الخطوات المنجزة
/// والخطوة الحالية، فيرى المستخدم أين هو من السند. ومع [hints] يُعرض تحتها
/// سطرٌ يقول ما ينقصه الآن تحديدًا — وهو ما يسأل عنه من يقف أمام نموذجٍ لا
/// يعرف لماذا لا يُعتمد.
export function ImdWorkflowSteps({
  steps,
  activeIndex,
  hints,
  colors,
}: ImdWorkflowStepsProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  if (hints !== undefined && hints.length !== steps.length) {
    throw new Error('لكل خطوة إرشادها: طول hints يساوي طول steps');
  }

  const hint =
    hints === undefined ||
    activeIndex === undefined ||
    activeIndex < 0 ||
    activeIndex >= hints.length
      ? null
      : hints[activeIndex];

  const chips = (
    <div
      className="flex flex-wrap gap-2"
      style={{ paddingBottom: hint === null ? 10 : 8 }}
    >
      {steps.map((step, i) => {
        const active = i === activeIndex;
        const done = activeIndex !== undefined && i < activeIndex;
        const fg = done ? c.success : active ? c.accent : c.muted;
        const bg = done ? c.successSoft : active ? c.accentSoft : c.surface;
        const border = active ? c.accent : c.line;
        return (
          <div
            key={`${i}-${step}`}
            style={{
              padding: '8px 12px',
              backgroundColor: bg.css,
              border: `1px solid ${border.css}`,
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              color: active ? c.text.css : c.text2.css,
              lineHeight: 1.6,
            }}
          >
            <span style={{ fontWeight: 700, color: fg.css }}>
              {done ? '✓' : `${i + 1}`}
            </span>
            <span>{` ${step}`}</span>
          </div>
        );
      })}
    </div>
  );

  if (hint === null) return chips;

  return (
    <div className="flex flex-col items-stretch">
      {chips}
      <ImdAlert
        text={hint}
        tone={activeIndex === steps.length - 1 ? ImdTone.ok : ImdTone.info}
        colors={c}
      />
    </div>
  );
}

export type ImdQuickCard = readonly [label: string, value: string];

export interface ImdQuickGridProps {
  readonly cards: readonly ImdQuickCard[];
  readonly colors?: ImdColors;
}

/// شبكة أرقامٍ سريعة: بطاقاتٌ صغيرة تتوزّع تلقائيًا بحدٍّ أدنى 170.
export function ImdQuickGrid({ cards, colors }: ImdQuickGridProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(800);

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

  const gap = 10;
  const maxCols = Math.max(1, cards.length);
  const cols = Math.max(1, Math.min(maxCols, Math.floor((width + gap) / (170 + gap))));
  const shadows = imdShadow(c);

  return (
    <div ref={hostRef} style={{ paddingBottom: 10 }}>
      <ImdGridRows cols={cols} gap={gap}>
        {cards.map(([label, value], i) => (
          <div
            key={`${i}-${label}`}
            className="flex flex-col items-start"
            style={{
              padding: 12,
              backgroundColor: c.surface.css,
              border: `1px solid ${c.line.css}`,
              borderRadius: ImdSizes.radius,
              boxShadow:
                shadows.length > 0 ? shadows.map((s) => s.css).join(', ') : undefined,
            }}
          >
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 500,
                color: c.muted.css,
                lineHeight: 1.6,
              }}
            >
              {label}
            </span>
            <span
              style={{
                marginTop: 6,
                fontSize: 21,
                fontWeight: 700,
                color: c.text.css,
                lineHeight: 1.6,
              }}
            >
              {value}
            </span>
          </div>
        ))}
      </ImdGridRows>
    </div>
  );
}

export interface ImdPrintTipProps {
  readonly text: string;
  readonly colors?: ImdColors;
}

/// سطر إرشادٍ عن الطباعة أسفل بطاقة السند — مطويٌّ افتراضيًّا خلف زر
/// "إظهار التعليمات"، وعند الفتح يظهر بعرضٍ كامل.
export function ImdPrintTip({ text, colors }: ImdPrintTipProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col items-stretch">
      <div className="flex justify-start">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent"
          style={{ padding: '4px 8px' }}
        >
          <ImdIcon name={open ? 'chevron-up' : 'info'} size={14} color={c.accent} />
          <span
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              color: c.accent.css,
            }}
          >
            {open ? 'إخفاء التعليمات' : 'إظهار التعليمات'}
          </span>
        </button>
      </div>
      {open && (
        <div style={{ paddingTop: 4 }}>
          <div
            className="w-full"
            style={{
              padding: '10px 12px',
              backgroundColor: c.infoSoft.css,
              border: `1px solid ${c.infoLine.css}`,
              borderRadius: ImdSizes.radius,
              fontSize: 12.5,
              fontWeight: 500,
              lineHeight: 1.6,
              color: c.infoStrong.css,
            }}
          >
            {text}
          </div>
        </div>
      )}
    </div>
  );
}

export interface ImdGuidePanelProps {
  readonly children?: ReactNode;
  readonly child?: ReactNode;
  readonly label?: string;
  readonly colors?: ImdColors;
}

/// غلافٌ يطوي خطوات العمل والإحصاءات السريعة خلف زر «إظهار» — مطويٌّ
/// افتراضيًّا كي لا يشغل مساحةً رأسية، ويُفتح بعرضٍ كامل عند الحاجة.
export function ImdGuidePanel({
  children,
  child,
  label = 'خطوات العمل والإحصاءات',
  colors,
}: ImdGuidePanelProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col items-stretch">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex cursor-pointer items-center rounded-lg border-0 bg-transparent text-start"
        style={{ paddingBlock: 4 }}
      >
        <ImdIcon name="info" size={13} color={c.muted} />
        <span
          className="ms-1.5 min-w-0 truncate"
          style={{
            fontSize: 12,
            fontWeight: 600,
            color: c.muted.css,
          }}
        >
          {open ? `إخفاء ${label}` : `إظهار ${label}`}
        </span>
        <span className="ms-1 inline-flex shrink-0 items-center">
          <ImdIcon name={open ? 'chevron-up' : 'chevron-down'} size={13} color={c.muted} />
        </span>
      </button>
      {open && <div style={{ paddingTop: 6 }}>{children ?? child}</div>}
    </div>
  );
}
