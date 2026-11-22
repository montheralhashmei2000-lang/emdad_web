import { SharedPreferences } from '../security/shared_prefs';
import { nf } from '../ui/imd_format';
import { ImdFixedColors, ImdSizes } from '../ui/imd_tokens';
import { ImdButton, ImdButtonOutline, ImdChip, ImdTone } from '../ui/imd_widgets';
import { Barcode128, Barcode128View } from './barcode128';
import { showPrintPreview } from './print_preview';

export interface BarcodeLabel {
  readonly name: string;
  readonly code: string;
  readonly barcode: string;
}

/// اسم متوافق مع المستهلكين السابقين (items_screen.tsx).
export type BarcodeLabelEntry = BarcodeLabel;

export class PdfPageFormat {
  static readonly mm = 72.0 / 25.4;

  readonly width: number;
  readonly height: number;
  readonly marginAll: number;

  constructor(width: number, height: number, options?: { readonly marginAll?: number }) {
    this.width = width;
    this.height = height;
    this.marginAll = options?.marginAll ?? 0;
  }

  get availableWidth(): number {
    return this.width - this.marginAll * 2;
  }

  get availableHeight(): number {
    return this.height - this.marginAll * 2;
  }
}

function tryParseDouble(raw: string): number | null {
  const s = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

function escapePdfAscii(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const ch = code >= 32 && code <= 126 ? text[i] : '?';
    if (ch === '\\' || ch === '(' || ch === ')') {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function fmtPt(v: number): string {
  const fixed = v.toFixed(4);
  return fixed.replace(/\.?0+$/, '') || '0';
}

/// حجم ملصق الباركود بالمليمتر. **محلي لكل جهاز** (SharedPreferences): الطابعة
/// ولفّة الملصقات تخصّان الجهاز، فلا يُزامَن.
export class LabelSize {
  readonly widthMm: number;
  readonly heightMm: number;

  constructor(widthMm: number, heightMm: number) {
    this.widthMm = widthMm;
    this.heightMm = heightMm;
  }

  static readonly prefsKey = 'imdad.labelSize';
  static readonly defaults = new LabelSize(35, 25);
  static readonly presets: readonly LabelSize[] = [
    new LabelSize(35, 25),
    new LabelSize(50, 30),
    new LabelSize(60, 40),
  ];

  /// حدود «مخصص» المقبولة.
  static readonly minMm = 15;
  static readonly maxMm = 200;

  equals(other: unknown): boolean {
    return (
      other instanceof LabelSize &&
      other.widthMm === this.widthMm &&
      other.heightMm === this.heightMm
    );
  }

  get isPreset(): boolean {
    return LabelSize.presets.some((p) => p.equals(this));
  }

  get label(): string {
    return `${LabelSize.mm(this.widthMm)}×${LabelSize.mm(this.heightMm)} مم`;
  }

  static mm(v: number): string {
    return v === Math.round(v) ? String(Math.trunc(v)) : String(v);
  }

  static valid(w: number, h: number): boolean {
    return (
      w >= LabelSize.minMm &&
      w <= LabelSize.maxMm &&
      h >= LabelSize.minMm &&
      h <= LabelSize.maxMm
    );
  }

  static async load(): Promise<LabelSize> {
    try {
      const prefs = await SharedPreferences.getInstance();
      const parts = (prefs.getString(LabelSize.prefsKey) ?? '').split('x');
      if (parts.length === 2) {
        const w = tryParseDouble(parts[0]);
        const h = tryParseDouble(parts[1]);
        if (w !== null && h !== null && LabelSize.valid(w, h)) {
          return new LabelSize(w, h);
        }
      }
    } catch {
      // تفضيل محلي تالف أو غير متاح ⇒ الافتراضي.
    }
    return LabelSize.defaults;
  }

  static async save(s: LabelSize): Promise<void> {
    const prefs = await SharedPreferences.getInstance();
    await prefs.setString(LabelSize.prefsKey, `${s.widthMm}x${s.heightMm}`);
  }

  get pageFormat(): PdfPageFormat {
    return new PdfPageFormat(
      this.widthMm * PdfPageFormat.mm,
      this.heightMm * PdfPageFormat.mm,
      { marginAll: 1.5 * PdfPageFormat.mm },
    );
  }
}

/// ملصقٌ واحد في الورقة: الرمز الشريطي فوق نصّه.
function LabelCard({ l }: { readonly l: BarcodeLabel }) {
  return (
    <div
      className="flex flex-col items-center rounded-[6px] border border-[#BBBBBB] px-1 py-1.5"
      style={{ backgroundColor: ImdFixedColors.paper.css }}
    >
      <div
        className="w-full text-center text-[10px] font-black leading-tight"
        style={{
          color: ImdFixedColors.ink.css,
          fontFamily: ImdSizes.font,
        }}
      >
        {l.name}
      </div>
      <div className="text-[9px] text-[#555555]">كود: {l.code}</div>
      <Barcode128View value={l.barcode} />
    </div>
  );
}

export interface BarcodeLabelsSheetProps {
  readonly labels: readonly BarcodeLabel[];
  readonly onClose?: () => void;
}

/// ورقة ملصقات الباركود: شريط (طباعة، إغلاق، عدد الملصقات) ثم معاينة بشبكة 3 أعمدة.
/// الطباعة نفسها صفحةٌ لكل ملصق بحجم [LabelSize] المحفوظ على الجهاز.
export function BarcodeLabelsSheet({ labels, onClose }: BarcodeLabelsSheetProps) {
  return (
    <div className="min-h-full bg-[#F1F5F2] p-3.5" dir="rtl">
      <div className="flex flex-col items-stretch">
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <ImdButton
            label="طباعة (حفظ PDF)"
            icon="printer"
            onPressed={() => {
              void BarcodeLabelsSheet.printLabels(labels);
            }}
          />
          <ImdButtonOutline label="إغلاق" onPressed={onClose} />
          <ImdChip label={`${nf(labels.length)} ملصق`} tone={ImdTone.code} />
        </div>
        <div className="mx-auto w-full max-w-[800px]">
          <div className="grid grid-cols-3 gap-1.5">
            {labels.map((l, idx) => (
              <LabelCard key={`${l.barcode}-${idx}`} l={l} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/// بناء محتوى صفحة ملصق واحد بلغة PDF (أشرطة Code 128-B + نص الباركود) مقيسًا على مساحته.
function buildLabelStream(l: BarcodeLabel, format: PdfPageFormat): string {
  const w = format.availableWidth;
  const h = format.availableHeight;
  const margin = format.marginAll;
  const mods = Barcode128.modules(l.barcode);
  const total = mods.reduce((a, b) => a + b, 0);
  const fName = clamp(h * 0.13, 5.0, 11.0);
  const fCode = clamp(h * 0.10, 4.5, 9.0);
  const fDigits = clamp(h * 0.10, 4.5, 8.0);
  const barH = clamp(h - (fName + fCode + fDigits) * 1.35, 8.0, h);
  const barBottom = margin + fDigits * 1.25;

  const ops: string[] = ['0 0 0 rg'];
  if (total > 0) {
    const s = w / total;
    let x = 0;
    let bar = true;
    for (const m of mods) {
      if (bar && m > 0) {
        ops.push(`${fmtPt(margin + x * s)} ${fmtPt(barBottom)} ${fmtPt(m * s)} ${fmtPt(barH)} re f`);
      }
      x += m;
      bar = !bar;
    }
  }

  const asciiBarcode = escapePdfAscii(l.barcode);
  const approxTextW = asciiBarcode.length * fDigits * 0.52;
  const textX = Math.max(margin, margin + (w - approxTextW) / 2);
  ops.push(`BT /F1 ${fmtPt(fDigits)} Tf ${fmtPt(textX)} ${fmtPt(margin)} Td (${asciiBarcode}) Tj ET`);
  return `${ops.join('\n')}\n`;
}

/// صفحة PDF لكل ملصق بحجم [size] (طابعات لفّات الملصقات)، لا شبكة على A4.
BarcodeLabelsSheet.buildPdf = async function buildPdf(
  labels: readonly BarcodeLabel[],
  options?: { readonly size?: LabelSize },
): Promise<Uint8Array> {
  const size = options?.size ?? LabelSize.defaults;
  const format = size.pageFormat;
  const wPt = fmtPt(format.width);
  const hPt = fmtPt(format.height);

  // كائنات PDF: 1=Catalog, 2=Pages, 3=Font (Helvetica), ثم لكل ملصق: (Content, Page).
  const objects: string[] = [];
  const pageIds: number[] = [];
  const baseObj = 4;

  for (let i = 0; i < labels.length; i++) {
    const contentId = baseObj + i * 2;
    const pageId = contentId + 1;
    pageIds.push(pageId);
  }

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  for (let i = 0; i < labels.length; i++) {
    const contentId = baseObj + i * 2;
    const stream = buildLabelStream(labels[i], format);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
  }

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let byteOffset = chunks[0].length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const objStr = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(objStr);
    byteOffset += objStr.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines: string[] = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n'];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(xrefLines.join(''), trailer);

  const pdfText = chunks.join('');
  const out = new Uint8Array(pdfText.length);
  for (let i = 0; i < pdfText.length; i++) {
    out[i] = pdfText.charCodeAt(i) & 0xff;
  }
  return out;
};

BarcodeLabelsSheet.printLabels = async function printLabels(
  labels: readonly BarcodeLabel[],
): Promise<void> {
  const bytes = await BarcodeLabelsSheet.buildPdf(labels, { size: await LabelSize.load() });
  await showPrintPreview(bytes, { name: 'ملصقات الباركود' });
};
