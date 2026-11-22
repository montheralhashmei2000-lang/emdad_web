import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { kPageAliases, kSettingsSections } from '../home_shell';

/// **لكل شاشةٍ بابٌ واحد** (قرار المالك 2026-10-25): بندها في القائمة الجانبية.
///
/// الشكوى: «صحة النظام والعمليات» وأخواتها تحمل لوحات «اختصارات» تفتح شاشاتٍ
/// أخرى، و«مركز التقارير» منها يفتح الشكل القديم بقائمته الجانبية، ومصمم
/// النماذج وتفعيل الأجهزة والتحقق من التوقيع تُفتح من أكثر من قسم. الآن لا شاشة
/// تفتح شاشةً أخرى؛ والتنبيه والبحث (Ctrl+K) يفتحان **بند القائمة نفسه**.
describe('single_entry_test', () => {
  /// ما يجوز له التنقّل: القشرة نفسها (القائمة، التنبيه، البحث)، و«رجوع» الأقسام
  /// المضمَّنة إلى الإعدادات.
  const allowed = new Set<string>([
    'src/features/home/home_shell.tsx',
    'src/features/home/notification_bell.tsx',
    'src/features/search/search_modal.tsx',
    'src/features/settings/branding_screen.tsx',
    'src/features/settings/device_activation_screen.tsx',
    'src/features/settings/forms_designer_screen.tsx',
    'src/features/settings/verify_sign_screen.tsx',
  ]);

  function walkSourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__') continue;
        out.push(...walkSourceFiles(full));
      } else if (
        (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.test.tsx')
      ) {
        out.push(full);
      }
    }
    return out;
  }

  it('لا شاشة تفتح شاشةً أخرى باختصار', () => {
    const offenders: string[] = [];
    const call = /(useImdNav\(\)|ImdNav\.of\(|\bnav)\.go\(/;
    const root = process.cwd();
    const featuresDir = path.join(root, 'src', 'features');
    for (const file of walkSourceFiles(featuresDir)) {
      const rel = path.relative(root, file).replace(/\\/g, '/');
      if (allowed.has(rel)) continue;
      const src = fs.readFileSync(file, 'utf8');
      if (call.test(src)) offenders.push(rel);
    }
    expect(
      offenders,
      'اختصارٌ يفتح شاشةً من غير بابها في القائمة',
    ).toEqual([]);
  });

  // MISSING: lib/features/settings/*_screen.dart
  it.skip('رجوع الأقسام المضمَّنة إلى الإعدادات وحدها', () => {
    // تعتمد على شاشات الإعدادات المضمَّنة (المرحلة 20).
  });

  it('المعرّفات القديمة والتبويبات تُفتح ببند قائمتها لا بنسخةٍ ثانية', () => {
    // «مركز التقارير» القديم بقائمته الجانبية لا يُفتح بعد اليوم.
    expect(kPageAliases['reports']).toBe('reportMoves');
    for (const p of [
      'healthOps',
      'auditTrail',
      'activityIntel',
      'sensitiveOps',
      'executiveCmd',
    ]) {
      expect(kPageAliases[p], p).toBe('supplyAudit');
    }
    for (const p of Object.keys(kSettingsSections)) {
      expect(kPageAliases[p], p).toBe('settings');
    }
    for (const p of ['campLedger', 'campSettlement', 'actualEntitlement']) {
      expect(kPageAliases[p], p).toBe('campAccounts');
    }
    expect(kPageAliases['stocktake']).toBe('stocktakeHistory');
    // لا سلاسل: الهدف بند قائمةٍ لا معرّفٌ قديمٌ آخر.
    for (const target of Object.values(kPageAliases)) {
      expect(
        Object.prototype.hasOwnProperty.call(kPageAliases, target),
        target,
      ).toBe(false);
    }
  });

  // MISSING: lib/features/insights/*_screen.dart, lib/features/home/dashboard_screen.dart
  it.skip('لوحات «اختصارات» صحة النظام والقيادة وذكاء النشاط أُزيلت', () => {
    // تعتمد على شاشات الرؤى ولوحة القيادة (المراحل 22 و23).
  });
});
