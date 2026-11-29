import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdF2,
  ImdICard,
  ImdLabeled,
  ImdLd,
} from '../../core/ui/imd_form';
import { arDay, nf } from '../../core/ui/imd_format';
import { ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import type { ImdColor } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdChip,
  ImdCol,
  ImdNote,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
} from '../../core/ui/imd_widgets';
import type { Facility } from '../../data/db/tables/core_tables';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import {
  VarianceIndicator,
  VarianceLevel,
  VarianceSummary,
  varianceLevelLabel,
  type VarianceLine,
} from '../../domain/entitlement_actual';
import { MealPlanRules } from '../../domain/meal_plan';

function monthStart(): string {
  const n = new Date();
  return MealPlanRules.ymd(new Date(n.getFullYear(), n.getMonth(), 1));
}

const VARIANCE_COLUMNS: readonly ImdCol[] = [
  new ImdCol('الصنف'),
  new ImdCol('المعياري', { numeric: true }),
  new ImdCol('الفعلي', { numeric: true }),
  new ImdCol('الفرق', { numeric: true }),
  new ImdCol('الانحراف', { numeric: true }),
  new ImdCol('المستوى'),
];

/// مؤشر الانحراف التمويني: ما طُبخ فعلًا مقابل المتوقَّع لكل صنف على فترة.
///
/// يُقرأ من سجل الطهي نفسه: لكل سطرٍ متوقَّعه يوم سُجّل (من الخطة أو المقرر)
/// وفعليّه. والحكم بحدود «سياسة الصرف» المزامَنة (±٥٪ معيار، نقصٌ فوق ١٥٪):
/// أخضر سليم، أصفر نقص إمداد، أحمر هدر أو تجاوز. السطر بلا متوقَّع لا يُحكم
/// عليه ويُعدّ وحده.
export function RationVarianceView() {
  const db = useAppDatabase();
  const c = useImdColors();
  const mountedRef = useRef(true);

  const [from, setFrom] = useState<string>(() => monthStart());
  const [to, setTo] = useState<string>(() => MealPlanRules.ymd(new Date()));
  const [facilityId, setFacilityId] = useState<string>('');
  const [facilities, setFacilities] = useState<readonly Facility[]>([]);
  const [summary, setSummary] = useState<VarianceSummary | null>(null);
  const [tolerance, setTolerance] = useState<number>(
    VarianceIndicator.tolerancePct,
  );
  const [under, setUnder] = useState<number>(VarianceIndicator.underPct);
  const [loading, setLoading] = useState<boolean>(true);

  const fromRef = useRef(from);
  fromRef.current = from;
  const toRef = useRef(to);
  toRef.current = to;
  const facilityIdRef = useRef(facilityId);
  facilityIdRef.current = facilityId;

  const load = useCallback(async () => {
    if (db === null) return;
    setLoading(true);
    const [facs, policy, logs] = await Promise.all([
      new CatalogRepo(db).facilities(),
      new MealDispatchRepo(db).policy(),
      new DailyRepo(db).kitchenLogsBetween(fromRef.current, toRef.current, {
        facilityId: facilityIdRef.current,
      }),
    ]);
    if (!mountedRef.current) return;
    setFacilities(facs);
    setTolerance(policy.tolerancePct);
    setUnder(policy.underPct);
    setSummary(
      VarianceSummary.of(
        logs.map((l) => ({
          itemId: l.itemId,
          itemName: l.itemName,
          unitName: l.unitName,
          standard: l.expectedBase,
          actual: l.baseQty,
        })),
        { tolerance: policy.tolerancePct, under: policy.underPct },
      ),
    );
    setLoading(false);
  }, [db]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  const colorOf = (l: VarianceLevel): ImdColor => {
    switch (l) {
      case VarianceLevel.normal:
        return c.success;
      case VarianceLevel.underIssued:
        return c.warn;
      case VarianceLevel.overIssued:
        return c.danger;
    }
  };

  const toneOf = (l: VarianceLevel): ImdTone => {
    switch (l) {
      case VarianceLevel.normal:
        return ImdTone.ok;
      case VarianceLevel.underIssued:
        return ImdTone.pend;
      case VarianceLevel.overIssued:
        return ImdTone.err;
    }
  };

  const s = summary;
  const counts: Record<VarianceLevel, number> = s?.counts ?? {
    [VarianceLevel.normal]: 0,
    [VarianceLevel.underIssued]: 0,
    [VarianceLevel.overIssued]: 0,
  };
  const lines: readonly VarianceLine[] = s?.lines ?? [];

  return (
    <div className="flex flex-col items-stretch">
      <ImdICard title="مؤشر الانحراف التمويني" icon="chart">
        <div className="flex flex-col items-stretch">
          <ImdF2 cols={3}>
            <ImdLabeled label="من" size={11}>
              <ImdDateField value={from} onChanged={setFrom} />
            </ImdLabeled>
            <ImdLabeled label="إلى" size={11}>
              <ImdDateField value={to} onChanged={setTo} />
            </ImdLabeled>
            <ImdLabeled label="المطبخ/الفرن" size={11}>
              <ImdSelect<string>
                items={[
                  ['', '— كل المرافق —'],
                  ...facilities.map((f) => [f.id, f.name] as const),
                ]}
                value={facilityId}
                onChanged={(v) => setFacilityId(v ?? '')}
              />
            </ImdLabeled>
          </ImdF2>
          <div className="h-2.5" />
          <div className="flex justify-start">
            <ImdButton
              label="عرض المؤشر"
              icon="refresh"
              small
              busy={loading}
              onPressed={
                loading
                  ? null
                  : () => {
                      void load();
                    }
              }
            />
          </div>
          <div className="h-2" />
          <ImdNote
            text={
              `**أخضر** ضمن المعيار (زيادةٌ حتى ${nf(tolerance)}٪ أو نقصٌ حتى ${nf(under)}٪) · ` +
              `**أصفر** نقص إمداد (أقل من المعياري بأكثر من ${nf(under)}٪) · ` +
              `**أحمر** هدرٌ أو تجاوز (فوق المعياري بأكثر من ${nf(tolerance)}٪). الحدود من سياسة صرف الوجبات.`
            }
          />
        </div>
      </ImdICard>

      <ImdKpis>
        {Object.values(VarianceLevel).map((l) => (
          <ImdKpi
            key={l}
            label={varianceLevelLabel(l)}
            value={nf(counts[l] ?? 0)}
            color={colorOf(l)}
          />
        ))}
        <ImdKpi label="بلا معيار" value={nf(s?.unjudged ?? 0)} />
      </ImdKpis>

      {loading && s === null ? (
        <ImdLd text="⏳ جارٍ الحساب…" />
      ) : (
        <ImdPanel
          title={`الأصناف — ${arDay(from)} ← ${arDay(to)}`}
          icon="list"
        >
          <ImdTable
            minWidth={720}
            pageSize={50}
            empty="لا سجلات طهيٍ لها متوقَّع في هذه الفترة"
            rowColor={(i) => {
              const line = lines[i];
              if (line === undefined) return null;
              switch (line.level) {
                case VarianceLevel.normal:
                  return null;
                case VarianceLevel.underIssued:
                  return c.warnSoft.withValues({ alpha: 0.45 });
                case VarianceLevel.overIssued:
                  return c.dangerSoft.withValues({ alpha: 0.45 });
              }
            }}
            columns={VARIANCE_COLUMNS}
            rows={lines.map((l) => [
              <span key="name" className="font-semibold">
                {l.itemName}
              </span>,
              <span key="std">
                {nf(l.standard)} {l.unitName}
              </span>,
              <span key="act">{nf(l.actual)}</span>,
              <span
                key="delta"
                className="font-bold"
                style={{ color: colorOf(l.level).css }}
              >
                {l.delta > 0 ? '+' : ''}
                {nf(l.delta)}
              </span>,
              <span key="pct">
                {l.pct === null
                  ? '—'
                  : `${l.pct > 0 ? '+' : ''}${nf(l.pct)}٪`}
              </span>,
              <ImdChip
                key="lvl"
                label={varianceLevelLabel(l.level)}
                tone={toneOf(l.level)}
              />,
            ])}
          />
        </ImdPanel>
      )}
    </div>
  );
}
