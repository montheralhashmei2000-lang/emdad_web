import { useEffect, useRef, useState } from 'react';
import {
  ImdF2,
  ImdFld,
  ImdLabeled,
  ImdTextController,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  ImdSelect,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import {
  MealType,
  StandardMealPlan,
  StandardRations,
  StdMeasure,
  StdOverrides,
  StdPlanKind,
  StdTemplate,
  StdTune,
  type StdMealLine,
} from '../../domain/meal_plan';

const EDITABLE_TEMPLATES: readonly StdTemplate[] = [
  StdTemplate.standard,
  StdTemplate.ramadan,
  StdTemplate.field,
];

function _num(v: number): string {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return v === r ? Math.trunc(v).toString() : v.toString();
}

function _parse(t: string): number | null {
  const s = t.trim().replace(/,/g, '.');
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

interface TuneFormProps {
  readonly repo: MealDispatchRepo;
  readonly actor: string;
  readonly overrides: StdOverrides;
  readonly initial: StdTemplate;
  readonly onSaved: () => void;
  readonly onClose: () => void;
  readonly colors: ImdColors;
}

function buildFieldsFor(
  template: StdTemplate,
  overrides: StdOverrides,
  pctController: ImdTextController,
): {
  catalog: Record<string, StdMealLine[]>;
  fields: Record<string, ImdTextController>;
} {
  const catalog = StdOverrides.catalog(template);
  const tune = overrides.of(template);
  pctController.text = _num(tune.pct);
  const fields: Record<string, ImdTextController> = {};
  for (const [mealKey, lines] of Object.entries(catalog)) {
    for (const l of lines) {
      const k = StdTune.key(mealKey, l.key);
      const own = Object.prototype.hasOwnProperty.call(tune.qty, k)
        ? tune.qty[k]
        : undefined;
      fields[k] = new ImdTextController(own === undefined ? '' : _num(own));
    }
  }
  return { catalog, fields };
}

function TuneForm({
  repo,
  actor,
  overrides: initialOverrides,
  initial,
  onSaved,
  onClose,
  colors: c,
}: TuneFormProps) {
  const mountedRef = useRef(true);
  const pctRef = useRef<ImdTextController | null>(null);
  if (pctRef.current === null) {
    pctRef.current = new ImdTextController();
  }

  const [overrides, setOverrides] = useState<StdOverrides>(initialOverrides);
  const [template, setTemplate] = useState<StdTemplate>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  const fieldsRef = useRef<Record<string, ImdTextController> | null>(null);
  const catalogRef = useRef<Record<string, StdMealLine[]>>({});

  if (fieldsRef.current === null) {
    const built = buildFieldsFor(initial, initialOverrides, pctRef.current);
    catalogRef.current = built.catalog;
    fieldsRef.current = built.fields;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pctRef.current?.dispose();
      pctRef.current = null;
      if (fieldsRef.current !== null) {
        for (const ctrl of Object.values(fieldsRef.current)) {
          ctrl.dispose();
        }
        fieldsRef.current = null;
      }
    };
  }, []);

  const reloadControllers = (
    nextTemplate: StdTemplate,
    nextOverrides: StdOverrides,
  ) => {
    if (fieldsRef.current !== null) {
      for (const ctrl of Object.values(fieldsRef.current)) {
        ctrl.dispose();
      }
    }
    if (pctRef.current === null) {
      pctRef.current = new ImdTextController();
    }
    const built = buildFieldsFor(nextTemplate, nextOverrides, pctRef.current);
    catalogRef.current = built.catalog;
    fieldsRef.current = built.fields;
  };

  /// التعديل كما كُتب في الحقول الآن (دون حفظ).
  const currentTune = (): StdTune => {
    const pct = _parse(pctRef.current?.text ?? '') ?? 100;
    const qty: Record<string, number> = {};
    for (const [k, ctrl] of Object.entries(fieldsRef.current ?? {})) {
      const v = _parse(ctrl.text);
      if (v !== null) qty[k] = v;
    }
    return new StdTune({ pct, qty });
  };

  /// متوسط ما يستحقه الفرد في اليوم من الأسبوع المولَّد بالتعديل الحالي.
  const dailySummary = (): string => {
    const tune = currentTune();
    if (tune.validate() !== null) return '';
    const week = StandardMealPlan.generate(
      StdPlanKind.weekly,
      new Date(2026, 0, 3),
      {
        template,
        overrides: overrides.with_(template, tune),
      },
    );
    const totals = StandardMealPlan.perPersonTotals(week);
    let g = 0.0;
    let ml = 0.0;
    let l = 0.0;
    let pcs = 0.0;
    for (const [key, val] of Object.entries(totals)) {
      const m = StandardRations.byKey[key]?.measure;
      if (m === StdMeasure.gram) g += val;
      else if (m === StdMeasure.ml) ml += val;
      else if (m === StdMeasure.liter) l += val;
      else if (m === StdMeasure.piece) pcs += val;
    }
    const d = (v: number): string => nf(Math.round((v / 7) * 10) / 10);
    return `متوسط يوم الفرد: ${d(g)} جم · ${d(ml)} مل زيت · ${d(l)} لتر ماء · ${d(pcs)} حبة`;
  };

  const mealTitle = (meal: string): string => MealType.label(meal);

  const save = async ({ reset = false }: { readonly reset?: boolean } = {}) => {
    const tune = reset ? StdTune.none : currentTune();
    setBusy(true);
    setError(null);
    const err = await repo.saveTemplateTune(template, tune, { actor });
    if (!mountedRef.current) return;
    if (err !== null) {
      setBusy(false);
      setError(err);
      return;
    }
    const nextOverrides = overrides.with_(template, tune);
    onSaved();
    reloadControllers(template, nextOverrides);
    setOverrides(nextOverrides);
    setError(null);
    setBusy(false);
    setTick((t) => t + 1);
    if (mountedRef.current) {
      showImdToast(
        reset
          ? `✔ أُعيدت كميات ${template.label} إلى الافتراضي`
          : `✔ حُفظت كميات ${template.label}`,
      );
    }
  };

  const bump = () => setTick((t) => t + 1);
  const fields = fieldsRef.current;
  const catalog = catalogRef.current;

  return (
    <div className="flex flex-col items-stretch">
      <ImdNote
        text={
          'الكميات **للفرد الواحد** بوحدة المعيار (جم، مل، لتر، حبة). الأرقام الافتراضية معيارٌ مرجعيّ ' +
          'فلكل جهةٍ أن تضبط حصتها. الحقل الفارغ = الافتراضي × النسبة العامة؛ والمخصَّص يوحِّد الكمية في كل ' +
          'أيام الأسبوع لتلك الوجبة. القالب الصيفي يتبع تعديل القياسي ثم تُطبَّق معاملاته.'
        }
        colors={c}
      />
      <div className="h-2.5" />
      <ImdF2 cols={2}>
        <ImdLabeled label="القالب" size={11} colors={c}>
          <ImdSelect<StdTemplate>
            items={EDITABLE_TEMPLATES.map((t) => [t, t.label] as const)}
            value={template}
            onChanged={(v) => {
              if (v === null || v === template) return;
              reloadControllers(v, overrides);
              setTemplate(v);
              setError(null);
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="نسبة عامة على الافتراضي (٪)" size={11} colors={c}>
          <ImdFld
            controller={pctRef.current}
            number
            hint="100"
            onChanged={() => bump()}
            colors={c}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-2" />
      <div
        className="font-bold"
        style={{ fontSize: 12.5, color: c.accent.css }}
      >
        {dailySummary()}
      </div>
      {error !== null && (
        <div
          className="mt-1.5 font-bold"
          style={{ color: c.danger.css }}
        >
          {error}
        </div>
      )}
      <div className="h-2.5" />
      {Object.entries(catalog).map(([mealKey, lines]) => (
        <div key={mealKey} className="flex flex-col items-stretch">
          <div
            className="mb-1 mt-2 font-extrabold"
            style={{ color: c.text.css }}
          >
            وجبة {mealTitle(mealKey)}
          </div>
          {lines.map((l) => {
            const k = StdTune.key(mealKey, l.key);
            const ing = StandardRations.byKey[l.key];
            return (
              <div key={k} className="mb-1.5 flex items-center gap-2">
                <div
                  className="min-w-0 flex-[3]"
                  style={{ fontSize: 12.5, color: c.text.css }}
                >
                  {ing?.name ?? l.key} ({ing?.measure.label ?? ''})
                </div>
                <div className="min-w-0 flex-[2]">
                  <ImdFld
                    controller={fields[k]}
                    number
                    hint={_num(l.qty)}
                    onChanged={() => bump()}
                    colors={c}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ))}
      <div className="h-3" />
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <ImdButtonOutline
            label="إغلاق"
            expand
            onPressed={onClose}
            colors={c}
          />
        </div>
        <div className="min-w-0 flex-1">
          <ImdButtonOutline
            label="إعادة الافتراضي"
            expand
            onPressed={busy ? null : () => { void save({ reset: true }); }}
            colors={c}
          />
        </div>
        <div className="min-w-0 flex-1">
          <ImdButton
            label="حفظ الكميات"
            icon="save"
            expand
            busy={busy}
            onPressed={busy ? null : () => { void save(); }}
            colors={c}
          />
        </div>
      </div>
    </div>
  );
}

/// تعديل كميات القوالب الجاهزة: نسبةٌ عامة وكمياتٌ مخصّصة لكل وجبةٍ ومكوّن.
///
/// أرقام القوالب افتراضاتٌ مرجعية (معيار الجهة للقياسي، ومقترحات للرمضاني
/// والميداني) فتُعدَّل هنا لا في الكود. المعدَّل يُحفظ (مزامَن ومدقَّق) ويدخل
/// التوليد واقتراح نسب الاستحقاق. `true` ⇒ حُفظ تغيير.
export async function showStandardTuneDialog({
  repo,
  actor = '',
  initial = StdTemplate.standard,
}: {
  readonly repo: MealDispatchRepo;
  readonly actor?: string;
  readonly initial?: StdTemplate;
}): Promise<boolean> {
  const overrides = await repo.standardOverrides();
  let changed = false;
  await showImdModal<void>({
    title: 'كميات القوالب الجاهزة',
    icon: 'edit',
    maxWidth: 680,
    builder: (ctx) => (
      <TuneForm
        repo={repo}
        actor={actor}
        overrides={overrides}
        initial={initial === StdTemplate.summer ? StdTemplate.standard : initial}
        onSaved={() => {
          changed = true;
        }}
        onClose={() => ctx.close()}
        colors={ctx.colors}
      />
    ),
  });
  return changed;
}
