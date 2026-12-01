// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthService,
  AuthServiceProvider,
} from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import {
  AppDatabaseProvider,
  ImdTheme,
  ImdThemeProvider,
  ThemeMode,
} from '../../../core/theme/imd_theme';
import {
  ImdScreenActions,
  ImdScreenActionsProvider,
} from '../../../core/ui/imd_screen_actions';
import {
  AppDatabase,
  BeneficiaryUnitsCompanion,
  FacilitiesCompanion,
  MealDispatchLinesCompanion,
  MealDispatchesCompanion,
  WarehouseStockLimitsCompanion,
} from '../../../data/db/app_database';
import { NativeDatabase, Value } from '../../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../../data/repos/catalog_repo';
import { DailyRepo } from '../../../data/repos/daily_repo';
import { MealDispatchRepo } from '../../../data/repos/meal_dispatch_repo';
import { MealPlanRepo } from '../../../data/repos/meal_plan_repo';
import { DocLineInput, MovementsRepo } from '../../../data/repos/movements_repo';
import { DateSpan, MealPlanRules, MealPlanType, MealType } from '../../../domain/meal_plan';
import { DispensePolicy } from '../../../domain/ration_dispenser';
import { KitchenLogScreen } from '../kitchen_log_screen';
import { MealDispatchPanel } from '../meal_dispatch_panel';
import { MealPlanScreen } from '../meal_plan_screen';

/// مسار صرف الوجبات في الواجهة: مراجعة البديل ← التأكيد ← السند؛ ومبرّر التنبيه
/// الذي لا يُترك فارغًا؛ ونافذة الآمر للقفل؛ وشريط الكسور المتجمّعة؛ والقوالب
/// الجاهزة؛ ومؤشر الانحراف.
describe('meal_dispatch_flow_test', () => {
  let db: AppDatabase;
  let auth: AuthService;
  let imdTheme: ImdTheme | null = null;
  const wh = 'المخزن الرئيسي';
  const today = MealPlanRules.ymd(new Date());

  beforeEach(async () => {
    SharedPreferences.setMockInitialValues({});
    db = AppDatabase.forTesting(NativeDatabase.memory());
    auth = new AuthService(db);
    await auth.createAdmin({ username: 'admin', password: 'Test@12345' });
    await auth.login('admin', 'Test@12345');
  });

  afterEach(async () => {
    cleanup();
    // تنظيف أي نوافذ منبثقة أو إشعارات عالقة في document.body.
    document.body.innerHTML = '';
    if (imdTheme !== null) {
      imdTheme.dispose();
      imdTheme = null;
    }
    await db.close();
  });

  /// مطبخٌ بقوة ٢٠٠ وخطة غداء اليوم: أرز ٠٫٢ وسمك ٠٫٢٥ (بديله تونة ٠٫١٥).
  async function seed({
    rice = 1000,
    fish = 5,
  }: {
    readonly rice?: number;
    readonly fish?: number;
  } = {}): Promise<void> {
    const catalog = new CatalogRepo(db);
    await catalog.quickAddWarehouse(wh);
    await db.into(db.facilities).insert(
      FacilitiesCompanion.insert({
        id: 'k1',
        name: 'مطبخ اللواء',
        warehouse: Value.of(wh),
      }),
    );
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
      date: today,
      soldierCount: 200,
      mode: 'camp',
    });
    await catalog.saveItem({
      id: 'rice',
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
    });
    await catalog.saveItem({
      id: 'fish',
      code: 'F1',
      name: 'سمك',
      baseUnit: 'كجم',
    });
    await catalog.saveItem({
      id: 'tuna',
      code: 'T1',
      name: 'تونة',
      baseUnit: 'كجم',
      units: [
        new ItemUnit({ name: 'كجم', factor: 1, isBase: true }),
        new ItemUnit({ name: 'كرتون', factor: 24 }),
      ],
    });
    for (const [id, q] of [
      ['rice', rice],
      ['fish', fish],
      ['tuna', 100.0],
    ] as const) {
      await new MovementsRepo(db).saveReceipt({
        warehouse: wh,
        supplier: 'المورد',
        date: today,
        lines: [
          new DocLineInput({
            itemId: id,
            itemCode: id,
            itemName: id,
            unitName: 'كجم',
            factor: 1,
            qty: q,
          }),
        ],
      });
    }
    const plans = new MealPlanRepo(db);
    const p = await plans.savePlan({
      name: 'خطة اليوم',
      planType: MealPlanType.custom,
      span: new DateSpan(today, today),
      facilityId: 'k1',
      warehouse: wh,
    });
    await plans.addEntry({
      planId: p.planId,
      entryDate: today,
      mealType: MealType.lunch,
      itemId: 'rice',
      itemCode: 'R1',
      itemName: 'أرز',
      unitName: 'كجم',
      factor: 1,
      qtyPerPerson: 0.2,
    });
    await plans.addEntry({
      planId: p.planId,
      entryDate: today,
      mealType: MealType.lunch,
      itemId: 'fish',
      itemCode: 'F1',
      itemName: 'سمك',
      unitName: 'كجم',
      factor: 1,
      qtyPerPerson: 0.25,
      substituteItemId: 'tuna',
      substituteItemName: 'تونة',
      substituteUnitName: 'كجم',
      substituteQtyPerPerson: 0.15,
    });
    await plans.activate(p.planId);
    // البديل كاملًا: السمك الناقص لا يُمسّ (صرف آخر خمسة كيلو منه يمسّ حدّ الخطر فيُقفل).
    await new MealDispatchRepo(db).savePolicy(
      new DispensePolicy({ mixSubstitute: false }),
    );
  }

  function renderHost(child: ReactNode) {
    imdTheme = new ImdTheme(ThemeMode.light);
    const actions = new ImdScreenActions();
    return render(
      <AppDatabaseProvider db={db}>
        <AuthServiceProvider value={auth}>
          <ImdScreenActionsProvider value={actions}>
            <ImdThemeProvider theme={imdTheme}>
              <div dir="rtl">{child}</div>
            </ImdThemeProvider>
          </ImdScreenActionsProvider>
        </AuthServiceProvider>
      </AppDatabaseProvider>,
    );
  }

  async function clickLastText(text: string): Promise<void> {
    const els = await screen.findAllByText(text);
    fireEvent.click(els[els.length - 1]);
  }

  async function evaluatePanel(): Promise<void> {
    renderHost(<MealDispatchPanel />);
    const btn = await screen.findByText('تقييم الصرف');
    fireEvent.click(btn);
    await screen.findByText('فحص الصرف');
  }

  it('البديل يُعرض للقبول، ثم التأكيد، ثم يُكتب السند', async () => {
    await seed();
    await evaluatePanel();
    await clickLastText('تنفيذ الصرف وخصم الرصيد');
    await screen.findByText(/اقترح النظام صرف الصنف البديل «تونة»/);
    await clickLastText('قبول البدائل والمتابعة');
    await screen.findByText(/تنفيذ صرف الوجبة؟/);
    await clickLastText('تأكيد');
    await waitFor(
      async () => {
        const dispatched = await new MealDispatchRepo(db).recent();
        expect(dispatched).toHaveLength(1);
      },
      { timeout: 3000 },
    );
    await screen.findByText(/صُرفت الوجبة بالسند/);
  });

  it('رجوعٌ من مراجعة البديل لا يكتب شيئًا', async () => {
    await seed();
    await evaluatePanel();
    await clickLastText('تنفيذ الصرف وخصم الرصيد');
    await screen.findByText('رجوع');
    await clickLastText('رجوع');
    expect(await new MealDispatchRepo(db).recent()).toHaveLength(0);
  });

  it('التنبيه: «متابعة» بلا مبرّر تُرفض، وبمبرّرٍ يُنفَّذ ويُحفظ', async () => {
    await seed();
    await db.into(db.warehouseStockLimits).insert(
      WarehouseStockLimitsCompanion.insert({
        id: 'lim',
        warehouseId: 'w',
        warehouseName: Value.of(wh),
        itemId: 'rice',
        minStock: Value.of(990),
      }),
    );
    await evaluatePanel();
    await clickLastText('تنفيذ الصرف وخصم الرصيد');
    await clickLastText('قبول البدائل والمتابعة');
    await screen.findByText('تنبيه — يلزمه مبرّر التجاوز');
    await clickLastText('متابعة');
    await screen.findByText(/اكتب المبرّر/);

    const reasonInput = screen.getByPlaceholderText('لماذا يُصرف رغم التنبيه؟');
    fireEvent.change(reasonInput, { target: { value: 'توريدٌ يصل غدًا' } });
    await clickLastText('متابعة');

    await waitFor(
      async () => {
        const recent = await new MealDispatchRepo(db).recent();
        expect(recent).toHaveLength(1);
        expect([recent[0].decision, recent[0].reason]).toEqual([
          'soft',
          'توريدٌ يصل غدًا',
        ]);
      },
      { timeout: 3000 },
    );
  });

  // MISSING: lib/domain/esign_policy.dart (ESignPolicy.canSign — يملأ حساب المالك تلقائيًا في نافذة التفويض)
  it.skip('القفل يطلب الآمر باسمه وكلمة مروره، والخطأ يُعرض ولا يُكتب شيء', async () => {
    await seed({ rice: 150 });
    await evaluatePanel();
    await clickLastText('توقيع وتنفيذ الصرف');
    await clickLastText('قبول البدائل والمتابعة');
    await screen.findByText(/كلمة مرور الآمر/);

    // حقول النافذة داخل الحوار: المبرّر (textarea)، اسم المستخدم، كلمة المرور.
    const dialog = screen.getByRole('dialog');
    const reasonField = dialog.querySelector('textarea')!;
    const inputs = dialog.querySelectorAll('input');
    const passField = inputs[inputs.length - 1];

    fireEvent.change(reasonField, { target: { value: 'ضرورة ميدانية' } });
    fireEvent.change(passField, { target: { value: 'wrong-pass' } });
    await clickLastText('تحقّق وتوقيع');

    await screen.findByText(
      /اسم المستخدم أو كلمة المرور غير صحيحة/,
      {},
      { timeout: 10000 },
    );
    await clickLastText('إلغاء');
    expect(await new MealDispatchRepo(db).recent()).toHaveLength(0);
  }, 15000);

  it('الكسور المتجمّعة تُعرض عند الفتح ولا تُضاف إلا بالزر', async () => {
    await seed();
    await new MealDispatchRepo(db).savePolicy(
      new DispensePolicy({ wholePacks: true, mixSubstitute: false }),
    );
    await db.into(db.mealDispatches).insert(
      MealDispatchesCompanion.insert({
        id: 'd0',
        facilityId: Value.of('k1'),
        facilityName: Value.of('مطبخ اللواء'),
        warehouse: Value.of(wh),
        date: Value.of(today),
      }),
    );
    await db.into(db.mealDispatchLines).insert(
      MealDispatchLinesCompanion.insert({
        id: 'l0',
        dispatchId: 'd0',
        itemId: Value.of('tuna'),
        itemName: Value.of('تونة'),
        carryOut: Value.of(30),
      }),
    );

    renderHost(<MealDispatchPanel />);
    await screen.findByText(/تجمّع للمطبخ «مطبخ اللواء» عدد ١ كرتون/);
    await clickLastText('إضافة وتصفير الكسور');
    await screen.findByText('✔ أُضيفت العبوات المتجمّعة إلى هذا الصرف');
  });

  it('«قالبٌ جاهز» يعرض القوالب الأربعة', async () => {
    renderHost(<MealPlanScreen />);
    const btn = await screen.findByText('قالبٌ جاهز');
    fireEvent.click(btn);
    for (const label of [
      'القالب القياسي',
      'قالب رمضان',
      'القالب الصيفي',
      'قالب الطوارئ والميدان',
    ]) {
      const matches = await screen.findAllByText(new RegExp(label));
      expect(matches.length, label).toBeGreaterThan(0);
    }
    fireEvent.click(screen.getByText(/○\s+قالب رمضان/));
    await screen.findByText(/◉\s+قالب رمضان/);
  });

  it('سجل الطهي: تبويب مؤشر الانحراف يُبنى', async () => {
    renderHost(<KitchenLogScreen />);
    const tabBtn = await screen.findByText('مؤشر الانحراف');
    fireEvent.click(tabBtn);
    await screen.findByText('مؤشر الانحراف التمويني');
    await screen.findByText('بلا معيار');
  });
});
