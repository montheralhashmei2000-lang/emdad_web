import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocumentPdf, PrintDoc } from '../../core/print/document_pdf';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdFld,
  ImdICard,
  ImdItabs,
  ImdLabeled,
  ImdLd,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { isoDay, nf } from '../../core/ui/imd_format';
import { ImdIcon } from '../../core/ui/imd_icon';
import { ImdFit } from '../../core/ui/imd_layout';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../core/ui/imd_page_dirty';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import { ImdCursor, ImdSizes, type ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdAlert,
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdGrid,
  ImdPage,
  ImdPageTitle,
  ImdSelect,
  ImdTab,
  ImdTap,
  ImdTone,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { BeneficiaryUnit } from '../../data/db/tables/core_tables';
import type { Strength } from '../../data/db/tables/daily_tables';
import { TemplateKind } from '../../data/migration/excel_templates/excel_templates';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo, StrengthEntry } from '../../data/repos/daily_repo';
import { SettingsRepo } from '../../data/repos/settings_repo';
import { AccessControl, PermAction } from '../../domain/access_control';
import { PrintForms } from '../../domain/print_forms';
import { ExcelTemplatesButton } from '../excel_templates/excel_templates_dialog';
import { ImdReadonlyField, imdToday } from '../inventory/doc_kit';

function tryParseDouble(v: string): number | null {
  const s = v.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

function plainNum(v: number): string {
  const r = dartRound(v * 1000) / 1000;
  return r % 1 === 0 ? Math.trunc(r).toString() : r.toString();
}

function parseIsoDateLocal(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/// صف أرشيف مجمّع بـ (المعسكر + التاريخ).
interface ArchRow {
  readonly campId: string;
  readonly campName: string;
  readonly date: string;
  readonly units: number;
  /// تفريدة أُدخلت بطريقة «إجمالي المعسكر».
  readonly camp: boolean;
  readonly base: number;
  readonly inc: number;
  readonly total: number;
  readonly key: string;
}

interface StrengthRowCardProps {
  readonly name: string;
  readonly controller: ImdTextController;
  readonly enabled: boolean;
  readonly icon?: string;
  readonly baseVal: number;
  readonly incVal: number;
  readonly onChange: () => void;
  readonly colors: ImdColors;
}

/// اسم الوحدة، القوة الفعلية، الزيادة (للقراءة)، الإجمالي.
function StrengthRowCard({
  name,
  controller,
  enabled,
  icon = 'dot',
  baseVal,
  incVal,
  onChange,
  colors: c,
}: StrengthRowCardProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (el === null) return;
    const update = () => {
      if (el.clientWidth > 0) setNarrow(el.clientWidth < 560);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={boxRef}
      className="mb-2 rounded-[12px] p-2.5"
      style={{
        backgroundColor: c.surface.css,
        border: `1px solid ${c.line.css}`,
      }}
    >
      <div
        className={
          narrow
            ? 'flex flex-col items-stretch gap-2'
            : 'flex flex-wrap items-center gap-2'
        }
      >
        <div
          className={
            narrow ? 'flex items-center gap-1.5' : 'flex min-w-0 flex-1 items-center gap-1.5'
          }
        >
          <ImdIcon name={icon} size={14} color={c.accent} />
          <span
            className="min-w-0 flex-1 font-black"
            style={{ fontSize: 14, color: c.text.css }}
          >
            {name}
          </span>
        </div>

        <div
          className={
            narrow
              ? 'grid grid-cols-2 gap-2'
              : 'flex items-center gap-2'
          }
        >
          <div style={narrow ? undefined : { width: 110 }}>
            <ImdLabeled label="القوة الفعلية" size={11} colors={c}>
              <ImdFld
                controller={controller}
                number
                dense
                enabled={enabled}
                onChanged={() => onChange()}
                colors={c}
              />
            </ImdLabeled>
          </div>
          <div style={narrow ? undefined : { width: 110 }}>
            {/* حقل محسوب للقراءة فقط بخلفيةٍ خضراء باهتة. */}
            <ImdLabeled label="الزيادة" size={11} colors={c}>
              <ImdReadonlyField text={plainNum(incVal)} colors={c} />
            </ImdLabeled>
          </div>
          {!narrow && (
            <div
              className="rounded-[10px] p-2 text-center font-black"
              style={{
                width: 90,
                backgroundColor: c.accentSoft.css,
                fontSize: 18,
                color: c.accent.css,
              }}
            >
              {nf(baseVal + incVal)}
            </div>
          )}
        </div>

        {narrow && (
          <div
            className="w-full rounded-[10px] p-2 text-center font-black"
            style={{
              backgroundColor: c.accentSoft.css,
              fontSize: 18,
              color: c.accent.css,
            }}
          >
            {nf(baseVal + incVal)}
          </div>
        )}
      </div>
    </div>
  );
}

/// التفريدة اليومية — نقل `renderTafreeda()`:
/// تبويبان (تسجيل التفريدة / أرشيف التفريدات)، وطريقتا إدخال لا تُجمعان:
/// تفصيل قوة الوحدات (مجموعها = قوة المعسكر) أو إجمالي قوة المعسكر.
/// نسبة الزيادة تُدخل مرة واحدة وتُطبَّق على الطريقة المختارة.
export function StrengthScreen() {
  const db = useAppDatabase();
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();
  const dirtyFlag = useImdPageDirtyFlag();

  const mountedRef = useRef(true);
  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);
  const daily = useMemo(() => (db ? new DailyRepo(db) : null), [db]);

  // النموذج
  const pctRef = useRef<ImdTextController | null>(null);
  if (pctRef.current === null) pctRef.current = new ImdTextController('0');
  const campBaseRef = useRef<ImdTextController | null>(null);
  if (campBaseRef.current === null) campBaseRef.current = new ImdTextController('0');
  const inputsRef = useRef<Map<string, ImdTextController>>(new Map());

  // الأرشيف
  const archCampRef = useRef<ImdTextController | null>(null);
  if (archCampRef.current === null) archCampRef.current = new ImdTextController('');

  const [archDate, setArchDate] = useState<string>('');
  const [tab, setTab] = useState<string>('form');
  const [units, setUnits] = useState<readonly BeneficiaryUnit[]>([]);
  const [archive, setArchive] = useState<readonly Strength[]>([]);
  const [date, setDate] = useState<string>(() => imdToday());
  const [campId, setCampId] = useState<string>('');
  /// units = تفصيل الوحدات، camp = إجمالي المعسكر.
  const [mode, setMode] = useState<string>('units');
  /// التفريدة محفوظة مسبقًا لهذا اليوم ⇒ وضع التعديل.
  const [exists, setExists] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  /// معسكرات نطاق المستخدم (`AccessControl.campScope`)، أو `null` = كلها.
  const [campScope, setCampScope] = useState<Set<string> | null>(null);
  const [, setTick] = useState<number>(0);

  const bump = useCallback(() => setTick((t) => t + 1), []);

  const permRef = useRef(perm);
  permRef.current = perm;
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const dateRef = useRef(date);
  dateRef.current = date;
  const campIdRef = useRef(campId);
  campIdRef.current = campId;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const campScopeRef = useRef(campScope);
  campScopeRef.current = campScope;
  const dirtyFlagRef = useRef(dirtyFlag);
  dirtyFlagRef.current = dirtyFlag;

  const writable = perm.admin || perm.manage('feeding');
  /// صلاحية الحذف وحدها: [Perm.writable] يصدق بالإضافة أو التعديل أو
  /// الاعتماد، فكان زرُّ الحذف يظهر لمن لا يملك الحذف.
  const canDel = perm.canDelete('feeding');

  const campAllowed = useCallback(
    (cid: string): boolean =>
      campScopeRef.current === null || campScopeRef.current.has(cid),
    [],
  );

  /// `tfSubs(cid)`
  const subsOf = useCallback(
    (cid: string): BeneficiaryUnit[] =>
      unitsRef.current.filter((u) => u.parentId === cid && u.id !== cid),
    [],
  );

  const ctrlOf = useCallback((id: string): ImdTextController => {
    let ctrl = inputsRef.current.get(id);
    if (ctrl === undefined) {
      ctrl = new ImdTextController('0');
      inputsRef.current.set(id, ctrl);
    }
    return ctrl;
  }, []);

  const pctValue = useCallback(
    (): number => tryParseDouble(pctRef.current?.text ?? '') ?? 0,
    [],
  );

  const numOf = useCallback(
    (ctrl: ImdTextController | null): number =>
      tryParseDouble(ctrl?.text ?? '') ?? 0,
    [],
  );

  /// `tfRecalc()` — الزيادة = round(الأساسي × النسبة ÷ 100).
  const incOf = useCallback(
    (base: number): number => dartRound((base * pctValue()) / 100),
    [pctValue],
  );

  const computeTotals = useCallback((): readonly [number, number] => {
    if (modeRef.current === 'camp') {
      const b = numOf(campBaseRef.current);
      return [b, incOf(b)];
    }
    let base = 0.0;
    let inc = 0.0;
    for (const u of subsOf(campIdRef.current)) {
      const b = numOf(ctrlOf(u.id));
      base += b;
      inc += incOf(b);
    }
    return [base, inc];
  }, [ctrlOf, incOf, numOf, subsOf]);

  /// `tfRecordsFor(cid, date)` + `tfFill(...)`
  const loadRows = useCallback(
    async (overrideCampId?: string, overrideDate?: string) => {
      if (daily === null) return;
      const cid = overrideCampId ?? campIdRef.current;
      const dt = overrideDate ?? dateRef.current;
      if (cid.length === 0) {
        setExists(false);
        return;
      }
      const recs = await daily.strengths({ date: dt, campId: cid });
      if (!mountedRef.current) return;
      const subs = subsOf(cid);

      let campRec: Strength | null = null;
      const byUnit = new Map<string, Strength>();
      for (const r of recs) {
        if (r.mode === 'camp' || r.unitId === cid) {
          campRec = r;
        } else {
          byUnit.set(r.unitId, r);
        }
      }

      if (recs.length > 0) {
        const withPct = recs.find((r) => r.pct !== 0) ?? null;
        let pct: number;
        if (withPct !== null) {
          pct = withPct.pct;
        } else {
          const sb = recs.reduce((a, v) => a + v.soldierCount, 0);
          const si = recs.reduce((a, v) => a + v.officerCount, 0);
          pct = sb === 0 ? 0 : dartRound((si / sb) * 10000) / 100;
        }
        if (pctRef.current !== null) imdSetText(pctRef.current, plainNum(pct));
      }
      if (campBaseRef.current !== null) {
        imdSetText(campBaseRef.current, plainNum(campRec?.soldierCount ?? 0));
      }
      for (const u of subs) {
        imdSetText(ctrlOf(u.id), plainNum(byUnit.get(u.id)?.soldierCount ?? 0));
      }

      setExists(recs.length > 0);
      if (recs.length > 0) {
        const nextMode = campRec !== null ? 'camp' : 'units';
        modeRef.current = nextMode;
        setMode(nextMode);
      } else if (subs.length === 0) {
        modeRef.current = 'camp';
        setMode('camp');
      }
      bump();
    },
    [bump, ctrlOf, daily, subsOf],
  );

  /// `tfFetch()`
  const load = useCallback(async () => {
    if (catalog === null || daily === null) return;
    const [nextUnits, nextArchive, warehouses] = await Promise.all([
      catalog.units(),
      daily.strengths(),
      catalog.warehouses(),
    ]);
    if (!mountedRef.current) return;

    const nextScope = AccessControl.campScope({
      isAdmin: permRef.current.admin,
      scope: permRef.current.scope,
      warehouses: warehouses.map((w) => ({
        name: w.name,
        feedsAllCamps: w.feedsAllCamps,
        campIds: catalog.campsOf(w),
      })),
    });

    unitsRef.current = nextUnits;
    campScopeRef.current = nextScope;
    setUnits(nextUnits);
    setCampScope(nextScope);
    setArchive(
      nextArchive.filter(
        (s) => nextScope === null || nextScope.has(s.campId),
      ),
    );
    setLoading(false);

    const allowedCamps = nextUnits.filter(
      (u) =>
        (u.isCamp || u.type === 'camp') &&
        (nextScope === null || nextScope.has(u.id)),
    );
    if (campIdRef.current.length === 0 && allowedCamps.length === 1) {
      const onlyId = allowedCamps[0].id;
      campIdRef.current = onlyId;
      setCampId(onlyId);
      await loadRows(onlyId, dateRef.current);
    }
  }, [catalog, daily, loadRows]);

  /// `tfSetMode(m, fromUser)` — عند الانتقال إلى «إجمالي المعسكر» تُملأ القوة بمجموع الوحدات.
  const handleSetMode = useCallback(
    (m: string) => {
      if (m === 'camp' && numOf(campBaseRef.current) === 0) {
        let s = 0.0;
        for (const u of subsOf(campIdRef.current)) {
          s += numOf(ctrlOf(u.id));
        }
        if (campBaseRef.current !== null) {
          imdSetText(campBaseRef.current, plainNum(s));
        }
      }
      modeRef.current = m;
      setMode(m);
      ImdPageDirty.mark(dirtyFlagRef.current);
    },
    [ctrlOf, numOf, subsOf],
  );

  /// `tfClone()` — أقرب تفريدة خلال 30 يومًا سابقة لنفس المعسكر.
  const clonePrevious = useCallback(async () => {
    if (daily === null) return;
    const cid = campIdRef.current;
    if (cid.length === 0) {
      showImdToast('✖ اختر المعسكر أولًا', { error: true });
      return;
    }
    const from = parseIsoDateLocal(dateRef.current) ?? new Date();
    for (let i = 1; i <= 30; i++) {
      const prev = new Date(
        from.getFullYear(),
        from.getMonth(),
        from.getDate() - i,
      );
      const ds = isoDay(prev);
      const recs = await daily.strengths({ date: ds, campId: cid });
      if (recs.length === 0) continue;
      const subs = subsOf(cid);
      const byUnit = new Map<string, Strength>();
      let campRec: Strength | null = null;
      for (const r of recs) {
        if (r.mode === 'camp' || r.unitId === cid) {
          campRec = r;
        } else {
          byUnit.set(r.unitId, r);
        }
      }
      if (pctRef.current !== null) {
        imdSetText(pctRef.current, plainNum(recs[0].pct));
      }
      if (campBaseRef.current !== null) {
        imdSetText(campBaseRef.current, plainNum(campRec?.soldierCount ?? 0));
      }
      for (const u of subs) {
        imdSetText(ctrlOf(u.id), plainNum(byUnit.get(u.id)?.soldierCount ?? 0));
      }
      if (!mountedRef.current) return;
      const nextMode = campRec !== null ? 'camp' : 'units';
      modeRef.current = nextMode;
      setMode(nextMode);
      ImdPageDirty.mark(dirtyFlagRef.current);
      bump();
      showImdToast(`📥 استُنسخت تفريدة ${ds}`);
      return;
    }
    if (mountedRef.current) {
      showImdToast('⚠ لم يُعثر على تفريدة سابقة قريبة لهذا المعسكر');
    }
  }, [bump, ctrlOf, daily, subsOf]);

  /// `tfSave()`
  const save = useCallback(async () => {
    if (daily === null) return;
    const cid = campIdRef.current;
    const dt = dateRef.current;
    if (cid.length === 0) {
      showImdToast('✖ اختر المعسكر أولًا', { error: true });
      return;
    }
    if (!campAllowed(cid)) {
      showImdToast(
        '✖ هذا المعسكر خارج نطاق صلاحياتك — تواصل مع مدير النظام',
        { error: true },
      );
      return;
    }
    if (dt.length === 0) {
      showImdToast('✖ اختر التاريخ', { error: true });
      return;
    }
    // يومٌ جديد يكفيه «إضافة»، وتصحيح يومٍ مسجَّل يتطلب «تعديل» — ومن كان يملك
    // «تعديل» يحفظ الاثنين كما كان.
    const dayExists =
      (await daily.strengths({ date: dt, campId: cid })).length > 0;
    if (!mountedRef.current) return;
    if (
      !permRef.current.has('feeding', PermAction.edit) &&
      !(!dayExists && permRef.current.has('feeding', PermAction.create))
    ) {
      permRef.current.guard(
        'feeding',
        dayExists ? PermAction.edit : PermAction.create,
      );
      return;
    }
    const pct = pctValue();
    if (pct < 0) {
      showImdToast('✖ نسبة الزيادة لا يمكن أن تكون سالبة', { error: true });
      return;
    }
    const camp =
      unitsRef.current.find(
        (u) => (u.isCamp || u.type === 'camp') && u.id === cid,
      ) ?? null;
    const campName = camp?.name ?? '';
    const rows: StrengthEntry[] = [];

    if (modeRef.current === 'camp') {
      const base = numOf(campBaseRef.current);
      if (base <= 0) {
        showImdToast('✖ أدخل إجمالي القوة الفعلية للمعسكر', { error: true });
        return;
      }
      rows.push(
        new StrengthEntry({
          unitId: cid,
          unitName: campName,
          campName,
          soldierCount: base,
          officerCount: incOf(base),
          pct,
          mode: 'camp',
        }),
      );
    } else {
      const subs = subsOf(cid);
      // قوةٌ سالبة خطأ إدخال: كانت تُتخطّى بصمت فتسقط الوحدة من تفريدة اليوم كلها.
      const negative = subs
        .filter((u) => numOf(ctrlOf(u.id)) < 0)
        .map((u) => u.name);
      if (negative.length > 0) {
        showImdToast(
          `✖ قوةٌ سالبة في: ${negative.slice(0, 3).join('، ')} — صحّحها قبل الحفظ`,
          { error: true },
        );
        return;
      }
      for (const u of subs) {
        const base = numOf(ctrlOf(u.id));
        rows.push(
          new StrengthEntry({
            unitId: u.id,
            unitName: u.name,
            campName,
            soldierCount: base,
            officerCount: incOf(base),
            pct,
          }),
        );
      }
      if (!rows.some((r) => r.soldierCount > 0)) {
        showImdToast(
          '✖ أدخل القوة الفعلية للوحدات أولًا (أو اختر «إجمالي قوة المعسكر»)',
          { error: true },
        );
        return;
      }
    }

    await daily.saveCampStrength({
      campId: cid,
      date: dt,
      rows,
      createdBy: permRef.current.email,
    });
    const total = rows.reduce((a, r) => a + r.soldierCount + r.officerCount, 0);
    if (!mountedRef.current) return;
    showImdToast(`🎉 حُفظت التفريدة — إجمالي المعسكر ${nf(total)} فرد`);
    await load();
    await loadRows();
  }, [campAllowed, ctrlOf, daily, incOf, load, loadRows, numOf, pctValue, subsOf]);

  /// `tfPrintMilitary()` — استمارة التفريدة وحصر القوة اليومية.
  const printDoc = useCallback(async () => {
    if (db === null) return;
    if (!permRef.current.guard('feeding', 'print')) return;
    const cid = campIdRef.current;
    if (cid.length === 0) {
      showImdToast('✖ اختر المعسكر أولًا', { error: true });
      return;
    }
    const rows: string[][] = [];
    const [base, inc] = computeTotals();
    if (modeRef.current === 'camp') {
      rows.push([
        '1',
        'إجمالي قوة المعسكر (بدون تفصيل الوحدات)',
        nf(base),
        nf(inc),
        nf(base + inc),
      ]);
    } else {
      let i = 0;
      for (const u of subsOf(cid)) {
        const b = numOf(ctrlOf(u.id));
        rows.push([nf(++i), u.name, nf(b), nf(incOf(b)), nf(b + incOf(b))]);
      }
    }
    if (base + inc === 0) {
      showImdToast('⚠ الجدول فارغ أو التفريدة صفرية');
      return;
    }
    const camp =
      unitsRef.current.find(
        (u) => (u.isCamp || u.type === 'camp') && u.id === cid,
      ) ?? null;
    const layout = await new SettingsRepo(db).printLayoutFor(
      PrintForms.strength,
    );
    await DocumentPdf.printDoc({
      doc: new PrintDoc({
        title: 'استمارة التفريدة وحصر القوة اليومية',
        headers: [
          'م',
          'اسم الوحدة الفرعية',
          'القوة الفعلية (الأساسي)',
          'الزيادة',
          'الإجمالي النهائي',
        ],
        columnFlex: [1, 6, 3, 2, 3],
        rows,
        leftValues: { date: dateRef.current },
        fieldValues: {
          party: camp?.name ?? '',
          notes: `نسبة الزيادة ${nf(pctValue())}% — الإجمالي الكلي للمعسكر ${nf(base + inc)} فرد`,
        },
      }),
      layout,
    });
  }, [computeTotals, ctrlOf, db, incOf, numOf, pctValue, subsOf]);

  const saveRef = useRef(save);
  saveRef.current = save;
  const loadRef = useRef(load);
  loadRef.current = load;
  const printDocRef = useRef(printDoc);
  printDocRef.current = printDoc;

  useEffect(() => {
    mountedRef.current = true;
    // Ctrl+S وF5 وCtrl+P لهذه الصفحة: تُسجَّل في خانة الصفحة فلا تعمل إلا وهي الظاهرة.
    screenActions?.register({
      onSave: () => {
        if (mountedRef.current) void saveRef.current();
      },
      onRefresh: () => {
        if (mountedRef.current) void loadRef.current();
      },
      onPrint: () => {
        if (mountedRef.current) void printDocRef.current();
      },
    });
    void load();
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      pctRef.current?.dispose();
      pctRef.current = null;
      campBaseRef.current?.dispose();
      campBaseRef.current = null;
      archCampRef.current?.dispose();
      archCampRef.current = null;
      for (const ctrl of inputsRef.current.values()) {
        ctrl.dispose();
      }
      inputsRef.current.clear();
    };
  }, [load, screenActions]);

  /// `tfCamps()` — في نطاق المستخدم وحده.
  const camps = units.filter(
    (u) => (u.isCamp || u.type === 'camp') && campAllowed(u.id),
  );

  // ───────── الأرشيف ─────────
  /// `tfArchive()` — تجميع السجلات بـ (المعسكر + التاريخ).
  const archRows = (): ArchRow[] => {
    const groups = new Map<string, Strength[]>();
    for (const s of archive) {
      const k = `${s.campId}|${s.strengthDate}`;
      let list = groups.get(k);
      if (list === undefined) {
        list = [];
        groups.set(k, list);
      }
      list.push(s);
    }
    const out: ArchRow[] = Array.from(groups.values())
      .map((g) => {
        const f = g[0];
        return {
          campId: f.campId,
          campName: f.campName.length > 0 ? f.campName : '—',
          date: f.strengthDate,
          units: g.length,
          camp: g.some((x) => x.mode === 'camp' || x.unitId === x.campId),
          base: g.reduce((a, x) => a + x.soldierCount, 0),
          inc: g.reduce((a, x) => a + x.officerCount, 0),
          total: g.reduce(
            (a, x) =>
              a + (x.total !== 0 ? x.total : x.soldierCount + x.officerCount),
            0,
          ),
          key: `${f.campId}|${f.strengthDate}`,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));

    const q = (archCampRef.current?.text ?? '').trim().toLowerCase();
    return out.filter((r) => {
      if (q.length > 0 && !r.campName.toLowerCase().includes(q)) return false;
      if (archDate.length > 0 && r.date !== archDate) return false;
      return true;
    });
  };

  /// `tfGoTo(r, edit)`
  const goTo = async (r: ArchRow): Promise<void> => {
    campIdRef.current = r.campId;
    dateRef.current = r.date;
    setTab('form');
    setCampId(r.campId);
    setDate(r.date);
    await loadRows(r.campId, r.date);
  };

  const deleteArch = async (r: ArchRow): Promise<void> => {
    if (daily === null) return;
    if (!permRef.current.guard('feeding', PermAction.delete)) return;
    const ok = await imdConfirm(
      `حذف تفريدة «${r.campName}» بتاريخ ${r.date} بالكامل؟ لا يمكن التراجع.`,
      { ok: 'حذف', danger: true },
    );
    if (!ok) return;
    await daily.deleteCampStrength({ campId: r.campId, date: r.date });
    if (!mountedRef.current) return;
    showImdToast('✔ حُذفت التفريدة');
    await load();
  };

  /// خيار نمطٍ بحدٍّ ملوّن عند الاختيار.
  const renderModeCard = (
    value: string,
    label: string,
    hint: string,
    enabled: boolean,
  ) => {
    const on = mode === value;
    return (
      <ImdTap
        key={value}
        disabled={!enabled}
        cursor={enabled ? ImdCursor.click : 'default'}
        radius={12}
        onTap={enabled ? () => handleSetMode(value) : undefined}
      >
        <div
          className="flex items-center gap-2 rounded-[12px] px-3 py-2.5"
          style={{
            minHeight: ImdSizes.touchMin,
            backgroundColor: (on ? c.accentSoft : c.surface).css,
            border: `1px solid ${(on ? c.accent : c.line).css}`,
          }}
        >
          <ImdIcon
            name={on ? 'check-circle' : 'square'}
            size={17}
            color={on ? c.accent : c.muted}
          />
          <div className="flex min-w-0 flex-1 flex-col items-start">
            <span
              className="font-semibold"
              style={{ fontSize: 13.5, color: c.text.css }}
            >
              {label}
            </span>
            <span style={{ fontSize: 11.5, color: c.muted.css }}>{hint}</span>
          </div>
        </div>
      </ImdTap>
    );
  };

  const renderForm = () => {
    const w = writable;
    if (camps.length === 0) {
      return (
        <ImdICard>
          <ImdLd text="لا معسكرات بعد — أضفها من شاشة «الوحدات المستفيدة»" />
        </ImdICard>
      );
    }
    const subs = subsOf(campId);
    const [base, inc] = computeTotals();
    const curPct = pctValue();

    return (
      <ImdICard
        title={w ? 'تسجيل التفريدة اليومية' : 'عرض التفريدة (قراءة فقط)'}
        icon={w ? 'file' : 'eye'}
      >
        <div className="flex flex-col items-stretch">
          {/* شريط الوحدات المختارة */}
          <div className="flex flex-wrap items-end gap-2">
            <ImdFit width={150}>
              <ImdLabeled label="التاريخ" size={11}>
                <ImdDateField
                  value={date}
                  onChanged={(v) => {
                    dateRef.current = v;
                    setDate(v);
                    void loadRows(campIdRef.current, v);
                  }}
                />
              </ImdLabeled>
            </ImdFit>
            <ImdFit width={260}>
              <ImdLabeled label="المعسكر الرئيسي *" size={11}>
                <ImdSelect<string>
                  hint="— اختر المعسكر —"
                  items={camps.map(
                    (cm) => [cm.id, `${cm.code} — ${cm.name}`] as const,
                  )}
                  value={campId}
                  onChanged={(v) => {
                    const nextId = v ?? '';
                    campIdRef.current = nextId;
                    setCampId(nextId);
                    void loadRows(nextId, dateRef.current);
                  }}
                />
              </ImdLabeled>
            </ImdFit>
            <ImdFit width={160}>
              <ImdLabeled label="نسبة الزيادة % (مرة واحدة)" size={11}>
                <ImdFld
                  controller={pctRef.current!}
                  number
                  enabled={w}
                  onChanged={() => bump()}
                />
              </ImdLabeled>
            </ImdFit>
            {w && (
              <ImdButtonOutline
                label="استنساخ تفريدة سابقة"
                icon="download"
                small
                height={44}
                onPressed={() => {
                  void clonePrevious();
                }}
              />
            )}
          </div>

          <div className="h-3" />

          {/* اختيار نمط التفويج */}
          <ImdGrid columns={2} minItemWidth={280} gap={10}>
            {renderModeCard(
              'units',
              'تفصيل قوة الوحدات الفرعية',
              'يُحسب إجمالي المعسكر تلقائيًا',
              w,
            )}
            {renderModeCard(
              'camp',
              'إجمالي قوة المعسكر كاملًا',
              'بدون تفصيل الوحدات',
              w,
            )}
          </ImdGrid>

          {exists && w && (
            <div className="mt-2.5">
              <ImdAlert
                text="✏️ وضع التعديل الفعّال: جارٍ تحديث تفريدة موجودة"
                tone={ImdTone.info}
              />
            </div>
          )}

          <div className="h-2.5" />

          {mode === 'camp' ? (
            <StrengthRowCard
              name="إجمالي قوة المعسكر"
              controller={campBaseRef.current!}
              enabled={w}
              icon="home"
              baseVal={numOf(campBaseRef.current)}
              incVal={incOf(numOf(campBaseRef.current))}
              onChange={bump}
              colors={c}
            />
          ) : campId.length === 0 ? (
            <ImdLd text="اختر المعسكر لعرض وحداته" />
          ) : subs.length === 0 ? (
            <ImdLd
              text={
                'لا وحدات تابعة لهذا المعسكر — استخدم «إجمالي قوة المعسكر» ' +
                'أو أضف الوحدات من شاشة «الوحدات المستفيدة»'
              }
            />
          ) : (
            subs.map((u) => {
              const ctrl = ctrlOf(u.id);
              const b = numOf(ctrl);
              return (
                <StrengthRowCard
                  key={u.id}
                  name={u.name}
                  controller={ctrl}
                  enabled={w}
                  baseVal={b}
                  incVal={incOf(b)}
                  onChange={bump}
                  colors={c}
                />
              );
            })
          )}

          {/* شريط الإجمالي بخلفية ذهبية */}
          <div
            className="my-3 flex items-center gap-2 rounded-[12px] p-2.5"
            style={{
              backgroundColor: c.warnSoft.css,
              border: `1.5px solid ${c.warn.css}`,
            }}
          >
            <span
              className="font-medium"
              style={{ fontSize: 14, color: c.warn.css }}
            >
              إجمالي قوة المعسكر:
            </span>
            <span
              className="font-black"
              style={{ fontSize: 18, color: c.warn.css }}
            >
              {nf(base + inc)}
            </span>
          </div>

          <div
            className="pb-2.5"
            style={{ fontSize: 12.5, color: c.muted.css, lineHeight: 1.7 }}
          >
            {mode === 'camp'
              ? 'طريقة الإدخال: إجمالي المعسكر'
              : 'طريقة الإدخال: تفصيل الوحدات (المجموع تلقائي)'}{' '}
            — القوة الفعلية {nf(base)} + الزيادة {nf(inc)} ({nf(curPct)}%)
          </div>

          <div className="flex items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <ImdButtonOutline
                label="طباعة التفريدة العسكرية"
                icon="printer"
                expand
                onPressed={() => {
                  void printDoc();
                }}
              />
            </div>
            {w && (
              <div className="min-w-0 flex-[2]">
                <ImdButton
                  label={exists ? 'تحديث وحفظ التعديلات' : 'أضف جديد / حفظ'}
                  icon="save"
                  expand
                  onPressed={() => {
                    void save();
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </ImdICard>
    );
  };

  /// `tfArchive()` + `tfPaintArch()`
  const renderArchiveView = () => {
    if (!perm.has('feeding', PermAction.delete) && !perm.admin) {
      return (
        <ImdICard>
          <ImdLd text="لا تملك صلاحية إدارة الأرشيف" />
        </ImdICard>
      );
    }
    const rows = archRows();
    const w = writable;
    return (
      <ImdICard title="أرشيف التفريدات" icon="folder">
        <div className="flex flex-col items-stretch">
          <div className="flex flex-wrap items-end gap-2">
            <ImdFit width={150}>
              <ImdLabeled label="من تاريخ" size={11}>
                <ImdDateField value={archDate} onChanged={setArchDate} />
              </ImdLabeled>
            </ImdFit>
            <ImdFit width={240}>
              <ImdLabeled label="المعسكر" size={11}>
                <ImdFld
                  controller={archCampRef.current!}
                  hint="بحث باسم المعسكر…"
                  onChanged={() => bump()}
                />
              </ImdLabeled>
            </ImdFit>
            <ImdButtonOutline
              label="عرض الكل"
              icon="refresh"
              small
              height={44}
              onPressed={() => {
                setArchDate('');
                if (archCampRef.current !== null) archCampRef.current.text = '';
                bump();
              }}
            />
            <ImdChip
              label={`عدد التفريدات: ${nf(rows.length)}`}
              tone={ImdTone.code}
            />
          </div>
          <div className="h-2.5" />
          {rows.length === 0 ? (
            <ImdLd text="لا تفريدات مطابقة" />
          ) : (
            rows.map((r) => (
              <div
                key={r.key}
                className="mb-2 flex flex-wrap items-center gap-2 rounded-[12px] p-2.5"
                style={{
                  backgroundColor: c.surface.css,
                  border: `1px solid ${c.line.css}`,
                }}
              >
                <ImdChip
                  label={r.date.length === 0 ? '—' : r.date}
                  tone={ImdTone.code}
                />
                <span
                  className="font-bold"
                  style={{ fontSize: 14, color: c.text.css }}
                >
                  {r.campName}
                </span>
                <ImdChip
                  label={
                    r.camp ? 'إجمالي المعسكر' : `${nf(r.units)} وحدات`
                  }
                  tone={ImdTone.off}
                />
                <ImdChip label={`أساسي ${nf(r.base)}`} tone={ImdTone.ok} />
                <ImdChip label={`زيادات ${nf(r.inc)}`} tone={ImdTone.pend} />
                <span
                  className="font-black"
                  style={{ fontSize: 16, color: c.accent.css }}
                >
                  الإجمالي {nf(r.total)}
                </span>
                {w && (
                  <>
                    <ImdButtonOutline
                      label="عرض"
                      icon="eye"
                      small
                      onPressed={() => {
                        void goTo(r);
                      }}
                    />
                    <ImdButton
                      label="تعديل"
                      icon="edit"
                      small
                      onPressed={() => {
                        void goTo(r);
                      }}
                    />
                    {canDel && (
                      <ImdButton
                        label="حذف"
                        icon="trash"
                        small
                        kind={ImdBtnKind.danger}
                        onPressed={() => {
                          void deleteArch(r);
                        }}
                      />
                    )}
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </ImdICard>
    );
  };

  return (
    <ImdPage>
      <ImdPageTitle
        title="التفريدة اليومية"
        icon="calendar"
        subtitle="حصر القوة اليومي بالمعسكرات + أرشيف التفريدات السابقة"
        actions={[
          <ExcelTemplatesButton
            key="tpl"
            kind={TemplateKind.strength}
            campId={campId}
            date={date}
            onImported={async () => {
              await load();
              await loadRows();
            }}
          />,
        ]}
      />
      <ImdItabs
        value={tab}
        onChanged={setTab}
        tabs={[
          new ImdTab('form', 'تسجيل التفريدة اليومية', { icon: 'file' }),
          new ImdTab('arch', 'أرشيف التفريدات', { icon: 'folder' }),
        ]}
      />
      <div className="h-3" />
      {loading ? (
        <ImdLd text="⏳ جارٍ التحميل…" />
      ) : tab === 'form' ? (
        renderForm()
      ) : (
        renderArchiveView()
      )}
    </ImdPage>
  );
}
