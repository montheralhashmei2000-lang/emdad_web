import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../db/app_database';
import { NativeDatabase } from '../../db/sqlite_driver';
import { SettingsRepo } from '../settings_repo';

/// مسودة الصرف تُحفظ في القاعدة المشفّرة لكل مستخدم، ولا تغادر الجهاز بالمزامنة.
describe('issue_recovery_store_test', () => {
  let db: AppDatabase;

  beforeEach(() => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
  });

  afterEach(async () => {
    await db.close();
  });

  it('كتابة وقراءة ومسح مسودة كل مستخدم على حدة', async () => {
    const repo = new SettingsRepo(db);
    expect(await repo.readIssueRecovery('u1')).toBeNull();

    await repo.writeIssueRecovery('u1', { rows: [], notes: 'ا' });
    await repo.writeIssueRecovery('u2', { notes: 'ب' });
    expect((await repo.readIssueRecovery('u1'))!['notes']).toBe('ا');
    expect((await repo.readIssueRecovery('u2'))!['notes']).toBe('ب');

    await repo.clearIssueRecovery('u1');
    expect(await repo.readIssueRecovery('u1')).toBeNull();
    expect(
      await repo.readIssueRecovery('u2'),
      'مسح مستخدمٍ لا يمسّ غيره',
    ).not.toBeNull();
  });

  it('المفتاح محلي للجهاز: لا يُصدَّر بالمزامنة', () => {
    expect(SettingsRepo.localOnlyKeys.has(SettingsRepo.issueRecoveryKey)).toBe(
      true,
    );
  });
});
