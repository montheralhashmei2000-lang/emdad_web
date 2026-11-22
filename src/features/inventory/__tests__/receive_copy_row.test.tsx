// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthService,
  AuthServiceProvider,
} from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import { AppDatabaseProvider } from '../../../core/theme/imd_theme';
import { AppDatabase } from '../../../data/db/app_database';
import { NativeDatabase } from '../../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../../data/repos/catalog_repo';
import { ImdNav, ImdNavProvider } from '../../home/home_shell';
import { ReceiveScreen } from '../receive_screen';

/// «دفعة أخرى من هذا الصنف» في سند الوارد.
///
/// الخطر الحقيقي هنا ليس الزرّ بل الدمج التلقائي: الشاشة تدمج السطور
/// المتطابقة في (صنف|أسطوانة|صلاحية) وتجمع كمياتها. فنسخةٌ تحمل كمية أصلها
/// كانت ستُبتلع فورًا وتُضاعف الكمية بدل أن تفتح سطرًا — وهذا ما يحرسه
/// الاختبار الأخير.
describe('receive_copy_row_test', () => {
  let db: AppDatabase;
  let originalWidth: number;

  beforeEach(() => {
    originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1500,
    });
    window.dispatchEvent(new Event('resize'));
    SharedPreferences.setMockInitialValues({});
    db = AppDatabase.forTesting(NativeDatabase.memory());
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

  async function mountScreen() {
    const auth = new AuthService(db);
    await auth.createAdmin({
      username: 'admin',
      password: 'Test@12345',
      name: 'admin',
    });
    const catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await catalog.saveItem({
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });

    const rendered = render(
      <div dir="rtl">
        <AppDatabaseProvider db={db}>
          <AuthServiceProvider value={auth}>
            <ImdNavProvider nav={new ImdNav(() => {}, () => 'receive')}>
              <ReceiveScreen />
            </ImdNavProvider>
          </AuthServiceProvider>
        </AppDatabaseProvider>
      </div>,
    );

    await waitFor(() => {
      expect(
        rendered.container.querySelectorAll('[data-imd-item-picker="true"]')
          .length,
      ).toBeGreaterThan(0);
    });
    return rendered;
  }

  function copyButtons() {
    return screen.queryAllByLabelText('دفعة أخرى من هذا الصنف');
  }

  function itemPickers(container: HTMLElement) {
    return container.querySelectorAll('[data-imd-item-picker="true"]');
  }

  function firstRowInputs(container: HTMLElement) {
    const picker = container.querySelector(
      '[data-imd-item-picker="true"] input',
    ) as HTMLInputElement;
    const unit = container.querySelector(
      '[data-imd-typeahead="true"] input',
    ) as HTMLInputElement;
    const qty = container.querySelector(
      'input[inputmode="decimal"]',
    ) as HTMLInputElement;
    return { picker, unit, qty };
  }

  async function pickFirstItem(container: HTMLElement) {
    const { picker } = firstRowInputs(container);
    await act(async () => {
      fireEvent.focus(picker);
      fireEvent.change(picker, { target: { value: 'أرز' } });
    });
    await act(async () => {
      fireEvent.keyDown(picker, { key: 'Enter' });
    });
  }

  it('الزر لا يظهر لسطرٍ بلا صنف', async () => {
    await mountScreen();
    expect(copyButtons().length).toBe(0);
  });

  it('بعد اختيار صنف يظهر الزر، ونقره يفتح سطرًا ثانيًا بالصنف نفسه', async () => {
    const { container } = await mountScreen();
    await pickFirstItem(container);
    expect(copyButtons().length).toBeGreaterThan(0);

    const before = itemPickers(container).length;
    await act(async () => {
      fireEvent.click(copyButtons()[0]);
    });

    // سطرٌ إضافي ظهر مباشرةً تحت أصله.
    expect(itemPickers(container).length).toBe(before + 1);
  });

  it('النسخة تنجو من الدمج التلقائي: كميتها فارغة فلا تُبتلع في أصلها', async () => {
    const { container } = await mountScreen();
    await pickFirstItem(container);

    const { qty } = firstRowInputs(container);
    await act(async () => {
      fireEvent.change(qty, { target: { value: '5' } });
    });
    const before = itemPickers(container).length;

    await act(async () => {
      fireEvent.click(copyButtons()[0]);
    });
    expect(itemPickers(container).length).toBe(before + 1);

    // الدمج لا يعمل إلا عند فتح سطرٍ جديد، فيُستدعى صراحةً هنا: هذه هي
    // اللحظة التي كانت ستُبتلع فيها النسخة لو حملت كمية أصلها.
    await act(async () => {
      fireEvent.click(screen.getByText('+ سطر جديد'));
    });

    // استنزاف مؤقّت إغلاق قائمة المنتقي (150ms) بعد فقد التركيز.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });

    // الأصل ما يزال بكميته لا بضعفها، والنسخة لم تختفِ.
    expect(screen.getAllByDisplayValue('5')).toHaveLength(1);
    expect(screen.queryByDisplayValue('10')).toBeNull();
    expect(itemPickers(container).length).toBeGreaterThan(before);
  });
});
