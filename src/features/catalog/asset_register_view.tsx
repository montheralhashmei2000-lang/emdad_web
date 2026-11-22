import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocumentPdf, PrintDoc, PrintSection } from '../../core/print/document_pdf';
import { printDate, printMoney, printNum } from '../../core/print/print_format';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdFld,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdSearchBar,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { arDay, isoDay, nf, nfMoney } from '../../core/ui/imd_format';
import { ImdFit, ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdShimmerTable } from '../../core/ui/imd_shimmer';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdGrid,
  ImdIconButton,
  ImdNote,
  ImdSegmented,
  ImdSelect,
  ImdTab,
  ImdTable,
  ImdTone,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Item } from '../../data/db/app_database';
import {
  AssetItemRow,
  AssetMove,
  AssetRegister,
  AssetRegisterRepo,
} from '../../data/repos/asset_register_repo';
import { CatalogRepo, displayBalance } from '../../data/repos/catalog_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { PermAction } from '../../domain/access_control';
import { AssetHolderKind, type AssetHolding } from '../../domain/asset_register';
import { AssetLife, AssetRules, AssetType } from '../../domain/assets';
import { PrintForms } from '../../domain/print_forms';

function statusLabel(s: string): string {
  const labels: Readonly<Record<string, string>> = {
    COMPLETED: 'معتمد',
    DRAFT: 'مسودة',
    ORDER: 'أمر',
    PENDING: 'بانتظار الاستلام',
    RECEIVED: 'مستلم',
    CANCELLED: 'ملغى',
    REJECTED: 'مرفوض',
  };
  return labels[s] ?? s;
}

function tryParseIntStrict(raw: string): number | null {
  const t = raw.trim();
  if (!/^[+-]?\d+$/.test(t)) return null;
  const n = Number.parseInt(t, 10);
  return Number.isSafeInteger(n) ? n : null;
}

function tryParseDoubleStrict(raw: string): number | null {
  const t = raw.trim().replaceAll(',', '');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function EditAssetBody({
  initialType,
  types,
  lifeCtrl,
  valueCtrl,
  stateRef,
}: {
  readonly initialType: string;
  readonly types: readonly string[];
  readonly lifeCtrl: ImdTextController;
  readonly valueCtrl: ImdTextController;
  readonly stateRef: { type: string };
}) {
  const [type, setType] = useState(initialType);
  const allTypes = useMemo(() => [...new Set([...types, type])], [types, type]);

  return (
    <ImdGrid columns={3} minItemWidth={150} gap={10}>
      <ImdLabeled label="نوع الأصل">
        <ImdSelect<string>
          value={type}
          items={allTypes.map((t) => [t, AssetType.label(t)] as const)}
          onChanged={(v) => {
            const next = v ?? type;
            stateRef.type = next;
            setType(next);
          }}
        />
      </ImdLabeled>
      <ImdLabeled label="العمر الافتراضي (أشهر)">
        <ImdFld controller={lifeCtrl} number />
      </ImdLabeled>
      <ImdLabeled label="القيمة الدفترية للوحدة الأساسية">
        <ImdFld controller={valueCtrl} number />
      </ImdLabeled>
    </ImdGrid>
  );
}

function MarkExistingBody({
  items,
  types,
  stateRef,
}: {
  readonly items: readonly Item[];
  readonly types: readonly string[];
  readonly stateRef: { id: string; type: string };
}) {
  const [id, setId] = useState(stateRef.id);
  const [type, setType] = useState(stateRef.type);

  return (
    <div className="flex flex-col items-stretch">
      <ImdLabeled label="الصنف">
        <ImdSelect<string>
          value={id}
          items={[
            ['', '— اختر الصنف —'] as const,
            ...items.map((i) => [i.id, `${i.code} — ${i.name}`] as const),
          ]}
          onChanged={(v) => {
            const next = v ?? '';
            stateRef.id = next;
            setId(next);
          }}
        />
      </ImdLabeled>
      <div className="mt-2">
        <ImdLabeled label="نوع الأصل">
          <ImdSelect<string>
            value={type}
            items={types.map((t) => [t, AssetType.label(t)] as const)}
            onChanged={(v) => {
              const next = v ?? type;
              stateRef.type = next;
              setType(next);
            }}
          />
        </ImdLabeled>
      </div>
      <div className="mt-[6px]">
        <ImdNote text="رصيده وحركاته السابقة تدخل السجل كما هي؛ وما صُرف منه سابقًا لجهةٍ يظهر في عهدتها." />
      </div>
    </div>
  );
}

/// سجل الأصول الثابتة — **مشتقٌّ من السندات المخزنية**.
///
/// الأصل صنفٌ موسومٌ «أصل ثابت» في بطاقة الصنف: يدخل بسند توريد، ويُصرف بسند
/// صرفٍ رسمي (باسم المستلم وجهته: وحدة أو مطبخ أو فرن)، ويُحوَّل ويُرتجع ويُجرد،
/// ويُتلف بمحضر. وهنا يُقرأ ما صار: الموجود في كل مستودع، وما في عهدة كل جهة،
/// وحركات كل أصل — فلا رقمَ يُكتب باليد يخالف سنداته.
export function AssetRegisterView() {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const repo = useMemo(() => (db ? new AssetRegisterRepo(db) : null), [db]);
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  /// register | custody | moves | types
  const [sub, setSub] = useState<string>('register');
  const [reg, setReg] = useState<AssetRegister | null>(null);
  const [moves, setMoves] = useState<AssetMove[] | null>(null);
  const [types, setTypes] = useState<readonly string[]>(AssetType.all);
  const [custom, setCustom] = useState<readonly string[]>([]);

  const qCtrl = useMemo(() => new ImdTextController(''), []);
  const newTypeCtrl = useMemo(() => new ImdTextController(''), []);
  const [queryText, setQueryText] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [holderKind, setHolderKind] = useState<string>('');
  const [moveItem, setMoveItem] = useState<string>('');

  const mountedRef = useRef(true);
  const subRef = useRef(sub);
  subRef.current = sub;
  const moveItemRef = useRef(moveItem);
  moveItemRef.current = moveItem;
  const scopeRef = useRef(perm.scope);
  scopeRef.current = perm.scope;

  const loadMoves = useCallback(
    async (explicitItemId?: string) => {
      if (!repo) return;
      const targetItem =
        explicitItemId !== undefined ? explicitItemId : moveItemRef.current;
      setMoves(null);
      const m = await repo.moves({
        itemId: targetItem,
        scope: scopeRef.current,
      });
      if (mountedRef.current) setMoves(m);
    },
    [repo],
  );

  const load = useCallback(async () => {
    if (!repo) return;
    const loadedReg = await repo.load({ scope: scopeRef.current });
    const loadedTypes = await repo.allTypes();
    const loadedCustom = await repo.customTypes();
    if (!mountedRef.current) return;
    setReg(loadedReg);
    setTypes(loadedTypes);
    setCustom(loadedCustom);
    if (subRef.current === 'moves') {
      await loadMoves();
    }
  }, [loadMoves, repo]);

  const loadRef = useRef(load);
  loadRef.current = load;

  const qtyText = useCallback((it: Item, base: number): string => {
    const d = displayBalance(it, base);
    return `${nf(d.qty)} ${d.unit}`;
  }, []);

  const itemsById = useMemo(() => {
    const map: Record<string, Item> = {};
    for (const r of reg?.items ?? []) {
      map[r.item.id] = r.item;
    }
    return map;
  }, [reg]);

  // ───────────────────────── سجل الأصول ─────────────────────────

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return (reg?.items ?? []).filter(
      (r) =>
        (typeFilter.length === 0 || r.item.assetType === typeFilter) &&
        (q.length === 0 ||
          `${r.item.name} ${r.item.code}`.toLowerCase().includes(q)),
    );
  }, [queryText, reg, typeFilter]);

  const lifeChip = (r: AssetItemRow) => {
    const left = AssetRules.daysLeft({
      acquisitionDate: r.firstDate,
      lifespanMonths: r.item.lifespanMonths,
    });
    if (left === null) {
      return <span style={{ color: c.faint.css }}>—</span>;
    }
    if (left < 0) {
      return <ImdChip label={`انقضى منذ ${nf(-left)} يوم`} tone={ImdTone.err} />;
    }
    if (left <= AssetRules.warnWithin.inDays) {
      return <ImdChip label={`يتبقى ${nf(left)} يوم`} tone={ImdTone.pend} />;
    }
    return <span style={{ color: c.muted.css }}>{`${nf(left)} يوم`}</span>;
  };

  /// بيانات الأصل في بطاقة صنفه: النوع والعمر والقيمة — أو إلغاء كونه أصلًا.
  const editAsset = useCallback(
    async (it: Item) => {
      if (!repo) return;
      if (!perm.guard('items', PermAction.edit)) return;
      const initialType =
        it.assetType.length === 0 ? AssetType.equipment : it.assetType;
      const stateRef = { type: initialType };
      const lifeCtrl = new ImdTextController(
        it.lifespanMonths > 0 ? `${it.lifespanMonths}` : '',
      );
      const valueCtrl = new ImdTextController(
        it.unitValue > 0 ? `${it.unitValue}` : '',
      );
      const res = await showImdModal<string>({
        title: `بيانات الأصل: ${it.name}`,
        icon: 'package',
        maxWidth: 560,
        builder: () => (
          <EditAssetBody
            initialType={initialType}
            types={types}
            lifeCtrl={lifeCtrl}
            valueCtrl={valueCtrl}
            stateRef={stateRef}
          />
        ),
        actions: (ctx) => (
          <>
            <ImdButtonOutline
              label="ليس أصلًا ثابتًا"
              icon="x"
              onPressed={() => ctx.close('unmark')}
              colors={ctx.colors}
            />
            <ImdButtonOutline
              label="إلغاء"
              onPressed={() => ctx.close(null)}
              colors={ctx.colors}
            />
            <ImdButton
              label="حفظ"
              icon="save"
              onPressed={() => ctx.close('save')}
              colors={ctx.colors}
            />
          </>
        ),
      });
      const l = tryParseIntStrict(lifeCtrl.text) ?? 0;
      const v = tryParseDoubleStrict(valueCtrl.text) ?? 0;
      if (res === null || res === undefined || !mountedRef.current) return;
      await repo.markAsset(it.id, {
        isAsset: res === 'save',
        assetType: stateRef.type,
        lifespanMonths: l,
        unitValue: v,
      });
      await load();
    },
    [load, perm, repo, types],
  );

  /// صنفٌ في الكتالوج يُعيَّن أصلًا ثابتًا (أصناف أُدخلت قبل وسم الأصول).
  const markExisting = useCallback(async () => {
    if (!db || !repo) return;
    if (!perm.guard('items', PermAction.edit)) return;
    const allItems = await new CatalogRepo(db).items();
    const candidates = allItems.filter((i) => !i.isAsset);
    if (!mountedRef.current) return;
    const stateRef = { id: '', type: AssetType.equipment };
    const ok = await showImdModal<boolean>({
      title: 'تعيين صنفٍ أصلًا ثابتًا',
      icon: 'package',
      maxWidth: 560,
      builder: () => (
        <MarkExistingBody
          items={candidates}
          types={types}
          stateRef={stateRef}
        />
      ),
      actions: (ctx) => (
        <>
          <ImdButtonOutline
            label="إلغاء"
            onPressed={() => ctx.close(false)}
            colors={ctx.colors}
          />
          <ImdButton
            label="تعيين"
            icon="check"
            onPressed={() => ctx.close(true)}
            colors={ctx.colors}
          />
        </>
      ),
    });
    if (ok !== true || stateRef.id.length === 0 || !mountedRef.current) return;
    await repo.markAsset(stateRef.id, {
      isAsset: true,
      assetType: stateRef.type,
    });
    await load();
    if (mountedRef.current) showImdToast('✔ صار الصنف أصلًا ثابتًا');
  }, [db, load, perm, repo, types]);

  const printRegister = useCallback(async () => {
    if (!db) return;
    if (!perm.guard('assets', PermAction.view)) return;
    const rows = filtered;
    const totalValue = rows.reduce((s, r) => s + r.value, 0);
    await DocumentPdf.printDoc({
      layout: await new SettingsRepo(db).printLayoutFor(PrintForms.assetRegister),
      doc: new PrintDoc({
        title: 'سجل الأصول الثابتة',
        landscape: true,
        leftValues: { date: isoDay(new Date()) },
        headers: [
          'م',
          'الكود',
          'الأصل',
          'النوع',
          'في المستودعات',
          'في العهد',
          'المتلف',
          'الإجمالي',
          'القيمة',
          'تاريخ الاقتناء',
        ],
        columnFlex: [1, 2, 5, 3, 3, 3, 2, 3, 3, 2],
        rows: rows.map((r, i) => [
          `${i + 1}`,
          r.item.code,
          r.item.name,
          AssetType.label(r.item.assetType),
          qtyText(r.item, r.inStock),
          qtyText(r.item, r.inCustody),
          r.destroyed === 0 ? '' : qtyText(r.item, r.destroyed),
          qtyText(r.item, r.total),
          r.value === 0 ? '' : printMoney(r.value),
          r.firstDate.length === 0 ? '' : printDate(r.firstDate),
        ]),
        footerNote: `إجمالي القيمة الدفترية: ${printMoney(totalValue)}`,
        signatureLines: [
          'أمين المستودع\n....................',
          'ركن الإمداد\n....................',
        ],
      }),
    });
  }, [db, filtered, perm, qtyText]);

  // ───────────────────────── العهد ─────────────────────────

  const holdings = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return (reg?.holdings ?? []).filter(
      (h) =>
        (holderKind.length === 0 || h.holderKind === holderKind) &&
        (q.length === 0 ||
          `${h.holderName} ${itemsById[h.itemId]?.name ?? ''} ${[...h.receivers].join(' ')}`
            .toLowerCase()
            .includes(q)),
    );
  }, [holderKind, itemsById, queryText, reg]);

  /// كشف عهدة جهةٍ واحدة ([key]) أو كل الجهات المعروضة.
  const printCustody = useCallback(
    async (key?: string) => {
      if (!db) return;
      if (!perm.guard('assets', PermAction.view)) return;
      const rows = holdings.filter((h) => key === undefined || h.holderKey === key);
      if (rows.length === 0) return;
      const by = new Map<string, AssetHolding[]>();
      for (const h of rows) {
        let bucket = by.get(h.holderKey);
        if (!bucket) {
          bucket = [];
          by.set(h.holderKey, bucket);
        }
        bucket.push(h);
      }
      await DocumentPdf.printDoc({
        layout: await new SettingsRepo(db).printLayoutFor(PrintForms.assetCustody),
        doc: new PrintDoc({
          title:
            key === undefined
              ? 'كشف عهد الأصول الثابتة'
              : `كشف عهدة أصول — ${rows[0].holderName}`,
          leftValues: { date: isoDay(new Date()) },
          fieldValues: key !== undefined ? { party: rows[0].holderName } : {},
          sections: [...by.entries()].map(
            ([, list]) =>
              new PrintSection({
                title: `${list[0].holderName} (${AssetHolderKind.label(list[0].holderKind)})`,
                headers: [
                  'م',
                  'الأصل',
                  'النوع',
                  'الكمية',
                  'المستلم',
                  'آخر صرف',
                  'مراجع السندات',
                ],
                columnFlex: [1, 5, 3, 2, 4, 2, 4],
                rows: list.map((h, i) => {
                  const it = itemsById[h.itemId];
                  return [
                    `${i + 1}`,
                    it?.name ?? h.itemId,
                    AssetType.label(it?.assetType ?? ''),
                    it === undefined ? printNum(h.qty) : qtyText(it, h.qty),
                    [...h.receivers].join('، '),
                    h.lastDate.length === 0 ? '' : printDate(h.lastDate),
                    h.refs.join('، '),
                  ];
                }),
              }),
          ),
          footerNote:
            'الجهة المستلمة مسؤولةٌ عن الأصول المبيّنة أعلاه وعن المحافظة عليها وإعادتها عند الطلب.',
          signatureLines: [
            'المستلم (صاحب العهدة)\n....................',
            'أمين المستودع\n....................',
            'ركن الإمداد\n....................',
          ],
        }),
      });
    },
    [db, holdings, itemsById, perm, qtyText],
  );

  const printRef = useRef<() => Promise<void>>(printRegister);
  printRef.current =
    sub === 'custody' ? () => printCustody() : printRegister;

  useEffect(() => {
    mountedRef.current = true;
    screenActions?.register({
      onRefresh: () => {
        if (mountedRef.current) void loadRef.current();
      },
      onPrint: () => {
        if (
          mountedRef.current &&
          (subRef.current === 'register' || subRef.current === 'custody')
        ) {
          void printRef.current();
        }
      },
    });
    void loadRef.current();
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
    };
  }, [screenActions]);

  if (reg === null) {
    return <ImdShimmerTable />;
  }

  const renderRegisterTab = () => {
    const rows = filtered;
    const nearing = rows.filter((r) => r.life === AssetLife.nearingEnd).length;
    const expired = rows.filter((r) => r.life === AssetLife.expired).length;
    const holderKeys = new Set((reg.holdings ?? []).map((h) => h.holderKey));
    const totalBookValue = rows.reduce((s, r) => s + r.value, 0);

    return (
      <div className="flex flex-col items-stretch">
        <ImdKpis>
          <ImdKpi
            label="الأصول"
            value={nf(rows.length)}
            icon="package"
            color={c.accent}
          />
          <ImdKpi
            label="جهات في عهدتها أصول"
            value={nf(holderKeys.size)}
            icon="users"
            color={c.info}
          />
          <ImdKpi
            label="القيمة الدفترية"
            value={nfMoney(totalBookValue)}
            icon="dollar"
            color={c.success}
          />
          {nearing > 0 && (
            <ImdKpi
              label="قارب عمرها الانتهاء"
              value={nf(nearing)}
              icon="hourglass"
              color={c.warn}
            />
          )}
          {expired > 0 && (
            <ImdKpi
              label="انقضى عمرها"
              value={nf(expired)}
              icon="alert"
              color={c.danger}
            />
          )}
        </ImdKpis>

        <div className="mt-[10px]">
          {/* الأصول تتحرك بالسندات القائمة — من بنودها في «العمليات المخزنية» لا من هنا. */}
          <ImdNote text="الأصول تُستلم وتُصرف وتُحوَّل وتُرتجع وتُتلف وتُجرد بسندات «العمليات المخزنية» و«إدارة الجرد»." />
        </div>

        <div className="mt-[10px]">
          <ImdSearchBar
            controller={qCtrl}
            hint="بحث باسم الأصل أو كوده…"
            onChanged={(val) => setQueryText(val)}
            actions={[
              <ImdFit key="type" width={210}>
                <ImdSelect<string>
                  value={typeFilter}
                  items={[
                    ['', 'كل الأنواع'] as const,
                    ...types.map((t) => [t, AssetType.label(t)] as const),
                  ]}
                  onChanged={(v) => setTypeFilter(v ?? '')}
                />
              </ImdFit>,
              ...(perm.has('items', PermAction.edit)
                ? [
                    <ImdButtonOutline
                      key="mark"
                      label="تعيين صنفٍ أصلًا"
                      icon="plus"
                      small
                      onPressed={() => {
                        void markExisting();
                      }}
                    />,
                  ]
                : []),
              <ImdButtonOutline
                key="print"
                label="طباعة السجل"
                icon="printer"
                small
                onPressed={() => {
                  void printRegister();
                }}
              />,
              <ImdButtonOutline
                key="refresh"
                label="تحديث"
                icon="refresh"
                small
                onPressed={() => {
                  void load();
                }}
              />,
            ]}
          />
        </div>

        {rows.length === 0 ? (
          <ImdEmptyBox text="لا أصول بعد — علِّم الصنف «أصل ثابت» في بطاقة الصنف، ثم استلمه بسند توريد" />
        ) : (
          <ImdTable
            pageSize={50}
            cards
            columns={[
              new ImdCol('الأصل', { flex: 2 }),
              new ImdCol('النوع'),
              new ImdCol('في المستودعات', { numeric: true }),
              new ImdCol('في العهد', { numeric: true }),
              new ImdCol('المتلف', { numeric: true }),
              new ImdCol('الإجمالي', { numeric: true }),
              new ImdCol('القيمة', { numeric: true }),
              new ImdCol('العمر'),
              new ImdCol(''),
            ]}
            values={rows.map((r) => [
              r.item.name,
              AssetType.label(r.item.assetType),
              r.inStock,
              r.inCustody,
              r.destroyed,
              r.total,
              r.value,
              r.firstDate,
              '',
            ])}
            rows={rows.map((r) => {
              const whEntries = Object.entries(r.byWarehouse);
              const whTooltip =
                whEntries.length === 0
                  ? 'لا شيء في المستودعات'
                  : whEntries
                      .map(([wh, q]) => `${wh}: ${qtyText(r.item, q)}`)
                      .join('\n');
              return [
                <div key="name" className="flex flex-col items-start">
                  <span className="font-bold" style={{ color: c.text.css }}>
                    {r.item.name}
                  </span>
                  <span style={{ fontSize: 11.5, color: c.muted.css }}>
                    {r.item.code}
                  </span>
                </div>,
                <ImdChip
                  key="type"
                  label={AssetType.label(r.item.assetType)}
                  tone={ImdTone.code}
                />,
                <span key="stock" title={whTooltip}>
                  {qtyText(r.item, r.inStock)}
                </span>,
                <span key="custody">
                  {r.inCustody === 0 ? '—' : qtyText(r.item, r.inCustody)}
                </span>,
                <span
                  key="dest"
                  style={{
                    color: r.destroyed === 0 ? c.faint.css : c.danger.css,
                  }}
                >
                  {r.destroyed === 0 ? '—' : qtyText(r.item, r.destroyed)}
                </span>,
                <span
                  key="tot"
                  className="font-bold"
                  style={{ color: c.text.css }}
                >
                  {qtyText(r.item, r.total)}
                </span>,
                <span key="val">{r.value === 0 ? '—' : nfMoney(r.value)}</span>,
                <span key="life">{lifeChip(r)}</span>,
                <div key="acts" className="flex flex-wrap gap-[6px]">
                  <ImdIconButton
                    icon="list"
                    tooltip="حركات الأصل"
                    onPressed={() => {
                      setSub('moves');
                      setMoveItem(r.item.id);
                      moveItemRef.current = r.item.id;
                      void loadMoves(r.item.id);
                    }}
                  />
                  {perm.has('items', PermAction.edit) && (
                    <ImdIconButton
                      icon="edit"
                      tooltip="بيانات الأصل"
                      onPressed={() => {
                        void editAsset(r.item);
                      }}
                    />
                  )}
                </div>,
              ];
            })}
            empty="لا أصول مطابقة"
            onRowTap={undefined}
          />
        )}
      </div>
    );
  };

  const renderCustodyTab = () => {
    const rows = holdings;
    return (
      <div className="flex flex-col items-stretch">
        <ImdNote text="العهدة تُنشأ بسند صرفٍ معتمد لوحدةٍ مستفيدة أو مطبخٍ أو فرن (واسم المستلم في السند)، وتُغلق بمرتجعٍ منها." />
        <div className="mt-2">
          <ImdSearchBar
            controller={qCtrl}
            hint="بحث بالجهة أو الأصل أو اسم المستلم…"
            onChanged={(val) => setQueryText(val)}
            actions={[
              <ImdSegmented<string>
                key="kind"
                value={holderKind}
                onChanged={(v) => setHolderKind(v)}
                tabs={[
                  new ImdTab('', 'الكل'),
                  new ImdTab(AssetHolderKind.unit, 'الوحدات'),
                  new ImdTab(AssetHolderKind.facility, 'المطابخ والأفران'),
                  new ImdTab(AssetHolderKind.other, 'جهات أخرى'),
                ]}
              />,
              <ImdButtonOutline
                key="print"
                label="طباعة العهد"
                icon="printer"
                small
                onPressed={
                  rows.length === 0
                    ? undefined
                    : () => {
                        void printCustody();
                      }
                }
              />,
            ]}
          />
        </div>

        {rows.length === 0 ? (
          <ImdEmptyBox text="لا عهد أصولٍ قائمة" />
        ) : (
          <ImdTable
            pageSize={50}
            cards
            columns={[
              new ImdCol('الجهة', { flex: 2 }),
              new ImdCol('نوعها'),
              new ImdCol('الأصل', { flex: 2 }),
              new ImdCol('الكمية', { numeric: true }),
              new ImdCol('المستلم', { flex: 2 }),
              new ImdCol('آخر صرف'),
              new ImdCol('السندات', { flex: 2 }),
              new ImdCol(''),
            ]}
            rows={rows.map((h) => {
              const it = itemsById[h.itemId];
              const receiversList = [...h.receivers];
              return [
                <span
                  key="holder"
                  className="font-bold"
                  style={{ color: c.text.css }}
                >
                  {h.holderName}
                </span>,
                <ImdChip
                  key="kind"
                  label={AssetHolderKind.label(h.holderKind)}
                  tone={
                    h.holderKind === AssetHolderKind.facility
                      ? ImdTone.pend
                      : ImdTone.info
                  }
                />,
                <span key="item">{it?.name ?? h.itemId}</span>,
                <span
                  key="qty"
                  className="font-bold"
                  style={{ color: h.qty < 0 ? c.danger.css : c.text.css }}
                >
                  {it === undefined ? nf(h.qty) : qtyText(it, h.qty)}
                </span>,
                <span key="rec">
                  {receiversList.length === 0 ? '—' : receiversList.join('، ')}
                </span>,
                <span key="date">
                  {h.lastDate.length === 0 ? '—' : arDay(h.lastDate)}
                </span>,
                <span key="refs" style={{ fontSize: 12, color: c.muted.css }}>
                  {h.refs.join('، ')}
                </span>,
                <ImdIconButton
                  key="print"
                  icon="printer"
                  tooltip="كشف عهدة الجهة"
                  onPressed={() => {
                    void printCustody(h.holderKey);
                  }}
                />,
              ];
            })}
            empty="لا عهد مطابقة"
            onRowTap={undefined}
          />
        )}
      </div>
    );
  };

  const renderMovesTab = () => {
    const items = reg.items;
    return (
      <div className="flex flex-col items-stretch">
        <ImdLabeled label="الأصل">
          <ImdSelect<string>
            value={moveItem}
            items={[
              ['', 'كل الأصول'] as const,
              ...items.map(
                (r) => [r.item.id, `${r.item.code} — ${r.item.name}`] as const,
              ),
            ]}
            onChanged={(v) => {
              const next = v ?? '';
              setMoveItem(next);
              moveItemRef.current = next;
              void loadMoves(next);
            }}
          />
        </ImdLabeled>
        <div className="mt-[10px]">
          {moves === null ? (
            <ImdLd text="جارٍ تحميل الحركات…" />
          ) : (
            <ImdTable
              pageSize={50}
              columns={[
                new ImdCol('التاريخ'),
                new ImdCol('الحركة'),
                new ImdCol('المرجع'),
                new ImdCol('المستودع'),
                new ImdCol('الجهة / البيان', { flex: 2 }),
                new ImdCol('الأصل', { flex: 2 }),
                new ImdCol('الكمية', { numeric: true }),
                new ImdCol('الحالة'),
              ]}
              values={moves.map((m) => [
                m.date,
                m.kind,
                m.ref,
                m.warehouse,
                m.party,
                m.itemName,
                m.qty,
                m.status,
              ])}
              rows={moves.map((m) => [
                <span key="date">{arDay(m.date)}</span>,
                <ImdChip
                  key="kind"
                  label={m.kind}
                  tone={m.qty >= 0 ? ImdTone.ok : ImdTone.err}
                />,
                <span key="ref">{m.ref.length === 0 ? '—' : m.ref}</span>,
                <span key="wh">{m.warehouse}</span>,
                <span key="party">{m.party.length === 0 ? '—' : m.party}</span>,
                <span key="item">{m.itemName}</span>,
                <span
                  key="qty"
                  className="font-bold"
                  style={{
                    color: m.qty >= 0 ? c.success.css : c.danger.css,
                  }}
                >
                  {`${m.qty >= 0 ? '+' : '−'}${nf(Math.abs(m.qty))} ${m.unitName}`}
                </span>,
                <span
                  key="status"
                  style={{ fontSize: 12, color: c.muted.css }}
                >
                  {statusLabel(m.status)}
                </span>,
              ])}
              empty="لا حركات"
              onRowTap={undefined}
            />
          )}
        </div>
      </div>
    );
  };

  const renderTypesTab = () => {
    const canEdit = perm.has('assets', PermAction.edit);
    return (
      <div className="flex flex-col items-stretch">
        <div className="font-bold" style={{ color: c.text.css }}>
          الأنواع المضمَّنة
        </div>
        <div className="mt-[6px] flex flex-wrap gap-[6px]">
          {AssetType.all.map((t) => (
            <ImdChip
              key={t}
              label={AssetType.label(t)}
              tone={ImdTone.code}
              icon={AssetType.icon(t)}
            />
          ))}
        </div>

        <div className="mt-[14px] font-bold" style={{ color: c.text.css }}>
          الأنواع المضافة
        </div>
        <div className="mt-[6px]">
          {custom.length === 0 ? (
            <span style={{ color: c.muted.css }}>لا أنواع مضافة بعد.</span>
          ) : (
            <div className="flex flex-wrap gap-[6px]">
              {custom.map((t) => (
                <ImdChip
                  key={t}
                  label={t}
                  tone={ImdTone.info}
                  icon={canEdit ? 'x' : null}
                  onTap={
                    !canEdit
                      ? null
                      : () => {
                          if (!repo) return;
                          void (async () => {
                            await repo.removeType(t);
                            await load();
                          })();
                        }
                  }
                />
              ))}
            </div>
          )}
        </div>

        {canEdit && (
          <div className="mt-[10px] flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ImdFld
                controller={newTypeCtrl}
                hint="نوعٌ جديد: أدوات نظافة، أجهزة اتصال…"
              />
            </div>
            <ImdButton
              label="إضافة"
              icon="plus"
              small
              onPressed={() => {
                if (!repo) return;
                void (async () => {
                  await repo.addType(newTypeCtrl.text);
                  imdSetText(newTypeCtrl, '');
                  await load();
                })();
              }}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col items-stretch">
      <ImdItabs
        value={sub}
        onChanged={(v) => {
          setSub(v);
          imdSetText(qCtrl, '');
          setQueryText('');
          if (v === 'moves') {
            void loadMoves();
          }
        }}
        tabs={[
          new ImdTab('register', 'سجل الأصول', { icon: 'package' }),
          new ImdTab('custody', 'العهد لدى الجهات', { icon: 'users' }),
          new ImdTab('moves', 'حركات الأصول', { icon: 'list' }),
          new ImdTab('types', 'أنواع الأصول', { icon: 'sliders' }),
        ]}
      />
      <div className="mt-3">
        {sub === 'custody'
          ? renderCustodyTab()
          : sub === 'moves'
            ? renderMovesTab()
            : sub === 'types'
              ? renderTypesTab()
              : renderRegisterTab()}
      </div>
    </div>
  );
}
