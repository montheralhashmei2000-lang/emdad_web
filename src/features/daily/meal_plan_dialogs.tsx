import { useRef, useState } from 'react';
import type { Perm } from '../../core/security/perm';
import {
  ImdCheckbox,
  ImdDateField,
  ImdF2,
  ImdFld,
  ImdLabeled,
} from '../../core/ui/imd_form';
import { ImdSizes, type ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdAlert,
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  ImdSelect,
  ImdTap,
  showImdModal,
} from '../../core/ui/imd_widgets';
import type {
  AppDatabase,
  Facility,
  Item,
  MealPlan,
  MealPlanEntry,
  Warehouse,
} from '../../data/db/app_database';
import { DailyRepo } from '../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { parseIsoDay } from '../../domain/iso_date';
import {
  MealPlanRules,
  StandardMap,
  StandardMealPlan,
  StdOverrides,
  StdPlanKind,
  StdTemplate,
  type StdPlanDay,
} from '../../domain/meal_plan';
import { OfficialCapCheck, RationStandard } from '../../domain/official_rations';
import { OwnedControllers } from './owned_controllers';
import { showStandardMapDialog, standardMapSummary } from './standard_map_dialog';

/// نوافذ خطط الوجبات: القوالب الجاهزة (قياسي، رمضان، صيفي، ميدان) لخطةٍ جديدة
/// أو لخطةٍ مفتوحة، ودرجة سطر الوجبة وبديله، والاستنساخ ونسخ اليوم.
///
/// كل نافذةٍ تختار وتعيد الطلب ولا تكتب: الكتابة في `MealPlanRepo` وحده
/// (`generateStandard` / `applyTemplate` / `updateEntryBom` / `duplicate` / `copyDay`).

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/// طلب خطةٍ جديدة من قالب.
export class NewTemplatePlan {
  readonly template: StdTemplate;
  readonly kind: StdPlanKind;
  readonly start: string;
  readonly name: string;
  readonly facilityId: string;
  readonly warehouse: string;
  readonly map: StandardMap;

  constructor({
    template,
    kind,
    start,
    name,
    facilityId,
    warehouse,
    map,
  }: {
    readonly template: StdTemplate;
    readonly kind: StdPlanKind;
    readonly start: string;
    readonly name: string;
    readonly facilityId: string;
    readonly warehouse: string;
    readonly map: StandardMap;
  }) {
    this.template = template;
    this.kind = kind;
    this.start = start;
    this.name = name;
    this.facilityId = facilityId;
    this.warehouse = warehouse;
    this.map = map;
  }
}

/// طلب تطبيق قالبٍ على الخطة المفتوحة.
export class ApplyTemplateRequest {
  readonly template: StdTemplate;
  readonly replace: boolean;
  readonly map: StandardMap;

  constructor({
    template,
    replace,
    map,
  }: {
    readonly template: StdTemplate;
    readonly replace: boolean;
    readonly map: StandardMap;
  }) {
    this.template = template;
    this.replace = replace;
    this.map = map;
  }
}

/// بطاقات القوالب الأربعة — يُختار أحدها بنقرة.
function TemplatePicker({
  value,
  onChanged,
  colors: c,
}: {
  readonly value: StdTemplate;
  readonly onChanged: (t: StdTemplate) => void;
  readonly colors: ImdColors;
}) {
  return (
    <div className="flex flex-col items-stretch">
      {StdTemplate.values.map((t) => {
        const selected = t === value;
        return (
          <div key={t.name} className="mb-2">
            <ImdTap
              label={t.label}
              selected={selected}
              radius={ImdSizes.radius}
              onTap={() => onChanged(t)}
              colors={c}
            >
              <div
                className="flex flex-col items-start p-2.5"
                style={{
                  backgroundColor: selected
                    ? c.accent.withValues({ alpha: 0.08 }).css
                    : c.subtle.css,
                  border: `${selected ? 2 : 1}px solid ${(selected ? c.accent : c.ring).css}`,
                  borderRadius: ImdSizes.radius,
                }}
              >
                <div
                  className="font-extrabold"
                  style={{ color: (selected ? c.accent : c.text).css }}
                >
                  {selected ? '◉' : '○'}  {t.label}
                </div>
                <div className="mt-0.5" style={{ fontSize: 12, color: c.muted.css }}>
                  {t.description}
                </div>
              </div>
            </ImdTap>
          </div>
        );
      })}
    </div>
  );
}

/// زرّ ربط المكوّنات داخل نافذة القالب: يحفظ الربط ويعيده.
async function _relink(
  repo: MealDispatchRepo,
  items: readonly Item[],
  map: StandardMap,
  actor: string,
): Promise<StandardMap | null> {
  const groups = await new DailyRepo(repo.db).entitlementGroups();
  const m = await showStandardMapDialog({ items, current: map, groups });
  if (m === null) return null;
  await repo.saveStandardMap(m, { actor });
  return m;
}

/// مطابقة أيام القالب لسقف جدول الـ٣٢ صنفًا: الخطط الطويلة تُحرس فلا تتجاوزه،
/// وقالب الميدان يرفع التونة والمعلّبات عمدًا فيُذكر تجاوزه.
export function capNote(days: readonly StdPlanDay[]): string {
  if (days.length === 0) return '';
  const std = RationStandard.detailed32;
  const over = OfficialCapCheck.check(days);
  if (over.length === 0) {
    return (
      `✔ ضمن سقف ${std.label} على ${days.length} يومًا — ما يتجاوزه في الخطط الطويلة يُرفع من آخرها ` +
      '(العشاء قبل الغداء).'
    );
  }
  const list = over
    .map((e) => `${e.spec.itemName} (+${dartRound(e.pctOver)}٪)`)
    .join('، ');
  return `⚠ يتجاوز سقف ${std.label}: ${list}`;
}

const _reviewNote =
  'القوالب **مقترحة** بحصص جدول الاستحقاق التفصيلي: تُولَّد بأصناف الجهة المربوطة مسودةً ' +
  'تُراجَع كمياتها ثم تُنشَّط. كل يومٍ طبقُ يومه من الأسبوع (فوجبة الجمعة تبقى يوم الجمعة)؛ وقالب رمضان ' +
  'وجبتان: السحور وإفطار رمضان.';

interface NewFromTemplateState {
  template: StdTemplate;
  kind: StdPlanKind;
  start: string;
  facilityId: string;
  warehouse: string;
  typed: string;
  map: StandardMap;
}

function NewFromTemplateBody({
  state,
  repo,
  items,
  facilities,
  warehouses,
  overrides,
  canWh,
  actor,
  colors: c,
}: {
  readonly state: NewFromTemplateState;
  readonly repo: MealDispatchRepo;
  readonly items: readonly Item[];
  readonly facilities: readonly Facility[];
  readonly warehouses: readonly Warehouse[];
  readonly overrides: StdOverrides;
  readonly canWh: (w: string) => boolean;
  readonly actor: string;
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const mountedRef = useRef(true);
  const bump = () => {
    if (mountedRef.current) setTick((t) => t + 1);
  };

  const previewStart = parseIsoDay(state.start) ?? new Date();
  const previewDays = StandardMealPlan.generate(state.kind, previewStart, {
    template: state.template,
    overrides,
    caps: OfficialCapCheck.capsFor(state.kind.days),
  });

  return (
    <div className="flex flex-col items-stretch">
      <TemplatePicker
        value={state.template}
        onChanged={(t) => {
          state.template = t;
          bump();
        }}
        colors={c}
      />
      <ImdF2>
        <ImdLabeled label="المدة" colors={c}>
          <ImdSelect<StdPlanKind>
            items={StdPlanKind.values.map((k) => [k, k.label] as const)}
            value={state.kind}
            onChanged={(v) => {
              state.kind = v ?? state.kind;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="تاريخ البداية" colors={c}>
          <ImdDateField
            value={state.start}
            onChanged={(v) => {
              state.start = v;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المطبخ / الفرن" colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— الوحدة كلها —'] as const,
              ...facilities.map((f) => [f.id, f.name] as const),
            ]}
            value={state.facilityId}
            onChanged={(v) => {
              state.facilityId = v ?? '';
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المستودع المصروف منه" colors={c}>
          <ImdSelect<string>
            items={[
              ['', '— بلا تحديد —'] as const,
              ...warehouses
                .filter((w) => canWh(w.name))
                .map((w) => [w.name, w.name] as const),
            ]}
            value={state.warehouse}
            onChanged={(v) => {
              state.warehouse = v ?? '';
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-2.5" />
      <ImdLabeled label="اسم الخطة (فارغ = اسمٌ تلقائي)" colors={c}>
        <OwnedControllers
          initial={['']}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              onChanged={(v) => {
                state.typed = v.trim();
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdNote
        text={standardMapSummary(state.map, state.kind, {
          template: state.template,
        })}
        colors={c}
      />
      <div className="h-2" />
      <ImdNote text={capNote(previewDays)} colors={c} />
      <div className="h-2" />
      <ImdNote text={_reviewNote} colors={c} />
      <div className="h-2" />
      <div className="flex justify-start">
        <ImdButtonOutline
          label="ربط المكوّنات بالأصناف…"
          icon="link"
          small
          onPressed={() => {
            void (async () => {
              const m = await _relink(repo, items, state.map, actor);
              if (m !== null) {
                state.map = m;
                bump();
              }
            })();
          }}
          colors={c}
        />
      </div>
    </div>
  );
}

/// خطةٌ جديدة من قالبٍ جاهز — `null` ⇒ أُلغي.
export async function showNewFromTemplateDialog({
  db,
  items,
  facilities,
  warehouses,
  perm,
  actor = '',
}: {
  readonly db: AppDatabase;
  readonly items: readonly Item[];
  readonly facilities: readonly Facility[];
  readonly warehouses: readonly Warehouse[];
  readonly perm?: Perm | null;
  readonly actor?: string;
}): Promise<NewTemplatePlan | null> {
  const repo = new MealDispatchRepo(db);
  const map = await repo.standardMap();
  const overrides = await repo.standardOverrides();
  const cfg = await repo.rationPlanConfig();
  const canWh = (w: string): boolean => (perm ? perm.canWh(w) : true);
  // المدة الافتراضية دورة الصرف المختارة في «نسب الاستحقاق».
  const state: NewFromTemplateState = {
    template: StdTemplate.standard,
    kind: StdPlanKind.ofDays(cfg.cycle.days),
    start: MealPlanRules.ymd(new Date()),
    facilityId: '',
    warehouse: '',
    typed: '',
    map,
  };
  const ok = await showImdModal<boolean>({
    title: 'قالبٌ جاهز لخطة الوجبات',
    icon: 'zap',
    maxWidth: 620,
    builder: (ctx) => (
      <NewFromTemplateBody
        state={state}
        repo={repo}
        items={items}
        facilities={facilities}
        warehouses={warehouses}
        overrides={overrides}
        canWh={canWh}
        actor={actor}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="توليد الخطة"
          icon="zap"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  if (ok !== true) return null;
  return new NewTemplatePlan({
    template: state.template,
    kind: state.kind,
    start: state.start,
    name:
      state.typed.length === 0
        ? `${state.template.label} — ${state.kind.label} — ${state.start}`
        : state.typed,
    facilityId: state.facilityId,
    warehouse: state.warehouse,
    map: state.map,
  });
}

function ApplyTemplateBody({
  repo,
  items,
  hasEntries,
  start,
  span,
  initialMap,
  overrides,
  actor,
  colors: c,
  onCancel,
  onConfirm,
}: {
  readonly repo: MealDispatchRepo;
  readonly items: readonly Item[];
  readonly hasEntries: boolean;
  readonly start: Date | null;
  readonly span: number;
  readonly initialMap: StandardMap;
  readonly overrides: StdOverrides;
  readonly actor: string;
  readonly colors: ImdColors;
  readonly onCancel: () => void;
  readonly onConfirm: (req: ApplyTemplateRequest) => void;
}) {
  const [template, setTemplate] = useState<StdTemplate>(StdTemplate.standard);
  const [replace, setReplace] = useState<boolean>(false);
  const [map, setMap] = useState<StandardMap>(initialMap);

  return (
    <div className="flex flex-col items-stretch">
      <TemplatePicker value={template} onChanged={setTemplate} colors={c} />
      {hasEntries && (
        <>
          <ImdCheckbox
            value={replace}
            label="استبدال الوجبات كلها (وإلا تُملأ الأيام الخالية وحدها)"
            onChanged={setReplace}
            colors={c}
          />
          {replace && (
            <ImdAlert
              text="ستُحذف وجبات الخطة كلها وتُكتب من القالب — يُدقَّق الاستبدال."
              margin="6px 0 0 0"
              colors={c}
            />
          )}
          <div className="h-2" />
        </>
      )}
      <ImdNote
        text={standardMapSummary(map, StdPlanKind.weekly, { template })}
        colors={c}
      />
      {start !== null && span > 0 && (
        <>
          <div className="h-2" />
          <ImdNote
            text={capNote(
              StandardMealPlan.forSpan(template, start, span, {
                overrides,
                caps: OfficialCapCheck.capsFor(span),
              }),
            )}
            colors={c}
          />
        </>
      )}
      <div className="h-2" />
      <ImdNote text={_reviewNote} colors={c} />
      <div className="h-2" />
      <div className="flex justify-start">
        <ImdButtonOutline
          label="ربط المكوّنات بالأصناف…"
          icon="link"
          small
          onPressed={() => {
            void (async () => {
              const m = await _relink(repo, items, map, actor);
              if (m !== null) setMap(m);
            })();
          }}
          colors={c}
        />
      </div>
      <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
        <ImdButtonOutline label="إلغاء" onPressed={onCancel} colors={c} />
        <ImdButton
          label={replace ? 'استبدال وتطبيق' : 'تطبيق القالب'}
          icon="zap"
          kind={replace ? ImdBtnKind.danger : ImdBtnKind.primary}
          onPressed={() =>
            onConfirm(new ApplyTemplateRequest({ template, replace, map }))
          }
          colors={c}
        />
      </div>
    </div>
  );
}

/// تطبيق قالبٍ على الخطة المفتوحة — `null` ⇒ أُلغي.
export async function showApplyTemplateDialog({
  db,
  plan,
  items,
  hasEntries,
  actor = '',
}: {
  readonly db: AppDatabase;
  readonly plan: MealPlan;
  readonly items: readonly Item[];
  readonly hasEntries: boolean;
  readonly actor?: string;
}): Promise<ApplyTemplateRequest | null> {
  const repo = new MealDispatchRepo(db);
  const map = await repo.standardMap();
  const overrides = await repo.standardOverrides();
  const start = parseIsoDay(plan.startDate);
  const end = parseIsoDay(plan.endDate);
  const span =
    start === null || end === null
      ? 0
      : Math.round(
          (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) -
            Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) /
            86400000,
        ) + 1;
  return showImdModal<ApplyTemplateRequest>({
    title: `تطبيق قالب على «${plan.name}»`,
    icon: 'zap',
    maxWidth: 620,
    builder: (ctx) => (
      <ApplyTemplateBody
        repo={repo}
        items={items}
        hasEntries={hasEntries}
        start={start}
        span={span}
        initialMap={map}
        overrides={overrides}
        actor={actor}
        colors={ctx.colors}
        onCancel={() => ctx.close(null)}
        onConfirm={(req) => ctx.close(req)}
      />
    ),
  });
}

/// ما يعود من محرّر سطر الوجبة: درجته وبديله.
export class BomEdit {
  readonly isCritical: boolean;
  readonly substitute: Item | null;
  readonly substituteQty: number;

  constructor({
    isCritical,
    substitute,
    substituteQty,
  }: {
    readonly isCritical: boolean;
    readonly substitute: Item | null;
    readonly substituteQty: number;
  }) {
    this.isCritical = isCritical;
    this.substitute = substitute;
    this.substituteQty = substituteQty;
  }
}

interface BomEditState {
  critical: boolean;
  subId: string;
  subText: string;
}

function BomEditBody({
  state,
  entry,
  items,
  subInitial,
  colors: c,
}: {
  readonly state: BomEditState;
  readonly entry: MealPlanEntry;
  readonly items: readonly Item[];
  readonly subInitial: string;
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdCheckbox
        value={state.critical}
        label="أساسيٌّ حرج (نقصه بلا بديل يوقف صرف الوجبة)"
        onChanged={(v) => {
          state.critical = v;
          bump();
        }}
        colors={c}
      />
      <div className="h-2.5" />
      <ImdLabeled label="الصنف البديل" colors={c}>
        <ImdSelect<string>
          items={[
            ['', '— بلا بديل —'] as const,
            ...items
              .filter((i) => i.id !== entry.itemId)
              .map((i) => [i.id, `${i.code} · ${i.name}`] as const),
          ]}
          value={state.subId}
          onChanged={(v) => {
            state.subId = v ?? '';
            bump();
          }}
          colors={c}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled label="كمية البديل للفرد (بوحدة أساسه)" colors={c}>
        <OwnedControllers
          initial={[subInitial]}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              number
              enabled={state.subId.length > 0}
              onChanged={(v) => {
                state.subText = v;
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
    </div>
  );
}

/// درجة سطرٍ قائم في الوجبة وبديله — `null` ⇒ أُلغي.
export async function showBomEditDialog({
  entry,
  items,
}: {
  readonly entry: MealPlanEntry;
  readonly items: readonly Item[];
}): Promise<BomEdit | null> {
  const subInitial =
    entry.substituteQtyPerPerson > 0 ? `${entry.substituteQtyPerPerson}` : '';
  const state: BomEditState = {
    critical: entry.isCritical,
    subId: entry.substituteItemId,
    subText: subInitial,
  };
  const ok = await showImdModal<boolean>({
    title: `مكوّن الوجبة — ${entry.itemName}`,
    icon: 'edit',
    maxWidth: 460,
    builder: (ctx) => (
      <BomEditBody
        state={state}
        entry={entry}
        items={items}
        subInitial={subInitial}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="حفظ"
          icon="check"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  const q = tryParseDouble(state.subText) ?? 0;
  if (ok !== true) return null;
  return new BomEdit({
    isCritical: state.critical,
    substitute: items.find((i) => i.id === state.subId) ?? null,
    substituteQty: q,
  });
}

export interface DuplicatePlanRequest {
  readonly name: string;
  readonly start: string;
}

function DuplicatePlanBody({
  state,
  initialName,
  colors: c,
}: {
  readonly state: { name: string; start: string };
  readonly initialName: string;
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="اسم الخطة الجديدة" colors={c}>
        <OwnedControllers
          initial={[initialName]}
          builder={(cs) => (
            <ImdFld
              controller={cs[0]}
              onChanged={(v) => {
                state.name = v;
              }}
              colors={c}
            />
          )}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdLabeled label="تاريخ البداية الجديد" colors={c}>
        <ImdDateField
          value={state.start}
          onChanged={(v) => {
            state.start = v;
            bump();
          }}
          colors={c}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdNote
        text="تُزاح تواريخ الوجبات كلها بالفارق نفسه، فتبقى قائمة الطعام على ترتيبها."
        colors={c}
      />
    </div>
  );
}

/// اسم الخطة المستنسخة وتاريخ بدايتها — `null` ⇒ أُلغي.
export async function askDuplicatePlan(
  p: MealPlan,
): Promise<DuplicatePlanRequest | null> {
  const initialName = `${p.name} — نسخة`;
  const parsedEnd = parseIsoDay(p.endDate) ?? new Date();
  const nextDay = new Date(
    parsedEnd.getFullYear(),
    parsedEnd.getMonth(),
    parsedEnd.getDate() + 1,
  );
  const state = {
    name: initialName,
    start: MealPlanRules.ymd(nextDay),
  };
  const ok = await showImdModal<boolean>({
    title: `استنساخ «${p.name}»`,
    icon: 'copy',
    maxWidth: 420,
    builder: (ctx) => (
      <DuplicatePlanBody
        state={state}
        initialName={initialName}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="استنساخ"
          icon="copy"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  return ok === true ? { name: state.name, start: state.start } : null;
}

function CopyDayBody({
  state,
  colors: c,
}: {
  readonly state: { to: string };
  readonly colors: ImdColors;
}) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="إلى يوم" colors={c}>
        <ImdDateField
          value={state.to}
          onChanged={(v) => {
            state.to = v;
            bump();
          }}
          colors={c}
        />
      </ImdLabeled>
      <div className="h-2.5" />
      <ImdNote text="وجبات اليوم الهدف تُستبدل بالكامل." colors={c} />
    </div>
  );
}

/// اليوم الهدف لنسخ وجبات يوم — `null` ⇒ أُلغي.
export async function askCopyDayTarget(from: string): Promise<string | null> {
  const state = { to: from };
  const ok = await showImdModal<boolean>({
    title: `نسخ وجبات ${MealPlanRules.weekdayOf(from)}`,
    icon: 'copy',
    maxWidth: 400,
    builder: (ctx) => <CopyDayBody state={state} colors={ctx.colors} />,
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="نسخ"
          icon="copy"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  return ok === true ? state.to : null;
}
