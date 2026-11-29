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
import { AppDatabaseProvider } from '../../../core/theme/imd_theme';
import {
  AppDatabase,
  WarehousesCompanion,
} from '../../../data/db/app_database';
import { NativeDatabase, Value } from '../../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../../data/repos/catalog_repo';
import { RationLineInput, RationRepo } from '../../../data/repos/ration_repo';
import { RationOrderScreen } from '../ration_order_screen';

/// عمودا الوحدة والملاحظة في طلبية الإعاشة.
///
/// كانا معطَّلين أصلًا: الوحدة تُشتقّ دومًا من وحدة الأساس (factor: 1
/// ثابتًا)، والملاحظة حقلٌ في طبقة البيانات بلا واجهةٍ تملؤه.
describe('ration_order_unit_notes_test', () => {
  let db: AppDatabase;
  let auth: AuthService;
  let originalWidth: number;

  beforeEach(async () => {
    originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1500,
    });
    window.dispatchEvent(new Event('resize'));
    SharedPreferences.setMockInitialValues({});
    db = AppDatabase.forTesting(NativeDatabase.memory());
    auth = new AuthService(db);
    await auth.createAdmin({ username: 'admin', password: 'Test@12345' });
    await auth.login('admin', 'Test@12345');
    await db.into(db.warehouses).insert(
      WarehousesCompanion.insert({
        id: 'wh1',
        name: 'الرئيسي',
        isMain: Value.of(true),
      }),
    );
    await db
      .into(db.warehouses)
      .insert(WarehousesCompanion.insert({ id: 'wh2', name: 'الفرع' }));
    await new CatalogRepo(db).saveItem({
      code: 'X1',
      name: 'دقيق',
      baseUnit: 'كجم',
      units: [
        new ItemUnit({ name: 'كجم', factor: 1, isBase: true }),
        new ItemUnit({ name: 'كيس', factor: 40 }),
      ],
    });
  });

  afterEach(async () => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: originalWidth,
    });
    window.dispatchEvent(new Event('resize'));
    await db.close();
  });

  function host(child: ReactNode) {
    return (
      <div dir="rtl">
        <AppDatabaseProvider db={db}>
          <AuthServiceProvider value={auth}>{child}</AuthServiceProvider>
        </AppDatabaseProvider>
      </div>
    );
  }

  async function show() {
    const view = render(host(<RationOrderScreen />));
    await waitFor(() => {
      expect(screen.queryByText('إضافة صنف')).not.toBeNull();
    });
    return view;
  }

  /// يضيف سطرًا ويختار فيه الصنف — لا حاجة لاختيار مستودعٍ ولا مورِّد:
  /// جدول الأسطر يُبنى بلا شرطٍ عليهما.
  async function addLineWithItem(container: HTMLElement) {
    fireEvent.click(screen.getAllByText('إضافة صنف')[0]);

    const itemInput = container.querySelectorAll<HTMLInputElement>(
      '[data-imd-item-picker="true"] input',
    )[0];
    expect(itemInput).toBeTruthy();
    fireEvent.focus(itemInput);
    fireEvent.change(itemInput, { target: { value: 'دقيق' } });

    const option = await waitFor(() => {
      const opts = screen.getAllByRole('option');
      const match = opts.find((o) => (o.textContent ?? '').includes('دقيق'));
      expect(match).toBeTruthy();
      return match!;
    });
    fireEvent.mouseDown(option);
  }

  it('اختيار صنفٍ يملأ وحدة الأساس تلقائيًّا في حقل الوحدة', async () => {
    const { container } = await show();
    await addLineWithItem(container);

    // حقل الوحدة (الثاني) يعرض «كجم» فور اختيار الصنف — وحدة الأساس.
    const unitInput = container.querySelectorAll<HTMLInputElement>(
      '[data-imd-typeahead="true"] input',
    )[0];
    await waitFor(() => {
      expect(unitInput.value).toBe('كجم');
    });
  });

  it('التبديل إلى وحدةٍ بمعاملٍ مختلف يحوّل الكمية المكتوبة', async () => {
    const { container } = await show();
    await addLineWithItem(container);

    const qtyInput = container.querySelectorAll<HTMLInputElement>(
      'input[placeholder="الكمية"]',
    )[0];
    fireEvent.change(qtyInput, { target: { value: '80' } });

    // التبديل إلى «كيس» (معاملها ٤٠ مقابل ١ لكجم): ٨٠ كجم ⇒ ٢ كيس.
    const unitInput = container.querySelectorAll<HTMLInputElement>(
      '[data-imd-typeahead="true"] input',
    )[0];
    fireEvent.focus(unitInput);
    const bagOption = await waitFor(() => {
      const opts = screen.getAllByRole('option');
      const match = opts.find((o) => (o.textContent ?? '').trim() === 'كيس');
      expect(match).toBeTruthy();
      return match!;
    });
    fireEvent.mouseDown(bagOption);

    await waitFor(() => {
      expect(qtyInput.value).toBe('2');
    });
  });

  it('حقل الملاحظة موجودٌ لكل سطر ويقبل الكتابة', async () => {
    const { container } = await show();
    await addLineWithItem(container);

    const notesInput = container.querySelectorAll<HTMLInputElement>(
      'input[placeholder="ملاحظة على هذا الصنف…"]',
    )[0];
    expect(notesInput).toBeTruthy();
    fireEvent.focus(notesInput);
    fireEvent.change(notesInput, {
      target: { value: 'يُفضَّل التسليم صباحًا' },
    });

    expect(notesInput.value).toBe('يُفضَّل التسليم صباحًا');
  });

  it('الوحدة والمعامل والملاحظة تُحفظ وتُقرأ كما أُدخلت (طبقة البيانات)', async () => {
    const repo = new RationRepo(db);
    const items = await new CatalogRepo(db).items();
    expect(items).toHaveLength(1);
    const item = items[0];
    await repo.save({
      requestingWarehouse: 'الفرع',
      supplyingWarehouse: 'الرئيسي',
      date: '2026-01-01',
      lines: [
        new RationLineInput({
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name,
          unitName: 'كيس',
          factor: 40,
          requestedQty: 2,
          notes: 'يُفضَّل التسليم صباحًا',
        }),
      ],
    });
    const orders = await repo.orders();
    expect(orders).toHaveLength(1);
    const saved = orders[0];
    const full = await repo.byId(saved.id);
    expect(full!.lines).toHaveLength(1);
    const line = full!.lines[0];

    expect(line.unitName).toBe('كيس');
    expect(line.factor).toBe(40);
    expect(line.requestedQty).toBe(2);
    expect(line.notes).toBe('يُفضَّل التسليم صباحًا');
  });
});
