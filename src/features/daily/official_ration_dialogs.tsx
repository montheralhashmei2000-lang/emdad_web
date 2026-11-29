import { useState, type ReactNode } from 'react';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { ImdF2, ImdFld, ImdLabeled } from '../../core/ui/imd_form';
import { isoDay, nf } from '../../core/ui/imd_format';
import {
  ImdButton,
  ImdButtonOutline,
  ImdCol,
  ImdNote,
  ImdSelect,
  ImdTable,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { AppDatabase } from '../../data/db/app_database';
import { SettingsRepo } from '../../data/repos/settings_repo';
import {
  kConsumptionWindows,
  OfficialRationCalculator,
  PackRounding,
  RationCycle,
  RationPlanConfig,
  RationSource,
  RationStandard,
  type OfficialRationItemSpec,
  type OfficialRationLineResult,
} from '../../domain/official_rations';
import { PrintForms } from '../../domain/print_forms';
import { StandardRations } from '../../domain/standard_rations';
import { OwnedControllers } from './owned_controllers';

/// نوافذ معيار الاستحقاق الرسمي: جدول المعيار وحاسبة التفريدة لقوةٍ ودورة،
/// وإعدادات العبوات والتقريب، وطلب الاحتساب في طلبية الإعاشة.
///
/// كلها تختار وتعيد ولا تكتب: الحفظ في `MealDispatchRepo.saveRationPlanConfig`،
/// والطلبية في `RationRepo.planFromStandard`.

function _q(v: number): string {
  return nf(v);
}

function tryParseInt(v: string): number | null {
  const s = v.trim();
  if (!/^[+-]?\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) ? n : null;
}

/// حصة الوجبة × مرات الأسبوع بوحدة معيار المكوّن («٢٧٥ جم × ٥»).
export function serveLabel(s: OfficialRationItemSpec): string {
  if (s.weeklyFrequency === 0) return '—';
  const unit = StandardRations.of(s.ingredientKey)?.measure.label ?? '';
  return `${_q(s.singleServeGramsOrCount)} ${unit} × ${nf(s.weeklyFrequency)}`;
}

interface StandardFieldsProps {
  readonly source: RationSource;
  readonly sources: readonly RationSource[];
  readonly cycle: RationCycle;
  readonly rounding: PackRounding;
  readonly windowDays: number;
  readonly onSource: (v: RationSource) => void;
  readonly onCycle: (v: RationCycle) => void;
  readonly onRounding: (v: PackRounding) => void;
  readonly onWindow: (v: number) => void;
  readonly manualLabel?: string;
  readonly extra?: readonly ReactNode[];
}

/// حقول المصدر والدورة والتقريب — مشتركة بين الحاسبة والطلبية.
///
/// [sources] ما يُعرض من المصادر؛ و[manualLabel] اسم «اليدوي» حين يُعرض (في الطلبية
/// يعني نسب الاستحقاق المحفوظة). نافذة متوسط الاستهلاك تظهر لمعيار الاستهلاك وحده،
/// والتقريب للجداول وحدها.
function StandardFields({
  source,
  sources,
  cycle,
  rounding,
  windowDays,
  onSource,
  onCycle,
  onRounding,
  onWindow,
  manualLabel,
  extra = [],
}: StandardFieldsProps) {
  return (
    <ImdF2 cols={3}>
      <ImdLabeled label="المعيار">
        <ImdSelect<RationSource>
          items={sources.map(
            (s) =>
              [
                s,
                s === RationSource.manual ? (manualLabel ?? s.label) : s.label,
              ] as const,
          )}
          value={source}
          onChanged={(v) => onSource(v ?? source)}
        />
      </ImdLabeled>
      <ImdLabeled
        label={
          source === RationSource.consumption
            ? 'متوسط الاستهلاك خلال'
            : 'دورة الصرف'
        }
      >
        {source === RationSource.consumption ? (
          <ImdSelect<number>
            items={kConsumptionWindows.map((w) => [w[0], w[1]] as const)}
            value={windowDays}
            onChanged={(v) => onWindow(v ?? windowDays)}
          />
        ) : (
          <ImdSelect<RationCycle>
            items={RationCycle.values.map((c) => [c, c.label] as const)}
            value={cycle}
            onChanged={(v) => onCycle(v ?? cycle)}
          />
        )}
      </ImdLabeled>
      {source.isTable && (
        <ImdLabeled label="تقريب العبوات">
          <ImdSelect<PackRounding>
            items={PackRounding.values.map((r) => [r, r.label] as const)}
            value={rounding}
            onChanged={(v) => onRounding(v ?? rounding)}
          />
        </ImdLabeled>
      )}
      {extra}
    </ImdF2>
  );
}

interface OfficialSheetState {
  source: RationSource;
  cycle: RationCycle;
  rounding: PackRounding;
  headcount: number;
}

const SHEET_HEADERS: readonly string[] = [
  'م',
  'الصنف',
  'الحصة × مرات الأسبوع',
  'استحقاق الفرد للدورة',
  'العبوة الكبرى',
  'إجمالي القوة',
  'العبوات (بالكسر)',
  'المصروف',
  'الكسر المرحَّل',
];

const SHEET_COLUMNS: readonly ImdCol[] = [
  new ImdCol('م', { numeric: true }),
  new ImdCol('الصنف'),
  new ImdCol('الحصة × مرات الأسبوع'),
  new ImdCol('استحقاق الفرد للدورة'),
  new ImdCol('العبوة الكبرى'),
  new ImdCol('إجمالي القوة', { numeric: true }),
  new ImdCol('العبوات (بالكسر)', { numeric: true }),
  new ImdCol('المصروف', { numeric: true }),
  new ImdCol('الكسر المرحَّل', { numeric: true }),
];

function OfficialSheetBody({
  state,
  standardOf,
  lines,
  cells,
}: {
  readonly state: OfficialSheetState;
  readonly standardOf: () => RationStandard;
  readonly lines: () => OfficialRationLineResult[];
  readonly cells: (i: number, r: OfficialRationLineResult) => string[];
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);
  const rows = lines();

  return (
    <div className="flex flex-col items-stretch">
      <StandardFields
        source={state.source}
        sources={[
          RationSource.standard1,
          RationSource.standard2,
          RationSource.standard3,
        ]}
        cycle={state.cycle}
        rounding={state.rounding}
        windowDays={30}
        onSource={(v) => {
          state.source = v;
          bump();
        }}
        onCycle={(v) => {
          state.cycle = v;
          bump();
        }}
        onRounding={(v) => {
          state.rounding = v;
          bump();
        }}
        onWindow={() => {}}
        extra={[
          <ImdLabeled key="headcount" label="القوة (عدد الأفراد)">
            <OwnedControllers
              initial={['']}
              builder={(cs) => (
                <ImdFld
                  controller={cs[0]}
                  number
                  hint="فارغ = استحقاق الفرد وحده"
                  onChanged={(v) => {
                    state.headcount = tryParseInt(v) ?? 0;
                    bump();
                  }}
                />
              )}
            />
          </ImdLabeled>,
        ]}
      />
      <div className="h-2" />
      <ImdNote
        text={
          `${standardOf().description} — الإجمالي = استحقاق الفرد للدورة × عدد الصرف × القوة، ` +
          'والعبوات = الإجمالي ÷ سعة العبوة. العبوات المختارة من «العبوات والتقريب».'
        }
      />
      <div className="h-2" />
      <ImdTable
        minWidth={1000}
        columns={SHEET_COLUMNS}
        rows={rows.map((r, i) =>
          cells(i, r).map((cell, ci) => <span key={ci}>{cell}</span>),
        )}
      />
    </div>
  );
}

/// جدول المعيار وحاسبة التفريدة: استحقاق الفرد للدورة، ولقوةٍ تُكتب (اختيارية)
/// إجماليها وعبواتها بسياسة التقريب. يُطبع كشفًا رسميًّا.
export async function showOfficialSheetDialog({
  db,
  config,
}: {
  readonly db: AppDatabase;
  readonly config: RationPlanConfig;
}): Promise<void> {
  const state: OfficialSheetState = {
    source: config.source.isTable ? config.source : RationSource.standard1,
    cycle: config.cycle,
    rounding: config.rounding,
    headcount: 0,
  };

  const standardOf = (): RationStandard => state.source.standard!;

  const cfg = (): RationPlanConfig =>
    config.copyWith({
      source: state.source,
      cycle: state.cycle,
      rounding: state.rounding,
    });

  const lines = (): OfficialRationLineResult[] =>
    OfficialRationCalculator.sheet({
      standard: standardOf(),
      headcount: state.headcount,
      days: state.cycle.days,
      config: cfg(),
    });

  const cells = (i: number, r: OfficialRationLineResult): string[] => {
    const spec = standardOf().specOf(r.itemCode)!;
    const packs = state.rounding.apply(r.totalPacksExact);
    const has = state.headcount > 0;
    return [
      nf(i + 1),
      spec.itemName,
      serveLabel(spec),
      `${_q(r.perPersonQty)} ${spec.unitName}${r.issueMultiplier > 1 ? ` (×${nf(r.issueMultiplier)})` : ''}`,
      r.packLabel,
      has ? `${_q(r.totalUnitQty)} ${spec.unitName}` : '—',
      has ? _q(r.totalPacksExact) : '—',
      has ? _q(packs.packs) : '—',
      has && packs.carry > 0 ? _q(packs.carry) : '—',
    ];
  };

  const print = async (): Promise<void> => {
    const layout = await new SettingsRepo(db).printLayoutFor(
      PrintForms.officialRationSheet,
    );
    const rows = lines();
    await DocumentPdf.printDoc({
      doc: new PrintDoc({
        title: `كشف التفريدة — ${state.source.label}`,
        headers: SHEET_HEADERS,
        columnFlex: [1, 5, 3, 4, 5, 4, 3, 3, 3],
        landscape: true,
        rows: rows.map((r, i) => cells(i, r)),
        leftValues: { date: isoDay(new Date()) },
        fieldValues: {
          notes:
            `دورة الصرف: ${state.cycle.label} — ` +
            `${state.headcount > 0 ? `القوة: ${nf(state.headcount)} فرد` : 'استحقاق الفرد'} — ` +
            `${state.rounding.label}`,
        },
      }),
      layout,
    });
  };

  await showImdModal<void>({
    title: 'جدول المعيار وحاسبة التفريدة',
    icon: 'scale',
    maxWidth: 1100,
    builder: () => (
      <OfficialSheetBody
        state={state}
        standardOf={standardOf}
        lines={lines}
        cells={cells}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="طباعة الكشف"
          icon="printer"
          onPressed={() => {
            void print();
          }}
        />
        <ImdButton label="إغلاق" onPressed={() => ctx.close()} />
      </>
    ),
  });
}

interface PackSettingsState {
  rounding: PackRounding;
  choice: Record<string, number>;
}

function PackSettingsBody({ state }: { readonly state: PackSettingsState }) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="سياسة تقريب العبوات">
        <ImdSelect<PackRounding>
          items={PackRounding.values.map((r) => [r, r.label] as const)}
          value={state.rounding}
          onChanged={(v) => {
            state.rounding = v ?? state.rounding;
            bump();
          }}
        />
      </ImdLabeled>
      <div className="h-1.5" />
      <ImdNote
        text={
          '«الكسور الدقيقة» تُظهر الكسر كما في الجدول (٤٠٦٨٫٧٥ كرتون)، و«عبوات صحيحة» ' +
          'تصرف العدد الصحيح وتذكر الكسر المرحَّل للدفعة التالية، و«للأعلى» تصرف عبواتٍ مغلقة.'
        }
      />
      {RationStandard.values.map((s) => (
        <div key={s.name} className="mt-3 flex flex-col items-stretch">
          <div className="mb-1.5 font-extrabold">{s.label}</div>
          <ImdF2>
            {s.specs
              .filter((spec) => spec.packs.length > 1)
              .map((spec) => {
                const k = RationPlanConfig.packKey(s, spec);
                return (
                  <ImdLabeled key={k} label={spec.itemName} size={11}>
                    <ImdSelect<number>
                      items={spec.packs.map((p, i) => [i, p.label] as const)}
                      value={state.choice[k] ?? 0}
                      onChanged={(v) => {
                        if ((v ?? 0) === 0) {
                          delete state.choice[k];
                        } else {
                          state.choice[k] = v!;
                        }
                        bump();
                      }}
                    />
                  </ImdLabeled>
                );
              })}
          </ImdF2>
        </div>
      ))}
    </div>
  );
}

/// العبوات الكبرى لكل سطرٍ له أكثر من عبوة، وسياسة التقريب — `null` ⇒ أُلغي.
export async function showPackSettingsDialog(
  config: RationPlanConfig,
): Promise<RationPlanConfig | null> {
  const state: PackSettingsState = {
    rounding: config.rounding,
    choice: { ...config.packChoice },
  };

  const ok = await showImdModal<boolean>({
    title: 'العبوات والتقريب',
    icon: 'package',
    maxWidth: 640,
    builder: () => <PackSettingsBody state={state} />,
    actions: (ctx) => (
      <>
        <ImdButtonOutline label="إلغاء" onPressed={() => ctx.close(false)} />
        <ImdButton
          label="حفظ"
          icon="check"
          onPressed={() => ctx.close(true)}
        />
      </>
    ),
  });

  if (ok !== true) return null;
  return config.copyWith({
    rounding: state.rounding,
    packChoice: state.choice,
  });
}

/// ما تعيده نافذة احتساب الطلبية.
export class OrderRequest {
  /// [RationSource.manual] هنا = نسب الاستحقاق المحفوظة (الافتراضية).
  readonly source: RationSource;
  readonly config: RationPlanConfig;
  readonly headcount: number;

  constructor({
    source,
    config,
    headcount,
  }: {
    readonly source: RationSource;
    readonly config: RationPlanConfig;
    readonly headcount: number;
  }) {
    this.source = source;
    this.config = config;
    this.headcount = headcount;
  }

  get days(): number {
    return this.config.cycle.days;
  }
}

export type OfficialOrderRequest = OrderRequest;

interface AskOrderState {
  source: RationSource;
  cycle: RationCycle;
  rounding: PackRounding;
  window: number;
  headcount: number;
}

function AskOrderBody({ state }: { readonly state: AskOrderState }) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  const noteText =
    state.source === RationSource.manual
      ? 'تُحسب الكمية من نسب الاستحقاق المحفوظة في «نسب الاستحقاق» (المقرر ÷ ٣٠ × القوة × أيام الدورة)، ' +
        'ومجموعات الاستحقاق تُوزَّع على أصنافها برصيد المورِّد.'
      : state.source === RationSource.consumption
        ? 'تُحسب الكمية من استهلاك الفرد الفعلي في المطابخ والأفران خلال النافذة المختارة، بقوة كل مرفقٍ في يوم استهلاكه.'
        : state.source === RationSource.standard4
          ? 'معيار 4 — الدليل التمويني: يُدمج أولًا في «نسب الاستحقاق» ويُحفظ، ثم تُحسب الطلبية من مقرراته المحفوظة ' +
            'ومجموعاته (المقرر ÷ ٣٠ × القوة × أيام الدورة)، والمجموعات تُوزَّع برصيد المورِّد.'
          : 'تُحسب الأصناف المربوطة بمكوّنات المعيار («ربط المكوّنات القياسية» في نسب الاستحقاق): ' +
            'بوحدة العبوة متى كان للصنف وحدةٌ بسعتها، وإلا بوحدة الأساس.';

  const extra: ReactNode[] = [
    <ImdLabeled key="headcount" label="القوة (عدد الأفراد) *">
      <OwnedControllers
        initial={['']}
        builder={(cs) => (
          <ImdFld
            controller={cs[0]}
            number
            onChanged={(v) => {
              state.headcount = tryParseInt(v) ?? 0;
              bump();
            }}
          />
        )}
      />
    </ImdLabeled>,
  ];

  if (state.source === RationSource.consumption) {
    extra.push(
      <ImdLabeled key="order-cycle" label="دورة الطلب">
        <ImdSelect<RationCycle>
          items={RationCycle.values.map((c) => [c, c.label] as const)}
          value={state.cycle}
          onChanged={(v) => {
            state.cycle = v ?? state.cycle;
            bump();
          }}
        />
      </ImdLabeled>,
    );
  }

  return (
    <div className="flex flex-col items-stretch">
      <StandardFields
        source={state.source}
        sources={RationSource.values}
        manualLabel="نسب الاستحقاق المحفوظة (الافتراضية)"
        cycle={state.cycle}
        rounding={state.rounding}
        windowDays={state.window}
        onSource={(v) => {
          state.source = v;
          bump();
        }}
        onCycle={(v) => {
          state.cycle = v;
          bump();
        }}
        onRounding={(v) => {
          state.rounding = v;
          bump();
        }}
        onWindow={(v) => {
          state.window = v;
          bump();
        }}
        extra={extra}
      />
      <div className="h-2" />
      <ImdNote text={noteText} />
      <div className="h-1" />
      <ImdNote text="صنفٌ في الطلبية يُحدَّث، والجديد يُضاف، والطلبية تُراجَع قبل حفظها." />
    </div>
  );
}

/// طلب احتساب طلبيةٍ: المصدر (نسب الاستحقاق المحفوظة، أو معيار 1/2/3، أو معيار
/// الاستهلاك) والدورة (أو نافذة متوسط الاستهلاك) والقوة — `null` ⇒ أُلغي.
export async function askOfficialOrder(
  config: RationPlanConfig,
): Promise<OrderRequest | null> {
  const state: AskOrderState = {
    source: config.source,
    cycle: config.cycle,
    rounding: config.rounding,
    window: config.consumptionDays,
    headcount: 0,
  };

  const ok = await showImdModal<boolean>({
    title: 'احتساب الطلبية من المعيار',
    icon: 'scale',
    maxWidth: 640,
    builder: () => <AskOrderBody state={state} />,
    actions: (ctx) => (
      <>
        <ImdButtonOutline label="إلغاء" onPressed={() => ctx.close(false)} />
        <ImdButton
          label="احتساب"
          icon="zap"
          onPressed={() => {
            if (state.headcount > 0) {
              ctx.close(true);
            } else {
              showImdToast('✖ اكتب القوة (عدد الأفراد)', { error: true });
            }
          }}
        />
      </>
    ),
  });

  if (ok !== true || state.headcount <= 0) return null;
  return new OrderRequest({
    source: state.source,
    config: config.copyWith({
      source: state.source,
      cycle: state.cycle,
      rounding: state.rounding,
      consumptionDays: state.window,
    }),
    headcount: state.headcount,
  });
}
