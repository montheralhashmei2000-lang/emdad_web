import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IssueTarget } from '../../../domain/issue_rules';
import { DateSpan, MealPlanType, MealType } from '../../../domain/meal_plan';
import { DispenseUnitMode } from '../../../domain/ration_dispenser';
import { RuleDecision } from '../../../domain/rules_engine';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  FacilitiesCompanion,
  IssuesCompanion,
  type Issue,
  type Item,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DailyRepo } from '../daily_repo';
import { MealDispatchRepo, type DispatchPreview } from '../meal_dispatch_repo';
import { MealPlanRepo } from '../meal_plan_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// حرّاس صرف الوجبات: اسم الوجبة في السند، منع تكرار الصرف، تعديل الكميات،
/// وحدة السند، وعدم الصرف بتاريخٍ قادم، وسقوط كسور السند الملغى.
describe('meal_dispatch_guards_test', () => {
  let db: AppDatabase;
  let moves: MovementsRepo;
  let catalog: CatalogRepo;
  let plans: MealPlanRepo;
  let repo: MealDispatchRepo;
  const wh = 'المخزن الرئيسي';
  const day = '2026-10-20';

  async function item(
    id: string,
    name: string,
    {
      base = 'كجم',
      units = [],
      report = '',
    }: {
      readonly base?: string;
      readonly units?: readonly ItemUnit[];
      readonly report?: string;
    } = {},
  ): Promise<Item> {
    await catalog.saveItem({
      id,
      code: id.toUpperCase(),
      name,
      baseUnit: base,
      units: [...units],
      reportUnit: report,
    });
    return db
      .select(db.items)
      .where((t) => t.id.equals(id))
      .getSingle();
  }

  async function receive(it: Item, qty: number): Promise<void> {
    const r = await moves.saveReceipt({
      warehouse: wh,
      supplier: 'المورد',
      date: '2026-10-01',
      lines: [
        new DocLineInput({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          unitName: it.baseUnit,
          factor: 1,
          qty,
        }),
      ],
    });
    expect(r.ok, r.error).toBe(true);
  }

  async function plan(it: Item, qty: number): Promise<void> {
    const p = await plans.savePlan({
      name: 'خطة',
      planType: MealPlanType.custom,
      span: new DateSpan('2026-10-18', '2026-10-24'),
      facilityId: 'k1',
      facilityName: 'مطبخ اللواء',
      warehouse: wh,
    });
    const r = await plans.addEntry({
      planId: p.planId,
      entryDate: day,
      mealType: MealType.lunch,
      itemId: it.id,
      itemCode: it.code,
      itemName: it.name,
      unitName: it.baseUnit,
      factor: 1,
      qtyPerPerson: qty,
      isCritical: true,
    });
    expect(r.ok, r.error).toBe(true);
    expect((await plans.activate(p.planId)).ok).toBe(true);
  }

  function prep({
    date = day,
    edits = {},
    mode = DispenseUnitMode.auto,
  }: {
    readonly date?: string;
    readonly edits?: Record<string, number>;
    readonly mode?: DispenseUnitMode;
  } = {}): Promise<DispatchPreview> {
    return repo.prepare({
      facilityId: 'k1',
      date,
      mealType: MealType.lunch,
      warehouse: wh,
      edits,
      unitMode: mode,
    });
  }

  beforeEach(async () => {
    MealDispatchRepo.clock = () => new Date(2026, 9, 24);
    db = AppDatabase.forTesting(NativeDatabase.memory());
    moves = new MovementsRepo(db);
    catalog = new CatalogRepo(db);
    plans = new MealPlanRepo(db);
    repo = new MealDispatchRepo(db);
    await catalog.quickAddWarehouse(wh);
    await db
      .into(db.facilities)
      .insert(FacilitiesCompanion.insert({ id: 'k1', name: 'مطبخ اللواء' }));
    await db.into(db.beneficiaryUnits).insert(
      BeneficiaryUnitsCompanion.insert({
        id: 'camp1',
        name: 'المعسكر',
        isCamp: Value.of(true),
        facilityIds: Value.of('["k1"]'),
      }),
    );
    await new DailyRepo(db).saveStrength({
      unitId: 'camp1',
      unitName: 'المعسكر',
      campId: 'camp1',
      campName: 'المعسكر',
      date: day,
      soldierCount: 100,
      mode: 'camp',
    });
  });

  afterEach(async () => {
    MealDispatchRepo.clock = () => new Date();
    await db.close();
  });

  describe('اسم الوجبة في السند', () => {
    // MISSING: lib/domain/voucher_context.dart (VoucherContext.issueType — المرحلة 18)
    it.skip('سند الوجبة يُسمّى بوجبته لا «إعاشة لمدة ١ يوم»', () => {
      // يعتمد على VoucherContext.issueType وIssueRecipientKind.kitchen/oven من المرحلة 18.
    });

    it('mealLabelOfIssue يعيد الوجبة لسند الصرف الذكي وفارغًا لغيره', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const res = await repo.execute({ preview: await prep() });
      expect(res.ok, res.error).toBe(true);
      expect(await repo.mealLabelOfIssue(res.issueRef)).toBe('الغداء');
      expect(await repo.mealLabelOfIssue('ص-غير-موجود')).toBe('');
    });
  });

  describe('منع التكرار', () => {
    it('الصرف الثاني للوجبة نفسها في اليوم نفسه يُنبَّه ويلزمه مبرّر', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const first = await repo.execute({ preview: await prep() });
      expect(first.ok, first.error).toBe(true);

      const again = await prep();
      expect(again.duplicates).toHaveLength(1);
      expect(again.duplicates[0].issueRef).toBe(first.issueRef);
      expect(again.decision).toBe(RuleDecision.softWarningRequiresReason);
      expect(again.decisionReasons.join(' ')).toContain(first.issueRef);
      const noReason = await repo.execute({ preview: again });
      expect(noReason.ok, 'التكرار لا يمرّ بلا مبرّر').toBe(false);
      const withReason = await repo.execute({
        preview: again,
        reason: 'دفعة ثانية لمطبخٍ ثانٍ',
      });
      expect(withReason.ok, withReason.error).toBe(true);
    });

    it('أول صرف بلا تكرار', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const p = await prep();
      expect(p.duplicates).toHaveLength(0);
      expect(p.decision).toBe(RuleDecision.pass);
    });

    it('سندٌ ملغى لا يُعدّ تكرارًا', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const first = await repo.execute({ preview: await prep() });
      await db
        .update(db.issues)
        .where((t) => t.refNo.equals(first.issueRef))
        .write(IssuesCompanion({ status: Value.of('CANCELLED') }));
      expect((await prep()).duplicates).toHaveLength(0);
    });

    it('الصرف العادي المطابق (الأصناف والكميات والجهة) يُكتشف', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      const lines = [
        new DocLineInput({
          itemId: rice.id,
          itemCode: rice.code,
          itemName: rice.name,
          unitName: 'كجم',
          factor: 1,
          qty: 20,
        }),
      ];
      const r = await moves.saveIssue({
        warehouse: wh,
        recipientDisplay: 'مطبخ اللواء (مطبخ)',
        date: day,
        lines,
        targetType: IssueTarget.facility,
        facilityId: 'k1',
      });
      expect(r.ok, r.error).toBe(true);
      const dup = await moves.duplicateIssueRefs({
        warehouse: wh,
        date: day,
        lines,
        facilityId: 'k1',
        recipientDisplay: 'مطبخ اللواء (مطبخ)',
      });
      expect(dup.map((d) => d.refNo)).toEqual([r.refNo]);
      const other = await moves.duplicateIssueRefs({
        warehouse: wh,
        date: day,
        lines: [
          new DocLineInput({
            itemId: rice.id,
            itemCode: rice.code,
            itemName: rice.name,
            unitName: 'كجم',
            factor: 1,
            qty: 21,
          }),
        ],
        facilityId: 'k1',
      });
      expect(other, 'كمية مختلفة ليست تكرارًا').toHaveLength(0);
    });
  });

  describe('تعديل الكميات', () => {
    it('الكمية المعدّلة تُصرف فعلًا وتلزمها مبرّر، وتُدقَّق', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2); // 100 فرد × 0.2 = 20
      const base = await prep();
      expect(base.evaluation!.totalsByItem['rice']).toBe(20);

      const edited = await prep({ edits: { rice: 15 } });
      expect(edited.editErrors).toHaveLength(0);
      expect(edited.evaluation!.totalsByItem['rice']).toBe(15);
      expect(edited.decision).toBe(RuleDecision.softWarningRequiresReason);
      expect((await repo.execute({ preview: edited })).ok, 'بلا مبرّر').toBe(
        false,
      );
      const res = await repo.execute({
        preview: edited,
        reason: 'نقص الحضور الفعلي',
      });
      expect(res.ok, res.error).toBe(true);
      const bal = await moves.balances({ warehouse: wh });
      expect(bal['rice']).toBe(985);
    });

    it('الصفر والتجاوز فوق الرصيد يُرفضان', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 30);
      await plan(rice, 0.2);
      const zero = await prep({ edits: { rice: 0 } });
      expect(zero.editErrors.length).toBeGreaterThan(0);
      expect(zero.executable).toBe(false);
      const over = await prep({ edits: { rice: 31 } });
      expect(over.editErrors).toHaveLength(1);
      expect(over.editErrors[0]).toContain('تتجاوز رصيد');
      expect(over.executable).toBe(false);
    });

    it('تعديل مطابق للمحسوب لا يُعدّ تعديلًا', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const p = await prep({ edits: { rice: 20 } });
      expect(p.edits).toEqual({});
      expect(p.decision).toBe(RuleDecision.pass);
    });
  });

  describe('وحدة السند', () => {
    function issueLines(ref: string): Promise<Issue[]> {
      return db
        .select(db.issues)
        .where((t) => t.refNo.equals(ref))
        .get();
    }

    it('الوحدة الأساسية: سطر السند بوحدة الأساس مهما كانت العبوة', async () => {
      const oil = await item('oil', 'زيت', {
        base: 'لتر',
        units: [
          new ItemUnit({ name: 'لتر', factor: 1, isBase: true }),
          new ItemUnit({ name: 'كرتون', factor: 12 }),
        ],
        report: 'كرتون',
      });
      await receive(oil, 500);
      await plan(oil, 0.12); // 12 لترًا
      const res = await repo.execute({
        preview: await prep({ mode: DispenseUnitMode.base }),
      });
      expect(res.ok, res.error).toBe(true);
      const rows = await issueLines(res.issueRef);
      expect(rows).toHaveLength(1);
      expect(rows[0].unitName).toBe('لتر');
      expect(rows[0].qty).toBe(12);
      expect(rows[0].baseQty).toBe(12);
    });

    it('الوحدة الافتراضية: سطر السند بوحدة التقارير للصنف والكمية مقسومة على معاملها', async () => {
      const oil = await item('oil', 'زيت', {
        base: 'لتر',
        units: [
          new ItemUnit({ name: 'لتر', factor: 1, isBase: true }),
          new ItemUnit({ name: 'كرتون', factor: 12 }),
        ],
        report: 'كرتون',
      });
      await receive(oil, 500);
      await plan(oil, 0.12);
      const res = await repo.execute({
        preview: await prep({ mode: DispenseUnitMode.itemDefault }),
      });
      expect(res.ok, res.error).toBe(true);
      const rows = await issueLines(res.issueRef);
      expect(rows).toHaveLength(1);
      expect(rows[0].unitName).toBe('كرتون');
      expect(rows[0].qty).toBe(1);
      expect(rows[0].baseQty, 'الرصيد يُخصم بوحدة الأساس').toBe(12);
    });
  });

  describe('التاريخ والكسور', () => {
    it('لا صرف بتاريخٍ قادم', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const p = await prep({ date: '2026-10-25' });
      expect(p.ok).toBe(false);
      expect(p.error).toContain('قادم');
    });

    it('عدد حاضرين غير معقول يُرفض', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan(rice, 0.2);
      const p = await repo.prepare({
        facilityId: 'k1',
        date: day,
        mealType: MealType.lunch,
        warehouse: wh,
        headcount: 5000000,
      });
      expect(p.ok).toBe(false);
    });
  });
});
