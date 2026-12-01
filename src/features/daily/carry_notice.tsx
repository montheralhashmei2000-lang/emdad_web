import { useEffect, useState } from 'react';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { nf } from '../../core/ui/imd_format';
import type { ImdColors } from '../../core/ui/imd_tokens';
import { ImdNote } from '../../core/ui/imd_widgets';
import {
  MealDispatchRepo,
  type WarehouseCarryEntry,
} from '../../data/repos/meal_dispatch_repo';
import { MealPlanRules } from '../../domain/meal_plan';

/// تنبيه الجرد بالكسور المرحّلة لمطابخ المستودع: اعتماد الجرد يُسقطها
/// (`FractionCarry.window` تبدأ بعد آخر جردٍ معتمد) — فيُقال قبل الاعتماد لا بعده.
///
/// لا يظهر شيءٌ إن لم يكن مرحَّل. يُحمّل نفسه، فشاشة الجرد لا تعرف عن صرف الوجبات
/// إلا هذا السطر.
export interface StocktakeCarryNoticeProps {
  readonly warehouse: string;
  readonly colors?: ImdColors;
}

export function StocktakeCarryNotice({
  warehouse,
  colors,
}: StocktakeCarryNoticeProps) {
  const db = useAppDatabase();
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const [rows, setRows] = useState<readonly WarehouseCarryEntry[]>([]);

  useEffect(() => {
    if (!db) return;
    let alive = true;
    const load = async () => {
      const next = await new MealDispatchRepo(db).carriesInWarehouse(
        warehouse,
        MealPlanRules.ymd(new Date()),
      );
      if (alive) setRows(next);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [db, warehouse]);

  if (rows.length === 0) return null;

  const shown = rows.slice(0, 8);
  const lines = shown
    .map((r) => `• ${r.facilityName}: ${r.itemName} ${nf(r.carry)} ${r.unit}`)
    .join('\n');
  const suffix =
    rows.length > shown.length ? `\n… و${nf(rows.length - shown.length)} أخرى` : '';

  return (
    <div className="pt-[10px]">
      <ImdNote
        colors={c}
        text={
          `كسورٌ مرحّلة لمطابخ هذا المستودع من صرف الوجبات بالعبوات — **اعتماد الجرد يُصفّرها**:\n` +
          `${lines}${suffix}`
        }
      />
    </div>
  );
}
