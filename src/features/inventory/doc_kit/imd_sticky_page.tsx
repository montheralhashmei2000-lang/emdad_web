import { Fragment, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import type { ImdColors } from '../../../core/ui/imd_tokens';
import { ImdPage, useImdEmbedScope } from '../../../core/ui/imd_widgets';

export interface ImdStickyActionsProps {
  readonly children?: ReactNode;
  readonly caption?: string | null;
  readonly colors?: ImdColors;
}

/// شريط الإجراءات (يلتصق بأسفل الشاشة عبر `ImdStickyPage`).
export function ImdStickyActions({
  children,
  caption,
  colors,
}: ImdStickyActionsProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;

  return (
    <div
      className="flex flex-col items-stretch"
      style={{
        padding: '10px 12px',
        backgroundColor: c.surface.withValues({ alpha: 0.96 }).css,
        border: `1px solid ${c.line.css}`,
        borderRadius: 14,
        boxShadow: `0 12px 32px ${c.shadowSm.css}`,
      }}
    >
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {/* الحشوة التلقائية تدفع التنبيه إلى الطرف الآخر من السطر. */}
      {caption !== undefined && caption !== null && (
        <div
          className="text-end"
          style={{
            paddingTop: 8,
            fontSize: 12,
            fontWeight: 800,
            color: c.muted.css,
          }}
        >
          {caption}
        </div>
      )}
    </div>
  );
}

export interface ImdStickyPageProps {
  readonly children?: ReactNode;
  readonly sticky: ReactNode;
  /// عناصر بعد الشريط (نادرًا).
  readonly after?: readonly ReactNode[];
  readonly className?: string;
}

/// صفحة بمحتوى قابل للتمرير وشريط إجراءات ملتصق بالأسفل كـ `position: sticky; bottom: 12px`:
/// يظهر ملتصقًا ما دام موضعه الطبيعي تحت حافة الشاشة، ويعود لمكانه عند الوصول إليه.
export function ImdStickyPage({
  children,
  sticky,
  after = [],
  className = '',
}: ImdStickyPageProps) {
  const embedded = useImdEmbedScope();

  // مضمَّنةٌ داخل شاشةٍ تمرّر نفسها (أقسام الإعدادات): شريط الإجراءات يبقى في
  // آخر المحتوى بلا تثبيتٍ عائم، ولا تمريرَ داخل تمرير.
  if (embedded) {
    return (
      <div className={`flex flex-col items-stretch ${className}`.trim()}>
        {children}
        <div style={{ height: 10 }} />
        {sticky}
        {after.map((item, i) => (
          <Fragment key={i}>{item}</Fragment>
        ))}
      </div>
    );
  }

  const pad = ImdPage.paddingOf();

  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto ${className}`.trim()}
      style={{
        paddingInline: pad.horizontal,
        paddingBlock: pad.vertical,
      }}
    >
      <div className="flex flex-col items-stretch">
        {children}
        <div style={{ height: 10 }} />
        <div
          style={{
            position: 'sticky',
            bottom: 12,
            zIndex: 20,
          }}
        >
          {sticky}
        </div>
        {after.map((item, i) => (
          <Fragment key={i}>{item}</Fragment>
        ))}
      </div>
    </div>
  );
}
