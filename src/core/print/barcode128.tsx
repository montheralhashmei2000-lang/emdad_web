import { useMemo } from 'react';
import { ImdFixedColors } from '../ui/imd_tokens';

/// باركود Code 128-B — الجداول والمجموع الاختباري وفق المواصفة.
export class Barcode128 {
  private constructor() {}

  private static readonly _p: readonly string[] = [
    '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
    '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
    '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
    '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
    '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
    '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
    '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
    '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
    '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
    '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
    '114131', '311141', '411131', '211412', '211214', '211232',
  ];

  private static readonly _stop = '2331112';

  /// عرض كل وحدة (شريط/فراغ بالتناوب) بدءًا بشريط.
  static modules(text: string): number[] {
    const vals: number[] = [104];
    let sum = 104;
    for (let i = 0; i < text.length; i++) {
      const v = text.charCodeAt(i) - 32;
      vals.push(v);
      sum += v * (i + 1);
    }
    vals.push(((sum % 103) + 103) % 103);
    const bars: string[] = [];
    for (const v of vals) {
      bars.push(v >= 0 && v < Barcode128._p.length ? Barcode128._p[v] : Barcode128._p[0]);
    }
    bars.push(Barcode128._stop);
    const raw = bars.join('');
    const out: number[] = [];
    for (let i = 0; i < raw.length; i++) {
      out.push(Number.parseInt(raw[i], 10));
    }
    return out;
  }
}

export interface Barcode128ViewProps {
  readonly value: string;
  readonly width?: number;
  readonly height?: number;
}

/// رسم الباركود: viewBox بعرض مجموع الوحدات × 74، أشرطة بارتفاع 60 والنص أسفلها.
export function Barcode128View({ value, width = 170, height = 70 }: Barcode128ViewProps) {
  const { total, bars } = useMemo(() => {
    const mods = Barcode128.modules(value);
    const t = mods.reduce((a, b) => a + b, 0);
    const rects: Array<{ readonly x: number; readonly w: number }> = [];
    let x = 0;
    let bar = true;
    for (const w of mods) {
      if (bar && w > 0) rects.push({ x, w });
      x += w;
      bar = !bar;
    }
    return { total: t, bars: rects };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={value}
      width={width}
      height={height}
      viewBox={`0 0 ${total} 74`}
      preserveAspectRatio="xMidYMid meet"
      className="block shrink-0"
      shapeRendering="crispEdges"
    >
      <rect x={0} y={0} width={total} height={74} fill={ImdFixedColors.paper.css} />
      {bars.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={0}
          width={b.w}
          height={60}
          fill={ImdFixedColors.ink.css}
        />
      ))}
      <text
        x={total / 2}
        y={72}
        textAnchor="middle"
        fontSize={9}
        fontFamily="monospace"
        fill={ImdFixedColors.ink.css}
        direction="ltr"
      >
        {value}
      </text>
    </svg>
  );
}
