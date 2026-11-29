import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StandardMap, StdLink, StdPlanKind } from '../../../domain/meal_plan';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { MealPlanRepo } from '../meal_plan_repo';

/// معيار الاستحقاق في المستودعات: الإعداد المزامَن وتدقيقه، وطلبية الإعاشة من
/// المعيار بأصناف الجهة، وحارس السقف في الخطط المولَّدة.
describe('official_rations_repo_test', () => {
  let db: AppDatabase;
  let catalog: CatalogRepo;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    catalog = new CatalogRepo(db);
  });

  afterEach(async () => {
    await db.close();
  });

  const item = (
    id: string,
    name: string,
    { units = [] }: { readonly units?: readonly ItemUnit[] } = {},
  ): Promise<unknown> =>
    catalog.saveItem({
      id,
      code: id.toUpperCase(),
      name,
      baseUnit: 'كجم',
      units,
    });

  // MISSING: lib/data/repos/meal_dispatch_repo.dart
  it.skip('الإعداد يُحفظ ويُقرأ ويُدقَّق، ومزامَن', () => {});

  // MISSING: lib/data/repos/meal_dispatch_repo.dart
  it.skip('طلبية الإعاشة من المعيار: بوحدة الكرتون متى وُجدت، وما لم يُربط يُذكر', () => {});

  it('الخطة الشهرية المولَّدة محروسةٌ بالسقف: ١٢ عشاء تونة في ثلاثين يومًا', async () => {
    await item('tuna', 'تونة');
    await item('meat', 'لحم');
    const map = new StandardMap({
      tuna: new StdLink({ itemId: 'tuna', perBase: 1000 }),
      meat: new StdLink({ itemId: 'meat', perBase: 1000 }),
    });
    const plans = new MealPlanRepo(db);
    const res = await plans.generateStandard({
      kind: StdPlanKind.monthly,
      name: 'شهرية',
      startDate: '2026-01-03',
      map,
    });
    expect(res.result.ok, res.result.error).toBe(true);
    const entries = (await plans.byId(res.result.planId))!.entries;
    expect(entries.filter((e) => e.itemId === 'tuna')).toHaveLength(12);
    const meat = entries
      .filter((e) => e.itemId === 'meat')
      .reduce((s, e) => s + e.qtyPerPerson, 0);
    expect(meat, 'عمود الثلاثين: ٣ كجم').toBeLessThanOrEqual(3.0 + 1e-9);
  });
});
