import { useEffect, useRef, useState } from 'react';
import { ImdFld, ImdTextController } from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  ImdSelect,
  showImdModal,
} from '../../core/ui/imd_widgets';
import type { Item } from '../../data/db/tables/core_tables';
import {
  EntitlementGroups,
  groupSplitLabel,
} from '../../domain/entitlement_groups';
import {
  StandardMap,
  StandardMealPlan,
  StandardRations,
  StdLink,
  StdPlanKind,
  StdTemplate,
  StdUnitGuess,
  type StdIngredient,
} from '../../domain/meal_plan';

function _fmt(v: number): string {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return v === r ? Math.trunc(v).toString() : v.toString();
}

function tryParseDouble(v: string): number | null {
  const s = v.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

interface MapRowProps {
  readonly ing: StdIngredient;
  readonly items: readonly Item[];
  readonly itemId: string;
  readonly per: ImdTextController;
  readonly baseUnit: string;
  readonly onItem: (id: string) => void;
  readonly onFactor: () => void;
  readonly groups?: EntitlementGroups;
  readonly narrow: boolean;
  readonly colors: ImdColors;
}

function MapRow({
  ing,
  items,
  itemId,
  per,
  baseUnit,
  onItem,
  onFactor,
  groups = EntitlementGroups.none,
  narrow,
  colors: c,
}: MapRowProps) {
  const group = itemId.length === 0 ? null : groups.groupOf(itemId);

  const name = (
    <div className="flex flex-col items-start">
      <div className="font-bold" style={{ color: c.text.css }}>
        {ing.name}
      </div>
      <div
        style={{
          fontSize: 11.5,
          color: (ing.critical ? c.danger : c.muted).css,
        }}
      >
        {ing.measure.label} · {ing.critical ? 'أساسي حرج' : 'تكميلي'}
      </div>
      {group !== null && group.members.length > 1 && (
        <div style={{ fontSize: 11.5, color: c.info.css }}>
          يُوزَّع على «{group.name}» ({nf(group.members.length)} أصناف —{' '}
          {groupSplitLabel(group.split)})
        </div>
      )}
    </div>
  );

  const selectItems: (readonly [string, string])[] = [
    ['', '— غير مربوط —'],
    ...groups.groups
      .filter((g) => g.members.length > 0)
      .map(
        (g) =>
          [
            g.key,
            `مجموعة: ${g.name} (${nf(g.members.length)} أصناف)`,
          ] as const,
      ),
    ...items.map((it) => [it.id, `${it.code} · ${it.name}`] as const),
  ];

  const select = (
    <ImdSelect<string>
      dense
      hint="— غير مربوط —"
      items={selectItems}
      value={itemId}
      onChanged={(v) => onItem(v ?? '')}
      colors={c}
    />
  );

  const factor = (
    <ImdFld
      controller={per}
      number
      dense
      enabled={itemId.length > 0}
      onChanged={() => onFactor()}
      hint={
        baseUnit.length === 0
          ? 'المعامل'
          : `${ing.measure.label} في ${baseUnit}`
      }
      colors={c}
    />
  );

  const valid = itemId.length > 0 && (tryParseDouble(per.text) ?? 0) > 0;

  if (narrow) {
    return (
      <div className="mb-2 flex flex-col items-stretch">
        {name}
        <div className="h-1" />
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-[3]">{select}</div>
          <div className="min-w-0 flex-[2]">{factor}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-2 flex items-center gap-2">
      <div className="min-w-0 flex-[3]">{name}</div>
      <div className="min-w-0 flex-[5]">{select}</div>
      <div className="min-w-0 flex-[2]">{factor}</div>
      {valid && (
        <span
          className="shrink-0 font-black"
          style={{ paddingInlineStart: 6, color: c.success.css }}
        >
          ✔
        </span>
      )}
    </div>
  );
}

interface StandardMapBodyProps {
  readonly items: readonly Item[];
  readonly byId: ReadonlyMap<string, Item>;
  readonly itemIds: Record<string, string>;
  readonly per: Readonly<Record<string, ImdTextController>>;
  readonly groups: EntitlementGroups;
  readonly guessFor: (ing: StdIngredient) => void;
  readonly colors: ImdColors;
}

function StandardMapBody({
  items,
  byId,
  itemIds,
  per,
  groups,
  guessFor,
  colors,
}: StandardMapBodyProps) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    const update = () => setNarrow(el.clientWidth < 560);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleAutoMatch = () => {
    const pool = items.map((it) => ({ id: it.id, name: it.name }));
    for (const ing of StandardRations.ingredients) {
      if ((itemIds[ing.key] ?? '').length > 0) continue;
      const id = StdUnitGuess.matchItem(ing, pool);
      if (id === null) continue;
      itemIds[ing.key] = id;
      guessFor(ing);
    }
    bump();
  };

  return (
    <div ref={containerRef} className="flex flex-col items-stretch">
      <ImdNote
        text={
          'اختر لكل مكوّنٍ صنفه في الكتالوج، واكتب **كم وحدةَ معيارٍ في وحدة أساس الصنف** ' +
          '(صنفٌ بالكيلو ومعياره بالجرام ⇒ ١٠٠٠). المكوّن بلا صنف لا يُولَّد له سطر. الربط ' +
          'يُزامَن إلى الأجهزة كلها.'
        }
        colors={colors}
      />
      <div className="h-2" />
      <div className="flex justify-start">
        <ImdButtonOutline
          label="ربط تلقائي بالأسماء"
          icon="zap"
          small
          onPressed={handleAutoMatch}
          colors={colors}
        />
      </div>
      <div className="h-2" />
      {StandardRations.ingredients.map((ing) => {
        const currentId = itemIds[ing.key] ?? '';
        return (
          <MapRow
            key={ing.key}
            ing={ing}
            items={items}
            itemId={currentId}
            per={per[ing.key]}
            baseUnit={byId.get(currentId)?.baseUnit ?? ''}
            onFactor={bump}
            groups={groups}
            narrow={narrow}
            colors={colors}
            onItem={(id) => {
              // مجموعةٌ مختارة ⇒ أول أصنافها، والخطة توزّع على البقية بحصصها.
              const g = EntitlementGroups.isGroupKey(id)
                ? groups.byKey(id)
                : null;
              if (g !== null && g.members.length === 0) return;
              itemIds[ing.key] = g === null ? id : g.members[0].itemId;
              per[ing.key].text = '';
              guessFor(ing);
              bump();
            }}
          />
        );
      })}
    </div>
  );
}

/// ربط المكوّنات القياسية (دجاج، أرز، زيت…) بأصناف الجهة ومعامل وحدتها.
///
/// **المجموعة خيارٌ أيضًا** (2026-10-25): مكوّنٌ رُبط بصنفٍ عضوٍ في مجموعة استحقاق
/// يُوزَّع في الخطة على أصنافها كلها بحصصها (الدقيق أبيض وأسمر، والبهارات على
/// أصنافها). واختيار المجموعة من القائمة يربط المكوّن بأول أصنافها.
///
/// المعيار بالجرام والمل والحبة، والصنف بوحدة أساسه (كجم، لتر، طبق). فلكل ربطٍ
/// معامل: «كم جرامًا في الكجم» — يُخمَّن من اسم الوحدة ويُصحَّح باليد. يعيد
/// الربط الجديد، أو `null` إن أُلغي.
export async function showStandardMapDialog({
  items,
  current,
  groups = EntitlementGroups.none,
}: {
  readonly items: readonly Item[];
  readonly current: StandardMap;
  readonly groups?: EntitlementGroups;
}): Promise<StandardMap | null> {
  const itemIds: Record<string, string> = {};
  const per: Record<string, ImdTextController> = {};
  for (const i of StandardRations.ingredients) {
    const link = current.get(i.key);
    itemIds[i.key] = link?.itemId ?? '';
    per[i.key] = new ImdTextController(
      link === undefined ? '' : _fmt(link.perBase),
    );
  }
  const byId = new Map<string, Item>(items.map((it) => [it.id, it]));

  const guessFor = (ing: StdIngredient): void => {
    const it = byId.get(itemIds[ing.key]);
    if (it === undefined) return;
    const g = StdUnitGuess.perBase(ing.measure, it.baseUnit);
    if (g !== null) per[ing.key].text = _fmt(g);
  };

  const ok = await showImdModal<boolean>({
    title: 'ربط المكوّنات القياسية بالأصناف',
    icon: 'link',
    maxWidth: 760,
    builder: (ctx) => (
      <StandardMapBody
        items={items}
        byId={byId}
        itemIds={itemIds}
        per={per}
        groups={groups}
        guessFor={guessFor}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline label="إلغاء" onPressed={() => ctx.close(false)} />
        <ImdButton
          label="حفظ الربط"
          icon="save"
          onPressed={() => ctx.close(true)}
        />
      </>
    ),
  });

  let out: StandardMap | null = null;
  if (ok === true) {
    const links: Record<string, StdLink> = {};
    for (const ing of StandardRations.ingredients) {
      const id = itemIds[ing.key] ?? '';
      const p = tryParseDouble(per[ing.key].text) ?? 0;
      if (id.length > 0 && p > 0 && byId.has(id)) {
        links[ing.key] = new StdLink({ itemId: id, perBase: p });
      }
    }
    out = new StandardMap(links);
  }
  for (const c of Object.values(per)) {
    c.dispose();
  }
  return out;
}

/// ملخص الربط لنوع خطة: ما رُبط وما يسقط من التوليد.
export function standardMapSummary(
  map: StandardMap,
  kind: StdPlanKind,
  { template = StdTemplate.standard }: { readonly template?: StdTemplate } = {},
): string {
  const days = StandardMealPlan.generate(kind, new Date(2026, 0, 3), {
    template,
  });
  const missing = map.missingIn(days);
  if (missing.length === 0) {
    return `كل مكوّنات ${template.label} مربوطة (${nf(map.linkedCount)}).`;
  }
  return `مربوط ${nf(map.linkedCount)} — لن يُولَّد سطرٌ لـ: ${missing.map((m) => m.name).join('، ')}`;
}
