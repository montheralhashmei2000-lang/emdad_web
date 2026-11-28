import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  VoucherData,
  VoucherKind,
  VoucherLine,
  VoucherPrint,
} from '../../core/print/voucher_print';
import { askVoucherPrint } from '../../core/print/voucher_print_dialog';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdFld,
  ImdLabeled,
  ImdLd,
  ImdTextController,
} from '../../core/ui/imd_form';
import { arDate, arDay, arDigits, nf } from '../../core/ui/imd_format';
import { ImdIcon } from '../../core/ui/imd_icon';
import { ImdShimmerTable } from '../../core/ui/imd_shimmer';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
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
  ImdTable,
  ImdTone,
  imdConfirm,
  imdPrompt,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type {
  Issue,
  Item,
  Receipt,
  Return,
  Supplier,
  Transfer,
  Warehouse,
} from '../../data/db/app_database';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import {
  DocKind,
  DocKindValues,
  DocumentsRepo,
  type DocumentSummary,
} from '../../data/repos/documents_repo';
import { MealDispatchRepo } from '../../data/repos/meal_dispatch_repo';
import { MovementsRepo } from '../../data/repos/movements_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { SignaturesRepo } from '../../data/repos/signatures_repo';
import { StateError } from '../../data/repos/users_repo';
import { PermAction } from '../../domain/access_control';
import { CylAction } from '../../domain/cylinders';
import { ESignMode, ESignPolicy } from '../../domain/esign_policy';
import { IssueRecipientKind, StoreKind } from '../../domain/voucher_context';
import { DocLogEditForm } from './doc_log/doc_log_edit_form';
import {
  docLogStatusLabels,
  docLogStatusTone,
  docLogStockMessage,
  docLogTypeOf,
  docLogTypes,
  type DocLogType,
} from './doc_log/doc_log_helpers';

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function tryParseDartDateTime(iso: string): Date | null {
  const s = iso.trim();
  if (s.length === 0) return null;
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      s,
    );
  if (!m) return null;
  const tz = m[8];
  if (tz) {
    const normalized = s.includes(' ') ? s.replace(' ', 'T') : s;
    const d = new Date(normalized);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const h = m[4] ? Number.parseInt(m[4], 10) : 0;
  const mi = m[5] ? Number.parseInt(m[5], 10) : 0;
  const sec = m[6] ? Number.parseInt(m[6], 10) : 0;
  const ms = m[7] ? Number.parseInt(m[7].slice(0, 3).padEnd(3, '0'), 10) : 0;
  const d = new Date(y, mo - 1, day, h, mi, sec, ms);
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== y ||
    d.getMonth() !== mo - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d;
}

/// طابع التعديل مقروءًا: يُخزَّن ISO كاملًا («2026-09-29T14:33:07.123»)،
/// وعرضُه خامًا يُغرق العمود في تفاصيل لا تُقرأ. وما تعذّر تحليله يُعرض كما
/// هو: طابعٌ غريبٌ خيرٌ من خانةٍ فارغة عند المراجعة.
function formatStamp(iso: string): string {
  const t = tryParseDartDateTime(iso);
  if (t === null) return iso.length === 0 ? '—' : arDigits(iso);
  const hh = t.getHours().toString().padStart(2, '0');
  const mm = t.getMinutes().toString().padStart(2, '0');
  return `${arDate(t)} · ${arDigits(`${hh}:${mm}`)}`;
}

export interface DocLogViewProps {
  /// أنواع السندات المعروضة. `null` يعني كل ما يسمح به المستخدم — تستعمله
  /// الشاشة العامة، بينما تمرّر كل شاشة حركة نوعها وحده.
  readonly kinds?: ReadonlySet<DocKind> | readonly DocKind[] | null;

  /// مدمج داخل تبويب شاشة أخرى: بلا عنوان صفحة ولا مرشّح نوع.
  readonly embedded?: boolean;

  /// أزرار إضافية خاصة بالشاشة المضيفة تُعرض بجوار الإجراءات القياسية
  /// (مثل «تعديل القوة» في أوامر الصرف). `reload` يعيد تحميل السجل بعدها.
  readonly extraActions?: (
    doc: DocumentSummary,
    reload: () => Promise<void>,
  ) => readonly ReactNode[];

  readonly colors?: ImdColors;
}

/// سجل المستندات — نقل مطابق لـ `documents-center.js`:
/// عرض وإعادة طباعة وتعديل وإلغاء سندات الاستلام والصرف والتحويل والمرتجعات.
/// الصلاحيات: `documents.<action>` أو صلاحية شاشة المستند نفسها، والنطاق `canWh`،
/// والمستودع المجمّد للجرد يمنع التعديل والإلغاء.
export function DocLogView({
  kinds = null,
  embedded = false,
  extraActions,
  colors,
}: DocLogViewProps) {
  const db = useAppDatabase();
  const auth = useAuthService();
  const c = useImdColors(colors);

  const perm = useMemo(() => Perm.of(auth), [auth]);
  const repo = useMemo(() => (db ? new DocumentsRepo(db) : null), [db]);
  const mv = useMemo(() => (db ? new MovementsRepo(db) : null), [db]);

  const qCtrl = useMemo(() => new ImdTextController(), []);
  const [qText, setQText] = useState<string>('');

  const [typeFilter, setTypeFilter] = useState<DocKind | null>(null);
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [whFilter, setWhFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');

  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [items, setItems] = useState<readonly Item[]>([]);
  const [whs, setWhs] = useState<readonly Warehouse[]>([]);
  const [sups, setSups] = useState<readonly Supplier[]>([]);

  /// وضع التوقيع الإلكتروني (H-5): في اليدوي يظهر زرّ «توقيع» لمن يملك صلاحيته.
  const [esignMode, setEsignMode] = useState<ESignMode>(ESignMode.auto);

  /// أسماء الأصناف داخل كل سند — يحتاجها البحث داخل السطور لا الرؤوس وحدها.
  const lineTextRef = useRef<Map<string, string>>(new Map());
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      qCtrl.dispose();
    };
  }, [qCtrl]);

  const canSign = useMemo(() => {
    const u = auth?.currentUser ?? null;
    if (u === null || !auth) return false;
    return ESignPolicy.canSign({
      role: u.role,
      permissions: auth.permissionsOf(u),
    });
  }, [auth]);

  // ───────── الصلاحيات ─────────
  const dp = useCallback(
    (action: string): boolean => perm.has('documents', action),
    [perm],
  );

  const allowed = useCallback(
    (t: DocLogType): boolean =>
      dp(PermAction.view) || perm.has(t.perm, PermAction.view),
    [dp, perm],
  );

  const kindsKey =
    kinds === null || kinds === undefined
      ? null
      : Array.from(kinds).sort().join(',');

  const kindsSet = useMemo<ReadonlySet<DocKind> | null>(() => {
    if (kindsKey === null) return null;
    const set = new Set<DocKind>();
    for (const part of kindsKey.split(',')) {
      if (part.length > 0) set.add(part as DocKind);
    }
    return set;
  }, [kindsKey]);

  const allowedTypes = useMemo<readonly DocLogType[]>(
    () =>
      docLogTypes.filter(
        (t) => allowed(t) && (kindsSet === null || kindsSet.has(t.kind)),
      ),
    [allowed, kindsSet],
  );

  const canPrint = useCallback(
    (t: DocLogType): boolean =>
      dp(PermAction.print) || perm.has(t.perm, PermAction.print),
    [dp, perm],
  );

  const canEdit = useCallback(
    (g: DocumentSummary): boolean => {
      const t = docLogTypeOf(g.kind);
      return (
        g.status !== 'CANCELLED' &&
        perm.canWh(g.warehouse) &&
        (dp(PermAction.edit) || perm.has(t.perm, PermAction.edit)) &&
        g.editable
      );
    },
    [dp, perm],
  );

  const canDelete = useCallback(
    (g: DocumentSummary): boolean => {
      const t = docLogTypeOf(g.kind);
      return (
        g.status !== 'CANCELLED' &&
        perm.canWh(g.warehouse) &&
        (dp(PermAction.delete) || perm.has(t.perm, PermAction.delete))
      );
    },
    [dp, perm],
  );

  // ───────── التحميل ─────────
  /// `load()`
  const load = useCallback(async (): Promise<void> => {
    if (!db || !repo) return;
    const targetKinds = new Set<DocKind>(allowedTypes.map((t) => t.kind));
    const loadedDocs = await repo.list({
      kinds: targetKinds,
      scope: perm.scope,
    });
    const catalog = new CatalogRepo(db);
    const loadedItems = await catalog.items();
    const loadedWhs = await catalog.warehouses();
    const loadedSups = await catalog.suppliers();
    const loadedEsignMode = await new SettingsRepo(db).esignMode();

    const nextLineText = new Map<string, string>();
    for (const d of loadedDocs) {
      const ls = await repo.lines(d.kind, d.refNo);
      nextLineText.set(
        `${d.kind}:${d.refNo}`,
        ls
          .map((l) => l.itemName)
          .join(' ')
          .toLowerCase(),
      );
    }
    if (!mountedRef.current) return;
    lineTextRef.current = nextLineText;
    setDocs(loadedDocs);
    setItems(loadedItems);
    setWhs(loadedWhs);
    setSups(loadedSups);
    setEsignMode(loadedEsignMode);
  }, [allowedTypes, db, perm, repo]);

  useEffect(() => {
    void load();
  }, [load]);

  /// توقيعٌ إلكترونيٌّ يدويٌّ لسندٍ محفوظ باسم القائد — في الوضع اليدوي، وبصلاحية
  /// `esign.approve` (المالك ومن مُنحها صراحةً).
  const handleSign = async (g: DocumentSummary): Promise<void> => {
    if (!db) return;
    if (!canSign) {
      showImdToast('✖ التوقيع الإلكتروني لمن مُنح صلاحيته وحده', {
        error: true,
        colors: c,
      });
      return;
    }
    const ok = await imdConfirm(
      `توقيع ${docLogTypeOf(g.kind).label} «${g.refNo}» إلكترونيًّا باسم القائد؟\n` +
        'يُطبع رمز التحقق على كل نسخةٍ منه بعد اليوم، ويسقط إن عُدِّل السند.',
      { ok: 'توقيع', colors: c },
    );
    if (!ok || !mountedRef.current) return;
    const signatures = new SignaturesRepo(db);
    try {
      const payload = await signatures.payloadOfStored(g.refNo);
      if (payload === null) {
        throw new StateError('✖ السند غير موجود — حدّث القائمة');
      }
      await signatures.signManually({
        docRef: g.refNo,
        status: g.status,
        payload,
        actorEmail: perm.email,
      });
      if (mountedRef.current) {
        showImdToast(`✔ وُقِّع السند ${g.refNo}`, { colors: c });
      }
    } catch (e) {
      if (e instanceof StateError) {
        if (mountedRef.current) {
          showImdToast(e.message, { error: true, colors: c });
        }
      } else {
        throw e;
      }
    }
  };

  /// زر «تحديث» في شريط المرشّحات.
  const handleRefresh = async (): Promise<void> => {
    await load();
    if (mountedRef.current) {
      showImdToast('✔ تم التحديث', { colors: c });
    }
  };

  /// التصفية — الحالة الفارغة تُخفي الملغى.
  const filtered = useMemo<DocumentSummary[]>(() => {
    const q = qText.trim().toLowerCase();
    return (docs ?? []).filter((g) => {
      if (typeFilter !== null && g.kind !== typeFilter) return false;
      if (fromDate.length > 0 && compareStrings(g.date, fromDate) < 0) {
        return false;
      }
      if (toDate.length > 0 && compareStrings(g.date, toDate) > 0) {
        return false;
      }
      if (whFilter.length > 0 && g.warehouse !== whFilter && g.party !== whFilter) {
        return false;
      }
      if (statusFilter.length > 0) {
        if (g.status !== statusFilter) return false;
      } else if (g.status === 'CANCELLED') {
        return false;
      }
      if (q.length === 0) return true;
      const line = lineTextRef.current.get(`${g.kind}:${g.refNo}`) ?? '';
      return (
        [g.refNo, g.party, g.warehouse, g.createdBy].some((v) =>
          v.toLowerCase().includes(q),
        ) || line.includes(q)
      );
    });
  }, [docs, fromDate, qText, statusFilter, toDate, typeFilter, whFilter]);

  /// `statusLbl(g)` — المرتجع غير الملغى يعرض نوعه وحالته بدل كلمة «معتمد».
  const statusLabel = (g: DocumentSummary): string => {
    if (g.kind === DocKind.returnDoc && g.status !== 'CANCELLED') {
      return g.returnType === 'TO_SUPPLIER'
        ? 'إلى مورد'
        : `من وحدة — ${g.condition}`;
    }
    return docLogStatusLabels[g.status] ?? (g.status.length === 0 ? '—' : g.status);
  };

  const itemById = useCallback(
    (id: string): Item | null => {
      for (const it of items) {
        if (it.id === id) return it;
      }
      return null;
    },
    [items],
  );

  const infoBox = (
    label: string,
    value: string,
    boxColors: ImdColors,
  ): ReactNode => (
    <div
      className="flex flex-col items-start"
      style={{
        padding: '8px 10px',
        backgroundColor: boxColors.bg.css,
        border: `1px solid ${boxColors.line.css}`,
        borderRadius: 10,
      }}
    >
      <span style={{ fontSize: 11.5, color: boxColors.muted.css }}>{label}</span>
      <span
        style={{
          fontSize: 13.5,
          fontWeight: 700,
          color: boxColors.text.css,
        }}
      >
        {value}
      </span>
    </div>
  );

  // ───────── عرض ─────────
  /// `viewDoc(g)`
  const handleView = async (g: DocumentSummary): Promise<void> => {
    if (!repo) return;
    const t = docLogTypeOf(g.kind);
    const lines = await repo.lines(g.kind, g.refNo);
    if (!mountedRef.current) return;

    await showImdModal<void>({
      title: `${t.label} — ${g.refNo}`,
      icon: t.icon,
      maxWidth: 980,
      colors: c,
      builder: (ctx) => (
        <div dir="rtl" className="flex flex-col items-stretch">
          <ImdGrid columns={6} minItemWidth={180} gap={8}>
            {infoBox('التاريخ', g.date.length === 0 ? '—' : g.date, ctx.colors)}
            {infoBox(
              'المستودع',
              g.warehouse.length === 0 ? '—' : g.warehouse,
              ctx.colors,
            )}
            {infoBox(
              t.partyLbl,
              g.party.length === 0 ? '—' : g.party,
              ctx.colors,
            )}
            {infoBox('الحالة', statusLabel(g), ctx.colors)}
            {infoBox(
              'المُنشئ',
              g.createdBy.length === 0 ? '—' : g.createdBy,
              ctx.colors,
            )}
            {infoBox(
              'ملاحظات',
              g.notes.length === 0 ? '—' : g.notes,
              ctx.colors,
            )}
          </ImdGrid>
          <div style={{ height: 10 }} />
          <ImdTable
            columns={[
              new ImdCol('م', { numeric: true }),
              new ImdCol('الكود'),
              new ImdCol('الصنف'),
              new ImdCol('الكمية', { numeric: true }),
              new ImdCol('الوحدة'),
              new ImdCol('بوحدة الأساس', { numeric: true }),
              ...(g.kind === DocKind.issue ? [new ImdCol('المستفيد')] : []),
              new ImdCol('ملاحظات'),
            ]}
            pageSize={50}
            colors={ctx.colors}
            rows={lines.map((l, i) => [
              <span key="n">{nf(i + 1)}</span>,
              <span key="code">{l.itemCode}</span>,
              <span key="name">{l.itemName}</span>,
              <span key="qty">{nf(l.qty)}</span>,
              <span key="unit">{l.unitName}</span>,
              <span key="base">
                {`${nf(l.baseQty)} ${itemById(l.itemId)?.baseUnit ?? ''}`.trim()}
              </span>,
              ...(g.kind === DocKind.issue
                ? [
                    <span key="ben">
                      {l.beneficiaryUnitName.length === 0
                        ? '—'
                        : l.beneficiaryUnitName}
                    </span>,
                  ]
                : []),
              <span key="notes">{l.notes.length === 0 ? '—' : l.notes}</span>,
            ])}
          />
          {g.editLog.length > 0 && (
            <>
              <div style={{ height: 14 }} />
              <div className="flex items-center">
                <ImdIcon name="clock" size={16} color={ctx.colors.accent} />
                <span style={{ width: 6 }} />
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    color: ctx.colors.text.css,
                  }}
                >
                  سجل التعديلات
                </span>
                <span style={{ width: 8 }} />
                <ImdChip
                  label={`${nf(g.editLog.length)} تعديل`}
                  tone={ImdTone.info}
                  colors={ctx.colors}
                />
              </div>
              <div style={{ height: 6 }} />
              {/* ثلاثة أعمدة لا سطرٌ متصل: «من غيّر وماذا ومتى» سؤالٌ يُقرأ بالمسح
                  لا بالقراءة، والسطر المتصل يخفي الثلاثة في بعضها. */}
              <ImdTable
                columns={[
                  new ImdCol('متى', { width: 150 }),
                  new ImdCol('مَن', { width: 140 }),
                  new ImdCol('ما تغيّر', { flex: 3 }),
                ]}
                colors={ctx.colors}
                rows={g.editLog.map((e) => [
                  <span key="at">{formatStamp(e.at)}</span>,
                  <span key="by">{e.by.length === 0 ? '—' : e.by}</span>,
                  <span key="sum">
                    {e.summary.length === 0 ? '—' : e.summary}
                  </span>,
                ])}
              />
            </>
          )}
          {g.cancelReason.length > 0 && (
            <>
              <div style={{ height: 10 }} />
              <ImdNote
                text={`سبب الإلغاء: ${g.cancelReason}`}
                colors={ctx.colors}
              />
            </>
          )}
        </div>
      ),
      actions: (ctx) => (
        <ImdButtonOutline
          label="إغلاق"
          onPressed={() => ctx.close()}
          colors={ctx.colors}
        />
      ),
    });
  };

  // ───────── طباعة ─────────
  /// `printDoc(g)`
  const handlePrint = async (g: DocumentSummary): Promise<void> => {
    if (!db || !repo) return;
    const t = docLogTypeOf(g.kind);
    if (!canPrint(t)) {
      showImdToast('✖ لا تملك صلاحية طباعة المستندات المحفوظة', {
        error: true,
        colors: c,
      });
      return;
    }
    const lines = await repo.lines(g.kind, g.refNo);
    const raw = await repo.rawLines(g.kind, g.refNo);
    if (lines.length === 0 || raw.length === 0 || !mountedRef.current) return;
    const head = raw[0];
    // الصرف متعدد الجهات (targetType = 3) يُطبع بعمود الوحدة المستفيدة.
    const multi = g.kind === DocKind.issue && (head as Issue).targetType === 3;
    const kind: VoucherKind = (() => {
      switch (g.kind) {
        case DocKind.receipt:
          return VoucherKind.receive;
        case DocKind.issue:
          return VoucherKind.issue;
        case DocKind.transfer:
          return VoucherKind.transfer;
        case DocKind.returnDoc:
          return g.returnType === 'TO_SUPPLIER'
            ? VoucherKind.returnToSupplier
            : VoucherKind.returnFromUnit;
      }
    })();

    // الورق والنسخ: أمر الصرف بنسخ المستودع/المستلم/السائق، والتحويل بنسخ
    // المصدر/الهدف/السائق، وغيرهما الورق وحده.
    // أمر صرفٍ أو تحويلٍ كل أصنافه أصولٌ ثابتة يُطبع بلا قوةٍ ولا مدة إعاشة.
    const catalog = new CatalogRepo(db);
    const itemIds = lines.map((l) => l.itemId);
    const assetIds = await catalog.assetIdsAmong(itemIds);
    const assets = VoucherData.isAssetVoucher(itemIds, assetIds);
    // جهة الصرف ونوع المخزن كما حُفظا: مطبخٌ أو فرنٌ أو استثنائي، ومن رئيسيٍّ أو فرعي.
    const mains = new Set(
      (await catalog.warehouses()).filter((w) => w.isMain).map((w) => w.name),
    );
    let recipient = IssueRecipientKind.unit;
    let meal = '';
    if (g.kind === DocKind.issue) {
      const issueHead = head as Issue;
      meal = await new MealDispatchRepo(db).mealLabelOfIssue(g.refNo);
      const facilityId = issueHead.facilityId;
      const facility =
        facilityId.length === 0
          ? null
          : ((await catalog.facilities()).find((f) => f.id === facilityId) ??
            null);
      recipient = IssueRecipientKind.fromTarget(issueHead.targetType, {
        facilityType: facility?.fType ?? '',
      });
    }
    if (!mountedRef.current) return;
    const options = await askVoucherPrint(db, kind);
    if (options === null || !mountedRef.current) return;

    const receiptHead = g.kind === DocKind.receipt ? (head as Receipt) : null;
    const issueHead = g.kind === DocKind.issue ? (head as Issue) : null;
    const transferHead = g.kind === DocKind.transfer ? (head as Transfer) : null;
    const returnHead = g.kind === DocKind.returnDoc ? (head as Return) : null;

    try {
      await VoucherPrint.print({
        db,
        title: t.label,
        kind,
        options,
        refNo: g.refNo,
        date: g.date,
        warehouse: g.warehouse,
        party: g.party,
        notes: g.notes,
        multiUnit: multi,
        invoiceNo: receiptHead ? receiptHead.invoiceNo : '',
        audit: receiptHead ? receiptHead.audit : '',
        supervision: receiptHead ? receiptHead.supervision : '',
        statusLabel: statusLabel(g),
        saved: true,
        status: g.status,
        condition: g.kind === DocKind.returnDoc ? g.condition : '',
        origRef: returnHead ? returnHead.origRef : '',
        strength:
          issueHead && !assets
            ? nf(issueHead.soldierCount)
            : // تحويلٌ بحسب الاستحقاق: قوته مسجَّلة مع السند، والعادي صفر.
              transferHead && !assets && transferHead.strength > 0
              ? nf(transferHead.strength)
              : '',
        receiver: issueHead ? issueHead.receiverName : '',
        days:
          issueHead && !assets
            ? nf(issueHead.durationDays)
            : transferHead && !assets && transferHead.strength > 0
              ? nf(transferHead.durationDays)
              : '',
        campName: transferHead ? transferHead.campName : '',
        assets,
        recipientKind: recipient,
        fromStore: StoreKind.of(g.warehouse, mains),
        toStore:
          g.kind === DocKind.transfer
            ? StoreKind.of(g.party, mains)
            : StoreKind.unknown,
        meal,
        lines: lines.map(
          (l) =>
            new VoucherLine({
              itemName: l.itemName,
              unitName: l.unitName,
              qty: l.qty,
              itemCode: l.itemCode,
              notes: l.notes,
              operation: CylAction.label(l.cylinderAction),
              beneficiary: l.beneficiaryUnitName,
            }),
        ),
      });
    } catch (e) {
      if (mountedRef.current) {
        showImdToast(`✖ خدمة الطباعة غير متاحة: ${e}`, {
          error: true,
          colors: c,
        });
      }
    }
  };

  // ───────── فحوص مشتركة ─────────
  /// `checkWrite(g, action, newWh)`
  const checkWrite = async (
    g: DocumentSummary,
    action: string,
    newWh = '',
  ): Promise<boolean> => {
    if (!mv) return false;
    const t = docLogTypeOf(g.kind);
    if (!(dp(action) || perm.has(t.perm, action))) {
      showImdToast(
        `✖ لا تملك صلاحية ${action === PermAction.edit ? 'تعديل' : 'إلغاء'} المستندات المحفوظة (${t.label})`,
        { error: true, colors: c },
      );
      return false;
    }
    // نطاق الصلاحيات: التحويل يُفحص على مستودعه المصدر فقط، والباقي على كل مستودعاته.
    const all = new Set<string>(
      [g.warehouse, g.destWarehouse, newWh].filter((w) => w.length > 0),
    );
    const src =
      g.kind === DocKind.transfer
        ? new Set<string>([g.warehouse, newWh].filter((w) => w.length > 0))
        : all;
    for (const w of src) {
      if (!perm.canWh(w)) {
        showImdToast(Perm.scopeBlock(w), { error: true, colors: c });
        return false;
      }
    }
    for (const w of all) {
      const no = await mv.frozenOrder(w);
      if (no !== null) {
        if (mountedRef.current) {
          showImdToast(`✖ المستودع «${w}» مجمّد بسبب الجرد ${no}`, {
            error: true,
            colors: c,
          });
        }
        return false;
      }
    }
    return true;
  };

  // ───────── تعديل ─────────
  /// `editDoc(g)`
  const handleEdit = async (g: DocumentSummary): Promise<void> => {
    if (!db || !repo || !mv) return;
    const t = docLogTypeOf(g.kind);
    if (!g.editable) {
      showImdToast('✖ لا يمكن تعديل هذا المستند في حالته الحالية', {
        error: true,
        colors: c,
      });
      return;
    }
    const lines = await repo.lines(g.kind, g.refNo);
    if (!mountedRef.current) return;
    const saved = await showImdModal<boolean>({
      title: `تعديل ${t.label} — ${g.refNo}`,
      icon: 'edit',
      maxWidth: 980,
      colors: c,
      builder: (ctx) => (
        <DocLogEditForm
          doc={g}
          type={t}
          lines={lines}
          items={items}
          warehouses={whs}
          suppliers={sups}
          perm={perm}
          repo={repo}
          mv={mv}
          catalog={new CatalogRepo(db)}
          checkWrite={(newWh) => checkWrite(g, PermAction.edit, newWh)}
          onClose={(ok) => ctx.close(ok)}
          colors={ctx.colors}
        />
      ),
    });
    if (saved === true) {
      await load();
      if (mountedRef.current) {
        showImdToast(`✔ حُفظ تعديل المستند ${g.refNo}`, { colors: c });
      }
    }
  };

  // ───────── إلغاء ─────────
  /// `cancelDoc(g)`
  const handleCancel = async (g: DocumentSummary): Promise<void> => {
    if (!repo) return;
    const t = docLogTypeOf(g.kind);
    if (!(await checkWrite(g, PermAction.delete))) return;
    if (!mountedRef.current) return;
    const affects = g.context.sign !== 0;
    const why = await imdPrompt(
      `إلغاء ${t.label} «${g.refNo}»${affects ? ' سيعكس أثره على الأرصدة' : ''}.\nاكتب سبب الإلغاء:`,
      { ok: 'تأكيد الإلغاء', colors: c },
    );
    if (why === null) return;
    if (why.trim().length === 0) {
      if (mountedRef.current) {
        showImdToast('✖ سبب الإلغاء مطلوب', { error: true, colors: c });
      }
      return;
    }
    const check = await repo.cancel({
      doc: g,
      reason: why.trim(),
      cancelledBy: perm.email,
    });
    if (!mountedRef.current) return;
    if (!check.ok) {
      showImdToast(docLogStockMessage(check, itemById(check.itemId)), {
        error: true,
        colors: c,
      });
      return;
    }
    await load();
    if (mountedRef.current) {
      showImdToast(
        `✔ أُلغي المستند ${g.refNo}${affects ? ' وعُكس أثره على الأرصدة' : ''}`,
        { colors: c },
      );
    }
  };

  const renderRow = (g: DocumentSummary): ReactNode[] => {
    const t = docLogTypeOf(g.kind);
    const extras = extraActions ? extraActions(g, load) : [];
    return [
      // أيقونة ونص مضمَّنان كما في `ic(ty.icon)+' '+ty.label` — يلتفان معًا عند ضيق العمود.
      <span key="type" className="inline-flex items-center">
        <span
          className="inline-flex shrink-0 items-center"
          style={{ marginInlineEnd: 6 }}
        >
          <ImdIcon name={t.icon} size={15} color={c.muted} />
        </span>
        <span>{t.label}</span>
      </span>,
      <div
        key="ref"
        className="flex flex-wrap items-center"
        style={{ columnGap: 6, rowGap: 4 }}
      >
        <span style={{ fontWeight: 700 }}>{g.refNo}</span>
        {g.editCount > 0 && (
          <ImdChip
            label={`معدّل ${nf(g.editCount)}`}
            tone={ImdTone.code}
            colors={c}
          />
        )}
      </div>,
      <span key="date">{g.date.length === 0 ? '—' : arDay(g.date)}</span>,
      <span key="wh">{g.warehouse.length === 0 ? '—' : g.warehouse}</span>,
      <span key="party">{g.party.length === 0 ? '—' : g.party}</span>,
      <span key="lines">{nf(g.linesCount)}</span>,
      <ImdChip
        key="status"
        label={statusLabel(g)}
        tone={docLogStatusTone(g.status)}
        colors={c}
      />,
      <span key="by">{g.createdBy.length === 0 ? '—' : g.createdBy}</span>,
      <div key="actions" className="flex flex-wrap items-center gap-[6px]">
        <ImdButtonOutline
          label="عرض"
          icon="eye"
          small={true}
          onPressed={() => void handleView(g)}
          colors={c}
        />
        {canPrint(t) && (
          <ImdButtonOutline
            label="طباعة"
            icon="printer"
            small={true}
            onPressed={() => void handlePrint(g)}
            colors={c}
          />
        )}
        {canEdit(g) && (
          <ImdButton
            label="تعديل"
            icon="edit"
            small={true}
            onPressed={() => void handleEdit(g)}
            colors={c}
          />
        )}
        {esignMode === ESignMode.manual &&
          ESignPolicy.signable(g.status) &&
          canSign && (
            <ImdButtonOutline
              label="توقيع"
              icon="key"
              small={true}
              onPressed={() => void handleSign(g)}
              colors={c}
            />
          )}
        {canDelete(g) && (
          <ImdButton
            label="إلغاء"
            icon="ban"
            small={true}
            kind={ImdBtnKind.danger}
            onPressed={() => void handleCancel(g)}
            colors={c}
          />
        )}
        {extras.map((el, idx) => (
          <Fragment key={`extra-${idx}`}>{el}</Fragment>
        ))}
      </div>,
    ];
  };

  if (!db) return null;

  if (allowedTypes.length === 0) {
    const denied = (
      <ImdPanel colors={c}>
        <ImdLd text="لا تملك صلاحية عرض أي نوع من المستندات." colors={c} />
      </ImdPanel>
    );
    return embedded ? denied : <ImdPage>{denied}</ImdPage>;
  }

  const scope = perm.scope;
  const rows = filtered;

  const body = (
    <>
      {!embedded && (
        <ImdPageTitle
          title="سجل المستندات"
          icon="folder"
          subtitle={
            'عرض وطباعة وتعديل سندات الاستلام والصرف والتحويل والمرتجعات حسب صلاحياتك' +
            (scope === null ? '' : ` — نطاقك: ${scope.join('، ')}`)
          }
          colors={c}
        />
      )}
      <ImdPanel colors={c}>
        <div dir="rtl" className="flex flex-col items-stretch">
          <ImdGrid columns={6} minItemWidth={170} gap={12}>
            {allowedTypes.length > 1 && (
              <ImdLabeled label="نوع المستند" colors={c}>
                <ImdSelect<string>
                  items={[
                    ['', 'الكل'] as const,
                    ...allowedTypes.map((t) => [t.kind, t.label] as const),
                  ]}
                  value={typeFilter ?? ''}
                  onChanged={(v) => {
                    if (v === null || v.length === 0) {
                      setTypeFilter(null);
                    } else {
                      const matched =
                        DocKindValues.find((k) => k === v) ?? null;
                      setTypeFilter(matched);
                    }
                  }}
                  colors={c}
                />
              </ImdLabeled>
            )}
            <ImdLabeled label="من تاريخ" colors={c}>
              <ImdDateField
                value={fromDate}
                onChanged={setFromDate}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="إلى تاريخ" colors={c}>
              <ImdDateField value={toDate} onChanged={setToDate} colors={c} />
            </ImdLabeled>
            <ImdLabeled label="المستودع" colors={c}>
              <ImdSelect<string>
                items={[
                  ['', 'الكل'] as const,
                  ...whs
                    .filter((w) => perm.canWh(w.name))
                    .map((w) => [w.name, w.name] as const),
                ]}
                value={whFilter}
                onChanged={(v) => setWhFilter(v ?? '')}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="الحالة" colors={c}>
              <ImdSelect<string>
                items={[
                  ['', 'الكل (بدون الملغى)'] as const,
                  ...Object.entries(docLogStatusLabels).map(
                    ([k, v]) => [k, v] as const,
                  ),
                ]}
                value={statusFilter}
                onChanged={(v) => setStatusFilter(v ?? '')}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="بحث" colors={c}>
              <ImdFld
                controller={qCtrl}
                hint="رقم السند، الجهة، الصنف…"
                onChanged={setQText}
                colors={c}
              />
            </ImdLabeled>
          </ImdGrid>
          <div style={{ height: 12 }} />
          <div className="flex items-center">
            <ImdButtonOutline
              label="تحديث"
              icon="refresh"
              small={true}
              onPressed={() => void handleRefresh()}
              colors={c}
            />
            <span style={{ width: 8 }} />
            <ImdChip
              label={`المستندات: ${nf(rows.length)}`}
              tone={ImdTone.ok}
              colors={c}
            />
          </div>
        </div>
      </ImdPanel>
      <div style={{ height: 16 }} />
      {docs === null ? (
        <ImdShimmerTable rows={8} columns={8} colors={c} />
      ) : (
        <ImdTable
          columns={[
            new ImdCol('النوع'),
            new ImdCol('رقم السند'),
            new ImdCol('التاريخ'),
            new ImdCol('المستودع'),
            new ImdCol('الجهة'),
            new ImdCol('الأصناف', { numeric: true }),
            new ImdCol('الحالة'),
            new ImdCol('المُنشئ'),
            new ImdCol(''),
          ]}
          pageSize={50}
          empty="لا توجد مستندات مطابقة"
          colors={c}
          values={rows.map((g) => [
            docLogTypeOf(g.kind).label,
            g.refNo,
            g.date.length === 0 ? '—' : g.date,
            g.warehouse.length === 0 ? '—' : g.warehouse,
            g.party.length === 0 ? '—' : g.party,
            nf(g.linesCount),
            statusLabel(g),
            g.createdBy.length === 0 ? '—' : g.createdBy,
            '',
          ])}
          rows={rows.map((g) => renderRow(g))}
        />
      )}
    </>
  );

  // مدمجًا: تُعاد قائمة العناصر داخل عمود لتضعها الشاشة المضيفة في تبويبها.
  return embedded ? (
    <div dir="rtl" className="flex flex-col items-stretch">
      {body}
    </div>
  ) : (
    <ImdPage>{body}</ImdPage>
  );
}
