import { useMemo } from 'react';
import { Barcode128 } from '../../core/print/barcode128';
import { ImdPrintFonts } from '../../core/ui/imd_fonts';
import { ImdFixedColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  showImdModal,
} from '../../core/ui/imd_widgets';
import type { Asset } from '../../data/db/app_database';
import { AssetRules, AssetType } from '../../domain/assets';

function isCode128Printable(code: string): boolean {
  if (code.length === 0) return false;
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i);
    if (ch < 32 || ch > 126) return false;
  }
  return true;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildCode128SvgMarkup(code: string, widthCss: string, heightCss: string): string {
  if (!isCode128Printable(code)) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthCss}" height="${heightCss}" viewBox="0 0 1 1" preserveAspectRatio="none" style="display:block;width:${widthCss};height:${heightCss};background:#FFFFFF;"><rect x="0" y="0" width="1" height="1" fill="#FFFFFF"/></svg>`;
  }
  const mods = Barcode128.modules(code);
  const total = mods.reduce((a, b) => a + b, 0);
  const rects: string[] = [];
  let x = 0;
  let bar = true;
  for (const w of mods) {
    if (bar && w > 0) {
      rects.push(`<rect x="${x}" y="0" width="${w}" height="60" fill="#000000"/>`);
    }
    x += w;
    bar = !bar;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 60" preserveAspectRatio="none" shape-rendering="crispEdges" style="display:block;width:${widthCss};height:${heightCss};background:#FFFFFF;"><rect x="0" y="0" width="${total}" height="60" fill="#FFFFFF"/>${rects.join('')}</svg>`;
}

/// بطاقة باركود الأصل: تُعرض وتُطبع وتُلصق عليه.
///
/// **لماذا باركود لا رمز QR:** الملصق يُلصق على جانب فرن أو خزان، ويُقرأ بماسح
/// USB خطّي كالذي في المستودعات — وهو لا يقرأ QR. والباركود الخطي يُقرأ من
/// مسافة أبعد على سطح منحنٍ.
export function showAssetBarcodeSheet(asset: Asset): Promise<void> {
  const code = AssetRules.barcodeOf({
    id: asset.id,
    serialNumber: asset.serialNumber,
  });
  return showImdModal<void>({
    title: `باركود: ${asset.name}`,
    icon: 'qr-code',
    maxWidth: 460,
    builder: (ctx) => (
      <div className="flex flex-col items-stretch">
        <div
          className="flex flex-col items-center rounded-[12px] border px-4 py-[18px]"
          style={{
            backgroundColor: ImdFixedColors.paper.css,
            borderColor: ctx.colors.ring.css,
          }}
        >
          <div
            className="text-center font-bold"
            style={{ fontSize: 15, color: '#111111' }}
          >
            {asset.name}
          </div>
          <div className="mt-[2px]" style={{ fontSize: 12, color: '#666666' }}>
            {AssetType.label(asset.assetType)}
          </div>
          <div className="mt-[14px]">
            <AssetBarcode code={code} />
          </div>
          <div
            dir="ltr"
            className="mt-[6px]"
            style={{
              fontFamily: 'monospace',
              fontSize: 14,
              letterSpacing: '2px',
              color: '#111111',
            }}
          >
            {code}
          </div>
        </div>
        <div className="mt-3">
          <ImdNote
            text={
              asset.serialNumber.length === 0
                ? 'لا رقم تسلسلي لهذا الأصل، فالرمز مشتقّ من معرّفه ويبقى ثابتًا ما بقي. أدخل الرقم التسلسلي إن وُجد على لوحة الصنع ليُطبع بدله.'
                : 'الرمز هو الرقم التسلسلي نفسه المدوَّن على لوحة صنع الأصل.'
            }
          />
        </div>
      </div>
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إغلاق"
          onPressed={() => ctx.close()}
          colors={ctx.colors}
        />
        <ImdButton
          label="طباعة الملصق"
          icon="printer"
          onPressed={() => {
            void printAssetLabel(asset);
          }}
          colors={ctx.colors}
        />
      </>
    ),
  }).then(() => undefined);
}

export interface AssetBarcodeProps {
  readonly code: string;
  readonly width?: number;
  readonly height?: number;
}

/// رسم Code 128 على الشاشة.
export function AssetBarcode({ code, width = 300, height = 74 }: AssetBarcodeProps) {
  const { total, bars } = useMemo(() => {
    // رمز لا يقبله Code128 (محارف عربية مثلًا) — يبقى الإطار فارغًا والنص
    // أسفله مقروءًا، فلا تنهار الشاشة.
    if (!isCode128Printable(code)) {
      return { total: 0, bars: [] as Array<{ readonly x: number; readonly w: number }> };
    }
    try {
      const mods = Barcode128.modules(code);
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
    } catch {
      return { total: 0, bars: [] as Array<{ readonly x: number; readonly w: number }> };
    }
  }, [code]);

  // الخلفية بيضاء دائمًا ولو كانت الواجهة داكنة: الماسح يقرأ التباين، وباركود
  // أبيض على أسود لا يُقرأ بأكثر الأجهزة.
  return (
    <svg
      role="img"
      aria-label={code}
      width={width}
      height={height}
      viewBox={total > 0 ? `0 0 ${total} ${height}` : `0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="block shrink-0"
      shapeRendering="crispEdges"
      style={{ backgroundColor: ImdFixedColors.paper.css }}
    >
      <rect
        x={0}
        y={0}
        width={total > 0 ? total : width}
        height={height}
        fill={ImdFixedColors.paper.css}
      />
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#000000" />
      ))}
    </svg>
  );
}

/// توليد قالب HTML/CSS لملصق بحجم بطاقة (٧×٤ سم) وهامش ٣ مم (بديل ويب للطباعة).
export function buildAssetLabelPrintHtml(asset: Asset): string {
  const code = AssetRules.barcodeOf({
    id: asset.id,
    serialNumber: asset.serialNumber,
  });
  const family = ImdPrintFonts.of(ImdPrintFonts.defaultFamily);
  const svg = buildCode128SvgMarkup(code, '5.4cm', '1.4cm');
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(asset.name)}</title>
<style>
  @page { size: 7cm 4cm; margin: 3mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 7cm;
    height: 4cm;
    background: #FFFFFF;
    color: #000000;
    font-family: "${escapeHtml(family.family)}", "Cairo", "Tajawal", sans-serif;
  }
  .label {
    width: 100%;
    height: 100%;
    padding: 3mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .name { font-size: 10pt; font-weight: 700; line-height: 1.25; }
  .type { font-size: 7pt; color: #555555; margin-top: 1pt; }
  .bars { margin-top: 4pt; }
  .code {
    margin-top: 2pt;
    font-size: 8pt;
    letter-spacing: 1.2pt;
    font-family: monospace;
    direction: ltr;
  }
</style>
</head>
<body>
  <div class="label">
    <div class="name">${escapeHtml(asset.name)}</div>
    <div class="type">${escapeHtml(AssetType.label(asset.assetType))}</div>
    <div class="bars">${svg}</div>
    <div class="code">${escapeHtml(code)}</div>
  </div>
</body>
</html>`;
}

/// ملصق بحجم بطاقة (٧×٤ سم) يُطبع ويُلصق على الأصل.
export async function printAssetLabel(asset: Asset): Promise<void> {
  if (typeof document === 'undefined' || !document.body) return;
  const html = buildAssetLabelPrintHtml(asset);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  await new Promise<void>((resolve) => {
    const cleanup = () => {
      try {
        iframe.remove();
      } catch {
        // تجاهل خطأ الإزالة إن كان العنصر قد أُزيل مسبقًا.
      }
      resolve();
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // بيئات الاختبار بلا نافذة طباعة.
      }
      setTimeout(cleanup, 100);
    };

    iframe.srcdoc = html;
  });
}
