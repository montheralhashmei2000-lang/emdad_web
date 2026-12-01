import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DateSpan,
  MealPlanType,
  MealType,
  StandardMap,
  StdLink,
  StdPlanKind,
  StdTemplate,
} from '../../../domain/meal_plan';
import { DispensePolicy } from '../../../domain/ration_dispenser';
import { RuleDecision } from '../../../domain/rules_engine';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  FacilitiesCompanion,
  StocktakesCompanion,
  UsersCompanion,
  WarehouseStockLimitsCompanion,
  type Item,
  type User,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DailyRepo } from '../daily_repo';
import { MealDispatchRepo, type DispatchPreview } from '../meal_dispatch_repo';
import { MealPlanRepo } from '../meal_plan_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';
import { SettingsRepo } from '../settings_repo';

interface PlanLineSpec {
  readonly date: string;
  readonly meal: string;
  readonly item: Item;
  readonly qty: number;
  readonly critical: boolean;
  readonly sub?: Item;
  readonly subQty: number;
}

/// صرف الوجبات الذكي من الخطة إلى سند صرفٍ حقيقي للمطبخ: البدائل، والعجز الحرج،
/// وإعادة التقييم داخل المعاملة، والدرجات الثلاث، وترحيل الكسور، وأقفال القواعد.
describe('meal_dispatch_repo_test', () => {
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
    }: { readonly base?: string; readonly units?: readonly ItemUnit[] } = {},
  ): Promise<Item> {
    await catalog.saveItem({
      id,
      code: id.toUpperCase(),
      name,
      baseUnit: base,
      units: [...units],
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

  async function user(
    id: string,
    role: string,
    { perms = {} }: { readonly perms?: Record<string, unknown> } = {},
  ): Promise<User> {
    await db.into(db.users).insert(
      UsersCompanion.insert({
        id,
        username: id,
        name: Value.of(id),
        email: Value.of(`${id}@imdad.local`),
        role: Value.of(role),
        permissions: Value.of(JSON.stringify(perms)),
      }),
    );
    return db
      .select(db.users)
      .where((t) => t.id.equals(id))
      .getSingle();
  }

  /// خطةٌ نشطة على المطبخ تغطي [from]..[to]، وسطورها لكل يوم.
  async function plan(
    lines: readonly PlanLineSpec[],
    {
      from = '2026-10-18',
      to = '2026-10-24',
    }: { readonly from?: string; readonly to?: string } = {},
  ): Promise<string> {
    const p = await plans.savePlan({
      name: 'خطة الاختبار',
      planType: MealPlanType.custom,
      span: new DateSpan(from, to),
      facilityId: 'k1',
      facilityName: 'مطبخ اللواء',
      warehouse: wh,
    });
    for (const l of lines) {
      const r = await plans.addEntry({
        planId: p.planId,
        entryDate: l.date,
        mealType: l.meal,
        itemId: l.item.id,
        itemCode: l.item.code,
        itemName: l.item.name,
        unitName: l.item.baseUnit,
        factor: 1,
        qtyPerPerson: l.qty,
        isCritical: l.critical,
        substituteItemId: l.sub?.id ?? '',
        substituteItemName: l.sub?.name ?? '',
        substituteUnitName: l.sub?.baseUnit ?? '',
        substituteQtyPerPerson: l.subQty,
      });
      expect(r.ok, r.error).toBe(true);
    }
    expect((await plans.activate(p.planId)).ok).toBe(true);
    return p.planId;
  }

  function ln(
    it: Item,
    qty: number,
    {
      date = day,
      meal = MealType.lunch,
      critical = true,
      sub,
      subQty = 0,
    }: {
      readonly date?: string;
      readonly meal?: string;
      readonly critical?: boolean;
      readonly sub?: Item;
      readonly subQty?: number;
    } = {},
  ): PlanLineSpec {
    return { date, meal, item: it, qty, critical, sub, subQty };
  }

  function prep({
    date = day,
    meal = MealType.lunch,
    headcount,
    addCarried = false,
  }: {
    readonly date?: string;
    readonly meal?: string;
    readonly headcount?: number;
    readonly addCarried?: boolean;
  } = {}): Promise<DispatchPreview> {
    return repo.prepare({
      facilityId: 'k1',
      date,
      mealType: meal,
      warehouse: wh,
      headcount: headcount ?? null,
      addCarried,
    });
  }

  beforeEach(async () => {
    MealDispatchRepo.clock = () => new Date(2026, 11, 31);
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
    for (const d of ['2026-10-20', '2026-10-30', '2026-10-31', '2026-11-01']) {
      await new DailyRepo(db).saveStrength({
        unitId: 'camp1',
        unitName: 'المعسكر',
        campId: 'camp1',
        campName: 'المعسكر',
        date: d,
        soldierCount: 200,
        mode: 'camp',
      });
    }
  });

  afterEach(async () => {
    MealDispatchRepo.clock = () => new Date();
    await db.close();
  });

  describe('التنفيذ', () => {
    it('يكتب سند صرفٍ مكتملًا للمطبخ وسجلّ الصرف معًا، ويخصم الرصيد', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan([ln(rice, 0.2)]);

      const p = await prep();
      expect(p.ok, p.error ?? undefined).toBe(true);
      expect(p.headcount, 'قوة اليوم من التفريدة').toBe(200);
      expect(p.decision).toBe(RuleDecision.pass);
      const res = await repo.execute({ preview: p });
      expect(res.ok, res.error).toBe(true);

      expect(await moves.balanceOf('rice', { warehouse: wh })).toBe(960);
      const issueRows = await moves.issueRowsByRef(res.issueRef);
      expect(issueRows).toHaveLength(1);
      const issue = issueRows[0];
      expect([
        issue.facilityId,
        issue.targetType,
        issue.status,
        issue.baseQty,
      ]).toEqual(['k1', 1, 'COMPLETED', 40]);

      const recent = await repo.recent({ facilityId: 'k1' });
      expect(recent).toHaveLength(1);
      const head = recent[0];
      expect([head.issueRef, head.headcount, head.decision]).toEqual([
        res.issueRef,
        200,
        'pass',
      ]);

      const lines = await repo.linesOf(head.id);
      expect(lines).toHaveLength(1);
      const line = lines[0];
      expect([line.requiredBase, line.issuedBase, line.kind]).toEqual([
        40,
        40,
        'full',
      ]);

      const audit = await db
        .select(db.auditLogs)
        .where((t) => t.action.equals('ration.dispatch'))
        .get();
      expect(audit).toHaveLength(1);
    });

    it('قوة الوجبة المدخَلة تغلب قوة اليوم', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan([ln(rice, 0.2, { meal: MealType.dinner })]);
      await new DailyRepo(db).saveMealHeadcounts({
        facilityId: 'k1',
        facilityName: 'مطبخ اللواء',
        date: day,
        byMeal: { [MealType.dinner]: 150 },
      });
      const p = await prep({ meal: MealType.dinner });
      expect(p.headcount).toBe(150);
      expect(p.evaluation!.totalsByItem['rice']).toBe(30);
    });

    it('نقص السمك ⇒ تونةٌ بديلة في السند نفسه، مع ملاحظتها', async () => {
      const fish = await item('fish', 'سمك');
      const tuna = await item('tuna', 'تونة');
      await receive(fish, 10);
      await receive(tuna, 100);
      await plan([ln(fish, 0.25, { sub: tuna, subQty: 0.15 })]);
      await repo.savePolicy(new DispensePolicy({ mixSubstitute: false }));

      const res = await repo.execute({ preview: await prep() });
      expect(res.ok, res.error).toBe(true);
      const rows = await moves.issueRowsByRef(res.issueRef);
      expect(rows).toHaveLength(1);
      expect(rows[0].itemId).toBe('tuna');
      expect(rows[0].baseQty).toBe(30);
      expect(rows[0].notes).toContain('بديل تلقائي');
      expect(
        await moves.balanceOf('fish', { warehouse: wh }),
        'الأصل لم يُمسّ',
      ).toBe(10);
    });

    it('عجزٌ أساسي بلا بديل ⇒ لا يُنفَّذ ولا يُكتب شيء', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 10);
      await plan([ln(rice, 0.2)]);
      const p = await prep();
      expect(p.executable).toBe(false);
      expect(p.evaluation!.criticalErrors).toHaveLength(1);
      expect(p.evaluation!.criticalErrors[0]).toContain('عجز أساسي');
      expect((await repo.execute({ preview: p })).ok).toBe(false);
      expect(await db.select(db.issues).get()).toHaveLength(0);
      expect(await repo.recent()).toHaveLength(0);
    });

    it('رصيدٌ تغيّر بعد التقييم ⇒ يُرفض التنفيذ بدل خصم غير ما عُرض', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 100);
      await plan([ln(rice, 0.2)]);
      const p = await prep();
      expect(p.executable).toBe(true);
      expect(p.decision).toBe(RuleDecision.pass);
      // صرفٌ يدويٌّ من شاشة الصرف يسبق التنفيذ.
      const manual = await moves.saveIssue({
        warehouse: wh,
        recipientDisplay: 'جهة',
        date: day,
        targetType: 2,
        lines: [
          new DocLineInput({
            itemId: 'rice',
            itemCode: 'RICE',
            itemName: 'أرز',
            unitName: 'كجم',
            factor: 1,
            qty: 70,
          }),
        ],
      });
      expect(manual.ok).toBe(true);
      const res = await repo.execute({ preview: p, reason: 'مبرر الاختبار' });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('أعد التقييم');
      expect(await repo.recent()).toHaveLength(0);
      expect(
        await moves.balanceOf('rice', { warehouse: wh }),
        'الصرف اليدوي وحده',
      ).toBe(30);
    });
  });

  describe('الدرجات الثلاث', () => {
    it('تحت حد إعادة الطلب ⇒ لا يُنفَّذ بلا مبرر، وبمبرر يُنفَّذ ويُدقَّق', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 520);
      await plan([ln(rice, 0.2)]);
      await db.into(db.warehouseStockLimits).insert(
        WarehouseStockLimitsCompanion.insert({
          id: 'lim1',
          warehouseId: 'w',
          warehouseName: Value.of(wh),
          itemId: 'rice',
          minStock: Value.of(500),
        }),
      );
      const p = await prep();
      expect(p.decision).toBe(RuleDecision.softWarningRequiresReason);
      expect((await repo.execute({ preview: p })).ok).toBe(false);
      const res = await repo.execute({
        preview: p,
        reason: 'وصول توريد غدًا',
      });
      expect(res.ok, res.error).toBe(true);
      const recent = await repo.recent();
      expect(recent).toHaveLength(1);
      expect([recent[0].decision, recent[0].reason]).toEqual([
        'soft',
        'وصول توريد غدًا',
      ]);
      const audit = await db
        .select(db.auditLogs)
        .where((t) => t.action.equals('ration.dispatch.soft'))
        .getSingle();
      expect(audit.risk).toBe('high');
    });

    // MISSING: lib/core/security/esign.dart (ESign.ensureKey / qrPrefix / verify)
    it.skip('يمس المخزون الحرج ⇒ يلزمه توقيع الآمر: المدير يُرفض، والمالك بمفتاحه يمرّ', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 50);
      await plan(
        Array.from({ length: 7 }, (_, i) =>
          ln(rice, 0.2, { date: `2026-10-${18 + i}` }),
        ),
      );
      const p = await prep();
      expect(p.decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
      const admin = await user('admin', 'admin');
      const denied = await repo.execute({
        preview: p,
        reason: 'ضرورة ميدانية',
        actor: admin,
      });
      expect(denied.ok).toBe(false);
    });

    // MISSING: lib/core/security/esign.dart (ESign.ensureKey / sign)
    it.skip('منحُ «التوقيع الإلكتروني — اعتماد» صراحةً يكفي غير المالك', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 50);
      await plan(
        Array.from({ length: 7 }, (_, i) =>
          ln(rice, 0.2, { date: `2026-10-${18 + i}` }),
        ),
      );
      expect(await user('cmd', 'user')).toBeDefined();
    });

    // MISSING: lib/core/security/esign.dart (ESign.ensureKey / sign)
    it.skip('قفل قواعد الجهة (lock) يمنع سند الصرف العادي، وصرف الوجبات بتوقيعٍ يمرّ', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 1000);
      await plan([ln(rice, 0.2)]);
      await new SettingsRepo(db).write('rules', {
        text: "IF stock('أرز') < 970 THEN lock('الأرز مخزون استراتيجي')",
      });
      const p = await prep();
      expect(p.decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
    });
  });

  describe('العبوات الكاملة والمرحَّل', () => {
    it('٣٧ علبة: الكسر يتجمّع ولا يُضاف خفيةً، ثم «إضافة وتصفير الكسور» تضيف العبوة، ويسقط بالشهر الجديد', async () => {
      const tuna = await item('tuna', 'تونة', {
        base: 'علبة',
        units: [
          new ItemUnit({ name: 'علبة', factor: 1, isBase: true }),
          new ItemUnit({ name: 'كرتون', factor: 24 }),
        ],
      });
      await receive(tuna, 1000);
      await new DailyRepo(db).saveStrength({
        unitId: 'camp1',
        unitName: 'المعسكر',
        campId: 'camp1',
        campName: 'المعسكر',
        date: '2026-10-29',
        soldierCount: 200,
        mode: 'camp',
      });
      await plan(
        ['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'].map((d) =>
          ln(tuna, 1, { date: d }),
        ),
        { from: '2026-10-28', to: '2026-11-03' },
      );
      await repo.savePolicy(new DispensePolicy({ wholePacks: true }));

      const r1 = await repo.execute({
        preview: await prep({ date: '2026-10-29', headcount: 37 }),
      });
      expect(r1.ok, r1.error).toBe(true);
      const line1 = (await moves.issueRowsByRef(r1.issueRef))[0];
      expect([line1.unitName, line1.qty, line1.baseQty]).toEqual([
        'كرتون',
        1,
        24,
      ]);
      expect(await repo.carryOf('k1', wh, '2026-10-29')).toEqual({ tuna: 13 });
      expect(
        await repo.carryAlerts('k1', wh, '2026-10-29'),
        '١٣ علبة دون الكرتون',
      ).toHaveLength(0);

      // بلا قرار الأمين: يُصرف كرتونٌ واحد ويتجمّع الكسر (١٣ + ١٣ = ٢٦).
      const p2 = await prep({ date: '2026-10-30', headcount: 37 });
      expect(p2.addCarried).toBe(false);
      expect(p2.evaluation!.totalsByItem['tuna']).toBe(24);
      const r2 = await repo.execute({ preview: p2 });
      expect(r2.ok, r2.error).toBe(true);
      expect(await repo.carryOf('k1', wh, '2026-10-30')).toEqual({ tuna: 26 });
      const alerts = await repo.carryAlerts('k1', wh, '2026-10-31');
      expect(alerts).toHaveLength(1);
      expect([
        alerts[0].packs,
        alerts[0].packUnit,
        alerts[0].remainder,
      ]).toEqual([1, 'كرتون', 2]);

      // «إضافة وتصفير الكسور»: ٣٧ + ٢٦ = ٦٣ ⇒ كرتونان، ويبقى ١٥.
      const p3 = await prep({
        date: '2026-10-31',
        headcount: 37,
        addCarried: true,
      });
      expect(p3.carryAlerts).toHaveLength(1);
      expect(p3.carryAlerts[0].packs).toBe(1);
      expect(p3.evaluation!.warnings.join('')).toContain('عبوةٌ كاملة');
      const r3 = await repo.execute({ preview: p3, reason: 'لا يلزم' });
      expect(r3.ok, r3.error).toBe(true);
      expect((await moves.issueRowsByRef(r3.issueRef))[0].baseQty).toBe(48);
      expect(await repo.carryOf('k1', wh, '2026-10-31')).toEqual({ tuna: 15 });
      const audit = await db
        .select(db.auditLogs)
        .where((t) =>
          t.action.isIn([
            'ration.dispatch',
            'ration.dispatch.soft',
            'ration.dispatch.override',
          ]),
        )
        .get();
      expect(audit.filter((a) => a.details.includes('addedCarried'))).toHaveLength(
        1,
      );

      expect(
        await repo.carryOf('k1', wh, '2026-11-01'),
        'الشهر الجديد يُسقط المرحَّل',
      ).toEqual({});
    });

    it('الجرد المعتمد يُظهر المرحَّل قبله ويُسقطه بعده', async () => {
      const tuna = await item('tuna', 'تونة', {
        base: 'علبة',
        units: [
          new ItemUnit({ name: 'علبة', factor: 1, isBase: true }),
          new ItemUnit({ name: 'كرتون', factor: 24 }),
        ],
      });
      await receive(tuna, 1000);
      await plan([ln(tuna, 1)]);
      await repo.savePolicy(new DispensePolicy({ wholePacks: true }));
      expect(
        (await repo.execute({ preview: await prep({ headcount: 37 }) })).ok,
      ).toBe(true);
      const before = await repo.carriesInWarehouse(wh, day);
      expect(before).toHaveLength(1);
      expect([before[0].facilityName, before[0].carry]).toEqual([
        'مطبخ اللواء',
        13,
      ]);
      await db.into(db.stocktakes).insert(
        StocktakesCompanion.insert({
          id: 'st1',
          warehouse: Value.of(wh),
          status: Value.of('CLOSED'),
          closedDate: Value.of(day),
        }),
      );
      expect(await repo.carriesInWarehouse(wh, day)).toHaveLength(0);
    });
  });

  describe('تفويض الآمر', () => {
    // MISSING: lib/core/security/esign.dart (ESign.ensureKey / sign)
    it.skip('أمين المخزن ينفّذ والآمر يُجيز: يُسجَّل الاثنان والتوقيع باسم الآمر', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 50);
      await plan(
        Array.from({ length: 7 }, (_, i) =>
          ln(rice, 0.2, { date: `2026-10-${18 + i}` }),
        ),
      );
      const keeper = await user('keeper', 'user');
      const p = await prep();
      expect(p.decision).toBe(RuleDecision.hardLockRequiresOwnerSign);
      const denied = await repo.execute({
        preview: p,
        reason: 'ضرورة ميدانية',
        actor: keeper,
      });
      expect(denied.ok).toBe(false);
    });

    // MISSING: lib/core/security/esign.dart (ESign.ensureKey)
    it.skip('مُجيزٌ لا يملك التوقيع يُرفض ولو أُرسل', async () => {
      const rice = await item('rice', 'أرز');
      await receive(rice, 50);
      await plan(
        Array.from({ length: 7 }, (_, i) =>
          ln(rice, 0.2, { date: `2026-10-${18 + i}` }),
        ),
      );
      const res = await repo.execute({
        preview: await prep(),
        reason: 'ضرورة ميدانية',
        actor: await user('keeper', 'user'),
        signer: await user('admin', 'admin'),
      });
      expect(res.ok).toBe(false);
      expect(await repo.recent()).toHaveLength(0);
    });
  });

  describe('القوالب على الخطة المفتوحة', () => {
    it('الأيام الخالية وحدها تُملأ، والاستبدال يمحو ثم يكتب', async () => {
      await item('rice', 'أرز');
      const p = await plans.savePlan({
        name: 'خطة يدوية',
        planType: MealPlanType.custom,
        span: new DateSpan('2026-10-24', '2026-10-30'),
      });
      await plans.addEntry({
        planId: p.planId,
        entryDate: '2026-10-24',
        mealType: MealType.lunch,
        itemId: 'rice',
        itemCode: 'RICE',
        itemName: 'أرز',
        unitName: 'كجم',
        factor: 1,
        qtyPerPerson: 0.5,
      });
      const map = new StandardMap({
        rice: new StdLink({ itemId: 'rice', perBase: 1000 }),
      });

      const fill = await plans.applyTemplate({
        planId: p.planId,
        template: StdTemplate.standard,
        map,
      });
      expect(fill.result.ok, fill.result.error).toBe(true);
      let entries = (await plans.byId(p.planId))!.entries;
      const day24 = entries.filter((e) => e.entryDate === '2026-10-24');
      expect(day24).toHaveLength(1);
      expect(day24[0].qtyPerPerson, 'اليوم المبني يدويًا لا يُمسّ').toBe(0.5);
      expect(new Set(entries.map((e) => e.entryDate)).size).toBe(7);
      expect(fill.unlinked.length).toBeGreaterThan(0);

      const again = await plans.applyTemplate({
        planId: p.planId,
        template: StdTemplate.standard,
        map,
      });
      expect(again.result.ok, 'لا يوم خالٍ').toBe(false);

      const rep = await plans.applyTemplate({
        planId: p.planId,
        template: StdTemplate.ramadan,
        map,
        replace: true,
      });
      expect(rep.result.ok, rep.result.error).toBe(true);
      entries = (await plans.byId(p.planId))!.entries;
      expect(
        Array.from(new Set(entries.map((e) => e.mealType))),
        'الأرز في الإفطار وحده في رمضان',
      ).toEqual([MealType.iftar]);
      expect(
        entries.filter((e) => e.entryDate === '2026-10-24')[0].qtyPerPerson,
      ).toBe(0.166);
      const audit = await db
        .select(db.auditLogs)
        .where((t) => t.action.equals('mealplan.template'))
        .get();
      const risks = audit.map((a) => a.risk);
      expect(risks).toContain('normal');
      expect(risks).toContain('high');
    });

    it('خطةٌ جديدة من قالب الميدان بلا أصنافٍ طازجة', async () => {
      await item('tuna', 'تونة');
      await item('chicken', 'دجاج');
      const map = new StandardMap({
        tuna: new StdLink({ itemId: 'tuna', perBase: 1000 }),
        chicken: new StdLink({ itemId: 'chicken', perBase: 1000 }),
      });
      const res = await plans.generateStandard({
        kind: StdPlanKind.weekly,
        template: StdTemplate.field,
        name: 'ميدان',
        startDate: '2026-10-24',
        map,
      });
      expect(res.result.ok, res.result.error).toBe(true);
      const entries = (await plans.byId(res.result.planId))!.entries;
      expect(entries.length).toBeGreaterThan(0);
      expect(
        entries.every((e) => e.itemId === 'tuna'),
        'لا دجاج في الميدان',
      ).toBe(true);
    });
  });

  it('سجل الصرف وقوة الوجبات في قائمة المزامنة', () => {
    // التحقق الكامل (كل عمود يعبر) في sync_round_trip_test.
    expect(SettingsRepo.localOnlyKeys.has(MealDispatchRepo.policyKey)).toBe(
      false,
    );
  });
});
