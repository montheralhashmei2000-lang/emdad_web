import { useEffect, useRef, useState } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdFld, ImdTextController, imdSetText } from '../../../core/ui/imd_form';
import { nf } from '../../../core/ui/imd_format';
import type { ImdColors } from '../../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdIconButton,
} from '../../../core/ui/imd_widgets';
import type { RationOrderLine } from '../../../data/db/app_database';
import type { RationOrderFull } from '../../../data/repos/ration_repo';
import { RationLineDraft, RationRules } from '../../../domain/ration_order';

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export interface RationApproveSheetProps {
  readonly full: RationOrderFull;

  /// رصيد المستودع المورِّد لكل صنف.
  readonly available: Readonly<Record<string, number>>;
  readonly onClose: (result?: Record<string, number> | null) => void;
  readonly colors?: ImdColors;
}

/// ورقة الاعتماد: سطرًا سطرًا، بالمطلوب والمتاح والمعتمَد.
///
/// كان الاعتماد إقرارًا للمطلوب كلّه بضغطة، مع أن [RationRepo.approve] يقبل
/// كمياتٍ مقلَّصة و[RationRules.validateApproved] يحرسها. فكانت القدرة موجودة
/// في الطبقات ولا سبيل إليها من الشاشة.
export function RationApproveSheet({
  full,
  available,
  onClose,
  colors,
}: RationApproveSheetProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  const qtyMapRef = useRef<Map<string, ImdTextController> | null>(null);
  if (qtyMapRef.current === null) {
    const map = new Map<string, ImdTextController>();
    for (const l of full.lines) {
      map.set(l.id, new ImdTextController(`${l.requestedQty}`));
    }
    qtyMapRef.current = map;
  }

  useEffect(() => {
    const map = qtyMapRef.current;
    return () => {
      if (map) {
        for (const ctrl of map.values()) {
          ctrl.dispose();
        }
      }
    };
  }, []);

  const qtyMap = qtyMapRef.current;

  const valueOf = (lineId: string): number =>
    tryParseDouble(qtyMap.get(lineId)?.text ?? '') ?? 0;

  const availableFor = (l: RationOrderLine): number => available[l.itemId] ?? 0;

  const setAll = (pick: (l: RationOrderLine) => number) => {
    for (const l of full.lines) {
      const ctrl = qtyMap.get(l.id);
      if (ctrl) imdSetText(ctrl, `${pick(l)}`);
    }
    bump();
  };

  /// أخطاء تمنع الاعتماد — تُحسب من قاعدة المجال نفسها لا من نسخةٍ منها.
  const lines = full.lines;
  const error = RationRules.validateApproved(
    lines.map(
      (l) =>
        new RationLineDraft({
          itemId: l.itemId,
          requestedQty: l.requestedQty,
          approvedQty: valueOf(l.id),
        }),
    ),
  );

  const total = lines.reduce((s, l) => s + valueOf(l.id), 0);
  const short = lines.filter((l) => valueOf(l.id) > availableFor(l)).length;
  const cut = lines.filter((l) => valueOf(l.id) < l.requestedQty).length;
  const empty = lines.every((l) => valueOf(l.id) <= 0);

  const summaryParts = [
    `الإجمالي المعتمد: ${nf(total)}`,
    ...(cut > 0 ? [`مقلَّص: ${cut} سطرًا`] : []),
    ...(short > 0 ? [`يتجاوز رصيد المورِّد: ${short} سطرًا`] : []),
  ];

  const handleApprove = () => {
    const decided: Record<string, number> = {};
    for (const l of lines) {
      decided[l.id] = valueOf(l.id);
    }
    onClose(decided);
  };

  return (
    <div className="flex flex-col items-stretch">
      <div style={{ fontSize: 12.5, color: c.muted.css, lineHeight: 1.6 }}>
        {`المورِّد «${full.order.supplyingWarehouse}» — الكمية المعتمدة لا تتجاوز المطلوبة، وقد تقلّ عنها.`}
      </div>

      <div style={{ height: 10 }} />

      <div className="flex flex-wrap gap-2">
        <ImdButtonOutline
          label="اعتماد كامل المطلوب"
          icon="check"
          small={true}
          onPressed={() => setAll((l) => l.requestedQty)}
          colors={c}
        />
        <ImdButtonOutline
          label="تقليص إلى المتاح"
          icon="scale"
          small={true}
          onPressed={() =>
            setAll((l) =>
              l.requestedQty < availableFor(l) ? l.requestedQty : availableFor(l),
            )
          }
          colors={c}
        />
        <ImdButtonOutline
          label="تصفير الكل"
          icon="x"
          small={true}
          onPressed={() => setAll(() => 0)}
          colors={c}
        />
      </div>

      <div style={{ height: 12 }} />

      <div className="max-h-[45vh] overflow-y-auto">
        <div className="flex flex-col items-stretch">
          {lines.map((l) => {
            const have = availableFor(l);
            const want = valueOf(l.id);
            const over = want > have;
            const ctrl = qtyMap.get(l.id)!;
            return (
              <div
                key={l.id}
                className="flex items-center"
                style={{ paddingBottom: 10 }}
              >
                <div className="min-w-0 flex-1 flex flex-col items-start">
                  <div style={{ fontWeight: 600, color: c.text.css }}>
                    {`${l.itemCode} · ${l.itemName}`}
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: over ? c.danger.css : c.muted.css,
                    }}
                  >
                    {`مطلوب ${nf(l.requestedQty)} ${l.unitName} · متاح ${nf(have)}`}
                  </div>
                </div>
                <div style={{ width: 10, flexShrink: 0 }} />
                <div style={{ width: 110, flexShrink: 0 }}>
                  <ImdFld
                    controller={ctrl}
                    number={true}
                    hint="معتمد"
                    onChanged={() => bump()}
                    colors={c}
                  />
                </div>
                <div style={{ width: 6, flexShrink: 0 }} />
                <ImdIconButton
                  icon="scale"
                  tooltip="اجعلها المتاح"
                  onPressed={() => {
                    imdSetText(
                      ctrl,
                      `${l.requestedQty < have ? l.requestedQty : have}`,
                    );
                    bump();
                  }}
                  colors={c}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div
        style={{
          height: 1,
          marginBlock: 11,
          backgroundColor: c.line.css,
        }}
      />

      <div className="flex items-center">
        <div
          className="min-w-0 flex-1"
          style={{
            fontSize: 12.5,
            color: short > 0 ? c.danger.css : c.text2.css,
            fontWeight: 600,
          }}
        >
          {summaryParts.join(' · ')}
        </div>
      </div>

      {error !== null ? (
        <>
          <div style={{ height: 8 }} />
          <div
            style={{
              fontSize: 12.5,
              color: c.danger.css,
              fontWeight: 600,
            }}
          >
            {`✖ ${error}`}
          </div>
        </>
      ) : empty ? (
        <>
          <div style={{ height: 8 }} />
          <div
            style={{
              fontSize: 12.5,
              color: c.danger.css,
              fontWeight: 600,
            }}
          >
            ✖ كل السطور بصفر — لا شيء يُستلم. اعتمد كميةً أو ارفض الطلبية.
          </div>
        </>
      ) : short > 0 ? (
        <>
          <div style={{ height: 8 }} />
          <div
            style={{
              fontSize: 12.5,
              color: c.warn.css,
              lineHeight: 1.6,
            }}
          >
            ⚠ الاعتماد يتجاوز رصيد المورِّد — سيُرفض السند عند الاستلام إن لم يصل
            التوريد قبله.
          </div>
        </>
      ) : null}

      <div style={{ height: 14 }} />

      <div className="flex items-center justify-end gap-2.5">
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => onClose(null)}
          colors={c}
        />
        <ImdButton
          label="اعتماد"
          icon="check"
          onPressed={error !== null || empty ? null : handleApprove}
          colors={c}
        />
      </div>
    </div>
  );
}
