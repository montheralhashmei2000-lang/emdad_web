import { Fragment, type Key, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdBp, type ImdColors, ImdSizes } from '../../../core/ui/imd_tokens';
import { ImdCol, ImdCompact, ImdTable } from '../../../core/ui/imd_widgets';

export interface ImdEntryTableProps {
  readonly columns: readonly ImdCol[];
  readonly rows: readonly (readonly ReactNode[])[];
  readonly rowKeys: readonly Key[];
  readonly empty?: string;
  /// ترقيم الصفحات للجداول الطويلة (الأرصدة الافتتاحية، العدّ الفعلي).
  readonly pageSize?: number;
  /// بطاقاتٌ على الجوال: سندات الإدخال لها عرض جوّالها الخاص فتتركها `false`؛
  /// أما شاشات القوائم الطويلة فتحتاجها.
  readonly cards?: boolean;
  /// أقل عرضٍ للجدول — تمريرٌ أفقيٌّ إن ضاق عنه.
  readonly minWidth?: number;
  readonly colors?: ImdColors;
}

/// جدول إدخال الأصناف على سطح المكتب — الأسلوب البصري موحَّدٌ **بالبناء**:
/// كل شاشات السندات تمرّ من هنا، فلا تتفق على تمرير المعاملات نفسها بل
/// ترثها. ومن أراد تبديل الأسلوب بدّله هنا مرةً واحدة.
///
/// رأسٌ ثابتٌ بلون التمييز، خطوط شبكة، خطٌّ ١٢، وحشوةٌ ضيّقة. أمّا الحقول
/// نفسها فتُصغَّر تلقائيًّا: [ImdCompact] يعلنها فوق الجدول كلّه.
export function ImdEntryTable({
  columns,
  rows,
  rowKeys,
  empty = 'لم يُضف صنف بعد',
  pageSize,
  cards = false,
  minWidth,
  colors,
}: ImdEntryTableProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  // بطاقات الجوال ليست شبكة: حقولها بحدودها وزواياها المعتادة، والالتصاق للجدول وحده.
  const asCards = cards && ImdBp.of().mobile && rows.length > 0;

  return (
    <ImdCompact flush={!asCards}>
      <ImdTable
        columns={columns}
        rows={rows}
        rowKeys={rowKeys}
        empty={empty}
        cards={cards}
        pageSize={pageSize}
        minWidth={minWidth}
        maxHeight={ImdSizes.tableMaxHeight()}
        headerBackground={c.accent}
        headerForeground={c.onAccent}
        flushCells={!asCards}
        gridLines={true}
        cellFontSize={12}
        colors={c}
      />
    </ImdCompact>
  );
}

export namespace ImdEntryTable {
  /// ارتفاع صفّ الجدول = ارتفاع الحقل المدمج نفسه ([ImdSizes.compactField]):
  /// الحقل يملأ الصفّ كلّه فلا فراغ فوقه ولا تحته، ويلتصق الصفّ الثاني بالأول
  /// بخطّ الشبكة وحده. ثابتٌ فلا يتغيّر بتغيّر محتوى خليةٍ واحدة.
  export function getRowHeight(): number {
    return ImdSizes.compactField;
  }

  /// خليةٌ بارتفاع الصفّ: ما فيها (حقلٌ نصّي أو قائمةٌ أو رصيدٌ أو أزرار) يأخذ
  /// الارتفاع كلّه — **لا يُتوسَّط بحجمه** — فيتساوى الجميع رأسيًّا.
  export function cell(child: ReactNode): ReactNode {
    return (
      <div
        className="flex w-full items-stretch"
        style={{ height: ImdSizes.compactField }}
      >
        <div className="min-w-0 flex-1">{child}</div>
      </div>
    );
  }

  /// خليةُ **نصٍّ أو شارة** (ما ليس حقلًا): تتوسّط الصفّ رأسيًّا ولا تتمدّد به،
  /// فيبقى بجوار الحقول على خطٍّ واحد.
  export function textCell(child: ReactNode): ReactNode {
    return (
      <div
        className="flex items-center justify-start"
        style={{
          height: ImdSizes.compactField,
          paddingInline: ImdSizes.compactPadH,
        }}
      >
        {child}
      </div>
    );
  }

  /// خليةُ أزرارٍ في آخر الصفّ: بجوار بعضها، كلٌّ بارتفاع الحقل (يرثه من
  /// [ImdCompact]).
  export function actions(buttons: readonly ReactNode[]): ReactNode {
    return (
      <div
        className="inline-flex items-center"
        style={{ height: ImdSizes.compactField }}
      >
        {buttons.map((b, i) => (
          <Fragment key={i}>{b}</Fragment>
        ))}
      </div>
    );
  }
}

Object.defineProperty(ImdEntryTable, 'rowHeight', {
  get: () => ImdSizes.compactField,
  configurable: true,
});

export interface ImdEntryBalanceCellProps {
  readonly text: string;
  readonly colors?: ImdColors;
}

/// خلية «الرصيد» في جدول الإدخال — حقلُ قراءةٍ لا إدخال.
///
/// بشكل الحقول المجاورة نفسه (الحدّ والزوايا والارتفاع) بخلفيةٍ هادئة، فتبدو
/// حقلًا بين حقول لا نصًّا سائبًا بحجمٍ آخر. خطُّها ١١ لا ١٢ ولونها أهدأ: هي
/// سياقٌ يُطمئن قبل كتابة الكمية، لا رقمٌ يُنافس الحقول. وبلا صنفٍ مختار تبقى
/// شرطةً لا فراغًا، فيُعرف أن العمود موجودٌ وأن قيمته لم تُعرف بعد.
export function ImdEntryBalanceCell({ text, colors }: ImdEntryBalanceCellProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const empty = text.trim().length === 0;

  return (
    <div
      className="flex h-full w-full items-center justify-center"
      style={{
        paddingInline: ImdSizes.compactPadH,
        // ملتصقةٌ بحدود الخلية: بلا زوايا ولا حدٍّ — خطّ الشبكة يفصلها.
        backgroundColor: c.bg.css,
      }}
    >
      <span
        className="truncate"
        style={{
          fontSize: 11.5,
          color: empty ? c.faint.css : c.muted.css,
        }}
      >
        {empty ? '—' : text}
      </span>
    </div>
  );
}
