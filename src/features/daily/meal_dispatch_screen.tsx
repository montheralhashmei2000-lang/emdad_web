import { useImdColors } from '../../core/theme/imd_theme';
import { ImdPage, ImdPageTitle } from '../../core/ui/imd_widgets';
import { MealDispatchPanel } from './meal_dispatch_panel';

/// صرف الوجبات من الخطة إلى المطبخ أو الفرن — بندٌ في «العمليات المخزنية».
///
/// الصلاحية صلاحية «الصرف» (`_permPage['mealDispatch']`)؛ والتنفيذ يشترط
/// «صرف — اعتماد» ونطاق المستودع داخل اللوحة نفسها.
export function MealDispatchScreen() {
  const c = useImdColors();
  return (
    <ImdPage>
      <ImdPageTitle
        title="صرف الوجبات"
        icon="utensils"
        subtitle="يُصرف من المخزن إلى المطبخ أو الفرن وفق خطة الوجبات: بالبدائل والأصناف الحرجة، ويُسجَّل سند صرفٍ حقيقي يظهر في الأرصدة والتقارير وسجل المستندات"
        colors={c}
      />
      <MealDispatchPanel />
    </ImdPage>
  );
}
