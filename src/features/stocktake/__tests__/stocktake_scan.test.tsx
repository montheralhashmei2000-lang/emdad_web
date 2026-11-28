// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AuthService,
  AuthServiceProvider,
} from '../../../core/security/auth_service';
import { SharedPreferences } from '../../../core/security/shared_prefs';
import { AppDatabaseProvider } from '../../../core/theme/imd_theme';
import { AppDatabase, ItemsCompanion } from '../../../data/db/app_database';
import { NativeDatabase, Value } from '../../../data/db/sqlite_driver';
import { CatalogRepo, ItemUnit } from '../../../data/repos/catalog_repo';
import { DocLineInput, MovementsRepo } from '../../../data/repos/movements_repo';
import {
  ScanCounted,
  ScanDebouncer,
  ScanNotInOrder,
  ScanUnknown,
  StocktakeScan,
} from '../../../domain/stocktake_scan';
import { ImdNav, ImdNavProvider } from '../../home/home_shell';
import { StocktakeScreen } from '../stocktake_screen';

describe('stocktake_scan_test', () => {
  const items = [
    { id: 'milk', code: 'M1', barcode: '6281000000011' },
    { id: 'rice', code: 'R1', barcode: '' },
    { id: 'oil', code: 'O1', barcode: '6281000000028' },
  ] as const;
  const lines: Readonly<Record<string, string>> = {
    milk: 'line-milk',
    rice: 'line-rice',
  };

  describe('المطابقة', () => {
    it('بالباركود ثم بكود الصنف (بلا حساسية لحالة الأحرف)', () => {
      const a = StocktakeScan.resolve(' 6281000000011 ', items, lines);
      expect(a).toBeInstanceOf(ScanCounted);
      const ac = a as ScanCounted;
      expect([ac.itemId, ac.lineId]).toEqual(['milk', 'line-milk']);

      const b = StocktakeScan.resolve('r1', items, lines);
      expect(b).toBeInstanceOf(ScanCounted);
      expect((b as ScanCounted).lineId).toBe('line-rice');
    });

    it('صنف غير مدرج في الأمر، وباركود مجهول', () => {
      const notIn = StocktakeScan.resolve('6281000000028', items, lines);
      expect(notIn).toBeInstanceOf(ScanNotInOrder);
      expect((notIn as ScanNotInOrder).itemId).toBe('oil');

      expect(StocktakeScan.resolve('999', items, lines)).toBeInstanceOf(
        ScanUnknown,
      );
    });

    it('المسحة تزيد أصغر وحدة وحدها', () => {
      expect(StocktakeScan.increment({ كرتون: 2 }, 'علبة')).toEqual({
        كرتون: 2,
        علبة: 1,
      });
      expect(StocktakeScan.increment({ كرتون: 2, علبة: 5 }, 'علبة')).toEqual({
        كرتون: 2,
        علبة: 6,
      });
    });
  });

  describe('منع العدّ المزدوج', () => {
    it('القراءة المتكررة والباركود أمام الكاميرا لا تُحتسب، وبعد إبعاده تُحتسب', () => {
      let now = new Date(2026, 8, 20, 10);
      const d = new ScanDebouncer({ clock: () => now });
      expect(d.accept('A')).toBe(true);
      now = new Date(now.getTime() + 300);
      expect(d.accept('A')).toBe(false);
      now = new Date(now.getTime() + 1000); // ما زال أمامها: المهلة امتدت
      expect(d.accept('A')).toBe(false);
      now = new Date(now.getTime() + 1500); // أُبعد ثم أُعيد
      expect(d.accept('A')).toBe(true);
    });

    it('باركود مختلف يُحتسب فورًا', () => {
      const d = new ScanDebouncer({ clock: () => new Date(2026, 0, 1) });
      expect(d.accept('A')).toBe(true);
      expect(d.accept('B')).toBe(true);
      expect(d.accept('A')).toBe(true);
    });
  });

  describe('شاشة الجرد', () => {
    let db: AppDatabase;
    let originalWidth: number;

    beforeEach(() => {
      originalWidth = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: 1600,
      });
      window.dispatchEvent(new Event('resize'));
      SharedPreferences.setMockInitialValues({});
      db = AppDatabase.forTesting(NativeDatabase.memory());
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

    it('مسح بقارئ USB يعدّ الصنف ويحفظه فورًا، ويضيف الصنف غير المدرج', async () => {
      const auth = new AuthService(db);
      await auth.createAdmin({
        username: 'admin',
        password: 'Test@12345',
        name: 'admin',
      });
      const catalog = new CatalogRepo(db);
      await catalog.saveWarehouse({ code: 'W1', name: 'الرئيسي' });
      const milk = await catalog.saveItem({
        code: 'M1',
        name: 'حليب',
        baseUnit: 'علبة',
        units: [
          new ItemUnit({ name: 'علبة', factor: 1, isBase: true }),
          new ItemUnit({ name: 'كرتون', factor: 12 }),
        ],
      });
      await db
        .update(db.items)
        .where((t) => t.id.equals(milk))
        .write(ItemsCompanion({ barcode: Value.of('6281000000011') }));
      await new MovementsRepo(db).saveReceipt({
        warehouse: 'الرئيسي',
        supplier: 'م',
        date: '2026-09-01',
        lines: [
          new DocLineInput({
            itemId: milk,
            itemCode: 'M1',
            itemName: 'حليب',
            unitName: 'علبة',
            factor: 1,
            qty: 30,
          }),
        ],
      });

      const nav = new ImdNav(
        () => {},
        () => 'stocktake',
      );
      render(
        <div dir="rtl">
          <AppDatabaseProvider db={db}>
            <AuthServiceProvider value={auth}>
              <ImdNavProvider nav={nav}>
                <StocktakeScreen />
              </ImdNavProvider>
            </AuthServiceProvider>
          </AppDatabaseProvider>
        </div>,
      );

      const createBtn = await screen.findByText(
        'إنشاء أمر الجرد وسحب الأرصدة الدفترية',
      );
      fireEvent.click(createBtn);

      const input = await screen.findByPlaceholderText(
        'امسح بقارئ USB أو اكتب كود الصنف ثم Enter…',
      );
      expect(input).toBeTruthy();

      // صنف عُرِّف بعد فتح الأمر فليس فيه: وُجد على الرف أثناء العد.
      await new CatalogRepo(db).saveItem({
        code: 'O1',
        name: 'زيت',
        baseUnit: 'علبة',
        units: [new ItemUnit({ name: 'علبة', factor: 1, isBase: true })],
      });
      // الشاشة تقرأ الأصناف عند فتحها؛ تبديل التبويب لا يعيد قراءتها، فالمسح نفسه يجب أن يجدها.

      // المسحة الأولى للحليب
      fireEvent.change(input, { target: { value: '6281000000011' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(async () => {
        const rows = await db.select(db.stocktakeLines).get();
        const m = rows.find((l) => l.itemCode === 'M1');
        expect(m?.countedQty).toBe(1);
      });

      // المسحة الثانية للحليب
      fireEvent.change(input, { target: { value: '6281000000011' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(async () => {
        const rows = await db.select(db.stocktakeLines).get();
        const m = rows.find((l) => l.itemCode === 'M1');
        expect(m?.countedQty).toBe(2);
      });

      // مسحة الصنف المكتشف O1 (بحرف صغير)
      fireEvent.change(input, { target: { value: 'o1' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(async () => {
        const rows = await db.select(db.stocktakeLines).get();
        const o = rows.find((l) => l.itemCode === 'O1');
        expect(o?.countedQty).toBe(1);
      });

      const saved = await db.select(db.stocktakeLines).get();
      const milkLine = saved.find((l) => l.itemCode === 'M1');
      expect(milkLine).toBeDefined();
      expect(
        milkLine!.countedQty,
        'مسحتان = علبتان، محفوظتان دون ضغط «حفظ العد»',
      ).toBe(2);
      const oilLine = saved.find((l) => l.itemCode === 'O1');
      expect(oilLine).toBeDefined();
      expect(oilLine!.discovered).toBe(true);
      expect(oilLine!.countedQty).toBe(1);
    });
  });
});
