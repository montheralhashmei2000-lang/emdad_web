import { useState } from 'react';
import { usePerm } from '../../core/security/perm';
import { useImdColors } from '../../core/theme/imd_theme';
import { ImdItabs } from '../../core/ui/imd_form';
import {
  ImdEmptyBox,
  ImdPage,
  ImdPageTitle,
  ImdTab,
} from '../../core/ui/imd_widgets';
import { KitchenLogScreen } from './kitchen_log_screen';
import { MealDispatchPanel } from './meal_dispatch_panel';
import { MealPlanScreen } from './meal_plan_screen';

/// نقطة موحّدة للتخطيط اليومي وتسجيل التنفيذ الفعلي.
///
/// ثلاث مراحل في مساحة واحدة: الخطة (ما يُطبخ)، وصرف الوجبة منها إلى المطبخ
/// (سند صرفٍ بالبدائل والأصناف الحرجة)، ثم سجل الطهي (ما طُبخ فعلًا مقابل المتوقَّع).
export function DailyOperationsScreen() {
  const perm = usePerm();
  const c = useImdColors();
  const [selectedTab, setSelectedTab] = useState<string>('');

  const canPlan = perm.has('mealPlans');
  const canLog = perm.has('kitchenLog');

  let tab = selectedTab;
  if (tab.length === 0) tab = canPlan ? 'plans' : 'actual';
  if ((tab === 'plans' || tab === 'dispatch') && !canPlan && canLog) {
    tab = 'actual';
  }
  if (tab === 'actual' && !canLog && canPlan) {
    tab = 'plans';
  }

  const tabs: ImdTab<string>[] = [];
  if (canPlan) {
    tabs.push(new ImdTab('plans', 'خطط الوجبات', { icon: 'calendar' }));
    tabs.push(new ImdTab('dispatch', 'صرف الوجبات', { icon: 'upload' }));
  }
  if (canLog) {
    tabs.push(new ImdTab('actual', 'التسجيل اليومي والسجل', { icon: 'utensils' }));
  }

  return (
    <ImdPage>
      <ImdPageTitle
        title="التخطيط والتشغيل اليومي"
        icon="calendar"
        subtitle="قوائم الوجبات، وصرفها إلى المطابخ بالبدائل والأصناف الحرجة، ومراجعة الاستهلاك الفعلي في مساحة تشغيل واحدة"
        colors={c}
      />
      {tabs.length > 1 && (
        <>
          <ImdItabs
            value={tab}
            onChanged={(value) => setSelectedTab(value)}
            tabs={tabs}
            colors={c}
          />
          <div className="h-3" />
        </>
      )}
      {tab === 'plans' && canPlan ? (
        <MealPlanScreen embedded />
      ) : tab === 'dispatch' && canPlan ? (
        <MealDispatchPanel />
      ) : tab === 'actual' && canLog ? (
        <KitchenLogScreen embedded />
      ) : canPlan ? (
        <MealPlanScreen embedded />
      ) : canLog ? (
        <KitchenLogScreen embedded />
      ) : (
        <ImdEmptyBox
          text="لا تملك صلاحية عرض خطط الوجبات أو سجل التشغيل اليومي."
          colors={c}
        />
      )}
    </ImdPage>
  );
}
