import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdBulkCol, ImdBulkGrid, ImdBulkRow } from '../../core/ui/imd_bulk';
import {
  ImdF2,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdLd,
  ImdTextController,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import {
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdIconButton,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Item, Warehouse } from '../../data/db/app_database';
import { CatalogRepo, ItemUnit, unitsOfItem } from '../../data/repos/catalog_repo';
import {
  LimitInput,
  WarehouseLimitRow,
  WarehouseLimitsRepo,
} from '../../data/repos/warehouse_limits_repo';
import { PermAction } from '../../domain/access_control';
import {
  LimitStatus,
  WarehouseLimits,
  limitStatusLabel,
} from '../../domain/warehouse_limits';
import {
  ImdItemPicker,
  ImdPrintTip,
  ImdReadonlyField,
} from '../inventory/doc_kit';

export interface WarehouseDashboardViewProps {
  readonly warehouses: readonly Warehouse[];
}

function tryParseDouble(raw: string): number | null {
  const t = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

let nextDraftKey = 1;

/// سطر حدود قيد الإدخال.
class LimitDraft {
  readonly key: number;
  itemId: string;
  /// وحدة الإدخال — فارغة تعني وحدة الأساس.
  unit: string;
  readonly min: ImdTextController;
  readonly max: ImdTextController;

  constructor({
    itemId = '',
    unit = '',
    min,
    max,
  }: {
    readonly itemId?: string;
    readonly unit?: string;
    readonly min?: number | null;
    readonly max?: number | null;
  } = {}) {
    this.key = nextDraftKey++;
    this.itemId = itemId;
    this.unit = unit;
    this.min = new ImdTextController(LimitDraft._num(min));
    this.max = new ImdTextController(LimitDraft._num(max));
  }

  private static _num(v: number | null | undefined): string {
    if (v === null || v === undefined || v === 0) return '';
    return v === Math.round(v) ? `${Math.trunc(v)}` : `${v}`;
  }

  get minV(): number {
    return tryParseDouble(this.min.text) ?? 0;
  }

  get maxV(): number {
    return tryParseDouble(this.max.text) ?? 0;
  }
}

function toneOf(s: LimitStatus): ImdTone {
  switch (s) {
    case LimitStatus.low:
      return ImdTone.err;
    case LimitStatus.over:
      return ImdTone.pend;
    case LimitStatus.ok:
      return ImdTone.ok;
    case LimitStatus.none:
      return ImdTone.off;
  }
}

/// لوحة المستودع: ما تحت حدّه الأدنى وما فوق أعلاه، ومنها تُضبط الحدود دفعةً.
///
/// كانت لوحةَ معسكرات، والمعسكر جهةٌ مستفيدة لا مكان تخزين: الرصيد الذي
/// يُقارَن بالحد يقع في مستودع، ومن المستودع يُطلب التعويض. فصارت اللوحة
/// حيث يقع الرصيد، تبويبًا داخل شاشة المستودعات لا شاشةً منفصلة يُبحث عنها.
export function WarehouseDashboardView({
  warehouses,
}: WarehouseDashboardViewProps) {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const repo = useMemo(() => (db ? new WarehouseLimitsRepo(db) : null), [db]);
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const [items, setItems] = useState<Item[]>([]);
  const [rows, setRows] = useState<WarehouseLimitRow[]>([]);
  const [drafts, setDrafts] = useState<LimitDraft[]>([]);
  const [, setDraftTick] = useState<number>(0);

  const [warehouse, setWarehouse] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [editing, setEditing] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const warehouseRef = useRef(warehouse);
  warehouseRef.current = warehouse;
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const loadFor = useCallback(
    async (whName: string) => {
      if (!repo) return;
      if (whName.length === 0) {
        setRows([]);
        return;
      }
      setBusy(true);
      const loaded = await repo.dashboard(whName);
      if (!mountedRef.current) return;
      setRows(loaded);
      setBusy(false);
    },
    [repo],
  );

  const load = useCallback(async () => {
    await loadFor(warehouseRef.current);
  }, [loadFor]);

  useEffect(() => {
    mountedRef.current = true;
    void (async () => {
      if (!db) return;
      const loadedItems = await new CatalogRepo(db).items();
      if (!mountedRef.current) return;
      const main = warehouses.find((w) => w.isMain);
      const initialWh = main?.name ?? warehouses[0]?.name ?? '';
      setItems(loadedItems);
      setWarehouse(initialWh);
      warehouseRef.current = initialWh;
      setLoading(false);
      await loadFor(initialWh);
    })();
    return () => {
      mountedRef.current = false;
    };
  }, [db, loadFor, warehouses]);

  const itemById = useCallback(
    (id: string): Item | undefined => items.find((i) => i.id === id),
    [items],
  );

  /// وحدات الصنف: وحدة الأساس أولًا ثم بقية وحدات التعامل.
  const unitsOf = useCallback(
    (itemId: string): ItemUnit[] => {
      const it = itemById(itemId);
      if (!it) return [];
      const units = unitsOfItem(it);
      if (units.length === 0) {
        return [new ItemUnit({ name: it.baseUnit, factor: 1, isBase: true })];
      }
      return units;
    },
    [itemById],
  );

  const factorOf = useCallback(
    (itemId: string, unit: string): number => {
      const units = unitsOf(itemId);
      const match = units.find((u) => u.name === unit);
      return match?.factor ?? 1;
    },
    [unitsOf],
  );

  // ───────────────────────── الإدخال الجماعي

  const startEditing = () => {
    // الحدود القائمة تُفتح للتعديل بالوحدة التي أُدخلت بها، لا بوحدة الأساس:
    // من ضبط «٤ شوالات» يراها أربعة لا مئتين.
    const nextDrafts = rows.map(
      (r) =>
        new LimitDraft({
          itemId: r.limit.itemId,
          unit: r.unitName,
          min: r.min,
          max: r.max,
        }),
    );
    if (nextDrafts.length === 0) {
      nextDrafts.push(new LimitDraft());
    }
    setDrafts(nextDrafts);
    setEditing(true);
  };

  const cancelEditing = useCallback(() => {
    setDrafts([]);
    setEditing(false);
  }, []);

  const addRow = () => setDrafts((prev) => [...prev, new LimitDraft()]);

  const removeRow = (i: number) =>
    setDrafts((prev) => prev.filter((_, idx) => idx !== i));

  const duplicateRow = (i: number) => {
    setDrafts((prev) => {
      const src = prev[i];
      if (!src) return prev;
      const copy = new LimitDraft({
        unit: src.unit,
        min: src.minV,
        max: src.maxV,
      });
      return [...prev.slice(0, i + 1), copy, ...prev.slice(i + 1)];
    });
  };

  /// خطأ كل سطر على حدة — يُعرض تحته لا في رسالة واحدة أعلى الشاشة.
  const computeRowErrors = useCallback(
    (currentDrafts: readonly LimitDraft[]): Record<number, string> => {
      const out: Record<number, string> = {};
      const seen = new Map<string, number>();
      for (let i = 0; i < currentDrafts.length; i++) {
        const d = currentDrafts[i];
        const error = WarehouseLimits.validate({
          itemId: d.itemId,
          min: d.minV,
          max: d.maxV,
        });
        if (error !== null) {
          out[i] = error;
          continue;
        }
        const first = seen.get(d.itemId);
        if (first !== undefined) {
          out[i] = `مكرر مع السطر ${first + 1} — ادمجهما`;
        } else {
          seen.set(d.itemId, i);
        }
      }
      return out;
    },
    [],
  );

  const rowErrors = computeRowErrors(drafts);

  const save = useCallback(async () => {
    if (!repo) return;
    if (!perm.guard('stores', PermAction.edit)) return;
    const errors = computeRowErrors(drafts);
    const errorCount = Object.keys(errors).length;
    if (errorCount > 0) {
      showImdToast(`✖ راجع ${nf(errorCount)} سطرًا فيه خطأ`, { error: true });
      return;
    }
    const wh = warehouses.find((w) => w.name === warehouseRef.current);
    if (!wh) return;

    setBusy(true);
    const res = await repo.saveBatch({
      warehouseId: wh.id,
      warehouseName: wh.name,
      rows: drafts.map((d) => {
        const it = itemById(d.itemId);
        return new LimitInput({
          itemId: d.itemId,
          itemName: it?.name ?? '',
          unitName: d.unit.length === 0 ? (it?.baseUnit ?? '') : d.unit,
          factor: factorOf(d.itemId, d.unit),
          min: d.minV,
          max: d.maxV,
        });
      }),
      actor: auth?.currentUser?.email ?? '',
    });
    if (!mountedRef.current) return;
    setBusy(false);
    showImdToast(res.ok ? `✔ حُفظ ${nf(res.saved)} حدًّا` : res.error, {
      error: !res.ok,
    });
    if (res.ok) {
      cancelEditing();
      await loadFor(wh.name);
    }
  }, [
    auth,
    cancelEditing,
    computeRowErrors,
    drafts,
    factorOf,
    itemById,
    loadFor,
    perm,
    repo,
    warehouses,
  ]);

  const loadRef = useRef(load);
  loadRef.current = load;
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (!screenActions) return;
    const prevSave = screenActions.onSave;
    const prevRefresh = screenActions.onRefresh;
    screenActions.onRefresh = () => {
      if (mountedRef.current) void loadRef.current();
    };
    screenActions.onSave = () => {
      if (mountedRef.current && editingRef.current) {
        void saveRef.current();
      } else {
        prevSave?.();
      }
    };
    return () => {
      screenActions.onSave = prevSave;
      screenActions.onRefresh = prevRefresh;
    };
  }, [screenActions]);

  const deleteRow = useCallback(
    async (row: WarehouseLimitRow) => {
      if (!repo) return;
      if (!perm.guard('stores', PermAction.delete)) return;
      if (
        !(await imdConfirm(`حذف حد «${row.limit.itemName}»؟`, {
          ok: 'حذف',
          danger: true,
        }))
      ) {
        return;
      }
      if (!mountedRef.current) return;
      const res = await repo.delete(row.limit.id, {
        actor: auth?.currentUser?.email ?? '',
      });
      if (!mountedRef.current) return;
      showImdToast(res.ok ? '✔ حُذف الحد' : res.error, { error: !res.ok });
      if (res.ok) await load();
    },
    [auth, load, perm, repo],
  );

  // ───────────────────────── العرض

  if (loading) {
    return <ImdLd text="⏳ جارٍ التحميل…" />;
  }
  if (warehouses.length === 0) {
    return <ImdEmptyBox text="عرّف مستودعًا أولًا لتضبط حدوده" />;
  }

  const can = perm.writable('stores');
  /// صلاحية الحذف وحدها: [Perm.writable] يصدق بالإضافة أو التعديل أو
  /// الاعتماد، فكان زرُّ الحذف يظهر لمن لا يملك الحذف.
  const canDel = perm.canDelete('stores');

  const low = rows.filter((r) => r.status === LimitStatus.low).length;
  const over = rows.filter((r) => r.status === LimitStatus.over).length;
  const ok = rows.filter((r) => r.status === LimitStatus.ok).length;

  /// شريط الامتلاء: الفرق بين «قارب الامتلاء» و«تجاوز» لا يظهر في رقم.
  const renderFillBar = (r: WarehouseLimitRow) => {
    const ratio = r.fillRatio;
    if (ratio === null) {
      return <span style={{ color: c.muted.css }}>—</span>;
    }
    const clamped = Math.max(0, Math.min(1, ratio));
    const color =
      r.status === LimitStatus.low
        ? c.danger
        : r.status === LimitStatus.over
          ? c.warn
          : c.success;
    return (
      <div className="flex w-[96px] items-center">
        <div
          className="h-[7px] min-w-0 flex-1 overflow-hidden rounded-full"
          style={{ backgroundColor: c.subtle.css }}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${clamped * 100}%`,
              backgroundColor: color.css,
            }}
          />
        </div>
        <span
          className="ms-[6px] shrink-0"
          style={{ fontSize: 11, color: c.muted.css }}
        >
          {`${Math.round(ratio * 100)}%`}
        </span>
      </div>
    );
  };

  const renderDraftRow = (i: number, error: string): ImdBulkRow => {
    const d = drafts[i];
    const units = unitsOf(d.itemId);
    const current = rows.find((r) => r.limit.itemId === d.itemId);
    const factor = factorOf(d.itemId, d.unit);
    const balance =
      current === undefined
        ? null
        : WarehouseLimits.fromBase(current.balanceBase, factor);
    const unitVal = units.some((u) => u.name === d.unit)
      ? d.unit
      : (units[0]?.name ?? '');
    const displayUnit =
      d.unit.length === 0 ? (itemById(d.itemId)?.baseUnit ?? '') : d.unit;

    return new ImdBulkRow({
      error,
      badge:
        d.itemId.length === 0 ? undefined : (
          <ImdChip label={itemById(d.itemId)?.code ?? ''} tone={ImdTone.code} />
        ),
      cells: [
        <ImdItemPicker
          key={`pick-${d.key}`}
          items={items}
          value={d.itemId}
          labelOf={(it) => `${it.code} — ${it.name} (${it.baseUnit})`}
          onChanged={(v) => {
            d.itemId = v;
            // الوحدة تعود للأساس عند تبديل الصنف: وحدة صنفٍ آخر لا تعنيه.
            d.unit = '';
            setDraftTick((t) => t + 1);
          }}
        />,
        <ImdSelect<string>
          key={`unit-${d.key}`}
          items={units.map(
            (u) =>
              [
                u.name,
                u.isBase ? `${u.name} (أساس)` : `${u.name} ×${nf(u.factor)}`,
              ] as const,
          )}
          value={unitVal}
          onChanged={(v) => {
            d.unit = v ?? '';
            setDraftTick((t) => t + 1);
          }}
        />,
        <ImdFld
          key={`min-${d.key}`}
          controller={d.min}
          number
          hint="—"
          onChanged={() => setDraftTick((t) => t + 1)}
        />,
        <ImdFld
          key={`max-${d.key}`}
          controller={d.max}
          number
          hint="—"
          onChanged={() => setDraftTick((t) => t + 1)}
        />,
        <ImdReadonlyField
          key={`bal-${d.key}`}
          text={balance === null ? '—' : `${nf(balance)} ${displayUnit}`}
        />,
      ],
    });
  };

  const renderEditor = () => {
    const errorCount = Object.keys(rowErrors).length;
    const ready = drafts.length - errorCount;
    return (
      <ImdPanel title={`ضبط الحدود دفعةً — «${warehouse}»`} icon="sliders">
        <div className="flex flex-col items-stretch">
          <ImdPrintTip text="الحدّان يُكتبان بالوحدة التي تختارها لكل صنف — شوالًا أو كرتونًا أو حبة — ويُحوّلان لوحدة الأساس عند الحفظ. فتضبط الحد كما تتعامل به، وتُقارن الأرصدة بلغة واحدة. واترك حدًّا فارغًا إن لم ترد ضبطه." />
          <div className="mt-3">
            <ImdBulkGrid
              columns={[
                new ImdBulkCol('الصنف', {
                  flex: 5,
                  hint: 'ابحث بالكود أو الاسم',
                }),
                new ImdBulkCol('وحدة الإدخال', { flex: 2 }),
                new ImdBulkCol('الحد الأدنى', { flex: 2, hint: 'دونه يُنبَّه' }),
                new ImdBulkCol('الحد الأعلى', {
                  flex: 2,
                  hint: 'فوقه مخزون راكد',
                }),
                new ImdBulkCol('الرصيد الآن', { flex: 2 }),
              ]}
              rows={drafts.map((_, i) => renderDraftRow(i, rowErrors[i] ?? ''))}
              onAdd={addRow}
              onRemove={removeRow}
              onDuplicate={duplicateRow}
              addLabel="إضافة صنف"
              empty="أضف صنفًا لتضبط حدوده"
              summary={[
                <ImdChip
                  key="rows"
                  label={`السطور: ${nf(drafts.length)}`}
                  tone={ImdTone.code}
                />,
                errorCount === 0 ? (
                  <ImdChip
                    key="ok"
                    label={`جاهز للحفظ: ${nf(ready)}`}
                    tone={ImdTone.ok}
                  />
                ) : (
                  <ImdChip
                    key="err"
                    label={`أخطاء: ${nf(errorCount)}`}
                    tone={ImdTone.err}
                  />
                ),
              ]}
              actions={[
                <ImdButton
                  key="save"
                  label="حفظ الحدود"
                  icon="check"
                  small
                  busy={busy}
                  onPressed={
                    errorCount === 0 && drafts.length > 0
                      ? () => {
                          void save();
                        }
                      : undefined
                  }
                />,
                <ImdButtonOutline
                  key="cancel"
                  label="إلغاء"
                  icon="x"
                  small
                  onPressed={cancelEditing}
                />,
              ]}
            />
          </div>
        </div>
      </ImdPanel>
    );
  };

  const renderTable = () => {
    const filteredRows = rows.filter((r) => {
      switch (statusFilter) {
        case 'low':
          return r.status === LimitStatus.low;
        case 'over':
          return r.status === LimitStatus.over;
        case 'ok':
          return r.status === LimitStatus.ok;
        default:
          return true;
      }
    });

    return (
      <ImdTable
        empty={
          rows.length === 0
            ? 'لا حدود مضبوطة في هذا المستودع — اضغط «ضبط الحدود»'
            : 'لا صنف بهذه الحالة'
        }
        minWidth={880}
        columns={[
          new ImdCol('الكود'),
          new ImdCol('الصنف'),
          new ImdCol('الوحدة'),
          new ImdCol('الأدنى', { numeric: true }),
          new ImdCol('الرصيد', { numeric: true }),
          new ImdCol('الأعلى', { numeric: true }),
          new ImdCol('الامتلاء'),
          new ImdCol('الحالة'),
          new ImdCol('الإجراء المطلوب'),
          new ImdCol('', { center: true }),
        ]}
        pageSize={50}
        rows={filteredRows.map((r) => [
          <span key="code" style={{ color: c.muted.css, fontSize: 12.5 }}>
            {r.item?.code ?? '—'}
          </span>,
          <span key="name" className="font-semibold">
            {r.limit.itemName}
          </span>,
          <span key="unit">{r.unitName}</span>,
          <span key="min">{r.limit.minStock > 0 ? nf(r.min) : '—'}</span>,
          <span
            key="bal"
            className="font-bold"
            style={{
              color:
                r.status === LimitStatus.low
                  ? c.danger.css
                  : r.status === LimitStatus.over
                    ? c.warn.css
                    : c.text.css,
            }}
          >
            {nf(r.balance)}
          </span>,
          <span key="max">{r.limit.maxStock > 0 ? nf(r.max) : '—'}</span>,
          <span key="fill">{renderFillBar(r)}</span>,
          <ImdChip
            key="st"
            label={limitStatusLabel(r.status)}
            tone={toneOf(r.status)}
          />,
          // الرقم وحده لا يقول ماذا أفعل: «ينقصه ٨ شوالات» يقوله.
          <span
            key="act"
            style={{
              fontSize: 12.5,
              color:
                r.status === LimitStatus.low ? c.danger.css : c.muted.css,
            }}
          >
            {r.status === LimitStatus.low
              ? `حوّل ${nf(r.shortfall)} ${r.unitName}`
              : r.status === LimitStatus.over
                ? `فائض ${nf(r.surplus)} ${r.unitName}`
                : '—'}
          </span>,
          canDel ? (
            <ImdIconButton
              key="del"
              icon="trash"
              tooltip="حذف الحد"
              onPressed={() => {
                void deleteRow(r);
              }}
            />
          ) : (
            <span key="del" />
          ),
        ])}
      />
    );
  };

  return (
    <div className="flex flex-col items-stretch">
      <ImdKpis large>
        <ImdKpi label="أصناف لها حدود" value={nf(rows.length)} />
        <ImdKpi
          label="تحت الأدنى"
          value={nf(low)}
          extra={
            low === 0 ? undefined : (
              <ImdChip label="يحتاج تعويضًا" tone={ImdTone.err} />
            )
          }
        />
        <ImdKpi
          label="فوق الأعلى"
          value={nf(over)}
          extra={
            over === 0 ? undefined : (
              <ImdChip label="مخزون راكد" tone={ImdTone.pend} />
            )
          }
        />
        <ImdKpi label="ضمن الحدود" value={nf(ok)} />
      </ImdKpis>

      <ImdICard>
        <ImdF2>
          <ImdLabeled label="المستودع" size={11}>
            <ImdSelect<string>
              items={warehouses.map(
                (w) =>
                  [w.name, w.isMain ? `${w.name} — رئيسي` : w.name] as const,
              )}
              value={warehouse}
              onChanged={(v) => {
                const next = v ?? '';
                setWarehouse(next);
                warehouseRef.current = next;
                cancelEditing();
                void loadFor(next);
              }}
            />
          </ImdLabeled>
          <ImdLabeled label="الحالة" size={11}>
            <ImdSelect<string>
              items={[
                ['', 'الكل'] as const,
                ['low', 'تحت الأدنى'] as const,
                ['over', 'فوق الأعلى'] as const,
                ['ok', 'ضمن الحدود'] as const,
              ]}
              value={statusFilter}
              onChanged={(v) => setStatusFilter(v ?? '')}
            />
          </ImdLabeled>
          <ImdLabeled label=" " size={11}>
            <div className="flex flex-wrap gap-x-[10px] gap-y-2">
              <ImdButtonOutline
                label="تحديث"
                icon="refresh"
                small
                onPressed={() => {
                  void load();
                }}
              />
              {can && !editing && (
                <ImdButtonOutline
                  label={rows.length === 0 ? 'ضبط الحدود' : 'تعديل الحدود دفعةً'}
                  icon="sliders"
                  small
                  onPressed={startEditing}
                />
              )}
            </div>
          </ImdLabeled>
        </ImdF2>
      </ImdICard>

      {editing && renderEditor()}

      <ImdPanel title={`حدود مخزون «${warehouse}»`} icon="package">
        {busy ? <ImdLd text="⏳ جارٍ الحساب…" /> : renderTable()}
      </ImdPanel>
    </div>
  );
}
