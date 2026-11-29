import { describe, expect, it } from 'vitest';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
  GroupSplit,
} from '../entitlement_groups';
import { DishMenu, MealDish } from '../meal_dishes';
import { RationPlanConfig, RationSource } from '../official_rations';
import { StandardRations } from '../standard_rations';
import { GuideCatalogItem, SupplyGuide } from '../supply_guide';

function expectCloseTo(
  actual: number,
  expected: number,
  delta: number,
  reason?: string,
): void {
  expect(Math.abs(actual - expected), reason).toBeLessThanOrEqual(delta);
}

const itItem = (code: string, name: string, unit: string): GuideCatalogItem =>
  new GuideCatalogItem({ id: `i${code}`, code, name, baseUnit: unit });

/// أصنافٌ بأكواد الجهة وأسمائها ووحدات أساسها كما في شاشاتها.
const catalog: readonly GuideCatalogItem[] = [
  itItem('1', 'ارز 40 كجم', 'كجم'),
  itItem('26', 'دجاج مجمد 800 جم*10 حبة', 'حبة'),
  itItem('40', 'تونة 160 جم*24 حبة', 'جرام'),
  itItem('38', 'بيض *12 طبق', 'حبة'),
  itItem('19', 'جبن سالم 24 حبة*24 باكت', 'حبة'),
  itItem('18', 'قشطة 155 جم*48', 'حبة'),
  itItem('76', 'قشطة بالعسل 155 جم', 'حبة'),
  itItem('43', 'حلاوة طحينية*14 كجم', 'جرام'),
  itItem('39', 'تمر 1 كجم*8 باكت', 'جرام'),
  itItem('46', 'خميرة الملاك 450 جم*20 باكت', 'جرام'),
  itItem('94', 'ملح *10 كجم', 'كجم'),
  itItem('3', 'سكر 50 كجم', 'كجم'),
  itItem('95', 'بطاط', 'كجم'),
  itItem('67', 'طماط', 'كجم'),
  itItem('36', 'بصل', 'كجم'),
  itItem('97', 'كوسة', 'كجم'),
  itItem('98', 'باذنجان اسود', 'كجم'),
  itItem('99', 'جزر', 'كجم'),
  itItem('96', 'بسباس اخضر', 'كجم'),
  itItem('6', 'فاصولياء بيضاء 50 كجم', 'كجم'),
  itItem('7', 'فاصولياء رقشاء 50 كجم', 'كجم'),
  itItem('69', 'فاصولياء 400جم*24 علبة', 'جرام'),
  itItem('70', 'فاصولياء بيضاء 25 كجم', 'كجم'),
  itItem('72', 'فول 400 جم*24 علبة', 'جرام'),
  itItem('48', 'دقيق ابيض 45 كجم', 'كجم'),
  itItem('50', 'دقيق احمر 50 كجم', 'كجم'),
  itItem('2', 'زيت 20 لتر', 'لتر'),
  itItem('5', 'صلصة 800 جم*12', 'جرام'),
  itItem('59', 'شاي الكبوس 250 جم*40', 'جرام'),
  itItem('41', 'ثومة قرون*10 كجم', 'جرام'),
  itItem('8', 'كمون مطحون', 'جرام'),
  itItem('14', 'هيل', 'جرام'),
  itItem('20', 'ورق غار', 'جرام'),
  itItem('53', 'زبيب اخضر', 'جرام'),
  itItem('63', 'صفار البيض 100 جم', 'جرام'),
];

describe('supply_guide_test', () => {
  const plan = SupplyGuide.plan(catalog);

  describe('معيار 4 — الأصناف المفردة', () => {
    it('المقرر بوحدة أساس الصنف', () => {
      expectCloseTo(plan.entitlements['i1']!.monthlyBase, 4.8, 1e-9);
      expectCloseTo(plan.entitlements['i40']!.monthlyBase, 696, 1e-9);
      expect(plan.entitlements['i38']!.monthlyBase).toBe(16);
      // دجاج ٥٫٠٤ كجم والحبة ٨٠٠ جم ⇒ ٦٫٣ حبة.
      expectCloseTo(plan.entitlements['i26']!.monthlyBase, 6.3, 1e-9);
      expectCloseTo(plan.entitlements['i94']!.monthlyBase, 0.3, 1e-9);
    });

    it('الدرجة والبديل ومعامله بوحدات الأساس', () => {
      const chicken = plan.entitlements['i26']!;
      expect(chicken.isCritical).toBe(true);
      expect(chicken.substituteItemId).toBe('i40');
      // ٠٫٣٥ كجم تونة لكل كجم دجاج = ٣٥٠ جم ÷ ١٫٢٥ حبة = ٢٨٠ جم لكل حبة.
      expectCloseTo(chicken.substituteRatio, 280, 1e-6);
      expect(plan.entitlements['i40']!.substituteItemId).toBe('i38');
      expect(plan.entitlements['i38']!.substituteRatio).toBe(2);
      expect(plan.entitlements['i19']!.isCritical).toBe(false);
      // حلاوة (جرام) بديلها قشطة (حبة ١٥٥ جم): جرامٌ بجرام.
      expectCloseTo(plan.entitlements['i43']!.substituteRatio, 1 / 155, 1e-6);
    });

    it('«صفار البيض» ليس بيضًا، وعضو المجموعة لا مقرر مفردًا له', () => {
      expect(SupplyGuide.matches('صفار البيض 100 جم', ['بيض'], ['صفار'])).toBe(
        false,
      );
      expect(SupplyGuide.matches('دقيق ابيض', ['بيض'])).toBe(false);
      expect('i6' in plan.entitlements).toBe(false);
    });
  });

  describe('معيار 4 — المجموعات', () => {
    const g = (id: string): EntitlementGroup =>
      plan.groups.find((x) => x.id === id)!;

    it('البقوليات ٥٫٤ كجم بأعضائها ومعاملاتها', () => {
      const l = g(SupplyGuide.legumes);
      expect(l.monthlyPerPerson).toBe(5.4);
      expect(l.split).toBe(GroupSplit.byStock);
      expect(l.memberOf('i6')!.perBase).toBe(1);
      expectCloseTo(l.memberOf('i69')!.perBase, 0.001, 1e-12);
      expectCloseTo(l.memberOf('i72')!.perBase, 0.001, 1e-12);
      expect(l.validate()).toBeNull();
    });

    it('الدقيق بنسبٍ ثابتة، والبهارات لا تأخذ القشطة ولا البصل', () => {
      const f = g(SupplyGuide.flour);
      expect(f.split).toBe(GroupSplit.shares);
      expect(f.planShares['i48']! > f.planShares['i50']!).toBe(true);
      const sp = g(SupplyGuide.spices);
      expect(sp.memberOf('i18')).toBeNull();
      expect(sp.memberOf('i36')).toBeNull();
      expect(sp.memberOf('i14')).not.toBeNull();
      expect(new EntitlementGroups(plan.groups).validate()).toBeNull();
    });

    it('الدمج يحلّ محلّ المجموعة بالاسم ويرفع أعضاءها من غيرها', () => {
      const old = new EntitlementGroups([
        new EntitlementGroup({
          id: 'x',
          name: 'فول / بقوليات',
          unitName: 'كجم',
          monthlyPerPerson: 1,
          members: [new GroupMember({ itemId: 'i6', perBase: 1 })],
        }),
        new EntitlementGroup({
          id: 'y',
          name: 'خليط',
          unitName: 'كجم',
          monthlyPerPerson: 1,
          members: [
            new GroupMember({ itemId: 'i7', perBase: 1 }),
            new GroupMember({ itemId: 'zz', perBase: 1 }),
          ],
        }),
      ]);
      const merged = SupplyGuide.mergeGroups(old, plan.groups);
      expect(merged.byKey('x')).toBeNull();
      expect(merged.byKey('y')!.members.map((m) => m.itemId)).toEqual(['zz']);
      expect(merged.validate()).toBeNull();
    });
  });

  describe('معيار 4 — الأطباق', () => {
    it('ستة أطباق والقائمة الأسبوعية والتوابع', () => {
      const m = plan.menu;
      expect(m.dishes).toHaveLength(6);
      expect(m.weekly[DishMenu.slot(0, StandardRations.lunch)]).toEqual([
        'guide-d3',
      ]);
      expect(m.weekly[DishMenu.slot(3, StandardRations.dinner)]).toEqual([
        'guide-d6',
      ]);
      const d2 = m.dish('guide-d2')!;
      expect(d2.components).toEqual([`grp:${SupplyGuide.legumes}`, 'i38']);
      // التمر للغداء وحده، والشاي للإفطار والعشاء.
      expect(m.baseWeights['i39']).toEqual({ [StandardRations.lunch]: 100 });
      expect(
        StandardRations.lunch in m.baseWeights[`grp:${SupplyGuide.tea}`]!,
      ).toBe(false);
      // البيض والتونة مكوّنات أطباق لا توابع.
      expect(Array.from(m.componentKeys)).toEqual(
        expect.arrayContaining(['i38', 'i40', 'i19', 'i43']),
      );
    });

    it('الدمج يُبقي أطباق الجهة الأخرى وخانات رمضان', () => {
      const current = new DishMenu({
        dishes: [new MealDish({ id: 'mine', name: 'طبقي' })],
        weekly: { '0|SUHOOR': ['mine'], '0|LUNCH': ['mine'] },
      });
      const merged = SupplyGuide.mergeMenu(current, plan.menu);
      expect(merged.dish('mine')).not.toBeNull();
      expect(merged.weekly['0|SUHOOR']).toEqual(['mine']);
      expect(merged.weekly['0|LUNCH']).toEqual(['guide-d3']);
    });
  });

  it('المصدر «معيار 4» يُحفظ ويُقرأ', () => {
    const c = new RationPlanConfig().copyWith({
      source: RationSource.standard4,
    });
    expect(RationPlanConfig.fromMap(c.toMap()).source).toBe(
      RationSource.standard4,
    );
    expect(c.isManual).toBe(false);
    expect(new RationPlanConfig().copyWith({ manual: true }).source).toBe(
      RationSource.manual,
    );
  });
});
