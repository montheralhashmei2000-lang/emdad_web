import { useEffect, useMemo, useRef, useState } from 'react';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { printNum } from '../../core/print/print_format';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdFld,
  ImdICard,
  ImdLd,
  ImdSearchBar,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { isoDay, nf } from '../../core/ui/imd_format';
import { ImdEmojiText } from '../../core/ui/imd_icon';
import { ImdFit } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTone,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Item, OpeningBalance, Warehouse } from '../../data/db/app_database';
import { TemplateKind } from '../../data/migration/excel_templates/excel_templates';
import { AuditRepo } from '../../data/repos/audit_repo';
import { CatalogRepo, OpeningBlocked } from '../../data/repos/catalog_repo';
import { MovementsRepo } from '../../data/repos/movements_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { PermAction } from '../../domain/access_control';
import { convertQty } from '../../domain/line_consolidation';
import { OpeningBreakdown } from '../../domain/opening_breakdown';
import { PrintForms } from '../../domain/print_forms';
import { ExcelTemplatesButton } from '../excel_templates/excel_templates_dialog';
import { ImdEntryTable } from './doc_kit';

function tryParseDouble(raw: string): number | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function plainQty(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return r % 1 === 0 ? Math.trunc(r).toString() : r.toString();
}

interface PendingOpeningEdit {
  readonly item: Item;
  readonly typed: number;
  readonly base: number;
  readonly unit: string;
  readonly breakdown: OpeningBreakdown;
}

/// الأرصدة الافتتاحية:
/// بحث + طباعة كشف + جدول (الكود، الصنف، الحالة، الرصيد الافتتاحي، إجراء).
/// الرصيد يُثبَّت **لمستودع محدد** لأن أرصدة النظام
/// مفصولة بالمستودعات (دفتر `stock-ledger`)، فأُضيف اختيار المستودع إلى شريط البحث.
export function OpeningScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);
  const moves = useMemo(() => (db ? new MovementsRepo(db) : null), [db]);
  const perm = Perm.of(auth);
  const permRef = useRef(perm);
  permRef.current = perm;

  const qRef = useRef<ImdTextController | null>(null);
  if (qRef.current === null) qRef.current = new ImdTextController();
  const q = qRef.current;

  const inputsRef = useRef<Map<string, ImdTextController>>(new Map());
  /// الأسطوانات (الأصناف القابلة للتعبئة): الممتلئة والفارغة — مجموعهما الرصيد.
  const fullInRef = useRef<Map<string, ImdTextController>>(new Map());
  const emptyInRef = useRef<Map<string, ImdTextController>>(new Map());

  /// الوحدة التي يُدخَل بها رصيد كل صنف — أساسيّته ما لم تُبدَّل.
  ///
  /// **الرصيد يُخزَّن بالوحدة الأساسية دائمًا**، والاختيار هنا لغةُ الإدخال
  /// لا لغةُ التخزين: من يعدّ أكياسًا يكتب «٢٧» ويحفظ النظام «١١٠٠ كجم».
  const unitOfRef = useRef<Map<string, string>>(new Map());

  const mountedRef = useRef(true);

  /// الرصيد الافتتاحي المثبَّت لكل صنف في المستودع المختار (بتفصيله كما أُدخل).
  const [opens, setOpens] = useState<Record<string, OpeningBalance>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  /// تاريخ آخر رصيد افتتاحي مُثبَّت لكل صنف في المستودع المختار (`openingSet/openingDate`).
  const [openingDate, setOpeningDate] = useState<Record<string, string>>({});
  const [warehouse, setWarehouse] = useState('');
  const [loading, setLoading] = useState(true);
  const [, setTick] = useState(0);

  const opensRef = useRef(opens);
  opensRef.current = opens;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const balancesRef = useRef(balances);
  balancesRef.current = balances;
  const openingDateRef = useRef(openingDate);
  openingDateRef.current = openingDate;
  const warehouseRef = useRef(warehouse);
  warehouseRef.current = warehouse;

  const forceUpdate = () => setTick((t) => t + 1);

  async function refresh(whOverride?: string): Promise<void> {
    if (!moves || !catalog) return;
    const wh = whOverride ?? warehouseRef.current;
    if (wh.length === 0) return;
    const bal = await moves.balances({ warehouse: wh });
    const dates = await catalog.openingDates(wh);
    const op = await catalog.openings(wh);
    if (!mountedRef.current) return;
    // حقول الأسطوانات تُبنى من تفصيل المستودع المختار.
    for (const ctrl of [
      ...fullInRef.current.values(),
      ...emptyInRef.current.values(),
    ]) {
      ctrl.dispose();
    }
    fullInRef.current.clear();
    emptyInRef.current.clear();
    balancesRef.current = bal;
    openingDateRef.current = dates;
    opensRef.current = op;
    setBalances(bal);
    setOpeningDate(dates);
    setOpens(op);
  }

  /// `opbLoad()`
  async function load(): Promise<void> {
    if (!catalog) return;
    const loadedItems = await catalog.items();
    const loadedWhs = await catalog.warehouses({ scope: permRef.current.scope });
    if (!mountedRef.current) return;
    const nextWh =
      warehouseRef.current.length === 0 && loadedWhs.length > 0
        ? loadedWhs[0].name
        : warehouseRef.current;
    itemsRef.current = loadedItems;
    warehouseRef.current = nextWh;
    setItems(loadedItems);
    setWarehouses(loadedWhs);
    setWarehouse(nextWh);
    setLoading(false);
    await refresh(nextWh);
  }

  function unitOf(item: Item): string {
    return (
      unitOfRef.current.get(item.id) ??
      (item.baseUnit.length === 0 ? 'وحدة' : item.baseUnit)
    );
  }

  /// تبديل الوحدة يعيد كتابة الكمية بثبات مقدارها الفعلي.
  function switchUnit(item: Item, next: string): void {
    if (!catalog) return;
    const now = unitOf(item);
    if (next.length === 0 || next === now) return;
    const ctrl = inputsRef.current.get(item.id);
    const qty = tryParseDouble(ctrl?.text ?? '') ?? 0;
    unitOfRef.current.set(item.id, next);
    if (ctrl && qty > 0) {
      imdSetText(
        ctrl,
        plainQty(
          convertQty(
            qty,
            catalog.factorOf(item, now),
            catalog.factorOf(item, next),
          ),
        ),
      );
    }
    forceUpdate();
  }

  /// هل كُتب في حقل هذا الصنف نصٌّ لا يُحلَّل رقمًا صحيحًا موجبًا؟
  /// حقلٌ فارغ ليس خطأً — هو ببساطة صنفٌ لم يُعدَّل.
  function hasInvalidText(item: Item): boolean {
    const bad = (ctrl: ImdTextController | undefined): boolean => {
      const txt = ctrl?.text.trim() ?? '';
      if (txt.length === 0) return false;
      const typed = tryParseDouble(txt);
      return typed === null || typed < 0;
    };
    return (
      bad(inputsRef.current.get(item.id)) ||
      bad(fullInRef.current.get(item.id)) ||
      bad(emptyInRef.current.get(item.id))
    );
  }

  function breakdownOf(itemId: string): OpeningBreakdown {
    return OpeningBreakdown.decode(opensRef.current[itemId]?.breakdown);
  }

  function inputCtrl(item: Item): ImdTextController {
    let ctrl = inputsRef.current.get(item.id);
    if (!ctrl) {
      ctrl = new ImdTextController(plainQty(balancesRef.current[item.id] ?? 0));
      inputsRef.current.set(item.id, ctrl);
    }
    return ctrl;
  }

  function cylCtrl(
    map: Map<string, ImdTextController>,
    item: Item,
    v: number | null,
  ): ImdTextController {
    let ctrl = map.get(item.id);
    if (!ctrl) {
      ctrl = new ImdTextController(v === null ? '' : plainQty(v));
      map.set(item.id, ctrl);
    }
    return ctrl;
  }

  /// الممتلئة والفارغة المكتوبتان لأسطوانة، أو `null` إن تُركتا فارغتين.
  function typedCyl(item: Item): { full: number; empty: number } | null {
    if (!item.isRefillable) return null;
    const f = fullInRef.current.get(item.id)?.text.trim() ?? '';
    const e = emptyInRef.current.get(item.id)?.text.trim() ?? '';
    if (f.length === 0 && e.length === 0) return null;
    const full = f.length === 0 ? 0.0 : tryParseDouble(f);
    const empty = e.length === 0 ? 0.0 : tryParseDouble(e);
    if (full === null || empty === null || full < 0 || empty < 0) return null;
    return { full, empty };
  }

  /// التعديل المعلَّق لصنفٍ واحد، أو `null` إن كان حقله فارغًا أو غير صالح
  /// أو مطابقًا للرصيد الحالي فعلًا (لا شيء تغيّر ليُحفظ).
  ///
  /// الأسطوانة بممتلئتها وفارغتها: الرصيد مجموعهما بوحدة الأساس.
  function pendingEdit(
    item: Item,
  ): {
    typed: number;
    base: number;
    unit: string;
    breakdown: OpeningBreakdown;
  } | null {
    const cyl = typedCyl(item);
    if (cyl !== null) {
      const base = Math.round((cyl.full + cyl.empty) * 1000) / 1000;
      // يُقارَن بالافتتاحي المثبَّت نفسه لا بالرصيد الحالي: حقلان لم يُمسّا بعد حركاتٍ
      // على الأسطوانات ليسا تعديلًا.
      const old = breakdownOf(item.id);
      const same =
        Object.prototype.hasOwnProperty.call(opensRef.current, item.id) &&
        old.full === cyl.full &&
        old.empty === cyl.empty;
      if (same) return null;
      return {
        typed: base,
        base,
        unit: item.baseUnit,
        breakdown: new OpeningBreakdown({ full: cyl.full, empty: cyl.empty }),
      };
    }
    const txt = inputsRef.current.get(item.id)?.text.trim() ?? '';
    if (txt.length === 0) return null;
    const typed = tryParseDouble(txt);
    if (typed === null || typed < 0) return null;
    const unit = unitOf(item);
    // ما يُخزَّن أساسيٌّ دائمًا؛ وما كُتب بوحدةٍ أخرى يُحوَّل قبل أن يُقارَن ويُحفظ.
    const base = convertQty(typed, catalog ? catalog.factorOf(item, unit) : 1, 1);
    const current = balancesRef.current[item.id] ?? 0;
    if (Math.abs(base - current) < 0.0005) return null;
    // التفصيل كما كُتب (الوحدة والكمية بها) — يُعرض ويُطبع ويُصدَّر به.
    return {
      typed,
      base,
      unit,
      breakdown: new OpeningBreakdown({ parts: [[unit, typed]] }),
    };
  }

  function filteredRows(): Item[] {
    const needle = q.text.trim().toLowerCase();
    return itemsRef.current.filter(
      (i) =>
        needle.length === 0 ||
        i.name.toLowerCase().includes(needle) ||
        i.code.toLowerCase().includes(needle),
    );
  }

  /// الرصيد الافتتاحي كما أُدخل: «٥٠ كيس + ٣٠ كجم»، والأسطوانة «ممتلئة ١٠ + فارغة ٥»؛
  /// بلا تفصيل ⇒ الكمية بوحدة الأساس، وبلا رصيدٍ افتتاحي ⇒ «—».
  function enteredText(
    x: Item,
    options: { readonly print?: boolean } = {},
  ): string {
    const o = opensRef.current[x.id];
    if (o == null) return '—';
    const fmt = (v: number) => (options.print ? printNum(v) : nf(v));
    const b = OpeningBreakdown.decode(o.breakdown);
    return b.isEmpty ? `${fmt(o.qty)} ${x.baseUnit}` : b.text(fmt);
  }

  /// «حفظ كل التعديلات» — تثبيتٌ جماعيٌّ يشمل الصفوف المعدَّلة فقط، بدل زرٍّ
  /// لكل صف. من كتب في عشرين حقلًا يعتمدها كلها بتأكيدٍ واحد لا عشرين.
  async function saveAll(): Promise<void> {
    if (!db || !catalog) return;
    const p = permRef.current;
    if (!p.guard('opening', PermAction.create)) return;
    const wh = warehouseRef.current;
    if (wh.length === 0) {
      showImdToast('✖ اختر المستودع أولًا', { error: true });
      return;
    }
    if (!p.canWh(wh)) {
      showImdToast(Perm.scopeBlock(wh), { error: true });
      return;
    }

    const invalid = itemsRef.current.filter(hasInvalidText);
    if (invalid.length > 0) {
      const names = invalid
        .slice(0, 3)
        .map((i) => i.name)
        .join('، ');
      showImdToast(
        `✖ رقم غير صالح في: ${names}${
          invalid.length > 3 ? ` و${nf(invalid.length - 3)} آخر` : ''
        }`,
        { error: true },
      );
      return;
    }

    const edits: PendingOpeningEdit[] = [];
    for (const item of itemsRef.current) {
      const e = pendingEdit(item);
      if (e !== null) {
        edits.push({
          item,
          typed: e.typed,
          base: e.base,
          unit: e.unit,
          breakdown: e.breakdown,
        });
      }
    }
    if (edits.length === 0) {
      showImdToast('لا توجد تعديلات لحفظها');
      return;
    }

    const ok = await imdConfirm(
      `تثبيت الرصيد الافتتاحي لعدد ${nf(edits.length)} صنف في مستودع «${wh}»؟\n` +
        'سيُستبدل الرصيد الافتتاحي السابق لكل صنفٍ معدَّل بقيمته الجديدة.',
      { ok: 'تثبيت' },
    );
    if (!ok) return;

    const date = isoDay(new Date());
    // تثبيت لا إضافة: يُستبدل الرصيد الافتتاحي السابق لنفس الصنف في نفس المستودع.
    try {
      const breakdowns: Record<string, string> = {};
      for (const e of edits) {
        breakdowns[e.item.id] = e.breakdown.encode();
      }
      await catalog.setOpeningBalances(
        wh,
        p.email,
        edits.map((e) => ({ item: e.item, qty: e.base })),
        { date, breakdowns },
      );
    } catch (e) {
      if (e instanceof OpeningBlocked) {
        if (mountedRef.current) showImdToast(e.message, { error: true });
        return;
      }
      throw e;
    }

    const audit = new AuditRepo(db);
    for (const e of edits) {
      await audit.write(
        'OPENING_BALANCE_SET',
        'openingBalance',
        'تثبيت رصيد افتتاحي لصنف',
        {
          details: {
            refNo: e.item.code,
            qty: e.base,
            typed: e.typed,
            unit: e.unit,
            ...(!e.breakdown.isEmpty
              ? { breakdown: e.breakdown.text(plainQty) }
              : {}),
            target: e.item.name,
            warehouse: wh,
            status: 'OPENING_SET',
            risk: 'critical',
          },
        },
      );
      const ctrl = inputsRef.current.get(e.item.id);
      if (ctrl) imdSetText(ctrl, '');
    }
    if (!mountedRef.current) return;
    showImdToast(`✔ تم تثبيت ${nf(edits.length)} رصيد افتتاحي`);
    await refresh();
  }

  /// `opbPrintReport()`
  async function printReport(): Promise<void> {
    if (!db) return;
    if (!Perm.of(auth).guard('opening', 'print')) return;
    const rows = filteredRows();
    if (rows.length === 0) {
      showImdToast('✖ لا توجد بيانات للطباعة', { error: true });
      return;
    }
    const layout = await new SettingsRepo(db).printLayoutFor(
      PrintForms.opening,
    );
    let i = 0;
    await DocumentPdf.printDoc({
      doc: new PrintDoc({
        title: 'كشف الأرصدة الافتتاحية',
        headers: [
          'م',
          'الكود',
          'الصنف',
          'الرصيد الافتتاحي (كما أُدخل)',
          'بوحدة الأساس',
          'تاريخ الضبط',
        ],
        columnFlex: [1, 2, 5, 5, 3, 3],
        rows: rows.map((x) => [
          (++i).toString(),
          x.code,
          x.name,
          enteredText(x, { print: true }),
          `${printNum(opensRef.current[x.id]?.qty ?? balancesRef.current[x.id] ?? 0)} ${x.baseUnit}`,
          openingDateRef.current[x.id] ?? '—',
        ]),
        leftValues: { date: isoDay(new Date()) },
        fieldValues: {
          warehouse: warehouseRef.current,
          notes: `عدد الأصناف: ${rows.length}`,
        },
      }),
      layout,
    });
  }

  const saveAllRef = useRef(saveAll);
  saveAllRef.current = saveAll;
  const printRef = useRef(printReport);
  printRef.current = printReport;
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    mountedRef.current = true;
    void loadRef.current();
    screenActions?.register({
      onSave: () => {
        void saveAllRef.current();
      },
      onPrint: () => {
        void printRef.current();
      },
      onRefresh: () => {
        void loadRef.current();
      },
    });
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      q.dispose();
      for (const ctrl of [
        ...inputsRef.current.values(),
        ...fullInRef.current.values(),
        ...emptyInRef.current.values(),
      ]) {
        ctrl.dispose();
      }
      inputsRef.current.clear();
      fullInRef.current.clear();
      emptyInRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, screenActions]);

  if (loading) {
    return (
      <ImdPage>
        <ImdLd text="جارٍ التحميل…" />
      </ImdPage>
    );
  }

  const w = perm.admin || perm.manage('opening');
  const rows = filteredRows();
  const hasCyl = rows.some((x) => x.isRefillable);

  return (
    <ImdPage>
      <ImdPageTitle
        title="الأرصدة الافتتاحية"
        icon="clipboard"
        subtitle="تسجيل واعتماد الأرصدة الأولية للمخازن أو الأصناف الجديدة كنقطة انطلاق دفترية"
        actions={[
          <ExcelTemplatesButton
            key="excel-tpl"
            kind={TemplateKind.openingBalances}
            warehouse={warehouse}
            onImported={refresh}
          />,
        ]}
      />
      <ImdICard>
        <div className="flex flex-col items-stretch">
          <ImdSearchBar
            controller={q}
            hint="بحث بالكود أو الاسم…"
            onChanged={() => forceUpdate()}
            actions={[
              <ImdFit key="wh-select" width={220}>
                <ImdSelect<string>
                  dense={true}
                  hint="المستودع"
                  items={warehouses.map((x) => [x.name, x.name] as const)}
                  value={warehouse}
                  onChanged={(v) => {
                    const next = v ?? '';
                    warehouseRef.current = next;
                    setWarehouse(next);
                    void refresh(next);
                  }}
                />
              </ImdFit>,
              <ImdButtonOutline
                key="print-btn"
                label="طباعة كشف الأرصدة الافتتاحية"
                icon="printer"
                small={true}
                onPressed={() => {
                  void printReport();
                }}
              />,
            ]}
          />
          <div style={{ paddingTop: 6 }}>
            <ImdEmojiText
              text={
                '⚠️ تُستخدم هذه الشاشة لتثبيت رصيد بداية التشغيل لكل صنف في المستودع المختار. ' +
                'تعديل الرصيد هنا يُصحح الرصيد الحالي مباشرة ويُسجَّل بتاريخه في سجل تدقيق منفصل.'
              }
              style={{
                fontSize: 12,
                color: c.muted.css,
                lineHeight: 1.7,
              }}
            />
          </div>
        </div>
      </ImdICard>

      <div style={{ height: 16 }} />

      {/* جدول إدخالٍ كبقية السندات: صفوفٌ ملتصقة وحقولٌ بارتفاع الصفّ نفسه. */}
      <ImdEntryTable
        columns={[
          new ImdCol('الكود', { width: 120 }),
          new ImdCol('الصنف', { flex: 2 }),
          new ImdCol('الحالة', { width: 170 }),
          new ImdCol('وحدة الصنف', { width: 132 }),
          new ImdCol('الرصيد الافتتاحي', { width: 132 }),
          ...(hasCyl
            ? [new ImdCol('أسطوانات: ممتلئة / فارغة', { width: 220 })]
            : []),
          new ImdCol('المثبَّت (كما أُدخل)', { flex: 1 }),
        ]}
        rowKeys={rows.map((x) => x.id)}
        pageSize={50}
        empty="لا أصناف مطابقة"
        rows={rows.map((x) => {
          const cells = [
            ImdEntryTable.textCell(
              <span style={{ fontWeight: 700 }}>{x.code}</span>,
            ),
            ImdEntryTable.textCell(<span>{x.name}</span>),
            ImdEntryTable.textCell(
              Object.prototype.hasOwnProperty.call(openingDate, x.id) ? (
                <ImdChip
                  label={`مضبوط (${openingDate[x.id]})`}
                  tone={ImdTone.ok}
                />
              ) : (
                <ImdChip label="لم يُضبط بعد" tone={ImdTone.pend} />
              ),
            ),
            ImdEntryTable.cell(
              <ImdSelect<string>
                value={unitOf(x)}
                dense={true}
                items={(catalog ? catalog.unitsDescending(x) : []).map(
                  (u) => [u.name, u.name] as const,
                )}
                onChanged={w ? (v) => switchUnit(x, v ?? '') : null}
              />,
            ),
            ImdEntryTable.cell(
              <ImdFld
                controller={inputCtrl(x)}
                number={true}
                dense={true}
                // الأسطوانة بممتلئتها وفارغتها: الكمية مجموعهما.
                enabled={w && typedCyl(x) === null}
              />,
            ),
          ];

          if (hasCyl) {
            cells.push(
              x.isRefillable
                ? ImdEntryTable.cell(
                    <div className="flex w-full items-center gap-1">
                      <div className="min-w-0 flex-1">
                        <ImdFld
                          controller={cylCtrl(
                            fullInRef.current,
                            x,
                            breakdownOf(x.id).full,
                          )}
                          number={true}
                          dense={true}
                          hint="ممتلئة"
                          enabled={w}
                          onChanged={() => forceUpdate()}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <ImdFld
                          controller={cylCtrl(
                            emptyInRef.current,
                            x,
                            breakdownOf(x.id).empty,
                          )}
                          number={true}
                          dense={true}
                          hint="فارغة"
                          enabled={w}
                          onChanged={() => forceUpdate()}
                        />
                      </div>
                    </div>,
                  )
                : ImdEntryTable.textCell(
                    <span style={{ color: c.faint.css }}>—</span>,
                  ),
            );
          }

          cells.push(
            ImdEntryTable.textCell(
              <span className="min-w-0 truncate">{enteredText(x)}</span>,
            ),
          );

          return cells;
        })}
      />

      {w && (
        <>
          <div style={{ height: 12 }} />
          <div className="flex justify-end">
            <ImdButton
              label="حفظ كل التعديلات"
              icon="save"
              onPressed={() => {
                void saveAll();
              }}
            />
          </div>
        </>
      )}
    </ImdPage>
  );
}
