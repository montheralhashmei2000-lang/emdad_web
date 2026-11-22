import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccessControl, type PermissionMap, UserRole } from '../../../domain/access_control';
import { PasswordPolicy } from '../../../domain/password_policy';
import { AppDatabase, CablesCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo } from '../catalog_repo';
import { DocLineInput, MovementsRepo, type SaveResult } from '../movements_repo';
import { RepoActor, RepoGuard } from '../repo_guard';

/// الدفعة الثالثة من 2026-10-26: حارس طبقة البيانات، وفرع البرقية (v30)،
/// وسياسة قوة كلمة المرور.
describe('repo_guard_test', () => {
  describe('RepoGuard — الصلاحية في طبقة البيانات', () => {
    let db: AppDatabase;
    let moves: MovementsRepo;
    const main = 'المخزن الرئيسي';
    const camp = 'مخزن المعسكر';
    const rice = new DocLineInput({
      itemId: 'rice',
      itemCode: 'RICE',
      itemName: 'أرز',
      unitName: 'كيس',
      factor: 1,
      qty: 5,
    });

    const receive = (wh: string): Promise<SaveResult> =>
      moves.saveReceipt({
        warehouse: wh,
        supplier: 'المورد',
        date: '2026-10-01',
        lines: [rice],
        invoiceNo: 'F1',
      });

    beforeEach(async () => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
      moves = new MovementsRepo(db);
      const catalog = new CatalogRepo(db);
      await catalog.quickAddWarehouse(main);
      await catalog.quickAddWarehouse(camp);
      await catalog.saveItem({ id: 'rice', code: 'RICE', name: 'أرز', baseUnit: 'كيس' });
    });

    afterEach(async () => {
      RepoGuard.current = null;
      await db.close();
    });

    const user = (perms: PermissionMap, { scope = null }: { scope?: readonly string[] | null } = {}) =>
      new RepoActor({ role: UserRole.user, permissions: perms, scope });

    it('بلا جلسة (مزامنة، خدمات داخلية) يمرّ', async () => {
      expect((await receive(main)).ok).toBe(true);
    });

    it('مطّلعٌ بلا كتابة يُرفض ولو تجاوز الشاشة', async () => {
      RepoGuard.current = user(AccessControl.permissionsForRoles(['viewer']));
      const r = await receive(main);
      expect(r.ok).toBe(false);
      expect(r.error).toContain('لا تملك صلاحية');
      expect(await db.select(db.receipts).get()).toEqual([]);
    });

    it('مستودعٌ خارج النطاق يُرفض، وداخله يمرّ', async () => {
      RepoGuard.current = user(AccessControl.permissionsForRoles(['main_storekeeper']), {
        scope: [camp],
      });
      expect((await receive(main)).error).toContain('خارج نطاق');
      expect((await receive(camp)).ok).toBe(true);
    });

    it('التحويل: المصدر في النطاق يكفي، والوجهة قد تكون خارجه', async () => {
      expect((await receive(camp)).ok).toBe(true);
      RepoGuard.current = user(AccessControl.permissionsForRoles(['sub_storekeeper']), {
        scope: [camp],
      });
      const ok = await moves.saveTransfer({
        fromWarehouse: camp,
        toWarehouse: main,
        date: '2026-10-02',
        lines: [rice],
      });
      expect(ok.ok, ok.error).toBe(true);
      const out = await moves.saveTransfer({
        fromWarehouse: main,
        toWarehouse: camp,
        date: '2026-10-02',
        lines: [rice],
      });
      expect(out.ok).toBe(false);
    });

    it('المدير بلا قيد', async () => {
      RepoGuard.current = new RepoActor({ role: UserRole.admin, permissions: {}, scope: null });
      expect((await receive(main)).ok).toBe(true);
    });

    // MISSING: lib/data/repos/fuel_repo.dart
    it.skip('المحروقات: خزّانٌ خارج نطاقٍ يذكر خزّانًا يُرفض', () => {
      // يعتمد على FuelRepo (المرحلة 13).
    });
  });

  describe('فرع البرقية (v30)', () => {
    // MISSING: lib/data/repos/cable_repo.dart
    it.skip('تُختم بفرع الجهاز، ومدير مكتب الفرع يرى فرعه والبرقيات بلا فرع', () => {
      // يعتمد على CableRepo (المرحلة 14).
    });

    // MISSING: lib/data/repos/cable_repo.dart
    it.skip('جهازٌ بلا فرعٍ معروف لا يحجب شيئًا', () => {
      // يعتمد على CableRepo (المرحلة 14).
    });

    // MISSING: lib/domain/cable_clearance.dart
    it.skip('منح «كل الفروع» وحده لا يُسقط اطّلاع البرقيات العادية', () => {
      // يعتمد على CableClearance (المرحلة 14).
    });
  });

  describe('ترحيل v30', () => {
    let dir: string;
    let filePath: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imdad_v30_'));
      filePath = path.join(dir, 'imdad.sqlite');
    });

    afterEach(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // تجاهل خطأ التنظيف
      }
    });

    it('من v29: عمود الفرع يُضاف فارغًا والبرقية القائمة باقية', async () => {
      const seed = AppDatabase.forTesting(NativeDatabase.file(filePath));
      await seed.into(seed.cables).insert(
        CablesCompanion.insert({
          id: 'c1',
          subject: 'قائمة',
          cableNo: Value.of('و-1'),
        }),
      );
      await seed.close();

      const down = AppDatabase.forTesting(NativeDatabase.file(filePath));
      await down.customStatement('ALTER TABLE cables DROP COLUMN branch');
      await down.customStatement('PRAGMA user_version = 29');
      await down.close();

      const db = AppDatabase.forTesting(NativeDatabase.file(filePath));
      try {
        const c = await db.select(db.cables).getSingle();
        expect([c.id, c.cableNo, c.branch]).toEqual(['c1', 'و-1', null]);
      } finally {
        await db.close();
      }
    });
  });

  describe('سياسة كلمة المرور', () => {
    it('يُرفض الضعيف', () => {
      for (const pw of [
        '12345678',
        'aaaaaaaa',
        'abcdefgh',
        'password',
        'Password1',
        'قصير1',
        'abababab',
        '87654321',
      ]) {
        expect(PasswordPolicy.ok(pw)).toBe(false);
      }
      expect(PasswordPolicy.ok('ahmed.ali-2026', { username: 'ahmed.ali' })).toBe(
        false,
      );
    });

    it('يُقبل المعقول، والعربية حروف', () => {
      for (const pw of [
        'Test@12345',
        'safe-pass-1',
        'correct-horse',
        'كلمة سر قوية',
        'مخزن2026الرئيسي',
      ]) {
        expect(PasswordPolicy.ok(pw)).toBe(true);
      }
    });
  });
});
