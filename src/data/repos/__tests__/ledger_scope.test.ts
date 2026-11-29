import { describe, expect, it } from 'vitest';
import { LedgerScope, ScopeKind } from '../../../domain/entitlement_scope';

/// سجل حساب المعسكر وتصفيته بنطاق «الاستحقاق الفعلي» (قرار المالك 2026-10-25):
/// معسكرٌ ومخزنه، أو وحدةٌ مستفيدة، أو مستودع — والتصفية لنطاقٍ واحد اختيارية.
/// والكميات بوحدة تقارير الصنف الافتراضية.
describe('ledger_scope_test', () => {
  it('مفاتيح النطاق: المعسكر بمعرّفه كما كان، والوحدة والمستودع ببادئتيهما', () => {
    expect(new LedgerScope(ScopeKind.camp, 'A').rowKey).toBe('A');
    expect(new LedgerScope(ScopeKind.unit, 'A1').rowKey).toBe('unit:A1');
    expect(new LedgerScope(ScopeKind.warehouse, 'مخزن أ').rowKey).toBe(
      'wh:مخزن أ',
    );
    expect(
      LedgerScope.allCamps.settlementKey,
      'تصفيات ما قبل v29 كلها «كل المعسكرات»',
    ).toBe('');
    expect(new LedgerScope(ScopeKind.unit, 'A1').settlementKey).toBe('unit:A1');
    expect(LedgerScope.ofRowKey('wh:مخزن أ')).toEqual(
      new LedgerScope(ScopeKind.warehouse, 'مخزن أ'),
    );
    expect(LedgerScope.isCampRow('A')).toBe(true);
    expect(LedgerScope.isCampRow('unit:A1')).toBe(false);
  });

  // MISSING: lib/data/repos/camp_ledger_repo.dart, lib/data/repos/daily_repo.dart
  it.skip('سجل الوحدة والمستودع يُبنيان بقاعدة الاستحقاق الفعلي ولا يمسّان سجل المعسكر', () => {
    // يعتمد على CampLedgerRepo و DailyRepo (المرحلة 15).
  });

  // MISSING: lib/data/repos/camp_ledger_repo.dart, lib/data/repos/daily_repo.dart
  it.skip('نطاقٌ مجهول لا يبني شيئًا', () => {
    // يعتمد على CampLedgerRepo (المرحلة 15).
  });

  // MISSING: lib/data/repos/camp_ledger_repo.dart, lib/data/repos/daily_repo.dart
  it.skip(
    'تصفية نطاقٍ واحد: تُغلق سطوره وحده وتُرحّلها، ولا تُكرَّر، ثم تصفية كل المعسكرات تبقى ممكنة',
    () => {
      // يعتمد على CampLedgerRepo (المرحلة 15).
    },
  );

  // MISSING: lib/data/repos/camp_ledger_repo.dart, lib/data/repos/daily_repo.dart
  it.skip('التصفية التلقائية لا تعدّ تصفية نطاقٍ تصفيةً للشهر كله', () => {
    // يعتمد على CampLedgerRepo (المرحلة 15).
  });

  // MISSING: lib/data/repos/daily_repo.dart
  it.skip('تقرير الاستحقاق الفعلي بوحدة التقارير الافتراضية للصنف', () => {
    // يعتمد على DailyRepo.saveEntitlement (المرحلة 15).
  });
});
