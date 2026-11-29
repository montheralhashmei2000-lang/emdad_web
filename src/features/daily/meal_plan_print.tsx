import { useEffect, useRef, useState } from 'react';
import { DocumentPdf, PrintDoc, PrintSection } from '../../core/print/document_pdf';
import { printDate } from '../../core/print/print_format';
import {
  ImdDateField,
  ImdFld,
  ImdLabeled,
  ImdTextController,
} from '../../core/ui/imd_form';
import { isoDay, nf } from '../../core/ui/imd_format';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdButtonOutline,
  ImdSelect,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { AppDatabase } from '../../data/db/app_database';
import type { MealPlanFull } from '../../data/repos/meal_plan_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import {
  MealEntry,
  MealPlanRules,
  MealPrintScope,
  MealType,
} from '../../domain/meal_plan';
import { PrintForms } from '../../domain/print_forms';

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

interface PrintReq {
  readonly scope: MealPrintScope;
  readonly date: string;
  readonly meal: string;
  readonly headcount: number;
}

interface AskScopeBodyProps {
  readonly initialDate: string;
  readonly colors: ImdColors;
  readonly onCancel: () => void;
  readonly onPrint: (req: PrintReq) => void;
}

function AskScopeBody({
  initialDate,
  colors: c,
  onCancel,
  onPrint,
}: AskScopeBodyProps) {
  const [scope, setScope] = useState<MealPrintScope>(MealPrintScope.day);
  const [date, setDate] = useState<string>(initialDate);
  const [meal, setMeal] = useState<string>(MealType.lunch);
  const countRef = useRef<ImdTextController | null>(null);
  if (countRef.current === null) {
    countRef.current = new ImdTextController();
  }

  useEffect(() => {
    return () => {
      countRef.current?.dispose();
      countRef.current = null;
    };
  }, []);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="ما يُطبع" size={11} colors={c}>
        <ImdSelect<MealPrintScope>
          items={MealPrintScope.values.map((s) => [s, s.label] as const)}
          value={scope}
          onChanged={(v) => setScope(v ?? scope)}
          colors={c}
        />
      </ImdLabeled>
      {scope !== MealPrintScope.plan && (
        <>
          <div className="h-2.5" />
          <ImdLabeled
            label={scope === MealPrintScope.week ? 'من تاريخ' : 'التاريخ'}
            size={11}
            colors={c}
          >
            <ImdDateField
              value={date}
              onChanged={(v) => setDate(v)}
              colors={c}
            />
          </ImdLabeled>
        </>
      )}
      {scope === MealPrintScope.meal && (
        <>
          <div className="h-2.5" />
          <ImdLabeled label="الوجبة" size={11} colors={c}>
            <ImdSelect<string>
              items={MealType.dispensable.map(
                (m) => [m, MealType.label(m)] as const,
              )}
              value={meal}
              onChanged={(v) => setMeal(v ?? meal)}
              colors={c}
            />
          </ImdLabeled>
        </>
      )}
      <div className="h-2.5" />
      <ImdLabeled
        label="عدد الأفراد (اختياري — لطباعة الإجمالي)"
        size={11}
        colors={c}
      >
        <ImdFld
          controller={countRef.current}
          number
          hint="0"
          colors={c}
        />
      </ImdLabeled>
      <div className="h-3" />
      <div className="flex items-center gap-2.5">
        <div className="min-w-0 flex-1">
          <ImdButtonOutline
            label="إلغاء"
            expand
            onPressed={onCancel}
            colors={c}
          />
        </div>
        <div className="min-w-0 flex-1">
          <ImdButton
            label="طباعة"
            icon="printer"
            expand
            onPressed={() =>
              onPrint({
                scope,
                date,
                meal,
                headcount: tryParseDouble(countRef.current?.text ?? '') ?? 0,
              })
            }
            colors={c}
          />
        </div>
      </div>
    </div>
  );
}

async function _askScope(plan: MealPlanFull): Promise<PrintReq | null> {
  const today = MealPlanRules.ymd(new Date());
  const initialDate = plan.span.contains(today) ? today : plan.plan.startDate;
  let out: PrintReq | null = null;
  await showImdModal<void>({
    title: 'طباعة قائمة الطعام',
    icon: 'printer',
    maxWidth: 520,
    builder: (ctx) => (
      <AskScopeBody
        initialDate={initialDate}
        colors={ctx.colors}
        onCancel={() => ctx.close()}
        onPrint={(req) => {
          out = req;
          ctx.close();
        }}
      />
    ),
  });
  return out;
}

/// طباعة قائمة طعام الخطة: وجبة، أو يوم، أو أسبوع، أو الخطة كلها.
///
/// الكميات للفرد بوحدة السطر؛ وإن كُتب عدد أفراد طُبع عمودٌ بالإجمالي له (ما
/// يحتاجه الطبّاخ لا ما يستحقه الفرد). الجدول لكل وجبةٍ قسمٌ بعنوان يومها.
export async function printMealPlan(
  db: AppDatabase,
  plan: MealPlanFull,
): Promise<void> {
  const entries = plan.domainEntries;
  if (entries.length === 0) {
    showImdToast('✖ لا وجبات في الخطة للطباعة', { error: true });
    return;
  }
  const req = await _askScope(plan);
  if (req === null) return;
  const picked = req.scope.pick(entries, { date: req.date, meal: req.meal });
  if (picked.length === 0) {
    showImdToast('✖ لا وجبات في النطاق المختار', { error: true });
    return;
  }
  const persons = req.headcount;
  const byKey = new Map<string, MealEntry[]>();
  for (const e of picked) {
    const key = `${e.entryDate}|${e.mealType}`;
    const list = byKey.get(key);
    if (list !== undefined) {
      list.push(e);
    } else {
      byKey.set(key, [e]);
    }
  }
  const q = (v: number): string => nf(dartRound(v * 1000) / 1000);
  const sections: PrintSection[] = [];
  for (const group of byKey.values()) {
    const first = group[0];
    sections.push(
      new PrintSection({
        title:
          `${MealPlanRules.weekdayOf(first.entryDate)} ${printDate(first.entryDate)} — ` +
          `${MealType.label(first.mealType)}`,
        headers: [
          'م',
          'الصنف',
          'الكمية للفرد',
          'الوحدة',
          ...(persons > 0 ? [`الإجمالي لـ ${nf(persons)} فردًا`] : []),
          'البديل',
        ],
        columnFlex: [1, 5, 2, 2, ...(persons > 0 ? [3] : []), 4],
        rows: group.map((e, i) => [
          nf(i + 1),
          e.itemName,
          q(e.qtyPerPerson),
          e.unitName,
          ...(persons > 0 ? [q(e.qtyPerPerson * persons)] : []),
          e.hasSubstitute
            ? `${e.substituteItemName} × ${q(e.substituteQtyPerPerson)} ${e.substituteUnitName}`
            : '—',
        ]),
      }),
    );
  }
  const layout = await new SettingsRepo(db).printLayoutFor(PrintForms.mealPlan);
  await DocumentPdf.printDoc({
    doc: new PrintDoc({
      title: `قائمة الطعام — ${plan.plan.name}`,
      sections,
      leftValues: { date: isoDay(new Date()) },
      fieldValues: {
        notes:
          `${req.scope.label}${persons > 0 ? ` — القوة ${nf(persons)}` : ''} — مدى الخطة ` +
          `${printDate(plan.plan.startDate)} إلى ${printDate(plan.plan.endDate)}`,
      },
    }),
    layout,
  });
}
