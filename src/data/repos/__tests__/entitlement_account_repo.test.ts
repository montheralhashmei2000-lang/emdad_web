import { describe, it } from 'vitest';

/// مجموعات الاستحقاق ونطاق المعسكر ومخزنه في سجل المعسكر والاستحقاق الفعلي:
/// القاعدة نفسها في التقريرين، بلا عدٍّ مزدوج ولا مسودة.
describe('entitlement_account_repo_test', () => {
  // MISSING: lib/data/repos/daily_repo.dart
  it.skip('الاستحقاق الفعلي للمعسكر ومخزنه: المجموعة سطرٌ بوحدتها، والداخلي لا يُعدّ', () => {});

  // MISSING: lib/data/repos/daily_repo.dart
  it.skip('الوحدة: قوتها وصرفها من أي مستودع', () => {});

  // MISSING: lib/data/repos/daily_repo.dart, lib/data/repos/camp_ledger_repo.dart
  it.skip('سجل المعسكر بالقاعدة نفسها: سطر المجموعة، ولا سطر للعضو', () => {});

  // MISSING: lib/data/repos/daily_repo.dart, lib/data/repos/camp_ledger_repo.dart
  it.skip('سطرٌ مفتوح لصنفٍ صار عضوًا في مجموعة يُحذف عند إعادة البناء', () => {});
});
