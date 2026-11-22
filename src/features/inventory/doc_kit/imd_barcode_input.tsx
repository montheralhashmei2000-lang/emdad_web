import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdScanner } from '../../../core/ui/imd_scan';
import { ImdColor, type ImdColors } from '../../../core/ui/imd_tokens';
import { ImdIconButton } from '../../../core/ui/imd_widgets';

export interface ImdBarcodeInputProps {
  readonly hint: string;
  readonly onSubmit: (code: string) => void;
  readonly colors?: ImdColors;
}

/// `input.fld.bcinput` + زر الكاميرا (يُضاف داخل الحقل كما في المصدر).
export function ImdBarcodeInput({ hint, onSubmit, colors }: ImdBarcodeInputProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const go = (raw: string) => {
    const code = raw.trim();
    if (code.length === 0) return;
    setValue('');
    inputRef.current?.focus();
    onSubmit(code);
  };

  // **الكاميرا داخل الحقل لا تحته.** زرٌّ في صندوقٍ مستقل يستقطع سطرًا
  // كاملًا من الشاشة ويباعد بين العين والحقل الذي تنتظره؛ وهي فعلٌ على
  // الحقل نفسه، فموضعها طرفه.
  return (
    <div
      className="flex w-full items-center"
      style={{
        backgroundColor: c.accentSoft.css,
        borderRadius: 8,
        border: focused
          ? `1.4px solid ${c.accent.css}`
          : `1.2px dashed ${c.accent.css}`,
      }}
    >
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={hint}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            go(e.currentTarget.value);
          }
        }}
        className="min-w-0 flex-1 border-0 bg-transparent outline-none"
        style={{
          fontSize: 13,
          fontWeight: 800,
          letterSpacing: '0.8px',
          color: c.text.css,
          paddingInlineStart: 10,
          paddingInlineEnd: 4,
          paddingBlock: 8,
        }}
      />
      {ImdScanner.supported && (
        <div className="shrink-0" style={{ paddingInlineEnd: 4 }}>
          <ImdIconButton
            icon="camera"
            tooltip="مسح بالكاميرا"
            onPressed={() => {
              void ImdScanner.scan().then((v) => {
                if (v !== null) go(v);
              });
            }}
          />
        </div>
      )}
    </div>
  );
}

export interface ImdDashedBoxProps {
  readonly children?: ReactNode;
  readonly child?: ReactNode;
  readonly color?: ImdColor | string;
  readonly radius?: number;
  readonly padding?: CSSProperties['padding'];
  readonly background?: ImdColor | string;
  readonly colors?: ImdColors;
}

/// صندوق بإطار متقطع (`border:1px dashed var(--line)`) — منطقة القوة في شاشة الصرف.
export function ImdDashedBox({
  children,
  child,
  color,
  radius = 10,
  padding = 10,
  background,
  colors,
}: ImdDashedBoxProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const borderCss =
    color === undefined
      ? c.line.css
      : color instanceof ImdColor
        ? color.css
        : color;
  const bgCss =
    background === undefined
      ? c.panelFill.css
      : background instanceof ImdColor
        ? background.css
        : background;

  return (
    <div
      style={{
        padding,
        backgroundColor: bgCss,
        borderRadius: radius,
        border: `1px dashed ${borderCss}`,
      }}
    >
      {children ?? child}
    </div>
  );
}
