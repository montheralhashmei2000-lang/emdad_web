import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EditCheck } from '../../../domain/document_edit';
import { AppDatabase, StocktakesCompanion } from '../../db/app_database';
import { NativeDatabase, Value } from '../../db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../catalog_repo';
import {
  DocKind,
  DocumentLineRow,
  DocumentsRepo,
  type DocumentSummary,
} from '../documents_repo';
import { DocLineInput, MovementsRepo } from '../movements_repo';

/// سجل المستندات (`documents-center.js`): التعديل يستبدل السطور ويطبّق الفرق فقط،
/// والإلغاء يعكس الأثر ويحفظ الحالة السابقة وسببها.
describe('documents_center_test', () => {
  let db: AppDatabase;
  let catalog: CatalogRepo;
  let mv: MovementsRepo;
  let docs: DocumentsRepo;
  let riceId: string;
  let oilId: string;

  beforeEach(async () => {
    db = AppDatabase.forTesting(NativeDatabase.memory());
    catalog = new CatalogRepo(db);
    mv = new MovementsRepo(db);
    docs = new DocumentsRepo(db);
    await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
    riceId = await catalog.saveItem({
      code: '1',
      name: 'أرز',
      units: [new ItemUnit({ name: 'كيس', factor: 1, isBase: true })],
    });
    oilId = await catalog.saveItem({
      code: '2',
      name: 'زيت',
      units: [new ItemUnit({ name: 'لتر', factor: 1, isBase: true })],
    });
  });

  afterEach(async () => {
    await db.close();
  });

  function line(
    id: string,
    code: string,
    name: string,
    qty: number,
  ): DocLineInput {
    return new DocLineInput({
      itemId: id,
      itemCode: code,
      itemName: name,
      unitName: 'كيس',
      factor: 1,
      qty,
    });
  }

  async function firstDoc(): Promise<DocumentSummary> {
    return (await docs.list())[0];
  }

  it('تعديل سند استلام: استبدال كامل للسطور وتطبيق الفرق على الرصيد', async () => {
    const saved = await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'مؤسسة الخير',
      date: '2026-09-10',
      lines: [line(riceId, '1', 'أرز', 100)],
      createdBy: 'admin',
    });
    expect(saved.ok).toBe(true);

    const doc = await firstDoc();
    const check = await docs.saveEdit({
      doc,
      rows: [
        new DocumentLineRow({
          id: '',
          itemId: riceId,
          itemCode: '1',
          itemName: 'أرز',
          unitName: 'كيس',
          factor: 1,
          qty: 80,
          baseQty: 80,
        }),
        new DocumentLineRow({
          id: '',
          itemId: oilId,
          itemCode: '2',
          itemName: 'زيت',
          unitName: 'لتر',
          factor: 1,
          qty: 25,
          baseQty: 25,
        }),
      ],
      reason: 'فرق في الفاتورة',
      date: '2026-09-11',
      warehouse: 'الرئيسي',
      party: 'مؤسسة النور',
      actor: 'admin@imdad',
    });
    expect(check.ok).toBe(true);

    const after = await firstDoc();
    expect(after.linesCount).toBe(2);
    expect(after.date).toBe('2026-09-11');
    expect(after.party).toBe('مؤسسة النور');
    expect(after.editCount).toBe(1);
    expect(after.editLog).toHaveLength(1);
    expect(after.editLog[0].summary).toContain('فرق في الفاتورة');

    const balances = await mv.balances();
    expect(balances[riceId]).toBe(80);
    expect(balances[oilId]).toBe(25);
  });

  it('تعديلان من نسختين قديمتين: الثاني يُرفض ولا يكتب فوق الأول', async () => {
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'م',
      date: '2026-09-10',
      lines: [line(riceId, '1', 'أرز', 100)],
    });
    const opened = await firstDoc(); // شاشتان فتحتا السند نفسه
    const row = (q: number) =>
      new DocumentLineRow({
        id: '',
        itemId: riceId,
        itemCode: '1',
        itemName: 'أرز',
        unitName: 'كيس',
        factor: 1,
        qty: q,
        baseQty: q,
      });
    const edit = (q: number): Promise<EditCheck> =>
      docs.saveEdit({
        doc: opened,
        rows: [row(q)],
        reason: 'ت',
        date: opened.date,
        warehouse: opened.warehouse,
        party: opened.party,
      });

    expect((await edit(90)).ok).toBe(true);
    const second = await edit(70);
    expect(second.ok).toBe(false);
    expect(second.error).toContain('عُدِّل هذا السند منذ فتحه');
    expect((await mv.balances())[riceId], 'بقي التعديل الأول').toBe(90);

    // بعد التحديث يُقبل.
    const fresh = await firstDoc();
    expect(fresh.editCount).toBe(1);
    const retry = await docs.saveEdit({
      doc: fresh,
      rows: [row(70)],
      reason: 'ت',
      date: fresh.date,
      warehouse: fresh.warehouse,
      party: fresh.party,
    });
    expect(retry.ok).toBe(true);
    expect((await mv.balances())[riceId]).toBe(70);
  });

  it('التعديل يُرفض إذا جعل رصيد صنف سالبًا', async () => {
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'مؤسسة الخير',
      date: '2026-09-10',
      lines: [line(riceId, '1', 'أرز', 50)],
    });
    const receipt = await firstDoc();
    await mv.saveIssue({
      warehouse: 'الرئيسي',
      recipientDisplay: 'الكتيبة الأولى',
      date: '2026-09-12',
      lines: [line(riceId, '1', 'أرز', 40)],
    });

    // تخفيض الاستلام إلى 20 يترك رصيدًا سالبًا لأن المصروف 40.
    const check = await docs.saveEdit({
      doc: receipt,
      rows: [
        new DocumentLineRow({
          id: '',
          itemId: riceId,
          itemCode: '1',
          itemName: 'أرز',
          unitName: 'كيس',
          factor: 1,
          qty: 20,
          baseQty: 20,
        }),
      ],
      reason: 'تصحيح',
      date: receipt.date,
      warehouse: receipt.warehouse,
      party: receipt.party,
    });
    expect(check.ok).toBe(false);
    expect(check.itemId).toBe(riceId);
    expect((await mv.balances())[riceId]).toBe(10);
  });

  it('الإلغاء يعكس الأثر ويحفظ الحالة السابقة والسبب وسجل التعديل', async () => {
    await mv.saveReceipt({
      warehouse: 'الرئيسي',
      supplier: 'مؤسسة الخير',
      date: '2026-09-10',
      lines: [line(riceId, '1', 'أرز', 60)],
    });
    const doc = await firstDoc();
    const check = await docs.cancel({
      doc,
      reason: 'سند مكرر',
      cancelledBy: 'admin@imdad',
    });
    expect(check.ok).toBe(true);

    const row = (await db.select(db.receipts).get())[0];
    expect(row.status).toBe('CANCELLED');
    expect(row.prevStatus).toBe('COMPLETED');
    expect(row.cancelReason).toBe('سند مكرر');
    expect(row.cancelledBy).toBe('admin@imdad');
    const log = JSON.parse(row.editLog) as Array<{ summary?: string }>;
    expect(log).toHaveLength(1);
    expect(log[0].summary).toContain('سند مكرر');

    // دفتر الأرصدة يتجاهل الملغى ⇒ الرصيد يعود صفرًا.
    expect((await mv.balances())[riceId] ?? 0).toBe(0);

    // المستند الملغى لا يظهر إلا عند اختيار الحالة «ملغى» صراحة.
    const cancelled = await docs.list();
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0].status).toBe('CANCELLED');
    expect(cancelled[0].editable).toBe(false);
  });

  describe('H-4: التعديل والإلغاء يُفحصان لكل مستودع', () => {
    function row(
      id: string,
      code: string,
      name: string,
      qty: number,
      { expiry = '' }: { readonly expiry?: string } = {},
    ): DocumentLineRow {
      return new DocumentLineRow({
        id: '',
        itemId: id,
        itemCode: code,
        itemName: name,
        unitName: 'كيس',
        factor: 1,
        qty,
        baseQty: qty,
        expiryDate: expiry,
      });
    }

    async function docOf(kind: string): Promise<DocumentSummary> {
      const found = (await docs.list()).find((d) => d.kind === kind);
      if (!found) throw new Error(`Document of kind ${kind} not found`);
      return found;
    }

    beforeEach(async () => {
      await catalog.saveWarehouse({ code: 'W2', name: 'الفرعي' });
    });

    it('نقل سند صرفٍ إلى مستودعٍ بلا رصيد يُرفض', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 50)],
      });
      await mv.saveIssue({
        warehouse: 'الرئيسي',
        recipientDisplay: 'ك',
        date: '2026-09-02',
        lines: [line(riceId, '1', 'أرز', 30)],
      });
      const issue = await docOf('issue');
      const check = await docs.saveEdit({
        doc: issue,
        rows: [row(riceId, '1', 'أرز', 30)],
        reason: 'نقل',
        date: issue.date,
        warehouse: 'الفرعي',
        party: issue.party,
      });
      expect(check.ok, 'نُقل الصرف إلى مستودعٍ بلا رصيد فصار سالبًا').toBe(
        false,
      );
      expect(check.warehouse).toBe('الفرعي');
      expect((await mv.balances({ warehouse: 'الفرعي' }))[riceId] ?? 0).toBe(0);
    });

    it('زيادة صرفٍ يكفيها مجموع المستودعات لا رصيد مستودعه تُرفض', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 10)],
      });
      await mv.saveReceipt({
        warehouse: 'الفرعي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 500)],
      });
      await mv.saveIssue({
        warehouse: 'الرئيسي',
        recipientDisplay: 'ك',
        date: '2026-09-02',
        lines: [line(riceId, '1', 'أرز', 5)],
      });
      const issue = await docOf('issue');
      const check = await docs.saveEdit({
        doc: issue,
        rows: [row(riceId, '1', 'أرز', 50)],
        reason: 'زيادة',
        date: issue.date,
        warehouse: 'الرئيسي',
        party: issue.party,
      });
      expect(check.ok).toBe(false);
      expect((await mv.balances({ warehouse: 'الرئيسي' }))[riceId]).toBe(5);
    });

    it('زيادة تحويلٍ معلّق فوق رصيد المصدر تُرفض', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 20)],
      });
      const sent = await mv.saveTransfer({
        fromWarehouse: 'الرئيسي',
        toWarehouse: 'الفرعي',
        date: '2026-09-02',
        lines: [line(riceId, '1', 'أرز', 10)],
      });
      expect(sent.ok, sent.error).toBe(true);
      const transfer = await docOf('transfer');
      const check = await docs.saveEdit({
        doc: transfer,
        rows: [row(riceId, '1', 'أرز', 90)],
        reason: 'زيادة',
        date: transfer.date,
        warehouse: 'الرئيسي',
        party: 'الفرعي',
      });
      expect(check.ok).toBe(false);
      expect((await mv.balances({ warehouse: 'الرئيسي' }))[riceId]).toBe(10);
    });

    it('إلغاء تحويلٍ مُستلَم صُرف ما وصل به يُرفض', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 20)],
      });
      const sent = await mv.saveTransfer({
        fromWarehouse: 'الرئيسي',
        toWarehouse: 'الفرعي',
        date: '2026-09-02',
        lines: [line(riceId, '1', 'أرز', 20)],
      });
      await mv.receiveTransfer(sent.refNo);
      await mv.saveIssue({
        warehouse: 'الفرعي',
        recipientDisplay: 'ك',
        date: '2026-09-03',
        lines: [line(riceId, '1', 'أرز', 15)],
      });
      const transfer = await docOf('transfer');
      const check = await docs.cancel({ doc: transfer, reason: 'خطأ' });
      expect(check.ok, 'سحب الإلغاء رصيدًا صُرف في مستودع الاستلام').toBe(false);
      expect(check.warehouse).toBe('الفرعي');
      const transfers = await db.select(db.transfers).get();
      expect(transfers).toHaveLength(1);
      expect(transfers[0].status).toBe('RECEIVED');
    });

    it('مستودعٌ مجمَّد بأمر جرد لا يُعدَّل فيه سند ولا يُلغى', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [line(riceId, '1', 'أرز', 20)],
      });
      await db.into(db.stocktakes).insert(
        StocktakesCompanion.insert({
          id: 'st-1',
          orderNo: Value.of('ج-1'),
          warehouse: Value.of('الرئيسي'),
          freeze: Value.of(true),
          status: Value.of('COUNTING'),
        }),
      );
      const receipt = await docOf('receipt');
      const edit = await docs.saveEdit({
        doc: receipt,
        rows: [row(riceId, '1', 'أرز', 25)],
        reason: 'ت',
        date: receipt.date,
        warehouse: 'الرئيسي',
        party: receipt.party,
      });
      expect(edit.ok).toBe(false);
      expect(edit.error).toContain('مجمّد');
      expect((await docs.cancel({ doc: receipt, reason: 'ت' })).ok).toBe(false);
    });

    it('تعديل سند الوارد يُبقي تاريخ صلاحية الدفعة (M-8)', async () => {
      await mv.saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [
          new DocLineInput({
            itemId: riceId,
            itemCode: '1',
            itemName: 'أرز',
            unitName: 'كيس',
            factor: 1,
            qty: 20,
            expiryDate: '2027-01-31',
          }),
        ],
      });
      const receipt = await docOf('receipt');
      const lines = await docs.lines(DocKind.receipt, receipt.refNo);
      expect(lines).toHaveLength(1);
      expect(lines[0].expiryDate).toBe('2027-01-31');
      lines[0].qty = 22;
      const check = await docs.saveEdit({
        doc: receipt,
        rows: lines,
        reason: 'ت',
        date: receipt.date,
        warehouse: 'الرئيسي',
        party: receipt.party,
      });
      expect(check.ok).toBe(true);
      const receipts = await db.select(db.receipts).get();
      expect(receipts).toHaveLength(1);
      expect(receipts[0].expiryDate).toBe('2027-01-31');
    });
  });
});
