import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthService, AuthStatus } from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import {
  AppDatabase,
  type Issue,
  StocktakesCompanion,
  UsersCompanion,
} from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// اعتماد أوامر الصرف ومسوداته ومسودات الوارد، وأثر الحفظ في سجل التدقيق.
///
/// كانت شاشتا «أوامر التوريد المعلقة» و«مسودات الصرف» تفحصان الرصيد الإجمالي
/// لكل المستودعات، فيُعتمد صرف من مستودع فارغ برصيد مستودع آخر فيصير رصيده
/// سالبًا، ولا تفحصان تجميد الجرد. وكانت كل شاشة حركة تكتب حدث الحفظ في سجل
/// التدقيق مرة ثانية بعد أن كتبه المستودع، فتتضاعف إحصاءات النشاط.
describe('approval_flow_test', () => {
  let db: AppDatabase;
  let mv: MovementsRepo;
  let rice: string;

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    mv = new MovementsRepo(db);
    const catalog = new CatalogRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    await catalog.saveWarehouse({ code: 'W2', name: 'الفرعي' });
    rice = await catalog.saveItem({
      code: 'R1',
      name: 'أرز',
      baseUnit: 'كجم',
      units: [new ItemUnit({ name: 'كجم', factor: 1, isBase: true })],
    });
  });

  afterEach(async () => {
    await db.close();
  });

  const line = (qty: number): DocLineInput =>
    new DocLineInput({
      itemId: rice,
      itemCode: 'R1',
      itemName: 'أرز',
      unitName: 'كجم',
      factor: 1,
      qty,
    });

  async function receive(wh: string, qty: number): Promise<void> {
    const r = await mv.saveReceipt({
      warehouse: wh,
      supplier: 'المورد',
      date: '2026-09-20',
      lines: [line(qty)],
    });
    expect(r.ok, r.error).toBe(true);
  }

  async function pendingIssue(
    wh: string,
    qty: number,
    { status = 'ORDER' }: { status?: string } = {},
  ): Promise<Issue[]> {
    const r = await mv.saveIssue({
      warehouse: wh,
      recipientDisplay: 'سرية الإسناد',
      date: '2026-09-20',
      lines: [line(qty)],
      status,
    });
    expect(r.ok, r.error).toBe(true);
    return db
      .select(db.issues)
      .where((t) => t.refNo.equals(r.refNo))
      .get();
  }

  async function freeze(wh: string): Promise<void> {
    await db.into(db.stocktakes).insert(
      StocktakesCompanion.insert({
        id: 'st-1',
        orderNo: Value.of('ج-000001'),
        warehouse: Value.of(wh),
      }),
    );
  }

  async function auditCount(action: string): Promise<number> {
    const rows = await db
      .select(db.auditLogs)
      .where((t) => t.action.equals(action))
      .get();
    return rows.length;
  }

  describe('اعتماد أوامر الصرف ومسوداته', () => {
    it('رصيد مستودع آخر لا يغطي أمر صرف من مستودع فارغ', async () => {
      await receive('الفرعي', 100);
      const order = await pendingIssue('الرئيسي', 10);

      const res = await mv.approveIssues(order);

      expect(res.ok).toBe(false);
      expect(res.error).toContain('الرئيسي');
      const rows = await db.select(db.issues).get();
      expect(rows).toHaveLength(1);
      expect(rows[0].status, 'لا يُخصم شيء عند الرفض').toBe('ORDER');
      expect(await mv.balanceOf(rice, { warehouse: 'الرئيسي' })).toBe(0);
    });

    it('يُعتمد الأمر من رصيد مستودعه ويُسجَّل المعتمِد', async () => {
      await receive('الرئيسي', 30);
      const draft = await pendingIssue('الرئيسي', 12, { status: 'DRAFT' });

      const res = await mv.approveIssues(draft, { approvedBy: 'keeper@imdad.local' });

      expect(res.ok, res.error).toBe(true);
      const rows = await db.select(db.issues).get();
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.status).toBe('COMPLETED');
      expect(row.approvedBy).toBe('keeper@imdad.local');
      expect(await mv.balanceOf(rice, { warehouse: 'الرئيسي' })).toBe(18);
      expect(await auditCount('ISSUE_DRAFT_APPROVED')).toBe(1);
    });

    it('المستودع المجمّد بأمر جرد يرفض الاعتماد', async () => {
      await receive('الرئيسي', 30);
      const order = await pendingIssue('الرئيسي', 5);
      await freeze('الرئيسي');

      const res = await mv.approveIssues(order);

      expect(res.ok).toBe(false);
      expect(res.error).toContain('مجمّد');
      const rows = await db.select(db.issues).get();
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('ORDER');
    });

    it('أمر اعتُمد من قبل لا يُعتمد ثانية ولا يُخصم مرتين', async () => {
      await receive('الرئيسي', 30);
      const order = await pendingIssue('الرئيسي', 10);
      expect((await mv.approveIssues(order)).ok).toBe(true);

      // الشاشة ما زالت تعرض النسخة القديمة من الأمر.
      const again = await mv.approveIssues(order);

      expect(again.ok).toBe(false);
      expect(await mv.balanceOf(rice, { warehouse: 'الرئيسي' })).toBe(20);
      expect(await auditCount('ISSUE_DRAFT_APPROVED')).toBe(1);
    });

    it('approveIssueOrder بالمرجع يمر بالقواعد نفسها', async () => {
      await receive('الفرعي', 100);
      const order = await pendingIssue('الرئيسي', 10);

      expect((await mv.approveIssueOrder(order[0].refNo)).ok).toBe(false);
    });
  });

  describe('اعتماد مسودة الوارد', () => {
    it('يضيف الرصيد، ويُرفض على مستودع مجمّد', async () => {
      const r = await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'المورد',
        date: '2026-09-20',
        lines: [line(40)],
        draft: true,
      });
      const draft = await db
        .select(db.receipts)
        .where((t) => t.refNo.equals(r.refNo))
        .get();
      await freeze('الرئيسي');

      const blocked = await mv.approveReceiptDraft(draft);
      expect(blocked.ok).toBe(false);
      expect(await mv.balanceOf(rice, { warehouse: 'الرئيسي' })).toBe(0);

      await db.delete(db.stocktakes).go();
      expect((await mv.approveReceiptDraft(draft)).ok).toBe(true);
      expect(await mv.balanceOf(rice, { warehouse: 'الرئيسي' })).toBe(40);
    });
  });

  describe('سجل التدقيق', () => {
    it('كل حفظ يُكتب مرة واحدة باسم منفّذه', async () => {
      await db.into(db.users).insert(
        UsersCompanion.insert({
          id: 'u1',
          username: 'keeper',
          name: Value.of('أمين المستودع'),
          email: Value.of('keeper@imdad.local'),
        }),
      );
      const actor = await db
        .select(db.users)
        .where((t) => t.id.equals('u1'))
        .getSingle();
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'المورد',
        date: '2026-09-20',
        lines: [line(10)],
        actor,
      });

      const logs = await db
        .select(db.auditLogs)
        .where((t) => t.action.equals('RECEIPT_COMPLETED'))
        .get();
      expect(logs).toHaveLength(1);
      expect(logs[0].actorName).toBe('أمين المستودع');
    });
  });

  describe('قفل الدخول', () => {
    beforeEach(() => {
      SharedPreferences.setMockInitialValues({});
    });

    it('تغيير حالة أحرف الاسم لا يمنح محاولات جديدة', async () => {
      const auth = new AuthService(db);
      await auth.createAdmin({ username: 'admin', password: 'correct-horse' });
      await auth.logout();

      for (const name of ['admin', 'Admin', 'ADMIN', 'aDmin', 'adMin']) {
        await auth.login(name, 'wrong');
      }
      const res = await auth.login('ADMIn', 'correct-horse');

      expect(res.status).toBe(AuthStatus.locked);
    });
  });
});
