import { useState } from 'react';
import {
  ImdPage,
  ImdPageTitle,
  ImdPillTabs,
  ImdTab,
} from '../../core/ui/imd_widgets';
import { AssetRegisterView } from './asset_register_view';
import { CylindersView } from './cylinders_view';

const TABS = [
  new ImdTab('register', 'سجل الأصول والعهد', { icon: 'package' }),
  new ImdTab('cylinders', 'الأسطوانات', { icon: 'database' }),
];

/// الأصول الثابتة: سجل الأصول وعهدها المشتقّ من السندات، وتبويب «الأسطوانات».
///
/// الأصل الثابت صنفٌ موسومٌ في بطاقته، يُستلم بسند توريد ويُصرف بسند صرف
/// ويُحوَّل ويُجرد ويُتلف بمحضر ([AssetRegisterView]). كان هنا تبويبٌ ثالث
/// «القطع المسجَّلة سابقًا» لقطعٍ أُدخلت يدويًّا قبل ربط الأصول بالمخزون؛ أُزيل
/// (قرار المالك 2026-10-23) — جدولُ تلك القطع باقٍ في القاعدة ويُزامَن كما هو،
/// ولا يُقرأ في الشاشة.
///
/// الأسطوانات ليست أصولًا بأرقام تسلسلية: تُعدّ بالكمية وتدور بين الامتلاء
/// والفراغ والمستودعات والعهد عبر سندات الحركة، فلها تبويب يعرض موقفها
/// المحسوب من تلك السندات ([CylindersView]) لا سجلٌّ يدوي ثانٍ.
export function AssetsScreen() {
  /// register | cylinders
  const [tab, setTab] = useState<string>('register');

  return (
    <ImdPage>
      <ImdPageTitle
        title="الأصول الثابتة"
        icon="package"
        subtitle="أصنافٌ «أصل ثابت» تُستلم بسند توريد وتُصرف بسند صرف لوحدةٍ أو مطبخٍ أو فرن، وتُحوَّل وتُجرد وتُتلف بمحضر — وموقف الأسطوانات ممتلئةً وفارغةً وعهدةً"
      />
      <ImdPillTabs<string> value={tab} onChanged={setTab} tabs={TABS} />
      {tab === 'cylinders' ? <CylindersView /> : <AssetRegisterView />}
    </ImdPage>
  );
}
