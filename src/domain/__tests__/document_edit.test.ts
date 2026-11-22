import { describe, expect, it } from 'vitest';
import { DocumentContext, DocumentEdit, DocumentLine, DocumentType } from '../document_edit';

describe('document_edit_test', () => {
  describe('تعديل المستندات المحفوظة', () => {
    it('سند توريد معتمد: زيادة الكمية تضيف الفرق فقط', () => {
      const ctx = new DocumentContext({ type: DocumentType.receipt, status: 'COMPLETED' });
      const d = DocumentEdit.delta({
        context: ctx,
        before: [new DocumentLine({ itemId: 'rice', baseQty: 80 })],
        after: [new DocumentLine({ itemId: 'rice', baseQty: 120 })],
      });
      expect(d).toEqual({ rice: 40 });
    });

    it('سند صرف معتمد: زيادة الكمية تخصم الفرق', () => {
      const ctx = new DocumentContext({ type: DocumentType.issue, status: 'COMPLETED' });
      const d = DocumentEdit.delta({
        context: ctx,
        before: [new DocumentLine({ itemId: 'rice', baseQty: 10 })],
        after: [new DocumentLine({ itemId: 'rice', baseQty: 30 })],
      });
      expect(d).toEqual({ rice: -20 });
    });

    it('المسودة بلا أثر على الأرصدة', () => {
      const ctx = new DocumentContext({ type: DocumentType.receipt, status: 'DRAFT' });
      const d = DocumentEdit.delta({
        context: ctx,
        before: [new DocumentLine({ itemId: 'rice', baseQty: 10 })],
        after: [new DocumentLine({ itemId: 'rice', baseQty: 900 })],
      });
      expect(d).toEqual({});
    });

    it('إلغاء مرتجع صالح يعكس أثره', () => {
      const ctx = new DocumentContext({ type: DocumentType.returnDoc, status: 'COMPLETED' });
      const c = DocumentEdit.cancellation({
        context: ctx,
        lines: [new DocumentLine({ itemId: 'rice', baseQty: 5 })],
      });
      expect(c).toEqual({ rice: -5 });
    });

    it('مرتجع تالف لا يؤثر على الرصيد', () => {
      const ctx = new DocumentContext({
        type: DocumentType.returnDoc,
        status: 'COMPLETED',
        condition: 'تالفة',
      });
      expect(ctx.sign).toBe(0);
      expect(
        DocumentEdit.cancellation({
          context: ctx,
          lines: [new DocumentLine({ itemId: 'rice', baseQty: 5 })],
        }),
      ).toEqual({});
    });

    it('التحويل يُعدَّل وهو قيد الاستلام فقط وبلا أثر على الإجمالي', () => {
      const pending = new DocumentContext({ type: DocumentType.transfer, status: 'PENDING' });
      const received = new DocumentContext({ type: DocumentType.transfer, status: 'RECEIVED' });
      expect(pending.editable).toBe(true);
      expect(received.editable).toBe(false);
      expect(
        DocumentEdit.delta({
          context: pending,
          before: [new DocumentLine({ itemId: 'rice', baseQty: 15 })],
          after: [new DocumentLine({ itemId: 'rice', baseQty: 25 })],
        }),
      ).toEqual({});
    });

    it('حذف صنف وإضافة آخر يظهران في الفرق', () => {
      const ctx = new DocumentContext({ type: DocumentType.receipt, status: 'COMPLETED' });
      const d = DocumentEdit.delta({
        context: ctx,
        before: [new DocumentLine({ itemId: 'rice', baseQty: 40 })],
        after: [new DocumentLine({ itemId: 'oil', baseQty: 20 })],
      });
      expect(d).toEqual({ rice: -40, oil: 20 });
    });

    it('منع التعديل الذي يجعل الرصيد سالبًا', () => {
      const bad = DocumentEdit.check({
        delta: { rice: -150 },
        availableBaseQty: { rice: 100 },
      });
      expect(bad.ok).toBe(false);
      expect(bad.available).toBe(100);

      const good = DocumentEdit.check({
        delta: { rice: -80 },
        availableBaseQty: { rice: 100 },
      });
      expect(good.ok).toBe(true);
    });
  });
});
