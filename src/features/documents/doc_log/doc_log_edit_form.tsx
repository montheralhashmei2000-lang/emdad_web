import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Perm } from '../../../core/security/perm';
import { useImdColors } from '../../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdFld,
  ImdLabeled,
  ImdTextController,
} from '../../../core/ui/imd_form';
import { nf } from '../../../core/ui/imd_format';
import type { ImdColors } from '../../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdCol,
  ImdGrid,
  ImdIconButton,
  ImdNote,
  ImdSelect,
  ImdTable,
  showImdToast,
} from '../../../core/ui/imd_widgets';
import type { Item, Supplier, Warehouse } from '../../../data/db/app_database';
import type { CatalogRepo } from '../../../data/repos/catalog_repo';
import {
  DocKind,
  DocumentLineRow,
  type DocumentSummary,
  type DocumentsRepo,
} from '../../../data/repos/documents_repo';
import type { MovementsRepo } from '../../../data/repos/movements_repo';
import { ImdItemPicker } from '../../inventory/doc_kit';
import {
  docLogPlain,
  docLogStatusLabels,
  docLogStockMessage,
  type DocLogType,
} from './doc_log_helpers';

interface EditRow {
  readonly key: number;
  itemId: string;
  unitName: string;
  readonly qty: ImdTextController;
  readonly notes: ImdTextController;
  /// السطر الأصلي — منه تُنقل حقول المستفيد وإجراء الأسطوانة.
  source: DocumentLineRow | null;
}

function tryParseDouble(raw: string): number | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function round3(v: number): number {
  const r = (v < 0 ? -Math.round(-v * 1000) : Math.round(v * 1000)) / 1000;
  return r === 0 ? 0 : r;
}

export interface DocLogEditFormProps {
  readonly doc: DocumentSummary;
  readonly type: DocLogType;
  readonly lines: readonly DocumentLineRow[];
  readonly items: readonly Item[];
  readonly warehouses: readonly Warehouse[];
  readonly suppliers: readonly Supplier[];
  readonly perm: Perm;
  readonly repo: DocumentsRepo;
  readonly mv: MovementsRepo;
  readonly catalog: CatalogRepo;
  readonly checkWrite: (newWh: string) => Promise<boolean>;
  readonly onClose: (saved: boolean) => void;
  readonly colors?: ImdColors;
}

/// نموذج التعديل داخل النافذة — سطور قابلة للإضافة والحذف مع حقول الرأس وسبب التعديل.
export function DocLogEditForm({
  doc,
  type,
  lines,
  items,
  warehouses,
  suppliers,
  perm,
  repo,
  catalog,
  checkWrite,
  onClose,
  colors,
}: DocLogEditFormProps) {
  const c = useImdColors(colors);
  const mountedRef = useRef(true);
  const nextKeyRef = useRef(1);

  const [date, setDate] = useState<string>(doc.date);
  const [wh, setWh] = useState<string>(doc.warehouse);
  const [partyText, setPartyText] = useState<string>(doc.party);
  const [busy, setBusy] = useState<boolean>(false);

  const partyCtrl = useMemo(() => new ImdTextController(doc.party), [doc.party]);
  const notesCtrl = useMemo(() => new ImdTextController(doc.notes), [doc.notes]);
  const reasonCtrl = useMemo(() => new ImdTextController(), []);

  const [rows, setRows] = useState<EditRow[]>(() =>
    lines.map((l) => ({
      key: nextKeyRef.current++,
      itemId: l.itemId,
      unitName: l.unitName,
      qty: new ImdTextController(docLogPlain(l.qty)),
      notes: new ImdTextController(l.notes),
      source: l,
    })),
  );
  const rowsRef = useRef<EditRow[]>(rows);
  rowsRef.current = rows;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      partyCtrl.dispose();
      notesCtrl.dispose();
      reasonCtrl.dispose();
      for (const r of rowsRef.current) {
        r.qty.dispose();
        r.notes.dispose();
      }
    };
  }, [partyCtrl, notesCtrl, reasonCtrl]);

  const itemById = useCallback(
    (id: string): Item | null => {
      for (const it of items) {
        if (it.id === id) return it;
      }
      return null;
    },
    [items],
  );

  /// `unitsOf(it)`
  const unitsOf = useCallback(
    (it: Item | null): readonly (readonly [string, number])[] => {
      if (it === null) return [['وحدة', 1]];
      return catalog
        .unitsOf(it)
        .map((u) => [u.name, u.factor <= 0 ? 1.0 : u.factor] as const);
    },
    [catalog],
  );

  const factorOf = useCallback(
    (it: Item | null, unitName: string): number => {
      for (const u of unitsOf(it)) {
        if (u[0] === unitName) return u[1];
      }
      return 1;
    },
    [unitsOf],
  );

  const handleSave = async (): Promise<void> => {
    const reason = reasonCtrl.text.trim();
    if (reason.length === 0) {
      showImdToast('✖ اكتب سبب التعديل', { error: true, colors: c });
      return;
    }
    const party = partyCtrl.text.trim();
    if (doc.kind === DocKind.transfer && party === wh) {
      showImdToast('✖ لا يمكن التحويل إلى نفس المستودع', {
        error: true,
        colors: c,
      });
      return;
    }

    const out: DocumentLineRow[] = [];
    for (const r of rowsRef.current) {
      if (r.itemId.length === 0) continue;
      const it = itemById(r.itemId);
      const q = tryParseDouble(r.qty.text) ?? 0;
      if (q <= 0) {
        showImdToast(`✖ كمية غير صالحة للصنف ${it?.name ?? ''}`, {
          error: true,
          colors: c,
        });
        return;
      }
      const units = unitsOf(it);
      const effectiveUnit =
        r.unitName.length > 0 ? r.unitName : (units[0]?.[0] ?? it?.baseUnit ?? '');
      const f = factorOf(it, effectiveUnit);
      out.push(
        new DocumentLineRow({
          id: r.source?.id ?? '',
          itemId: r.itemId,
          itemCode: it?.code ?? '',
          itemName: it?.name ?? '',
          unitName:
            effectiveUnit.length > 0 ? effectiveUnit : (it?.baseUnit ?? ''),
          factor: f,
          qty: q,
          baseQty: round3(q * f),
          notes: r.notes.text.trim(),
          beneficiaryUnitId: r.source?.beneficiaryUnitId ?? '',
          beneficiaryUnitName: r.source?.beneficiaryUnitName ?? '',
          cylinderAction: r.source?.cylinderAction ?? '',
          expiryDate: r.source?.expiryDate ?? '',
        }),
      );
    }
    if (out.length === 0) {
      showImdToast('✖ يجب أن يحتوي المستند على صنف واحد على الأقل', {
        error: true,
        colors: c,
      });
      return;
    }
    if (!(await checkWrite(wh))) return;

    setBusy(true);
    try {
      const check = await repo.saveEdit({
        doc,
        rows: out,
        reason,
        date: date.length > 0 ? date : doc.date,
        warehouse: wh,
        party,
        headNotes: notesCtrl.text.trim(),
        actor: perm.email,
      });
      if (!mountedRef.current) return;
      if (!check.ok) {
        setBusy(false);
        showImdToast(docLogStockMessage(check, itemById(check.itemId)), {
          error: true,
          colors: c,
        });
        return;
      }
      onClose(true);
    } catch (e) {
      if (mountedRef.current) {
        setBusy(false);
        showImdToast(`✖ ${e}`, { error: true, colors: c });
      }
    }
  };

  const isTransfer = doc.kind === DocKind.transfer;
  const supplierLike =
    doc.kind === DocKind.receipt || doc.returnType === 'TO_SUPPLIER';

  const lineRow = (r: EditRow): ReactNode[] => {
    const it = itemById(r.itemId);
    const units = unitsOf(it);
    const effectiveUnit =
      r.unitName.length === 0 && units.length > 0 ? units[0][0] : r.unitName;

    return [
      <ImdItemPicker
        key="item"
        items={items}
        value={r.itemId}
        onChanged={(id) => {
          const nextUnit = unitsOf(itemById(id))[0]?.[0] ?? 'وحدة';
          setRows((prev) =>
            prev.map((row) =>
              row.key === r.key
                ? { ...row, itemId: id, unitName: nextUnit }
                : row,
            ),
          );
        }}
        colors={c}
      />,
      <ImdSelect<string>
        key="unit"
        dense={true}
        items={units.map(
          ([name, factor]) =>
            [name, factor === 1 ? name : `${name} ×${nf(factor)}`] as const,
        )}
        value={effectiveUnit}
        onChanged={(v) => {
          setRows((prev) =>
            prev.map((row) =>
              row.key === r.key
                ? { ...row, unitName: v ?? row.unitName }
                : row,
            ),
          );
        }}
        colors={c}
      />,
      <ImdFld
        key="qty"
        controller={r.qty}
        number={true}
        dense={true}
        colors={c}
      />,
      <ImdFld key="notes" controller={r.notes} dense={true} colors={c} />,
      <ImdIconButton
        key="del"
        icon="trash"
        kind={ImdBtnKind.danger}
        tooltip="حذف السطر"
        onPressed={() => {
          setRows((prev) => {
            const target = prev.find((row) => row.key === r.key);
            if (target) {
              target.qty.dispose();
              target.notes.dispose();
            }
            return prev.filter((row) => row.key !== r.key);
          });
        }}
        colors={c}
      />,
    ];
  };

  return (
    <div dir="rtl" className="flex flex-col items-stretch">
      {doc.context.sign !== 0 && (
        <ImdNote
          text={`المستند ${docLogStatusLabels[doc.status] ?? doc.status}: سيُطبَّق فرق الكميات فقط على الأرصدة عند الحفظ.`}
          colors={c}
        />
      )}
      <div style={{ height: 10 }} />
      <ImdGrid columns={4} minItemWidth={200} gap={10}>
        <ImdLabeled label="التاريخ" colors={c}>
          <ImdDateField value={date} onChanged={setDate} colors={c} />
        </ImdLabeled>
        <ImdLabeled label={isTransfer ? 'من المستودع' : 'المستودع'} colors={c}>
          <ImdSelect<string>
            items={warehouses
              .filter((w) => perm.canWh(w.name) || w.name === wh)
              .map((w) => [w.name, w.name] as const)}
            value={wh}
            onChanged={(v) => setWh(v ?? wh)}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label={type.partyLbl} colors={c}>
          {isTransfer ? (
            <ImdSelect<string>
              items={warehouses.map((w) => [w.name, w.name] as const)}
              value={partyText}
              onChanged={(v) => {
                const next = v ?? '';
                partyCtrl.text = next;
                setPartyText(next);
              }}
              colors={c}
            />
          ) : (
            <ImdFld
              controller={partyCtrl}
              hint={
                supplierLike && suppliers.length > 0
                  ? suppliers[0].name
                  : undefined
              }
              onChanged={setPartyText}
              colors={c}
            />
          )}
        </ImdLabeled>
        <ImdLabeled label="ملاحظات" colors={c}>
          <ImdFld controller={notesCtrl} colors={c} />
        </ImdLabeled>
      </ImdGrid>
      <div style={{ height: 10 }} />
      <ImdLabeled label="سبب التعديل *" colors={c}>
        <ImdFld
          controller={reasonCtrl}
          hint="مطلوب لسجل التدقيق"
          colors={c}
        />
      </ImdLabeled>
      <div style={{ height: 12 }} />
      <ImdTable
        columns={[
          new ImdCol('الصنف', { auto: false, flex: 4 }),
          new ImdCol('الوحدة', { auto: false, flex: 2 }),
          new ImdCol('الكمية', { auto: false, flex: 2 }),
          new ImdCol('ملاحظات', { auto: false, flex: 3 }),
          new ImdCol('', { width: 52 }),
        ]}
        pageSize={50}
        rowKeys={rows.map((r) => r.key)}
        rows={rows.map((r) => lineRow(r))}
        colors={c}
      />
      <div style={{ height: 10 }} />
      <div className="flex justify-start">
        <ImdButtonOutline
          label="إضافة سطر"
          icon="plus"
          small={true}
          onPressed={() => {
            setRows((prev) => [
              ...prev,
              {
                key: nextKeyRef.current++,
                itemId: '',
                unitName: '',
                qty: new ImdTextController(),
                notes: new ImdTextController(),
                source: null,
              },
            ]);
          }}
          colors={c}
        />
      </div>
      <div style={{ height: 14 }} />
      <div className="flex flex-wrap gap-2">
        <ImdButton
          label="حفظ التعديلات"
          icon="save"
          onPressed={busy ? null : () => void handleSave()}
          colors={c}
        />
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => onClose(false)}
          colors={c}
        />
      </div>
    </div>
  );
}
