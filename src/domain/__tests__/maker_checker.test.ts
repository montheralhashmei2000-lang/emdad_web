import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppDatabase, StocktakesCompanion } from '../../data/db/app_database';
import { NativeDatabase, Value } from '../../data/db/sqlite_driver';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import {
  DestructionBlocked,
  DestructionsRepo,
} from '../../data/repos/destructions_repo';
import { DocLineInput, MovementsRepo } from '../../data/repos/movements_repo';
import { StocktakeRepo } from '../../data/repos/stocktake_repo';
import { CommitteeMember, DestructionStatus } from '../destruction';
import { ApprovalBlocked, MakerChecker } from '../maker_checker';

/// فصل المهام: المُنشئ لا يعتمد ما أنشأه (طلب المالك 2026-10-26).
describe('maker_checker_test', () => {
  describe('القاعدة', () => {
    it('المُنشئ نفسه يُرفض، وغيره يُقبل، والمدير مستثنى', () => {
      expect(
        MakerChecker.violation({
          createdBy: 'a@imdad.local',
          actor: 'A@imdad.local ',
          exempt: false,
          doc: 'س',
        }),
      ).not.toBeNull();
      expect(
        MakerChecker.violation({
          createdBy: 'a@imdad.local',
          actor: 'b@imdad.local',
          exempt: false,
          doc: 'س',
        }),
      ).toBeNull();
      expect(
        MakerChecker.violation({
          createdBy: 'a@imdad.local',
          actor: 'a@imdad.local',
          exempt: true,
          doc: 'س',
        }),
      ).toBeNull();
    });

    it('سجلٌّ بلا مُنشئٍ معروف لا يُحكم عليه', () => {
      expect(
        MakerChecker.violation({
          createdBy: '',
          actor: 'a@imdad.local',
          exempt: false,
          doc: 'س',
        }),
      ).toBeNull();
    });
  });

  describe('في المستودعات', () => {
    let db: AppDatabase;
    let catalog: CatalogRepo;
    let moves: MovementsRepo;
    const wh = 'المخزن الرئيسي';
    const committee: readonly CommitteeMember[] = [
      new CommitteeMember({ name: 'أحمد', rank: 'نقيب', role: 'رئيس اللجنة' }),
      new CommitteeMember({ name: 'سالم', rank: 'ملازم', role: 'عضو' }),
    ];

    beforeEach(async () => {
      db = AppDatabase.forTesting(NativeDatabase.memory());
      catalog = new CatalogRepo(db);
      moves = new MovementsRepo(db);
      await catalog.quickAddWarehouse(wh);
      await catalog.saveItem({
        id: 'rice',
        code: 'RICE',
        name: 'أرز',
        baseUnit: 'قطعة',
      });
      const r = await moves.saveReceipt({
        warehouse: wh,
        supplier: 'المورد',
        date: '2026-10-01',
        invoiceNo: 'INV-1',
        lines: [
          new DocLineInput({
            itemId: 'rice',
            itemCode: 'RICE',
            itemName: 'أرز',
            unitName: 'قطعة',
            factor: 1,
            qty: 50,
          }),
        ],
      });
      expect(r.ok, r.error).toBe(true);
    });

    afterEach(async () => {
      await db.close();
    });

    const line = new DocLineInput({
      itemId: 'rice',
      itemCode: 'RICE',
      itemName: 'أرز',
      unitName: 'قطعة',
      factor: 1,
      qty: 5,
    });

    it('محضر الإتلاف: لا يُحرَّر ويُعتمد بيدٍ واحدة، ويعتمده آخر', async () => {
      const repo = new DestructionsRepo(db);
      const today = new Date().toISOString().substring(0, 10);
      const save = ({
        id = null,
        approve = false,
        actor = 'maker@imdad.local',
        exempt = false,
      }: {
        id?: string | null;
        approve?: boolean;
        actor?: string;
        exempt?: boolean;
      } = {}) =>
        repo.save({
          id,
          refNo: 'DST-1',
          date: today,
          warehouse: wh,
          lines: [line],
          reason: 'انتهاء الصلاحية',
          committee,
          approve,
          actor,
          exempt,
        });

      await expect(save({ approve: true })).rejects.toThrow(DestructionBlocked);
      const id = await save();
      await expect(save({ id, approve: true })).rejects.toThrow(
        DestructionBlocked,
      );
      await save({ id, approve: true, actor: 'checker@imdad.local' });
      const row = await db
        .select(db.destructions)
        .where((t) => t.id.equals(id))
        .getSingle();
      expect(row.status).toBe(DestructionStatus.completed);
      expect(row.createdBy).toBe('maker@imdad.local');
      expect(row.approvedBy).toBe('checker@imdad.local');
    });

    it('محضر الإتلاف: المدير يحرّر ويعتمد بنفسه', async () => {
      const today = new Date().toISOString().substring(0, 10);
      const id = await new DestructionsRepo(db).save({
        refNo: 'DST-2',
        date: today,
        warehouse: wh,
        lines: [line],
        reason: 'عطب',
        committee,
        approve: true,
        actor: 'admin@imdad.local',
        exempt: true,
      });
      const row = await db
        .select(db.destructions)
        .where((t) => t.id.equals(id))
        .getSingle();
      expect(row.status).toBe(DestructionStatus.completed);
    });

    it('تسوية الجرد: من فتح الأمر لا يعتمدها', async () => {
      await db.into(db.stocktakes).insert(
        StocktakesCompanion.insert({
          id: 'st1',
          orderNo: Value.of('ST-1'),
          warehouse: Value.of(wh),
          createdBy: Value.of('maker@imdad.local'),
        }),
      );
      const repo = new StocktakeRepo(db);
      await expect(
        repo.approve({ sessionId: 'st1', approvedBy: 'maker@imdad.local' }),
      ).rejects.toThrow(ApprovalBlocked);
      await repo.approve({ sessionId: 'st1', approvedBy: 'checker@imdad.local' });
      const s = await repo.sessionById('st1');
      expect(s!.status).toBe(StocktakeRepo.closed);
    });
  });
});
