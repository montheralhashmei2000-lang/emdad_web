// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthService,
  AuthServiceProvider,
} from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import { AppDatabaseProvider } from '../../../core/theme/imd_theme';
import { AppDatabase } from '../../../data/db/app_database';
import { NativeDatabase } from '../../../data/db/sqlite_driver';
import { CatalogRepo } from '../../../data/repos/catalog_repo';
import { IssueTarget, issueTargetOf } from '../../../domain/issue_rules';
import { ImdNav, ImdNavProvider } from '../../home/home_shell';
import { IssueScreen } from '../issue_screen';

/// «صرف لوحدات متعددة» حُذف من شاشة الصرف (التبويب الرابع `_type == 3`).
///
/// الحذف في الواجهة وحدها: سنداتٌ محفوظة بـ`targetType = 3` يقرؤها دفتر
/// المعسكر والأسطوانات وإعادة الطباعة، فـ[IssueTarget.multiUnit] باقٍ.
describe('issue_multi_unit_removed_test', () => {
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

  async function open() {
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
        rendered.container.querySelector('[data-imd-target-pills="true"]'),
      ).not.toBeNull();
    });
    return rendered;
  }

  it('أنواع التوجيه ثلاثة: لا «وحدات متعددة»', async () => {
    const { container } = await open();
    const pills = container.querySelector('[data-imd-target-pills="true"]')!;
    const labels = Array.from(pills.querySelectorAll('[role="tab"]')).map(
      (el) => el.textContent?.trim(),
    );
    expect(labels).toEqual([
      'وحدة مستفيدة',
      'مطبخ / فرن',
      'استثنائي / مخصص',
    ]);
    expect(screen.queryByText('وحدات متعددة')).toBeNull();
    expect(
      screen.queryByText('الوحدة المستفيدة'),
      'عمود الوحدة لكل سطر كان للتبويب المحذوف',
    ).toBeNull();
  });

  it('مسودةٌ محفوظة على «وحدات متعددة» تعود إلى «وحدة مستفيدة»', async () => {
    const prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      `imdad.issue.recovery.${auth.currentUser!.id}`,
      JSON.stringify({
        type: 3,
        warehouse: '',
        date: '2026-09-02',
        rows: [
          {
            item: '',
            unit: '',
            qty: '7',
            notes: 'مسودة_قديمة',
            beneficiary: 'x',
          },
        ],
        savedAt: new Date().toISOString(),
      }),
    );

    const { container } = await open();
    await waitFor(() => {
      expect(
        screen.queryByDisplayValue(/مسودة_قديمة/),
        'المسودة نفسها تُستعاد',
      ).not.toBeNull();
    });
    const pills = container.querySelector('[data-imd-target-pills="true"]')!;
    expect(pills.getAttribute('data-imd-target-value')).toBe('0');
  });

  it('IssueTarget.multiUnit باقٍ للسندات المحفوظة', () => {
    expect(issueTargetOf(3)).toBe(IssueTarget.multiUnit);
  });
});
