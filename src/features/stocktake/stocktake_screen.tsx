import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { printDate, printNum } from '../../core/print/print_format';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdEmptyStateNoData } from '../../core/ui/imd_empty_state';
import {
  ImdCheckbox,
  ImdChipsRow,
  ImdDateField,
  ImdFld,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdSearchBar,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { arDay, nf } from '../../core/ui/imd_format';
import { ImdFit } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdScanner } from '../../core/ui/imd_scan';
import {
  ImdAlert,
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdGrid,
  ImdNote,
  ImdPage,
  ImdPageTitle,
  ImdPanel,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  imdConfirm,
  imdPrompt,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Category,
  Item,
  Stocktake,
  StocktakeLine,
  Warehouse,
} from '../../data/db/app_database';
import { TemplateKind } from '../../data/migration/excel_templates/excel_templates';
import { CatalogRepo, ItemUnit } from '../../data/repos/catalog_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { StocktakeRepo } from '../../data/repos/stocktake_repo';
import { PermAction } from '../../domain/access_control';
import { ApprovalBlocked } from '../../domain/maker_checker';
import { PrintForms } from '../../domain/print_forms';
import {
  ScanCounted,
  ScanNotInOrder,
  ScanUnknown,
  StocktakeScan,
  type ScanResult,
} from '../../domain/stocktake_scan';
import { StocktakeCarryNotice } from '../daily/carry_notice';
import { ExcelTemplatesButton } from '../excel_templates/excel_templates_dialog';
import {
  ImdBarcodeInput,
  ImdEntryTable,
  ImdWorkflowSteps,
  imdToday,
} from '../inventory/doc_kit';
import { StocktakeAnalysisTab } from './stocktake/stocktake_analysis_tab';
import {
  dartRound3,
  stocktakeDecisions,
  stocktakeSg,
  stocktakeStatuses,
  stocktakeStatusTone,
  stocktakeTypes,
  type StocktakeAnalysisEdit,
  type StocktakeAnalysisState,
} from './stocktake/stocktake_consts';

function tryParseDouble(raw: string): number | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function plainNum(v: number): string {
  const r = dartRound3(v);
  return r % 1 === 0 ? Math.trunc(r).toString() : r.toString();
}

function sameCountsMap(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || a[k] !== b[k]) {
      return false;
    }
  }
  return true;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface StocktakeScreenProps {
  /// create | count | analysis | approve | history — يُفتح عليه القادم من
  /// القائمة؛ `undefined` يعني الافتراضي («إنشاء أمر جرد»).
  readonly initialTab?: string;

  /// `true` ⇒ الشاشة فُتحت من بند شجرةٍ مباشر لا من باب «إدارة الجرد»
  /// الجامع، فيُخفى شريط التبويبات — التبويبة الواحدة هي الشاشة كلها.
  readonly standalone?: boolean;
}

/// إدارة الجرد المخزني — نقل `stocktake-center.js` بتبويباته الخمسة:
/// إنشاء أمر جرد · العد الفعلي · تحليل الفروقات · التسوية والاعتماد · سجل الجرد.
/// العد يُدخل بالوحدات (حتى ثلاث) ويُحوَّل لوحدة الأساس، والفرق يُسوَّى في رصيد
/// المستودع عند الاعتماد، وتجميد المستودع يمنع الحركات حتى الإغلاق أو الإلغاء.
export function StocktakeScreen({
  initialTab,
  standalone = false,
}: StocktakeScreenProps = {}) {
  const db = useAppDatabase();
  const auth = useAuthService();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);
  const repo = useMemo(() => (db ? new StocktakeRepo(db) : null), [db]);
  const perm = Perm.of(auth);
  const permRef = useRef(perm);
  permRef.current = perm;

  // متحكمات الحقول النصية
  const committeeRef = useRef<ImdTextController | null>(null);
  if (committeeRef.current === null) committeeRef.current = new ImdTextController();
  const committee = committeeRef.current;

  const notesRef = useRef<ImdTextController | null>(null);
  if (notesRef.current === null) notesRef.current = new ImdTextController();
  const notes = notesRef.current;

  const qRef = useRef<ImdTextController | null>(null);
  if (qRef.current === null) qRef.current = new ImdTextController();
  const qCtrl = qRef.current;

  const histQRef = useRef<ImdTextController | null>(null);
  if (histQRef.current === null) histQRef.current = new ImdTextController();
  const histQCtrl = histQRef.current;

  // إنشاء الأمر
  const [date, setDate] = useState<string>(() => imdToday());
  const [warehouse, setWarehouse] = useState<string>('');
  const [type, setType] = useState<string>('FULL');
  const [categoryId, setCategoryId] = useState<string>('');
  const [freeze, setFreeze] = useState<boolean>(true);

  // العد والتحليل والسجل
  const countsRef = useRef<Map<string, Map<string, ImdTextController>>>(new Map());
  const [addItemId, setAddItemId] = useState<string>('');
  const [onlyVar, setOnlyVar] = useState<boolean>(false);

  const [tab, setTab] = useState<string>(() => initialTab ?? 'create');
  const [cur, setCur] = useState<string>('');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [orders, setOrders] = useState<Stocktake[]>([]);
  const [lines, setLines] = useState<StocktakeLine[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [, setTick] = useState(0);

  const mountedRef = useRef(true);
  const prevInitialTabRef = useRef<string | undefined>(initialTab);

  /// العدّ: سطرٌ لم يُعدّ بعد = إضافة (`create`)، وتصحيح عدٍّ مسجَّل = `edit`.
  /// فمدخل البيانات (إضافة فقط) يعدّ ما لم يُعدّ، ولا يغيّر عدًّا سبقه إليه غيره؛
  /// ومن كان يملك `edit` يعدّ ويصحّح كما كان.
  /// وما عدَّه هو نفسه في هذه الجلسة يبقى له (المسح المتكرر يزيد عدّ الصنف ذاته).
  const countedHereRef = useRef<Set<string>>(new Set());

  // مراجع متزامنة للحالة لتفادي الإغلاقات القديمة داخل الدوال غير المتزامنة
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const curRef = useRef(cur);
  curRef.current = cur;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const warehousesRef = useRef(warehouses);
  warehousesRef.current = warehouses;
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const warehouseRef = useRef(warehouse);
  warehouseRef.current = warehouse;
  const dateRef = useRef(date);
  dateRef.current = date;
  const typeRef = useRef(type);
  typeRef.current = type;
  const categoryIdRef = useRef(categoryId);
  categoryIdRef.current = categoryId;
  const freezeRef = useRef(freeze);
  freezeRef.current = freeze;
  const addItemIdRef = useRef(addItemId);
  addItemIdRef.current = addItemId;

  const bump = useCallback(() => setTick((t) => t + 1), []);

  const canWriteOf = useCallback(
    (p: Perm) => p.admin || p.manage('stocktake'),
    [],
  );

  const canCountLineOf = useCallback(
    (p: Perm, l: StocktakeLine) =>
      p.has('stocktake', PermAction.edit) ||
      countedHereRef.current.has(l.id) ||
      (l.countedQty === null && p.has('stocktake', PermAction.create)),
    [],
  );

  const canCountAnyOf = useCallback(
    (p: Perm) =>
      p.has('stocktake', PermAction.edit) || p.has('stocktake', PermAction.create),
    [],
  );

  const canWrite = canWriteOf(perm);

  const itemById = useCallback((id: string): Item | null => {
    for (const it of itemsRef.current) {
      if (it.id === id) return it;
    }
    return null;
  }, []);

  /// `unitsOf(it)` — وحدات الصنف من الأكبر إلى الأصغر، ثلاث كحد أقصى.
  const unitsOf = useCallback(
    (l: StocktakeLine): ItemUnit[] => {
      const it = itemById(l.itemId);
      const units =
        it === null || catalog === null
          ? [new ItemUnit({ name: l.unitName.length === 0 ? 'وحدة' : l.unitName, factor: 1 })]
          : catalog.unitsDescending(it);
      return units.slice(0, 3);
    },
    [catalog, itemById],
  );

  const orderById = useCallback((): Stocktake | null => {
    const id = curRef.current;
    for (const o of ordersRef.current) {
      if (o.id === id) return o;
    }
    return null;
  }, []);

  const varOf = useCallback(
    (l: StocktakeLine): number | null =>
      l.countedQty === null ? null : dartRound3(l.countedQty - l.systemQty),
    [],
  );

  const orderLabel = useCallback((o: Stocktake): string => {
    const no = o.orderNo.length === 0 ? `#${o.id.slice(0, 6)}` : o.orderNo;
    const wh = o.warehouse.length === 0 ? 'بدون مستودع' : o.warehouse;
    const st =
      o.status !== 'COUNTING' ? ` (${stocktakeStatuses[o.status] ?? o.status})` : '';
    return `${no} — ${wh} — ${o.date}${st}`;
  }, []);

  /// `loadBase()`
  const load = useCallback(async () => {
    if (!catalog || !repo) {
      if (mountedRef.current) setLoading(false);
      return;
    }
    const scope = permRef.current.scope;
    const whs = await catalog.warehouses({ scope });
    const cats = await catalog.categories();
    const allItems = await catalog.items();
    const allOrders = await repo.sessions();
    if (!mountedRef.current) return;

    warehousesRef.current = whs;
    categoriesRef.current = cats;
    itemsRef.current = allItems;
    ordersRef.current = allOrders;

    setWarehouses(whs);
    setCategories(cats);
    setItems(allItems);
    setOrders(allOrders);

    if (warehouseRef.current.length === 0 && whs.length > 0) {
      warehouseRef.current = whs[0].name;
      setWarehouse(whs[0].name);
    }
    if (
      curRef.current.length > 0 &&
      !allOrders.some((o) => o.id === curRef.current)
    ) {
      curRef.current = '';
      setCur('');
    }
    setLoading(false);
  }, [catalog, repo]);

  /// `loadLines(id)`
  const loadLines = useCallback(async () => {
    if (!repo || curRef.current.length === 0) {
      linesRef.current = [];
      setLines([]);
      return;
    }
    const rows = await repo.lines(curRef.current);
    rows.sort((a, b) => compareCodeUnits(a.itemCode, b.itemCode));
    if (!mountedRef.current) return;

    for (const m of countsRef.current.values()) {
      for (const ctrl of m.values()) {
        ctrl.dispose();
      }
    }
    countsRef.current.clear();

    for (const l of rows) {
      const saved = StocktakeRepo.countsOf(l);
      const uList = unitsOf(l);
      // سطر عُدَّ قبل تفصيل الوحدات: تُفكَّك كميته على الوحدات للعرض.
      const shown =
        Object.keys(saved).length === 0 && l.countedQty !== null
          ? StocktakeRepo.split(l.countedQty, uList)
          : saved;
      const map = new Map<string, ImdTextController>();
      for (const u of uList) {
        const val = shown[u.name];
        map.set(
          u.name,
          new ImdTextController(val === undefined ? '' : plainNum(val)),
        );
      }
      countsRef.current.set(l.id, map);
    }

    linesRef.current = rows;
    setLines(rows);
  }, [repo, unitsOf]);

  // ───────── 1) إنشاء أمر جرد ─────────
  /// `createOrder()`
  const createOrder = useCallback(async () => {
    if (!repo) return;
    if (!permRef.current.guard('stocktake', PermAction.create)) return;
    const wh = warehouseRef.current;
    if (wh.length === 0) {
      showImdToast('✖ اختر المستودع', { error: true });
      return;
    }
    const t = typeRef.current;
    const catId = categoryIdRef.current;
    if (t === 'PARTIAL' && catId.length === 0) {
      showImdToast('✖ اختر التصنيف للجرد الجزئي', { error: true });
      return;
    }
    const dup = await repo.openOrderOf(wh);
    if (dup !== null) {
      if (mountedRef.current) {
        showImdToast(`✖ يوجد أمر جرد مفتوح لهذا المستودع: ${dup.orderNo}`, {
          error: true,
        });
      }
      return;
    }
    const catName =
      categoriesRef.current.find((x) => x.id === catId)?.name ?? '';
    setBusy(true);
    const id = await repo.createOrder({
      warehouse: wh,
      date: dateRef.current,
      type: t,
      categoryId: catId,
      categoryName: catName,
      committee: committee.text.trim(),
      freeze: freezeRef.current,
      notes: notes.text.trim(),
      createdBy: permRef.current.email,
    });
    await load();
    if (!mountedRef.current) return;
    const created = ordersRef.current.find((o) => o.id === id) ?? null;
    curRef.current = id;
    tabRef.current = 'count';
    setBusy(false);
    setCur(id);
    setTab('count');
    await loadLines();
    if (mountedRef.current) {
      showImdToast(
        `✔ أُنشئ أمر الجرد ${created?.orderNo ?? ''} — ${nf(created?.itemsCount ?? 0)} صنف`,
      );
    }
  }, [committee, load, loadLines, notes, repo]);

  // ───────── 2) العد الفعلي ─────────
  /// `saveCount()`
  const saveCount = useCallback(async () => {
    if (!repo) return;
    if (curRef.current.length === 0) {
      showImdToast('✖ اختر أمر الجرد', { error: true });
      return;
    }
    if (!canCountAnyOf(permRef.current)) {
      permRef.current.guard('stocktake', PermAction.create);
      return;
    }
    let n = 0;
    let denied = 0;
    for (const l of linesRef.current) {
      const units = unitsOf(l);
      const entered: Record<string, number> = {};
      const ctrls = countsRef.current.get(l.id);
      for (const u of units) {
        const t = ctrls?.get(u.name)?.text.trim() ?? '';
        if (t.length === 0) continue;
        entered[u.name] = tryParseDouble(t) ?? 0;
      }
      const before = StocktakeRepo.countsOf(l);
      if (Object.keys(entered).length === 0 && l.countedQty === null) continue;
      if (sameCountsMap(entered, before)) continue;
      if (!canCountLineOf(permRef.current, l)) {
        denied++;
        continue;
      }
      const factors: Record<string, number> = {};
      for (const u of units) {
        factors[u.name] = u.factor;
      }
      await repo.saveCount({
        lineId: l.id,
        countsByUnit: entered,
        factors,
      });
      countedHereRef.current.add(l.id);
      n++;
    }
    if (!mountedRef.current) return;
    if (denied > 0) {
      showImdToast(
        `⚠ لم يُغيَّر ${nf(denied)} صنف سبق عدّه — تصحيح العد المسجَّل يتطلب صلاحية التعديل`,
        { error: true },
      );
    }
    if (n === 0) {
      if (denied === 0) showImdToast('لا توجد تغييرات للحفظ');
      return;
    }
    showImdToast(`✔ حُفظ العد الفعلي (${nf(n)} صنف)`);
    await loadLines();
  }, [canCountAnyOf, canCountLineOf, loadLines, repo, unitsOf]);

  /// `addItem()` — إضافة صنف مكتشف غير مدرج في الأمر.
  const addItem = useCallback(async () => {
    if (!repo) return;
    if (curRef.current.length === 0) {
      showImdToast('✖ اختر أمر الجرد أولًا', { error: true });
      return;
    }
    if (!canCountAnyOf(permRef.current)) {
      permRef.current.guard('stocktake', PermAction.create);
      return;
    }
    const it = itemById(addItemIdRef.current);
    if (it === null) {
      showImdToast('✖ اختر الصنف', { error: true });
      return;
    }
    await repo.addDiscoveredItem({
      sessionId: curRef.current,
      item: it,
      warehouse: orderById()?.warehouse ?? '',
    });
    await load();
    await loadLines();
    if (mountedRef.current) {
      addItemIdRef.current = '';
      setAddItemId('');
      showImdToast(`✔ أُضيف الصنف «${it.name}» إلى الجرد`);
    }
  }, [canCountAnyOf, itemById, load, loadLines, orderById, repo]);

  /// عدّ بالمسح: مسحة الباركود = قطعة واحدة بأصغر وحدات الصنف، وتُحفظ فورًا
  /// (العدّ بالمسح طويل، ولا يصح أن يضيع إن أُغلقت الشاشة قبل «حفظ العد»).
  /// الصنف غير المدرج في الأمر يُضاف صنفًا مكتشفًا ثم يُعدّ. يُرجع سطر النتيجة.
  const onScan = useCallback(
    async (code: string): Promise<string> => {
      if (!repo) return '✖ اختر أمر جرد مفتوحًا لديك صلاحية العد فيه';
      const o = orderById();
      if (o === null || o.status !== 'COUNTING' || !canWriteOf(permRef.current)) {
        return '✖ اختر أمر جرد مفتوحًا لديك صلاحية العد فيه';
      }
      if (!canCountAnyOf(permRef.current)) {
        return '✖ لا تملك صلاحية العدّ في الجرد';
      }

      const resolve = (): ScanResult => {
        const lineByItem: Record<string, string> = {};
        for (const l of linesRef.current) {
          lineByItem[l.itemId] = l.id;
        }
        return StocktakeScan.resolve(
          code,
          itemsRef.current.map((it) => ({
            id: it.id,
            code: it.code,
            barcode: it.barcode,
          })),
          lineByItem,
        );
      };

      let result = resolve();
      if (result instanceof ScanUnknown) {
        // صنف عُرِّف بعد فتح الشاشة (من شاشة أخرى أو وصل بالمزامنة): إعادة قراءة مرة واحدة.
        await load();
        result = resolve();
      }
      if (result instanceof ScanUnknown) {
        return `✖ الباركود «${code}» غير معرّف لأي صنف`;
      }
      if (result instanceof ScanNotInOrder) {
        const it = itemById(result.itemId);
        if (it === null) return `✖ الباركود «${code}» غير معرّف لأي صنف`;
        await repo.addDiscoveredItem({
          sessionId: curRef.current,
          item: it,
          warehouse: o.warehouse,
        });
        await load();
        await loadLines();
        const foundLine = linesRef.current.find((l) => l.itemId === it.id) ?? null;
        if (foundLine === null) {
          return `✖ تعذّر إضافة «${it.name}» إلى الجرد`;
        }
        result = new ScanCounted(it.id, foundLine.id);
      }

      const counted = result as ScanCounted;
      const line = linesRef.current.find((l) => l.id === counted.lineId);
      if (!line) return `✖ تعذّر العثور على الصنف في الجرد`;
      if (!canCountLineOf(permRef.current, line)) {
        return `✖ «${line.itemName}» سبق عدّه — تصحيح العد يتطلب صلاحية التعديل`;
      }

      const units = unitsOf(line);
      const ctrls = countsRef.current.get(line.id);
      const current: Record<string, number> = {};
      for (const u of units) {
        const txt = ctrls?.get(u.name)?.text.trim() ?? '';
        if (txt.length > 0) {
          current[u.name] = tryParseDouble(txt) ?? 0;
        }
      }
      const smallest = units[units.length - 1];
      const next = StocktakeScan.increment(current, smallest.name);
      const factors: Record<string, number> = {};
      for (const u of units) {
        factors[u.name] = u.factor;
      }
      await repo.saveCount({
        lineId: line.id,
        countsByUnit: next,
        factors,
      });
      countedHereRef.current.add(line.id);
      if (!mountedRef.current) return '';

      const smallestCtrl = ctrls?.get(smallest.name);
      if (smallestCtrl) {
        imdSetText(smallestCtrl, plainNum(next[smallest.name]));
      }
      bump();

      const freshRows = await repo.lines(curRef.current);
      const fresh = freshRows.find((l) => l.id === line.id);
      if (!mountedRef.current) return '';
      if (fresh) {
        const updated = linesRef.current.map((l) =>
          l.id === fresh.id ? fresh : l,
        );
        linesRef.current = updated;
        setLines(updated);
      }
      const discovered = line.discovered ? ' (صنف مكتشف)' : '';
      return `✔ ${line.itemName}${discovered}: ${nf(next[smallest.name])} ${smallest.name}`;
    },
    [
      bump,
      canCountAnyOf,
      canCountLineOf,
      canWriteOf,
      itemById,
      load,
      loadLines,
      orderById,
      repo,
      unitsOf,
    ],
  );

  /// `printBlank()` — استمارة عد فارغة.
  const printBlank = useCallback(async () => {
    if (!db) return;
    if (!permRef.current.guard('stocktake', 'print')) return;
    const o = orderById();
    if (o === null) {
      showImdToast('✖ اختر أمر الجرد أولًا', { error: true });
      return;
    }
    const layout = await new SettingsRepo(db).printLayoutFor(
      PrintForms.stocktakeSheet,
    );
    let i = 0;
    await DocumentPdf.printDoc({
      doc: new PrintDoc({
        title: 'استمارة جرد فعلي',
        headers: [
          'م',
          'الكود',
          'الصنف',
          'الوحدات',
          'الفعلي 1',
          'الفعلي 2',
          'الفعلي 3',
        ],
        columnFlex: [1, 2, 6, 3, 2, 2, 2],
        rows: linesRef.current.map((l) => [
          nf(++i),
          l.itemCode,
          l.itemName,
          unitsOf(l)
            .map((u) => u.name)
            .join(' / '),
          '',
          '',
          '',
        ]),
        leftValues: { date: o.date, refNo: o.orderNo, entryNo: o.orderNo },
        fieldValues: {
          warehouse: o.warehouse,
          party: o.committee,
          notes: stocktakeTypes[o.type] ?? o.type,
        },
      }),
      layout,
    });
  }, [db, orderById, unitsOf]);

  // ───────── 3) تحليل الفروقات ─────────
  /// `saveAnalysis()`
  const saveAnalysis = useCallback(
    async (edits: Readonly<Record<string, StocktakeAnalysisEdit>>) => {
      if (!repo || curRef.current.length === 0) return;
      if (!permRef.current.guard('stocktake', PermAction.edit)) return;
      let n = 0;
      for (const l of linesRef.current) {
        const e = edits[l.id];
        if (e === undefined) continue;
        if (e[0] === l.reason && e[1] === l.decision) continue;
        await repo.setDecision({ lineId: l.id, decision: e[1], reason: e[0] });
        n++;
      }
      if (!mountedRef.current) return;
      if (n === 0) {
        showImdToast('لا توجد تغييرات للحفظ');
        return;
      }
      showImdToast(`✔ حُفظت الأسباب والقرارات (${nf(n)})`);
      await loadLines();
    },
    [loadLines, repo],
  );

  /// طباعة أمر جرد — في أي مرحلة، بفروقٍ أو بدونها.
  const printOrder = useCallback(
    async (
      mode: string,
      opts?: {
        readonly order?: Stocktake;
        readonly lines?: readonly StocktakeLine[];
      },
    ) => {
      if (!db) return;
      if (!permRef.current.guard('stocktake', 'print')) return;
      const o = opts?.order ?? orderById();
      if (o === null) {
        showImdToast('✖ اختر أمر الجرد أولًا', { error: true });
        return;
      }
      const all = opts?.lines ?? linesRef.current;
      const withVar = all.filter(
        (l) => l.countedQty !== null && varOf(l) !== 0,
      );
      const picked =
        mode === 'variance'
          ? withVar
          : mode === 'settle'
            ? withVar.filter(
                (l) => (l.decision.length === 0 ? 'ADJUST' : l.decision) === 'ADJUST',
              )
            : all;
      const matched = mode !== 'full' && picked.length === 0;
      const rows = matched ? all : picked;
      const counted = all.filter((l) => l.countedQty !== null).length;
      const summary =
        `الأصناف: ${printNum(all.length)} — المعدود: ${printNum(counted)} — بها فروقات: ` +
        `${printNum(withVar.length)} — مطابقة: ${printNum(counted - withVar.length)} — لم تُعد: ${printNum(all.length - counted)}`;
      const title =
        mode === 'variance'
          ? 'تقرير فروقات الجرد'
          : mode === 'settle'
            ? o.status === 'CLOSED'
              ? 'محضر التسوية المعتمدة'
              : 'محضر التسوية قبل الاعتماد'
            : 'محضر الجرد الفعلي';
      const layout = await new SettingsRepo(db).printLayoutFor(
        mode === 'variance'
          ? PrintForms.stocktakeDiff
          : PrintForms.stocktakeRecord,
      );

      let i = 0;
      const qty = (l: StocktakeLine, v: number): string => {
        const parts = Object.entries(StocktakeRepo.split(v, unitsOf(l))).filter(
          ([, val]) => val !== 0,
        );
        return parts.length === 0
          ? `${printNum(0)} ${l.unitName}`
          : parts.map(([k, val]) => `${printNum(val)} ${k}`).join(' و');
      };

      const diffText = (l: StocktakeLine): string => {
        const v = varOf(l);
        if (v === null) return '—';
        if (v === 0) return 'مطابق';
        return `${v > 0 ? '+' : '-'}${printNum(Math.abs(v))} ${l.unitName}`;
      };

      const notesParts = [
        stocktakeTypes[o.type] ?? o.type,
        stocktakeStatuses[o.status] ?? o.status,
      ];
      if (o.closedDate.length > 0) {
        notesParts.push(`أُغلق ${printDate(o.closedDate)}`);
      }

      await DocumentPdf.printDoc({
        doc: new PrintDoc({
          title,
          headers: [
            'م',
            'الكود',
            'الصنف',
            'الدفتري',
            'الفعلي',
            'الفرق',
            'السبب',
            'القرار',
          ],
          columnFlex: [1, 2, 5, 3, 3, 2, 3, 3],
          rows: rows.map((l) => {
            const dec = l.decision.length === 0 ? 'ADJUST' : l.decision;
            return [
              printNum(++i),
              l.itemCode,
              l.discovered ? `${l.itemName} (مكتشف)` : l.itemName,
              qty(l, l.systemQty),
              l.countedQty === null ? 'لم يُعد' : qty(l, l.countedQty),
              diffText(l),
              l.reason.length === 0 ? '—' : l.reason,
              (varOf(l) ?? 0) === 0
                ? '—'
                : (stocktakeDecisions[dec] ?? l.decision),
            ];
          }),
          footerNote: matched
            ? `${summary}\nمطابق: لا فروقات في هذا الأمر.`
            : summary,
          leftValues: { date: o.date, refNo: o.orderNo, entryNo: o.orderNo },
          fieldValues: {
            warehouse: o.warehouse,
            party: o.committee,
            notes: notesParts.join(' — '),
          },
        }),
        layout,
      });
    },
    [db, orderById, unitsOf, varOf],
  );

  /// عرض أمر جرد من السجل بأصنافه — اطلاعٌ وطباعة، لا انتقالٌ إلى تبويبٍ آخر.
  const viewOrder = useCallback(
    async (o: Stocktake) => {
      if (!repo) return;
      const orderLines = await repo.lines(o.id);
      if (!mountedRef.current) return;
      const withVar = orderLines.filter(
        (l) => l.countedQty !== null && varOf(l) !== 0,
      ).length;
      const diffLabel = (l: StocktakeLine): string => {
        const v = varOf(l);
        return v === null ? '—' : v === 0 ? 'مطابق' : stocktakeSg(v);
      };

      await showImdModal<void>({
        title: `أمر الجرد ${o.orderNo.length === 0 ? `#${o.id.slice(0, 6)}` : o.orderNo}`,
        icon: 'clipboard',
        maxWidth: 1000,
        builder: () => (
          <div className="flex flex-col items-stretch">
            <ImdChipsRow bottom={8}>
              <ImdChip
                label={o.warehouse.length === 0 ? '—' : o.warehouse}
                tone={ImdTone.off}
                icon="warehouse"
              />
              <ImdChip
                label={stocktakeTypes[o.type] ?? o.type}
                tone={ImdTone.code}
              />
              <ImdChip
                label={stocktakeStatuses[o.status] ?? o.status}
                tone={stocktakeStatusTone(o.status)}
              />
              <ImdChip
                label={`الأصناف: ${nf(orderLines.length)}`}
                tone={ImdTone.off}
              />
              <ImdChip
                label={`بها فروقات: ${nf(withVar)}`}
                tone={withVar === 0 ? ImdTone.ok : ImdTone.err}
              />
            </ImdChipsRow>
            <ImdTable
              columns={[
                new ImdCol('الكود'),
                new ImdCol('الصنف'),
                new ImdCol('الدفتري', { numeric: true }),
                new ImdCol('الفعلي', { numeric: true }),
                new ImdCol('الفرق', { numeric: true }),
                new ImdCol('السبب'),
                new ImdCol('القرار'),
              ]}
              rowKeys={orderLines.map((l) => l.id)}
              pageSize={50}
              empty="لا أصناف في هذا الأمر"
              rows={orderLines.map((l) => {
                const dec = l.decision.length === 0 ? 'ADJUST' : l.decision;
                return [
                  <span key="c">{l.itemCode}</span>,
                  <span key="n">{l.itemName}</span>,
                  <span key="s">{`${nf(l.systemQty)} ${l.unitName}`}</span>,
                  <span key="a">
                    {l.countedQty === null
                      ? 'لم يُعد'
                      : `${nf(l.countedQty)} ${l.unitName}`}
                  </span>,
                  <span key="d">{diffLabel(l)}</span>,
                  <span key="r">{l.reason.length === 0 ? '—' : l.reason}</span>,
                  <span key="dec">
                    {(varOf(l) ?? 0) === 0
                      ? '—'
                      : (stocktakeDecisions[dec] ?? l.decision)}
                  </span>,
                ];
              })}
            />
          </div>
        ),
        actions: (ctx) => [
          <ImdButtonOutline
            key="close"
            label="إغلاق"
            onPressed={() => ctx.close()}
          />,
          <ImdButtonOutline
            key="var"
            label="تقرير الفروقات"
            icon="printer"
            onPressed={() => {
              void printOrder('variance', { order: o, lines: orderLines });
            }}
          />,
          <ImdButton
            key="print"
            label={
              o.status === 'CLOSED'
                ? 'طباعة محضر التسوية'
                : 'طباعة محضر الجرد'
            }
            icon="printer"
            onPressed={() => {
              void printOrder(o.status === 'CLOSED' ? 'settle' : 'full', {
                order: o,
                lines: orderLines,
              });
            }}
          />,
        ],
      });
    },
    [printOrder, repo, varOf],
  );

  // ───────── 4) التسوية والاعتماد ─────────
  /// `approve()`
  const approve = useCallback(async () => {
    if (!repo) return;
    const o = orderById();
    if (o === null) return;
    if (!permRef.current.guard('stocktake', PermAction.approve)) return;
    const counted = linesRef.current.filter((l) => l.countedQty !== null);
    const adjust = counted.filter(
      (l) =>
        varOf(l) !== 0 &&
        (l.decision.length === 0 ? 'ADJUST' : l.decision) === 'ADJUST',
    );
    if (counted.some((l) => varOf(l) !== 0 && l.decision === 'RECOUNT')) {
      showImdToast('✖ توجد أصناف بقرار إعادة العد', { error: true });
      return;
    }
    const ok = await imdConfirm(
      `اعتماد التسوية سيعدّل أرصدة ${nf(adjust.length)} صنف ويغلق أمر الجرد ${o.orderNo}. متابعة؟`,
      { ok: 'اعتماد' },
    );
    if (!ok) return;
    try {
      await repo.approve({
        sessionId: curRef.current,
        approvedBy: permRef.current.email,
        exempt: permRef.current.admin,
      });
    } catch (e) {
      if (e instanceof ApprovalBlocked) {
        if (mountedRef.current) {
          showImdToast(`✖ ${e.message}`, { error: true });
        }
        return;
      }
      throw e;
    }
    await load();
    await loadLines();
    if (mountedRef.current) {
      tabRef.current = 'history';
      setTab('history');
      showImdToast('✔ اعتُمدت التسوية وأُغلق أمر الجرد');
    }
  }, [load, loadLines, orderById, repo, varOf]);

  /// `cancelOrder()`
  const cancelOrder = useCallback(async () => {
    if (!repo) return;
    const o = orderById();
    if (o === null) return;
    if (!permRef.current.guard('stocktake', PermAction.delete)) return;
    const why = await imdPrompt(`سبب إلغاء أمر الجرد ${o.orderNo}:`, {
      ok: 'إلغاء الأمر',
    });
    if (why === null) return;
    await repo.cancelOrder({
      sessionId: curRef.current,
      reason: why.trim(),
      cancelledBy: permRef.current.email,
    });
    await load();
    if (mountedRef.current) {
      curRef.current = '';
      tabRef.current = 'history';
      setCur('');
      setTab('history');
      showImdToast('✔ أُلغي أمر الجرد ورُفع تجميد المستودع');
    }
  }, [load, orderById, repo]);

  // تسجيل اختصارات الشاشة (Ctrl+S و F5) والتحميل الابتدائي
  const saveCountRef = useRef(saveCount);
  saveCountRef.current = saveCount;
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    mountedRef.current = true;
    screenActions?.register({
      onSave: () => {
        if (mountedRef.current && tabRef.current === 'count') {
          void saveCountRef.current();
        }
      },
      onRefresh: () => {
        if (mountedRef.current) {
          void loadRef.current();
        }
      },
    });
    void loadRef.current();

    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      committee.dispose();
      notes.dispose();
      qCtrl.dispose();
      histQCtrl.dispose();
      for (const m of countsRef.current.values()) {
        for (const ctrl of m.values()) {
          ctrl.dispose();
        }
      }
      countsRef.current.clear();
    };
  }, [committee, histQCtrl, notes, qCtrl, screenActions]);

  // متابعة تغيير initialTab عند التنقل بين بنود الشجرة
  useEffect(() => {
    if (prevInitialTabRef.current !== initialTab && initialTab !== undefined) {
      prevInitialTabRef.current = initialTab;
      tabRef.current = initialTab;
      setTab(initialTab);
      if (initialTab !== 'create' && initialTab !== 'history') {
        void loadLines();
      }
    } else {
      prevInitialTabRef.current = initialTab;
    }
  }, [initialTab, loadLines]);

  const order = orderById();
  const openOrders = useMemo(
    () => orders.filter((o) => o.status === 'COUNTING'),
    [orders],
  );

  /// منتقي أمر الجرد أعلى التبويبات (`orderPicker`).
  const orderPicker = useCallback(
    ({ onlyOpen }: { readonly onlyOpen: boolean }): ReactNode => {
      const list = onlyOpen ? openOrders : orders;
      return (
        <ImdFit width={340}>
          <ImdLabeled label="أمر الجرد:" size={11}>
            <ImdSelect<string>
              hint="— اختر أمر الجرد —"
              items={list.map((o) => [o.id, orderLabel(o)] as const)}
              value={list.some((o) => o.id === cur) ? cur : ''}
              onChanged={(v) => {
                const nextId = v ?? '';
                curRef.current = nextId;
                setCur(nextId);
                void loadLines();
              }}
            />
          </ImdLabeled>
        </ImdFit>
      );
    },
    [cur, loadLines, openOrders, orderLabel, orders],
  );

  const renderSumCell = (label: string, value: string): ReactNode => (
    <div
      className="flex flex-col items-start rounded-[10px] border"
      style={{
        padding: '10px 12px',
        backgroundColor: c.bg.css,
        borderColor: c.line.css,
      }}
    >
      <span style={{ fontSize: 12, color: c.muted.css }}>{label}</span>
      <span
        style={{
          fontSize: 18,
          fontWeight: 700,
          color: c.text.css,
        }}
      >
        {value}
      </span>
    </div>
  );

  const renderCreateTab = (): ReactNode => {
    const w = canWrite;
    return (
      <ImdGrid columns={2} minItemWidth={340}>
        <ImdPanel title="أمر جرد جديد" icon="plus-square">
          <div className="flex flex-col items-stretch">
            {!w && (
              <ImdNote text="عرض فقط — إنشاء أوامر الجرد يتطلب صلاحية." />
            )}
            <ImdLabeled label="المستودع:">
              <ImdSelect<string>
                items={warehouses.map(
                  (x) =>
                    [
                      x.name,
                      x.code.length === 0 ? x.name : `${x.code} — ${x.name}`,
                    ] as const,
                )}
                value={warehouse}
                onChanged={
                  w
                    ? (v) => {
                        const next = v ?? '';
                        warehouseRef.current = next;
                        setWarehouse(next);
                      }
                    : null
                }
              />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdLabeled label="نوع الجرد:">
              <ImdSelect<string>
                items={Object.entries(stocktakeTypes).map(
                  ([k, v]) => [k, v] as const,
                )}
                value={type}
                onChanged={
                  w
                    ? (v) => {
                        const next = v ?? 'FULL';
                        typeRef.current = next;
                        setType(next);
                        if (next !== 'PARTIAL') {
                          categoryIdRef.current = '';
                          setCategoryId('');
                        }
                      }
                    : null
                }
              />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdLabeled label="التصنيف (للجرد الجزئي):">
              <ImdSelect<string>
                hint="كل التصنيفات"
                items={categories.map((cat) => [cat.id, cat.name] as const)}
                value={categoryId}
                onChanged={
                  w && type === 'PARTIAL'
                    ? (v) => {
                        const next = v ?? '';
                        categoryIdRef.current = next;
                        setCategoryId(next);
                      }
                    : null
                }
              />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdLabeled label="تاريخ البدء:">
              <ImdDateField
                value={date}
                onChanged={(v) => {
                  dateRef.current = v;
                  setDate(v);
                }}
                enabled={w}
              />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdLabeled label="أعضاء اللجنة:">
              <ImdFld
                controller={committee}
                enabled={w}
                hint="أسماء أعضاء اللجنة (مفصولين بفاصلة)"
              />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdCheckbox
              value={freeze}
              label="تجميد المستودع (منع الحركات حتى الاعتماد)"
              onChanged={
                w
                  ? (v) => {
                      freezeRef.current = v;
                      setFreeze(v);
                    }
                  : null
              }
            />
            <div className="h-[10px]" />
            <ImdLabeled label="ملاحظات:">
              <ImdFld controller={notes} enabled={w} />
            </ImdLabeled>
            <div className="h-[14px]" />
            <ImdButton
              label="إنشاء أمر الجرد وسحب الأرصدة الدفترية"
              icon="check-circle"
              expand={true}
              busy={busy}
              onPressed={w && !busy ? () => void createOrder() : null}
            />
          </div>
        </ImdPanel>

        <ImdPanel title="أوامر الجرد قيد التنفيذ" icon="hourglass">
          <ImdTable
            columns={[
              new ImdCol('رقم الأمر'),
              new ImdCol('المستودع'),
              new ImdCol('النوع'),
              new ImdCol('التاريخ'),
              new ImdCol('تجميد'),
            ]}
            rowKeys={openOrders.map((o) => o.id)}
            pageSize={50}
            empty="لا توجد أوامر جرد مفتوحة"
            onRowTap={(i) => {
              const target = openOrders[i];
              if (!target) return;
              curRef.current = target.id;
              tabRef.current = 'count';
              setCur(target.id);
              setTab('count');
              void loadLines();
            }}
            rows={openOrders.map((o) => [
              <span key="no" style={{ fontWeight: 700 }}>
                {o.orderNo.length === 0 ? '—' : o.orderNo}
              </span>,
              <span key="wh">{o.warehouse.length === 0 ? '—' : o.warehouse}</span>,
              <span key="type">{stocktakeTypes[o.type] ?? o.type}</span>,
              <span key="date">{arDay(o.date)}</span>,
              o.freeze ? (
                <ImdChip key="frz" label="مجمّد" tone={ImdTone.pend} />
              ) : (
                <span key="frz">—</span>
              ),
            ])}
          />
        </ImdPanel>
      </ImdGrid>
    );
  };

  const renderCountRow = (l: StocktakeLine, open: boolean): ReactNode[] => {
    const units = unitsOf(l);
    const cells: ReactNode[] = [
      ImdEntryTable.textCell(
        <span style={{ fontWeight: 700 }}>
          {l.itemCode.length === 0 ? '—' : l.itemCode}
        </span>,
      ),
      ImdEntryTable.textCell(<span>{l.itemName}</span>),
    ];
    const lineCtrls = countsRef.current.get(l.id);
    for (let i = 0; i < 3; i++) {
      if (i >= units.length) {
        cells.push(
          ImdEntryTable.textCell(<span>—</span>),
          ImdEntryTable.cell(<span />),
        );
        continue;
      }
      const u = units[i];
      let ctrl = lineCtrls?.get(u.name);
      if (!ctrl) {
        ctrl = new ImdTextController();
        if (lineCtrls) {
          lineCtrls.set(u.name, ctrl);
        }
      }
      cells.push(
        ImdEntryTable.textCell(
          <span>
            {u.factor === 1 ? u.name : `${u.name} ×${nf(u.factor)}`}
          </span>,
        ),
        ImdEntryTable.cell(
          <ImdFld
            controller={ctrl}
            number={true}
            dense={true}
            enabled={open}
          />,
        ),
      );
    }
    return cells;
  };

  const renderCountTab = (): ReactNode => {
    const o = order;
    const open = o?.status === 'COUNTING' && canWrite;
    const q = qCtrl.text.trim().toLowerCase();
    const rows = lines.filter(
      (l) =>
        q.length === 0 ||
        l.itemCode.toLowerCase().includes(q) ||
        l.itemName.toLowerCase().includes(q),
    );
    const done = lines.filter((l) => l.countedQty !== null).length;
    const inList = new Set(lines.map((l) => l.itemId));

    return (
      <div className="flex flex-col items-stretch">
        <ImdPanel>
          <div className="flex flex-col items-stretch">
            <div className="flex flex-wrap items-end gap-[10px]">
              {orderPicker({ onlyOpen: true })}
              <ImdButtonOutline
                label="طباعة استمارة الجرد (فارغة)"
                icon="printer"
                onPressed={() => {
                  void printBlank();
                }}
              />
            </div>
            <div className="h-[10px]" />
            <div className="flex flex-wrap items-end gap-[10px]">
              <ImdFit width={340}>
                <ImdLabeled label="إضافة صنف مكتشف:" size={11}>
                  <ImdSelect<string>
                    hint="— اختر صنفًا غير مدرج —"
                    items={items
                      .filter((x) => !inList.has(x.id))
                      .map(
                        (it) =>
                          [
                            it.id,
                            it.code.length === 0
                              ? it.name
                              : `${it.code} — ${it.name}`,
                          ] as const,
                      )}
                    value={addItemId}
                    onChanged={
                      open
                        ? (v) => {
                            const next = v ?? '';
                            addItemIdRef.current = next;
                            setAddItemId(next);
                          }
                        : null
                    }
                  />
                </ImdLabeled>
              </ImdFit>
              <ImdButton
                label="إضافة للجرد"
                icon="plus"
                kind={ImdBtnKind.warn}
                onPressed={open ? () => void addItem() : null}
              />
            </div>

            {open && (
              <>
                <div className="h-[10px]" />
                <ImdLabeled
                  label="العدّ بالمسح (كل مسحة = قطعة واحدة بأصغر وحدة، وتُحفظ فورًا):"
                  size={11}
                >
                  <div className="flex items-start gap-[10px]">
                    <div className="min-w-0 flex-1">
                      <ImdBarcodeInput
                        hint="امسح بقارئ USB أو اكتب كود الصنف ثم Enter…"
                        onSubmit={(code) => {
                          void onScan(code).then((msg) => {
                            if (mountedRef.current && msg.length > 0) {
                              showImdToast(msg, { error: msg.startsWith('✖') });
                            }
                          });
                        }}
                      />
                    </div>
                    {ImdScanner.supported && (
                      <ImdButton
                        label="مسح متواصل بالكاميرا"
                        icon="camera"
                        onPressed={() => {
                          void ImdScanner.scanMany({ onCode: onScan, colors: c });
                        }}
                      />
                    )}
                  </div>
                </ImdLabeled>
              </>
            )}

            <div className="h-[10px]" />
            <ImdLabeled label="بحث في الجدول:" size={11}>
              <ImdFld
                controller={qCtrl}
                hint="ابحث برقم أو اسم الصنف…"
                onChanged={() => bump()}
              />
            </ImdLabeled>
          </div>
        </ImdPanel>

        {cur.length === 0 ? (
          <ImdEmptyStateNoData
            title="اختر أمر جرد مفتوحًا لبدء العد"
            message="العدّ يجري داخل أمر جرد: اختر أمرًا مفتوحًا من القائمة أعلاه، أو أنشئ أمرًا جديدًا للمستودع الذي تجرده."
            // في الوضع المستقل تبويبةٌ واحدة بلا شريط، فلا وجهة ينقل إليها الزر.
            action={
              standalone ? null : (
                <ImdButton
                  label="إنشاء أمر جرد"
                  icon="plus"
                  onPressed={() => {
                    tabRef.current = 'create';
                    setTab('create');
                  }}
                />
              )
            }
          />
        ) : (
          // جدول إدخالٍ: صفوفٌ ملتصقة وحقول العدّ بارتفاع الصفّ نفسه.
          <ImdEntryTable
            minWidth={900}
            columns={[
              new ImdCol('الكود', { width: 110 }),
              new ImdCol('الصنف', { flex: 2 }),
              new ImdCol('الوحدة 1', { width: 110 }),
              new ImdCol('الفعلي 1', { width: 110 }),
              new ImdCol('الوحدة 2', { width: 110 }),
              new ImdCol('الفعلي 2', { width: 110 }),
              new ImdCol('الوحدة 3', { width: 110 }),
              new ImdCol('الفعلي 3', { width: 110 }),
            ]}
            rowKeys={rows.map((l) => l.id)}
            pageSize={50}
            empty={
              lines.length === 0
                ? 'لا توجد أصناف في هذا الأمر'
                : 'لا نتائج مطابقة للبحث'
            }
            rows={rows.map((l) => renderCountRow(l, open))}
          />
        )}

        <div className="h-[12px]" />
        <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[6px]">
          <ImdButton
            label="حفظ العد الفعلي"
            icon="save"
            onPressed={open ? () => void saveCount() : null}
          />
          <span style={{ fontSize: 12, color: c.muted.css }}>
            {`تم عدّ ${nf(done)} من ${nf(lines.length)} صنف`}
          </span>
        </div>
      </div>
    );
  };

  const renderApproveTab = (): ReactNode => {
    const o = order;
    const counted = lines.filter((l) => l.countedQty !== null);
    const withVar = counted.filter((l) => varOf(l) !== 0);
    const recount = withVar.filter((l) => l.decision === 'RECOUNT');
    const adjust = withVar.filter(
      (l) => (l.decision.length === 0 ? 'ADJUST' : l.decision) === 'ADJUST',
    );
    const warnings: string[] = [];
    if (o !== null && counted.length < lines.length) {
      warnings.push(
        `يوجد ${nf(lines.length - counted.length)} صنف لم يُعد — لن تُعدّل أرصدتها.`,
      );
    }
    if (recount.length > 0) {
      warnings.push(
        `يوجد ${nf(recount.length)} صنف بقرار «إعادة العد» — عدّل القرار أو أعد العد قبل الاعتماد.`,
      );
    }
    const canApprove =
      canWrite &&
      o !== null &&
      o.status === 'COUNTING' &&
      counted.length > 0 &&
      recount.length === 0;

    return (
      <ImdPanel title="ملخص أمر الجرد" icon="info">
        <div className="flex flex-col items-stretch">
          {orderPicker({ onlyOpen: true })}
          <div className="h-[12px]" />
          <ImdGrid columns={4} minItemWidth={170} gap={10}>
            {renderSumCell('رقم الأمر', o?.orderNo ?? '-')}
            {renderSumCell('المستودع', o?.warehouse ?? '-')}
            {renderSumCell('إجمالي الأصناف', o === null ? '-' : nf(lines.length))}
            {renderSumCell('تم جردها', o === null ? '-' : nf(counted.length))}
            {renderSumCell(
              'أصناف بها فروقات',
              o === null ? '-' : nf(withVar.length),
            )}
            {renderSumCell('ستُسوّى', o === null ? '-' : nf(adjust.length))}
            {renderSumCell(
              'تجميد المستودع',
              o === null ? '-' : o.freeze ? 'مجمّد' : 'غير مجمّد',
            )}
          </ImdGrid>
          {warnings.length > 0 && (
            <>
              <div className="h-[10px]" />
              <ImdNote text={warnings.join('\n')} />
            </>
          )}
          {o !== null && o.status === 'COUNTING' && (
            <StocktakeCarryNotice warehouse={o.warehouse} />
          )}
          <div className="h-[14px]" />
          <div className="flex flex-wrap gap-[10px]">
            <ImdButtonOutline
              label="طباعة محضر التسوية"
              icon="printer"
              onPressed={o === null ? null : () => void printOrder('settle')}
            />
            <ImdButton
              label="اعتماد التسوية وإغلاق الجرد"
              icon="check-circle"
              onPressed={canApprove ? () => void approve() : null}
            />
            <ImdButton
              label="إلغاء أمر الجرد (ورفع التجميد)"
              icon="x"
              kind={ImdBtnKind.danger}
              onPressed={
                canWrite && o !== null && o.status === 'COUNTING'
                  ? () => void cancelOrder()
                  : null
              }
            />
          </div>
        </div>
      </ImdPanel>
    );
  };

  const renderHistoryTab = (): ReactNode => {
    const q = histQCtrl.text.trim().toLowerCase();
    const rows = orders.filter(
      (o) =>
        q.length === 0 ||
        o.orderNo.toLowerCase().includes(q) ||
        o.warehouse.toLowerCase().includes(q),
    );
    return (
      <div className="flex flex-col items-stretch">
        <ImdPanel>
          <ImdSearchBar
            controller={histQCtrl}
            hint="بحث برقم الأمر أو المستودع…"
            onChanged={() => bump()}
            actions={[
              <ImdButton
                key="refresh"
                label="تحديث"
                icon="refresh"
                onPressed={async () => {
                  await load();
                  if (mountedRef.current) showImdToast('✔ تم التحديث');
                }}
              />,
            ]}
          />
        </ImdPanel>
        <ImdTable
          columns={[
            new ImdCol('رقم الأمر'),
            new ImdCol('المستودع'),
            new ImdCol('النوع'),
            new ImdCol('تاريخ البدء'),
            new ImdCol('تاريخ الإغلاق'),
            new ImdCol('الأصناف', { numeric: true }),
            new ImdCol('الفروقات', { numeric: true }),
            new ImdCol('الحالة'),
          ]}
          rowKeys={rows.map((o) => o.id)}
          pageSize={50}
          empty="لا توجد أوامر جرد"
          // النقر يعرض الأمر ويطبعه هنا — كان ينقل إلى «تحليل الفروقات» فيُفتح
          // التبويب نفسه من مكانين.
          onRowTap={(i) => {
            const target = rows[i];
            if (target) void viewOrder(target);
          }}
          rows={rows.map((o) => [
            <span key="no" style={{ fontWeight: 700 }}>
              {o.orderNo.length === 0 ? `#${o.id.slice(0, 6)}` : o.orderNo}
            </span>,
            <span key="wh">{o.warehouse.length === 0 ? '—' : o.warehouse}</span>,
            <span key="type">{stocktakeTypes[o.type] ?? o.type}</span>,
            <span key="date">{arDay(o.date)}</span>,
            <span key="closed">
              {o.closedDate.length === 0 ? '—' : arDay(o.closedDate)}
            </span>,
            <span key="cnt">{nf(o.itemsCount)}</span>,
            <span key="var">
              {o.status === 'COUNTING' ? '—' : nf(o.varianceCount)}
            </span>,
            <ImdChip
              key="st"
              label={stocktakeStatuses[o.status] ?? o.status}
              tone={stocktakeStatusTone(o.status)}
            />,
          ])}
        />
      </div>
    );
  };

  const analysisState: StocktakeAnalysisState = {
    order,
    canWrite,
    cur,
    lines,
    onlyVar,
    setOnlyVar,
    varOf,
    unitsOf,
    orderPicker,
    printOrder,
    saveAnalysis,
  };

  const pageTitle =
    tab === 'create'
      ? 'إنشاء أمر جرد'
      : tab === 'count'
        ? 'العد الفعلي'
        : tab === 'analysis'
          ? 'تحليل الفروقات'
          : tab === 'approve'
            ? 'التسوية والاعتماد'
            : 'سجل الجرد';

  const pageIcon =
    tab === 'create'
      ? 'plus-square'
      : tab === 'count'
        ? 'clipboard'
        : tab === 'analysis'
          ? 'scale'
          : tab === 'approve'
            ? 'check-circle'
            : 'clock';

  const activeWorkflowStep =
    tab === 'count' ? 1 : tab === 'analysis' ? 2 : tab === 'approve' ? 3 : 0;

  return (
    <ImdPage>
      <ImdPageTitle
        title={pageTitle}
        icon={pageIcon}
        subtitle={
          standalone
            ? undefined
            : 'أوامر الجرد، العد الفعلي بالوحدات، تحليل الفروقات، واعتماد التسوية'
        }
        actions={
          tab === 'count'
            ? [
                <ExcelTemplatesButton
                  key="excel"
                  kind={TemplateKind.stocktakeCount}
                  sessionId={cur}
                  onImported={loadLines}
                />,
              ]
            : undefined
        }
      />

      {!standalone && (
        <ImdItabs
          value={tab}
          onChanged={(v) => {
            tabRef.current = v;
            setTab(v);
            if (v !== 'create' && v !== 'history') {
              void loadLines();
            }
          }}
          tabs={[
            new ImdTab('create', 'إنشاء أمر جرد', { icon: 'plus-square' }),
            new ImdTab('count', 'العد الفعلي', { icon: 'clipboard' }),
            new ImdTab('analysis', 'تحليل الفروقات', { icon: 'scale' }),
            new ImdTab('approve', 'التسوية والاعتماد', { icon: 'check-circle' }),
            new ImdTab('history', 'سجل الجرد', { icon: 'clock' }),
          ]}
        />
      )}

      {tab !== 'history' && (
        <>
          <ImdWorkflowSteps
            steps={[
              'إنشاء أمر الجرد',
              'إدخال العد الفعلي',
              'مراجعة الفروقات',
              'اعتماد التسوية',
            ]}
            activeIndex={activeWorkflowStep}
          />
          {tab !== 'create' && cur.length === 0 && (
            <ImdAlert
              text="اختر أمر جرد مفتوحًا من القائمة لعرض الخطوة التالية."
              tone={ImdTone.info}
            />
          )}
        </>
      )}

      <div className="h-[12px]" />

      {loading ? (
        <ImdLd text="جارٍ التحميل…" />
      ) : tab === 'count' ? (
        renderCountTab()
      ) : tab === 'analysis' ? (
        <StocktakeAnalysisTab state={analysisState} />
      ) : tab === 'approve' ? (
        renderApproveTab()
      ) : tab === 'history' ? (
        renderHistoryTab()
      ) : (
        renderCreateTab()
      )}
    </ImdPage>
  );
}
