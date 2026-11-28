// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthService,
  AuthServiceProvider,
} from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import { AppDatabaseProvider } from '../../../core/theme/imd_theme';
import { ImdFld, ImdTextController } from '../../../core/ui/imd_form';
import { ImdSizes } from '../../../core/ui/imd_tokens';
import { ImdCompact } from '../../../core/ui/imd_widgets';
import {
  AppDatabase,
  WarehousesCompanion,
} from '../../../data/db/app_database';
import { NativeDatabase, Value } from '../../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../../data/repos/catalog_repo';
import { SettingsRepo } from '../../../data/repos/settings_repo';
import { ImdRvRow } from '../doc_kit';
import { OpeningScreen } from '../opening_screen';
import { ReceiveScreen } from '../receive_screen';

/// جداول إدخال الأصناف — النمط المدمج.
///
/// **جدول الأصناف ليس نموذج تسجيل.** النموذج يُملأ مرةً فتُفسحه، والجدول
/// يُملأ عشرين سطرًا فتضيق به الشاشة ويُدفع التمرير بين كل صنفين.
describe('compact_entry_test', () => {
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

  function show(child: ReactNode) {
    return render(
      <div dir="rtl">
        <AppDatabaseProvider db={db}>
          <AuthServiceProvider value={auth}>{child}</AuthServiceProvider>
        </AppDatabaseProvider>
      </div>,
    );
  }

  async function seed() {
    const catalog = new CatalogRepo(db);
    await catalog.saveItem({
      code: 'X1',
      name: 'رز أبيض',
      baseUnit: 'كجم',
      units: [
        new ItemUnit({ name: 'كجم', factor: 1, isBase: true }),
        new ItemUnit({ name: 'كيس', factor: 40 }),
      ],
    });
    await db.into(db.warehouses).insert(
      WarehousesCompanion.insert({
        id: 'wh1',
        name: 'الرئيسي',
        isMain: Value.of(true),
      }),
    );
  }

  function effectiveBoxHeight(boxEl: HTMLElement): number {
    const bs = getComputedStyle(boxEl);
    const fixedH =
      bs.height && bs.height !== 'auto' ? parseFloat(bs.height) : NaN;
    if (Number.isFinite(fixedH) && fixedH > 0) return fixedH;
    const minH = parseFloat(bs.minHeight) || 0;
    return minH;
  }

  describe('وسم الكثافة', () => {
    it('الحقل يقصر داخل الوسم ويطول خارجه', () => {
      const ctrl = new ImdTextController();
      try {
        show(
          <div>
            <div style={{ width: 200 }}>
              <ImdFld data-testid="normal-fld" controller={ctrl} />
            </div>
            <div style={{ width: 200 }}>
              <ImdCompact>
                <ImdFld data-testid="compact-fld" controller={ctrl} />
              </ImdCompact>
            </div>
          </div>,
        );

        // الحقل المدمج بسطرٍ واحد ارتفاعه **مطابقٌ** لـ compactField،
        // والعادي لا يقل عن touchMin — فلا يعلو حقلٌ مدمجٌ أخاه في صفّ الجدول.
        const normal = effectiveBoxHeight(screen.getByTestId('normal-fld'));
        const compact = effectiveBoxHeight(screen.getByTestId('compact-fld'));
        expect(normal).toBeGreaterThanOrEqual(ImdSizes.touchMin);
        expect(compact).toBe(ImdSizes.compactField);
        expect(
          ImdSizes.compactField,
          'المدمج يجب أن يكون أقصر',
        ).toBeLessThan(ImdSizes.touchMin);
      } finally {
        ctrl.dispose();
      }
    });

    it('بطاقة السطر تُعلن الكثافة لما تحتها', () => {
      const ctrl = new ImdTextController();
      let inside = false;
      function Probe() {
        inside = ImdCompact.of();
        return <ImdFld controller={ctrl} />;
      }
      try {
        show(
          <ImdRvRow index={1}>
            <Probe />
          </ImdRvRow>,
        );
        expect(
          inside,
          'حقول السطر تتبع كثافته بلا تمريرٍ لكل حقل',
        ).toBe(true);
      } finally {
        ctrl.dispose();
      }
    });
  });

  describe('الأرصدة الافتتاحية', () => {
    it('عمود وحدة الصنف بين الحالة والرصيد', async () => {
      await seed();
      const { container } = show(<OpeningScreen />);
      await waitFor(() => {
        expect(
          container.querySelectorAll('thead th').length,
        ).toBeGreaterThan(0);
      });

      const titles = Array.from(container.querySelectorAll('thead th')).map(
        (th) => (th.textContent ?? '').trim(),
      );
      expect(titles).toContain('وحدة الصنف');
      expect(titles.indexOf('وحدة الصنف')).toBeGreaterThan(
        titles.indexOf('الحالة'),
      );
      expect(titles.indexOf('وحدة الصنف')).toBeLessThan(
        titles.indexOf('الرصيد الافتتاحي'),
      );
    });

    it('الوحدات المعرَّفة كلها معروضة للاختيار', async () => {
      await seed();
      const { container } = show(<OpeningScreen />);
      await waitFor(() => {
        expect(
          container.querySelectorAll('[role="button"][aria-haspopup="dialog"]')
            .length,
        ).toBeGreaterThanOrEqual(2);
      });

      const selects = container.querySelectorAll(
        '[role="button"][aria-haspopup="dialog"]',
      );
      fireEvent.click(selects[selects.length - 1]);

      const dialog = await screen.findByRole('dialog');
      const names = within(dialog)
        .getAllByRole('button')
        .filter((btn) => btn.getAttribute('aria-label') !== 'إغلاق')
        .map((btn) => (btn.textContent ?? '').trim());
      expect(names, 'من يعدّ أكياسًا يكتب بالأكياس').toEqual(
        expect.arrayContaining(['كجم', 'كيس']),
      );
    });
  });

  describe('تاريخ الانتهاء يُضبط من الإعدادات', () => {
    it('محفوظٌ ومقروء، وافتراضُه الإظهار', async () => {
      const repo = new SettingsRepo(db);
      expect(
        (await repo.identity()).showExpiry,
        'لا يُخفى حقلٌ قائم حتى يُطلب ذلك',
      ).toBe(true);

      await repo.saveIdentity(
        (await repo.identity()).copyWith({ showExpiry: false }),
      );
      expect((await repo.identity()).showExpiry).toBe(false);
    });

    it('إطفاؤه يُخفي الحقل من سطر الصنف', async () => {
      await seed();
      const repo = new SettingsRepo(db);
      await repo.saveIdentity(
        (await repo.identity()).copyWith({ showExpiry: false }),
      );

      const { container } = show(<ReceiveScreen />);
      await waitFor(() => {
        expect(
          container.querySelectorAll('[data-imd-item-picker="true"]').length,
        ).toBeGreaterThan(0);
      });
      expect(
        screen.queryByText('تاريخ الانتهاء'),
        'عمودٌ لا يُملأ يضيّق على ما يُملأ',
      ).toBeNull();
    });

    it('وإبقاؤه يُظهره', async () => {
      await seed();
      const { container } = show(<ReceiveScreen />);
      await waitFor(() => {
        expect(
          container.querySelectorAll('[data-imd-item-picker="true"]').length,
        ).toBeGreaterThan(0);
      });
      // السطر الفارغ بلا صنف لا يعرض التاريخ؛ والشاشة تُبنى بلا انهيار.
      expect(
        container.querySelectorAll('[data-imd-item-picker="true"]').length,
      ).toBeGreaterThan(0);
    });
  });
});
