import { useState } from 'react';
import {
  ImdF2,
  ImdFld,
  ImdLabeled,
  ImdTextController,
} from '../../core/ui/imd_form';
import {
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  ImdSelect,
  showImdModal,
} from '../../core/ui/imd_widgets';
import { DailyFormVars, DailySign } from '../../domain/daily_movement_form';

type SignControllerRow = readonly [ImdTextController, ImdTextController];

const SIGN_SLOTS = 3;

function buildSignControllers(
  src: readonly DailySign[],
): SignControllerRow[] {
  const rows: SignControllerRow[] = [];
  for (let i = 0; i < SIGN_SLOTS; i++) {
    rows.push([
      new ImdTextController(i < src.length ? src[i].role : ''),
      new ImdTextController(i < src.length ? src[i].name : ''),
    ]);
  }
  return rows;
}

function readSignRows(rows: readonly SignControllerRow[]): DailySign[] {
  const out: DailySign[] = [];
  for (const [roleCtrl, nameCtrl] of rows) {
    const role = roleCtrl.text.trim();
    const name = nameCtrl.text.trim();
    if (role.length > 0 || name.length > 0) {
      out.push(new DailySign(role, name));
    }
  }
  return out;
}

function SignBlock({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: readonly SignControllerRow[];
}) {
  return (
    <div className="flex flex-col items-stretch">
      <div
        className="font-bold"
        style={{ paddingTop: 14, paddingBottom: 6 }}
      >
        {title}
      </div>
      {rows.map(([roleCtrl, nameCtrl], idx) => (
        <div key={idx} style={{ paddingBottom: 8 }}>
          <ImdF2>
            <ImdLabeled label={`المسمّى ${idx + 1}`}>
              <ImdFld controller={roleCtrl} hint="مثال: أمين المخزن" />
            </ImdLabeled>
            <ImdLabeled label="الرتبة والاسم">
              <ImdFld
                controller={nameCtrl}
                hint="فارغ ⇒ مدير المستودع لخانة «أمين»"
              />
            </ImdLabeled>
          </ImdF2>
        </div>
      ))}
    </div>
  );
}

function DailyFormVarsDialogBody({
  main,
  sub,
  perWh,
  warehouses,
}: {
  readonly main: readonly SignControllerRow[];
  readonly sub: readonly SignControllerRow[];
  readonly perWh: Readonly<Record<string, readonly SignControllerRow[]>>;
  readonly warehouses: readonly string[];
}) {
  const [picked, setPicked] = useState<string>(
    warehouses.length === 0 ? '' : warehouses[0],
  );

  return (
    <div dir="rtl" className="flex flex-col items-stretch">
      <ImdNote
        text={
          'تقرير «جميع المخازن» يُوقَّع بتواقيع المخزن الرئيسي. وخانة «أمين …» ' +
          'بلا اسمٍ يُطبع فيها مدير المستودع من تعريفه.'
        }
      />
      <SignBlock title="تواقيع المخزن الرئيسي" rows={main} />
      <SignBlock title="تواقيع المخزن الفرعي (المعسكر)" rows={sub} />
      {warehouses.length > 0 && (
        <div className="flex flex-col items-stretch">
          <div style={{ height: 14 }} />
          <ImdLabeled label="تواقيع مخزنٍ بعينه (فارغة ⇒ تواقيع شكله)">
            <ImdSelect<string>
              items={warehouses.map((w) => [w, w] as const)}
              value={picked}
              onChanged={(v) => setPicked(v ?? picked)}
            />
          </ImdLabeled>
          <SignBlock
            key={picked}
            title={`تواقيع «${picked}»`}
            rows={perWh[picked] ?? []}
          />
        </div>
      )}
    </div>
  );
}

/// نافذة «التواقيع» لتقرير الحركة اليومية: خانات المخزن الرئيسي، والفرعي، ولأي
/// مخزنٍ بعينه (تغلب خانات شكله). وخانة «أمين …» بلا اسمٍ تأخذ اسم مدير المستودع
/// من تعريفه عند الطباعة. تُعيد القيم الجديدة أو `null` عند الإلغاء.
///
/// بيانات البرقية (الرقم والسرية والأسبقية والمرفقات) لم تعد تُطبع منذ أُزيلت أسطر
/// الحقول من الورقة (2026-10-25)، فتبقى محفوظةً كما هي ولا تُعرض هنا.
export async function showDailyFormVarsDialog(
  current: DailyFormVars,
  {
    warehouses = [],
  }: {
    readonly warehouses?: readonly string[];
  } = {},
): Promise<DailyFormVars | null> {
  // ثلاث خانات توقيع لكل شكل — العدد الذي تتّسع له الورقة؛ فارغةٌ تُحذف عند الحفظ.
  const main = buildSignControllers(current.mainSigns);
  const sub = buildSignControllers(current.subSigns);
  const perWh: Record<string, SignControllerRow[]> = {};
  for (const w of warehouses) {
    perWh[w] = buildSignControllers(current.warehouseSigns[w] ?? []);
  }

  return showImdModal<DailyFormVars>({
    title: 'تواقيع تقرير الحركة اليومية',
    icon: 'sliders',
    maxWidth: 640,
    builder: () => (
      <DailyFormVarsDialogBody
        main={main}
        sub={sub}
        perWh={perWh}
        warehouses={warehouses}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(null)}
          colors={ctx.colors}
        />
        <ImdButton
          label="حفظ"
          icon="save"
          colors={ctx.colors}
          onPressed={() => {
            const nextWh: Record<string, readonly DailySign[]> = {};
            // مخازن خارج نطاق هذه النافذة تبقى كما حُفظت.
            for (const [k, v] of Object.entries(current.warehouseSigns)) {
              if (!Object.prototype.hasOwnProperty.call(perWh, k)) {
                nextWh[k] = v;
              }
            }
            for (const [k, rows] of Object.entries(perWh)) {
              const parsed = readSignRows(rows);
              if (parsed.length > 0) {
                nextWh[k] = parsed;
              }
            }
            ctx.close(
              current.copyWith({
                // قائمةٌ فارغة تعني «ورقة بلا توقيع» — لا نُعيد الافتراضي خلسةً.
                mainSigns: readSignRows(main),
                subSigns: readSignRows(sub),
                warehouseSigns: nextWh,
              }),
            );
          }}
        />
      </>
    ),
  });
}
