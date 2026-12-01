import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StandardMap, StdLink, StdPlanKind } from '../../../domain/meal_plan';
import {
  PackRounding,
  RationCycle,
  RationPlanConfig,
  RationStandard,
} from '../../../domain/official_rations';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { MealDispatchRepo } from '../meal_dispatch_repo';
import { MealPlanRepo } from '../meal_plan_repo';
import { RationRepo } from '../ration_repo';
import { SettingsRepo } from '../settings_repo';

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

  it('الإعداد يُحفظ ويُقرأ ويُدقَّق، ومزامَن', async () => {
    const repo = new MealDispatchRepo(db);
    expect((await repo.rationPlanConfig()).isManual, 'اليدوي افتراضي').toBe(
      true,
    );
    await repo.saveRationPlanConfig(
      new RationPlanConfig({
        standard: RationStandard.detailed32,
        cycle: RationCycle.month31,
        packChoice: { 'detailed32.oil': 1 },
      }),
    );
    const c = await repo.rationPlanConfig();
    expect([c.standard, c.cycle]).toEqual([
      RationStandard.detailed32,
      RationCycle.month31,
    ]);
    expect(c.packChoice).toEqual({ 'detailed32.oil': 1 });
    const audit = await db.select(db.auditLogs).get();
    expect(audit.some((a) => a.action === 'ration.plan_config')).toBe(true);
    expect(SettingsRepo.localOnlyKeys.has(MealDispatchRepo.planConfigKey)).toBe(
      false,
    );
  });

  it('طلبية الإعاشة من المعيار: بوحدة الكرتون متى وُجدت، وما لم يُربط يُذكر', async () => {
    await item('chicken', 'دجاج مجمد', {
      units: [
        new ItemUnit({ name: 'كجم', factor: 1, isBase: true }),
        new ItemUnit({ name: 'كرتون', factor: 8 }),
      ],
    });
    await item('rice', 'أرز');
    await new MealDispatchRepo(db).saveStandardMap(
      new StandardMap({
        chicken: new StdLink({ itemId: 'chicken', perBase: 1000 }),
        rice: new StdLink({ itemId: 'rice', perBase: 1000 }),
        flour: new StdLink({ itemId: 'gone', perBase: 1000 }),
      }),
    );
    const plan = await new RationRepo(db).planFromStandard({
      standard: RationStandard.detailed32,
      config: new RationPlanConfig({ rounding: PackRounding.ceilWholePack }),
      headcount: 100,
      days: 30,
    });
    const c = plan.lines.find((l) => l.itemId === 'chicken')!;
    expect([c.unitName, c.qty], '٥٫٧٧٥ × ١٠٠ ÷ ٨ = ٧٢٫١٩ ⇒ ٧٣').toEqual([
      'كرتون',
      73.0,
    ]);
    const r = plan.lines.find((l) => l.itemId === 'rice')!;
    expect([r.unitName, r.qty]).toEqual(['كجم', 498.0]);
    expect(
      plan.lines.some((l) => l.itemId === 'gone'),
      'صنفٌ محذوف',
    ).toBe(false);
    expect(plan.unlinked.map((s) => s.itemCode)).toEqual(
      expect.arrayContaining(['flour', 'sugar']),
    );
  });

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
