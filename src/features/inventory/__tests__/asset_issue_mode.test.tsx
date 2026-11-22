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
import { IssueScreen } from '../issue_screen';

/// صرف الأصول الثابتة يُعرف من أصنافه (2026-10-23): لا قوة أفراد ولا مدة إعاشة
/// ولا احتساب استحقاق على الشاشة ولا على الورقة — تلك لصرف الإعاشة.
describe('asset_issue_mode_test', () => {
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
    await auth.createAdmin({
      username: 'admin',
      password: 'Test@12345',
      name: 'admin',
    });
    await auth.login('admin', 'Test@12345');
    const catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await catalog.saveItem({
      id: 'rice',
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });
    await catalog.saveItem({
      id: 'pot',
      code: 'P1',
      name: 'قدر طبخ',
      baseUnit: 'قطعة',
      units: [new ItemUnit({ name: 'قطعة', factor: 1, isBase: true })],
      isAsset: true,
      assetType: 'kitchen',
    });
    await catalog.saveUnit({ code: 'U1', name: 'السرية الأولى' });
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

  async function openIssueScreen() {
    const rendered = render(
      <div dir="rtl">
        <AppDatabaseProvider db={db}>
          <AuthServiceProvider value={auth}>
            <ImdNavProvider nav={new ImdNav(() => {}, () => 'issue')}>
              <IssueScreen />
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

  async function pickItemAt(
    container: HTMLElement,
    rowIndex: number,
    query: string,
  ) {
    const inputs = container.querySelectorAll(
      '[data-imd-item-picker="true"] input',
    );
    const input = inputs[rowIndex] as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: query } });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
  }

  describe('القاعدة', () => {
    // MISSING: lib/core/print/voucher_print.dart, lib/domain/voucher_copies.dart
    it.skip('سندٌ كل أصنافه أصول ⇒ صرف أصول؛ المختلط والفارغ صرف إعاشة', () => {
      // تعتمد على VoucherData.isAssetVoucher.
    });

    it('CatalogRepo.assetIdsAmong يعرف الأصول من بطاقات الأصناف', async () => {
      expect(
        await new CatalogRepo(db).assetIdsAmong(['pot', 'rice', 'nope', '']),
      ).toEqual(new Set(['pot']));
      expect((await new CatalogRepo(db).assetIdsAmong([])).size).toBe(0);
    });

    // MISSING: lib/core/print/voucher_print.dart, lib/domain/voucher_copies.dart
    it.skip('أمر صرف أصولٍ يُبنى على كل ورقٍ وبكل نسخه', () => {
      // تعتمد على VoucherPrint.render و PrintPaper و VoucherCopy.
    });
  });

  describe('الشاشة', () => {
    it('بلا أصناف: قسم القوة والإعاشة ظاهر كما كان', async () => {
      await openIssueScreen();
      expect(screen.getByText('إجمالي القوة (أفراد/ضباط)')).toBeTruthy();
      expect(screen.getByText('مدة الإعاشة (أيام)')).toBeTruthy();
      expect(screen.getByText('موعد الصرف القادم')).toBeTruthy();
      expect(screen.queryByText('نوع الصرف')).toBeNull();
    });

    // MISSING: lib/core/print/voucher_print.dart, lib/domain/voucher_copies.dart
    it.skip('صنفٌ أصلٌ ثابت وحده ⇒ يختفي قسم القوة والإعاشة ويظهر نوع الصرف', () => {
      // تعتمد على kAssetIssueLabel من lib/domain/voucher_copies.dart (المرحلة 18).
    });

    it('أصلٌ مع صنف إعاشة ⇒ يبقى صرف إعاشة، والفحص ينبّه إلى الخلط', async () => {
      const { container } = await openIssueScreen();
      await pickItemAt(container, 0, 'قدر طبخ');
      await act(async () => {
        fireEvent.click(screen.getByText('خيارات إضافية'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('إضافة سطر صنف'));
      });
      await waitFor(() => {
        expect(
          container.querySelectorAll('[data-imd-item-picker="true"]').length,
        ).toBeGreaterThanOrEqual(2);
      });
      await pickItemAt(container, 1, 'أرز');

      expect(screen.getByText('إجمالي القوة (أفراد/ضباط)')).toBeTruthy();
      expect(screen.getByText('مدة الإعاشة (أيام)')).toBeTruthy();
      expect(screen.queryByText('نوع الصرف')).toBeNull();
      expect(screen.getByText('أصول ثابتة مع أصناف إعاشة')).toBeTruthy();
      expect(
        screen.getByText(
          /السند يخلط أصولًا ثابتة بأصناف إعاشة فيُطبع أمرَ إعاشة بقوته ومدته/,
        ),
      ).toBeTruthy();
    });
  });
});
