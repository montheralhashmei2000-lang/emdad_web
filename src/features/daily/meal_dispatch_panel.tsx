import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { Perm, usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdCheckbox,
  ImdChipsRow,
  ImdDateField,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdLd,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { arDay, nf } from '../../core/ui/imd_format';
import { ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdNote,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Facility, MealDispatch, Warehouse } from '../../data/db/app_database';
import { CatalogRepo } from '../../data/repos/catalog_repo';
import { DailyRepo } from '../../data/repos/daily_repo';
import {
  MealDispatchRepo,
  type DispatchPreview,
} from '../../data/repos/meal_dispatch_repo';
import { ArgumentError } from '../../data/repos/users_repo';
import { PermAction } from '../../domain/access_control';
import { MealPlanRules, MealType } from '../../domain/meal_plan';
import {
  DeductionKind,
  DispensePolicy,
  DispenseUnitMode,
  deductionKindLabel,
  dispenseUnitModeLabel,
} from '../../domain/ration_dispenser';
import { RuleDecision, ruleDecisionLabel } from '../../domain/rules_engine';
import { MealHeadcount } from '../../domain/strength';
import type { CarryAlert } from '../../domain/unit_carry';
import { ImdCheck, ImdValidationBox } from '../inventory/doc_kit';
import {
  CarryBanner,
  CommanderAuthorization,
  askCommanderAuthorization,
  askEditQuantities,
  askOverrideReason,
  confirmDispatchReview,
} from './meal_dispatch_dialogs';

function formatNum(v: number): string {
  return v === Math.round(v) ? `${Math.trunc(v)}` : `${v}`;
}

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const DISPENSE_UNIT_MODES: readonly DispenseUnitMode[] = [
  DispenseUnitMode.auto,
  DispenseUnitMode.base,
  DispenseUnitMode.itemDefault,
];

/// صرف الوجبات الذكي: من خطة الوجبات النشطة وقوة الوجبة إلى سند صرفٍ للمطبخ.
///
/// يُقيَّم أولًا (لا يُخصم شيء): ما يُصرف من كل صنف، والبدائل، والعجز الحرج،
/// ودرجة القرار. ثم يُنفَّذ سندَ صرفٍ مكتملًا — بمبرّرٍ إن كان تنبيهًا، وبتوقيع
/// الآمر إن كان قفلًا. السند يظهر في سجل المستندات ويُطبع منه كأي أمر صرف.
///
/// مسار التنفيذ نوافذ متتالية (`meal_dispatch_dialogs.tsx`): مراجعة البدائل
/// والنقص التكميلي ← ثم بحسب الدرجة: تأكيد، أو مبرّرٌ إلزامي، أو تفويض الآمر
/// باسمه وكلمة مروره. والكسور المتجمّعة عبواتٍ كاملة تُعرض عند الفتح ولا
/// تُضاف إلا بزرّها.
export function MealDispatchPanel() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const perm = usePerm();
  const c = useImdColors();

  const repo = useMemo(() => (db ? new MealDispatchRepo(db) : null), [db]);
  const daily = useMemo(() => (db ? new DailyRepo(db) : null), [db]);
  const catalog = useMemo(() => (db ? new CatalogRepo(db) : null), [db]);

  const headcountRef = useRef<ImdTextController | null>(null);
  const bfRef = useRef<ImdTextController | null>(null);
  const lunchRef = useRef<ImdTextController | null>(null);
  const dinnerRef = useRef<ImdTextController | null>(null);
  const suhoorRef = useRef<ImdTextController | null>(null);
  const iftarRef = useRef<ImdTextController | null>(null);

  if (headcountRef.current === null) headcountRef.current = new ImdTextController();
  if (bfRef.current === null) bfRef.current = new ImdTextController();
  if (lunchRef.current === null) lunchRef.current = new ImdTextController();
  if (dinnerRef.current === null) dinnerRef.current = new ImdTextController();
  if (suhoorRef.current === null) suhoorRef.current = new ImdTextController();
  if (iftarRef.current === null) iftarRef.current = new ImdTextController();

  const headcountCtrl = headcountRef.current;
  const bfCtrl = bfRef.current;
  const lunchCtrl = lunchRef.current;
  const dinnerCtrl = dinnerRef.current;
  const suhoorCtrl = suhoorRef.current;
  const iftarCtrl = iftarRef.current;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      headcountCtrl.dispose();
      bfCtrl.dispose();
      lunchCtrl.dispose();
      dinnerCtrl.dispose();
      suhoorCtrl.dispose();
      iftarCtrl.dispose();
    };
  }, [headcountCtrl, bfCtrl, lunchCtrl, dinnerCtrl, suhoorCtrl, iftarCtrl]);

  const [facilities, setFacilities] = useState<readonly Facility[]>([]);
  const [warehouses, setWarehouses] = useState<readonly Warehouse[]>([]);
  const [recent, setRecent] = useState<readonly MealDispatch[]>([]);
  const [policy, setPolicy] = useState<DispensePolicy>(DispensePolicy.defaults);
  const [meals, setMeals] = useState<MealHeadcount>(
    () => new MealHeadcount({ dayTotal: 0 }),
  );
  const [carryAlerts, setCarryAlerts] = useState<readonly CarryAlert[]>([]);

  /// «إضافة وتصفير الكسور»: يدخل المرحَّل التقييمَ التالي.
  const [addCarried, setAddCarried] = useState(false);

  /// بأي وحدةٍ تُكتب سطور السند، والكميات التي عدّلها الأمين (بوحدة الأساس).
  const [unitMode, setUnitMode] = useState<DispenseUnitMode>(DispenseUnitMode.auto);
  const [edits, setEdits] = useState<Record<string, number>>({});

  const [facilityId, setFacilityId] = useState('');
  const [date, setDate] = useState(() => MealPlanRules.ymd(new Date()));
  const [meal, setMeal] = useState<string>(MealType.lunch);
  const [warehouse, setWarehouse] = useState('');
  const [preview, setPreview] = useState<DispatchPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const canExecute = perm.has('issue', PermAction.approve);
  const canHeadcount = perm.writable('mealPlans') || perm.writable('kitchenLog');
  const actor = auth?.currentUser?.email ?? '';

  /// ما تجمّع للمطبخ عبواتٍ كاملة — يُعرض قبل التقييم، ويُعاد مع كل تغيير للمطبخ
  /// أو المستودع أو التاريخ (والإضافة تسقط معه: هي قرارٌ لصرفٍ بعينه).
  const loadCarry = useCallback(
    async (facId: string, wh: string, day: string) => {
      if (!repo) return;
      const alerts = await repo.carryAlerts(facId, wh, day);
      if (!mountedRef.current) return;
      setCarryAlerts(alerts);
      setAddCarried(false);
    },
    [repo],
  );

  const loadMeals = useCallback(
    async (facId: string, day: string, wh: string) => {
      if (!daily || facId.length === 0) return;
      const m = await daily.mealStrength(facId, day);
      if (!mountedRef.current) return;
      const t = (v: number | null) => (v === null ? '' : formatNum(v));
      setMeals(m);
      imdSetText(bfCtrl, t(m.breakfastHeadcount));
      imdSetText(lunchCtrl, t(m.lunchHeadcount));
      imdSetText(dinnerCtrl, t(m.dinnerHeadcount));
      imdSetText(suhoorCtrl, t(m.explicitFor(MealType.suhoor)));
      imdSetText(iftarCtrl, t(m.explicitFor(MealType.iftar)));
      setPreview(null);
      await loadCarry(facId, wh, day);
    },
    [daily, bfCtrl, lunchCtrl, dinnerCtrl, suhoorCtrl, iftarCtrl, loadCarry],
  );

  useEffect(() => {
    if (!catalog || !repo) return;
    let alive = true;
    const init = async () => {
      const [facs, whs, pol, rec] = await Promise.all([
        catalog.facilities(),
        catalog.warehouses(),
        repo.policy(),
        repo.recent(),
      ]);
      if (!alive || !mountedRef.current) return;
      const allowedWhs = whs.filter((w) => perm.canWh(w.name));
      const initFacId = facs.length > 0 ? facs[0].id : '';
      const ownWh = facs.find((f) => f.id === initFacId)?.warehouse ?? '';
      const initWh = allowedWhs.some((w) => w.name === ownWh)
        ? ownWh
        : allowedWhs.length === 0
          ? ''
          : allowedWhs[0].name;

      setFacilities(facs);
      setWarehouses(allowedWhs);
      setPolicy(pol);
      setRecent(rec);
      setFacilityId(initFacId);
      setWarehouse(initWh);
      setLoading(false);

      if (initFacId.length > 0) {
        await loadMeals(initFacId, date, initWh);
      }
    };
    void init();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  /// خانتا السحور والإفطار: حين تُختار وجبةٌ رمضانية أو يكون لهما عددٌ محفوظ.
  const ramadanShown =
    meal === MealType.suhoor ||
    meal === MealType.iftar ||
    meals.isExplicit(MealType.suhoor) ||
    meals.isExplicit(MealType.iftar);

  const facilityName =
    facilities.find((f) => f.id === facilityId)?.name ?? '';

  const saveMeals = async () => {
    if (!canHeadcount || !daily) return;
    const fac = facilities.find((f) => f.id === facilityId);
    if (!fac) return;
    const parse = (ctrl: ImdTextController): number | null => {
      const t = ctrl.text.trim();
      return t.length === 0 ? null : tryParseDouble(t);
    };

    try {
      const byMeal: Record<string, number | null> = {
        [MealType.breakfast]: parse(bfCtrl),
        [MealType.lunch]: parse(lunchCtrl),
        [MealType.dinner]: parse(dinnerCtrl),
      };
      // خانتا رمضان تُحفظان حين تظهران فقط: إخفاؤهما لا يمحو عددًا محفوظًا.
      if (ramadanShown) {
        byMeal[MealType.suhoor] = parse(suhoorCtrl);
        byMeal[MealType.iftar] = parse(iftarCtrl);
      }
      await daily.saveMealHeadcounts({
        facilityId: fac.id,
        facilityName: fac.name,
        date,
        byMeal,
        createdBy: actor,
      });
    } catch (e) {
      if (e instanceof ArgumentError) {
        if (mountedRef.current) {
          showImdToast(`✖ ${e.message}`, { error: true, colors: c });
        }
        return;
      }
      throw e;
    }
    if (!mountedRef.current) return;
    showImdToast('✔ حُفظت قوة الوجبات', { colors: c });
    await loadMeals(facilityId, date, warehouse);
  };

  const evaluate = async ({
    keepEdits = false,
    nextEdits,
    nextAddCarried,
    nextUnitMode,
  }: {
    readonly keepEdits?: boolean;
    readonly nextEdits?: Record<string, number>;
    readonly nextAddCarried?: boolean;
    readonly nextUnitMode?: DispenseUnitMode;
  } = {}) => {
    if (!repo) return;
    const effectiveEdits =
      nextEdits !== undefined ? nextEdits : keepEdits ? edits : {};
    const effectiveAddCarried =
      nextAddCarried !== undefined ? nextAddCarried : addCarried;
    const effectiveUnitMode =
      nextUnitMode !== undefined ? nextUnitMode : unitMode;

    setBusy(true);
    if (!keepEdits && nextEdits === undefined) {
      setEdits({});
    }

    const typed = tryParseDouble(headcountCtrl.text);
    const p = await repo.prepare({
      facilityId,
      date,
      mealType: meal,
      warehouse,
      headcount: typed !== null && typed > 0 ? typed : null,
      addCarried: effectiveAddCarried,
      edits: effectiveEdits,
      unitMode: effectiveUnitMode,
    });
    if (!mountedRef.current) return;
    setBusy(false);
    setPreview(p);
    if (p.ok) setCarryAlerts(p.carryAlerts);
    if (!p.ok) showImdToast(`✖ ${p.error}`, { error: true, colors: c });
  };

  /// التنفيذ بمراحله: مراجعة البدائل والنقص ← قرار الدرجة ← الكتابة.
  const execute = async () => {
    const p = preview;
    if (p === null || !repo) return;
    if (!perm.guard('issue', PermAction.approve)) return;
    if (!perm.canWh(p.warehouse)) {
      showImdToast(Perm.scopeBlock(p.warehouse), { colors: c });
      return;
    }
    if (!(await confirmDispatchReview(p, { colors: c }))) return;
    if (!mountedRef.current) return;
    let reason = '';
    let commander: CommanderAuthorization | null = null;
    switch (p.decision) {
      case RuleDecision.pass: {
        const ok = await imdConfirm(
          'تنفيذ صرف الوجبة؟\nسيُكتب سند صرفٍ مكتمل ويُخصم الرصيد مباشرة.',
          { colors: c },
        );
        if (!ok) return;
        break;
      }
      case RuleDecision.softWarningRequiresReason: {
        const r = await askOverrideReason({
          reasons: p.decisionReasons,
          colors: c,
        });
        if (r === null) return;
        reason = r;
        break;
      }
      case RuleDecision.hardLockRequiresOwnerSign: {
        if (!auth) return;
        commander = await askCommanderAuthorization({
          auth,
          reasons: p.decisionReasons,
          colors: c,
        });
        if (commander === null) return;
        reason = commander.reason;
        break;
      }
    }
    if (!mountedRef.current) return;
    const user = auth?.currentUser ?? null;
    setBusy(true);
    const res = await repo.execute({
      preview: p,
      reason,
      actor: user,
      permissions: user === null || !auth ? {} : auth.permissionsOf(user),
      signer: commander?.signer ?? null,
      signerPermissions: commander?.permissions ?? {},
    });
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.ok) {
      showImdToast(res.error, { error: true, colors: c });
      return;
    }
    showImdToast(
      `🎉 صُرفت الوجبة بالسند ${res.issueRef} — يُطبع من سجل المستندات`,
      { colors: c },
    );
    imdSetText(headcountCtrl, '');
    setPreview(null);
    setEdits({});
    const nextRecent = await repo.recent();
    if (!mountedRef.current) return;
    setRecent(nextRecent);
    await loadCarry(facilityId, warehouse, date);
  };

  const showDispatch = async (d: MealDispatch) => {
    if (!repo) return;
    const lines = await repo.linesOf(d.id);
    if (!mountedRef.current) return;
    let warnings: string[] = [];
    try {
      const parsed = JSON.parse(d.warnings) as unknown;
      if (Array.isArray(parsed)) {
        warnings = parsed.map((w) => `${w}`);
      }
    } catch {
      warnings = [];
    }

    await showImdModal<void>({
      title: `صرف ${MealType.label(d.mealType)} — ${d.issueRef}`,
      icon: 'clipboard',
      maxWidth: 720,
      colors: c,
      builder: (ctx) => (
        <div className="flex flex-col items-stretch">
          <ImdChipsRow>
            <ImdChip label={arDay(d.date)} tone={ImdTone.off} colors={ctx.colors} />
            <ImdChip label={d.facilityName} tone={ImdTone.code} colors={ctx.colors} />
            <ImdChip
              label={`الحاضرون ${nf(d.headcount)}`}
              tone={ImdTone.ok}
              colors={ctx.colors}
            />
            {d.planName.length > 0 && (
              <ImdChip label={d.planName} tone={ImdTone.info} colors={ctx.colors} />
            )}
            {d.overrideBy.length > 0 && (
              <ImdChip
                label={`موقَّع: ${d.overrideBy}`}
                tone={ImdTone.err}
                colors={ctx.colors}
              />
            )}
          </ImdChipsRow>
          {d.reason.length > 0 && (
            <ImdNote text={`المبرر: ${d.reason}`} colors={ctx.colors} />
          )}
          {warnings.map((w, idx) => (
            <div
              key={`warn-${idx}`}
              style={{ fontSize: 12, color: ctx.colors.muted.css }}
            >
              • {w}
            </div>
          ))}
          <div className="h-2" />
          <ImdTable
            minWidth={560}
            colors={ctx.colors}
            columns={[
              new ImdCol('الصنف'),
              new ImdCol('المطلوب', { numeric: true }),
              new ImdCol('صُرف', { numeric: true }),
              new ImdCol('المرحَّل', { numeric: true }),
              new ImdCol('ملاحظة'),
            ]}
            rows={lines.map((l) => [
              <span key="item">
                {l.substituteForName.length === 0
                  ? l.itemName
                  : `${l.itemName} (بدل ${l.substituteForName})`}
              </span>,
              <span key="req">{nf(l.requiredBase)}</span>,
              <span key="iss">{nf(l.issuedBase)}</span>,
              <span key="car">{l.carryOut > 0 ? nf(l.carryOut) : '—'}</span>,
              <span key="note">{l.note}</span>,
            ])}
          />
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

  if (loading) return <ImdLd text="⏳ جارٍ التحميل…" colors={c} />;
  if (facilities.length === 0) {
    return (
      <ImdEmptyBox
        text="لا مطابخ/أفران مسجلة — أضفها من شاشة «المطابخ والأفران»"
        colors={c}
      />
    );
  }

  const auto = meals.forMeal(meal);

  const renderEvaluation = (p: DispatchPreview) => {
    const ev = p.evaluation!;
    const decision = p.decision;
    const checks: ImdCheck[] = [
      ...ev.criticalErrors.map((e) => new ImdCheck('err', 'عجز أساسي', e)),
      ...p.editErrors.map((e) => new ImdCheck('err', 'تعديل الكمية', e)),
      ...(p.blockedBy !== null
        ? [
            new ImdCheck(
              'err',
              'منعٌ من قواعد الجهة',
              p.blockedBy.replace(/^✖\s*/, ''),
            ),
          ]
        : []),
      ...p.decisionReasons.map(
        (r) =>
          new ImdCheck(
            decision === RuleDecision.hardLockRequiresOwnerSign ? 'err' : 'warn',
            ruleDecisionLabel(decision),
            r,
          ),
      ),
      ...ev.warnings.map((w) => new ImdCheck('warn', 'تنبيه', w)),
      ...(p.executable && decision === RuleDecision.pass
        ? [
            new ImdCheck(
              'ok',
              'جاهز للصرف',
              `خطة «${p.plan?.name ?? ''}» — ${nf(Object.keys(ev.totalsByItem).length)} صنفًا`,
            ),
          ]
        : []),
    ];

    const bomById = new Map(p.bom.map((b) => [b.itemId, b]));
    const stockOf = (id: string): number => {
      const b = bomById.get(id);
      if (b !== undefined) return b.currentStock;
      for (const x of p.bom) {
        if (x.substituteItemId === id) return x.substituteStock ?? 0;
      }
      return 0;
    };

    const decisionShort =
      decision === RuleDecision.pass
        ? 'يمر'
        : decision === RuleDecision.softWarningRequiresReason
          ? 'تنبيه'
          : 'قفل';
    const decisionColor =
      decision === RuleDecision.pass
        ? c.success
        : decision === RuleDecision.softWarningRequiresReason
          ? c.warn
          : c.danger;

    const deductionTone = (kind: DeductionKind): ImdTone => {
      switch (kind) {
        case DeductionKind.full:
          return ImdTone.ok;
        case DeductionKind.substitute:
          return ImdTone.info;
        case DeductionKind.partial:
          return ImdTone.pend;
        case DeductionKind.carried:
          return ImdTone.off;
      }
    };

    const totalItemCount = Object.keys(ev.totalsByItem).length;

    return (
      <>
        <ImdKpis colors={c}>
          <ImdKpi label="الحاضرون" value={nf(p.headcount)} colors={c} />
          <ImdKpi label="الأصناف" value={nf(totalItemCount)} colors={c} />
          <ImdKpi
            label="بدائل تلقائية"
            value={nf(ev.deductions.filter((d) => d.isSubstituted).length)}
            colors={c}
          />
          {/* قيمةٌ قصيرة: عنصر الشريط لا يلتفّ على الهاتف، والوصف الكامل في صندوق الفحص. */}
          <ImdKpi
            label="القرار"
            value={decisionShort}
            color={decisionColor}
            colors={c}
          />
        </ImdKpis>

        <ImdValidationBox title="فحص الصرف" items={checks} colors={c} />
        <div className="h-[10px]" />

        <ImdPanel
          title={`ما سيُصرف — ${MealType.label(p.mealType)} ${arDay(p.date)}`}
          icon="list"
          colors={c}
        >
          <ImdTable
            minWidth={820}
            pageSize={50}
            empty="لا شيء يُصرف"
            colors={c}
            columns={[
              new ImdCol('الصنف'),
              new ImdCol('المطلوب', { numeric: true }),
              new ImdCol('المتاح', { numeric: true }),
              new ImdCol('يُصرف', { numeric: true }),
              new ImdCol('المرحَّل', { numeric: true }),
              new ImdCol('الحالة'),
              new ImdCol('ملاحظة'),
            ]}
            rows={[
              ...ev.deductions.map((d) => [
                <span key="name" className="font-semibold">
                  {d.itemName}
                </span>,
                <span key="req">
                  {nf(d.requiredQty)} {d.unit}
                </span>,
                <span key="stock">{nf(stockOf(d.itemId))}</span>,
                <span key="ded" className="font-bold">
                  {d.packs > 0
                    ? `${nf(d.packs)} ${d.packUnit} (${nf(d.actualDeducted)})`
                    : nf(d.actualDeducted)}
                </span>,
                <span key="car">
                  {d.carryOut > 0 ? nf(d.carryOut) : '—'}
                </span>,
                <ImdChip
                  key="kind"
                  label={deductionKindLabel(d.kind)}
                  tone={deductionTone(d.kind)}
                  colors={c}
                />,
                <span
                  key="note"
                  style={{ fontSize: 12, color: c.muted.css }}
                >
                  {d.note}
                </span>,
              ]),
              ...ev.criticalErrors.map((e) => [
                <span key="name" style={{ color: c.danger.css }}>
                  —
                </span>,
                <span key="req" />,
                <span key="stock" />,
                <span key="ded" style={{ color: c.danger.css }}>
                  0
                </span>,
                <span key="car" />,
                <ImdChip
                  key="kind"
                  label="عجز حرج"
                  tone={ImdTone.err}
                  colors={c}
                />,
                <span
                  key="note"
                  style={{ fontSize: 12, color: c.danger.css }}
                >
                  {e}
                </span>,
              ]),
            ]}
          />
        </ImdPanel>

        {/* تعديل الكميات المحسوبة يدويًا — يرفع الصرف إلى «تنبيه» فيُطلب مبرّره. */}
        {canExecute && totalItemCount > 0 && (
          <div className="mb-[10px] flex flex-wrap items-center gap-x-[10px] gap-y-2">
            <ImdButtonOutline
              label="تعديل الكميات"
              icon="edit"
              small
              colors={c}
              onPressed={
                busy
                  ? null
                  : () => {
                      void (async () => {
                        const m = await askEditQuantities(p, { colors: c });
                        if (m === null || !mountedRef.current) return;
                        setEdits(m);
                        await evaluate({ keepEdits: true, nextEdits: m });
                      })();
                    }
              }
            />
            {(Object.keys(p.edits).length > 0 || p.editErrors.length > 0) && (
              <ImdChip
                label={`${nf(Object.keys(p.edits).length)} كمية معدّلة يدويًا`}
                tone={ImdTone.pend}
                colors={c}
              />
            )}
          </div>
        )}

        {p.executable && (
          <ImdICard title="التنفيذ" icon="check" colors={c}>
            <div className="flex flex-col items-stretch">
              {decision === RuleDecision.softWarningRequiresReason && (
                <ImdNote
                  text="التنبيه يلزمه **مبرّرٌ مكتوب** يُطلب عند التنفيذ ويُدقَّق."
                  colors={c}
                />
              )}
              {decision === RuleDecision.hardLockRequiresOwnerSign && (
                <ImdNote
                  text="القفل لا يمرّ إلا **بتوقيع الآمر**: يُدخل الآمر اسمه وكلمة مروره عند التنفيذ (المالك، أو من مُنح «التوقيع الإلكتروني للسندات — اعتماد» صراحةً؛ لا يرثه المدير)، وبمفتاح التوقيع على هذا الجهاز."
                  colors={c}
                />
              )}
              {decision !== RuleDecision.pass && <div className="h-2" />}
              {!canExecute ? (
                <ImdNote
                  text="تنفيذ الصرف يلزمه «صرف — اعتماد». التقييم متاح للعرض."
                  colors={c}
                />
              ) : (
                <ImdButton
                  label={
                    decision === RuleDecision.hardLockRequiresOwnerSign
                      ? 'توقيع وتنفيذ الصرف'
                      : 'تنفيذ الصرف وخصم الرصيد'
                  }
                  icon="check"
                  expand
                  kind={
                    decision === RuleDecision.pass
                      ? ImdBtnKind.primary
                      : ImdBtnKind.warn
                  }
                  busy={busy}
                  onPressed={busy ? null : () => void execute()}
                  colors={c}
                />
              )}
            </div>
          </ImdICard>
        )}
      </>
    );
  };

  const decisionLabelFromCode = (d: string): string => {
    switch (d) {
      case 'soft':
        return ruleDecisionLabel(RuleDecision.softWarningRequiresReason);
      case 'hard':
        return ruleDecisionLabel(RuleDecision.hardLockRequiresOwnerSign);
      default:
        return ruleDecisionLabel(RuleDecision.pass);
    }
  };

  return (
    <div className="flex flex-col items-stretch">
      <ImdICard title="صرف وجبة من الخطة" icon="utensils" colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdF2 cols={4}>
            <ImdLabeled label="المطبخ/الفرن *" size={11} colors={c}>
              <ImdSelect<string>
                items={facilities.map((f) => [f.id, f.name] as const)}
                value={facilityId}
                onChanged={(v) => {
                  const next = v ?? facilityId;
                  setFacilityId(next);
                  void loadMeals(next, date, warehouse);
                }}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="التاريخ" size={11} colors={c}>
              <ImdDateField
                value={date}
                onChanged={(v) => {
                  setDate(v);
                  void loadMeals(facilityId, v, warehouse);
                }}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="الوجبة" size={11} colors={c}>
              <ImdSelect<string>
                items={MealType.dispensable.map(
                  (m) => [m, MealType.label(m)] as const,
                )}
                value={meal}
                onChanged={(v) => {
                  setMeal(v ?? meal);
                  setPreview(null);
                  setAddCarried(false);
                }}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="المستودع المصروف منه *" size={11} colors={c}>
              <ImdSelect<string>
                hint="— اختر المستودع —"
                items={warehouses.map((w) => [w.name, w.name] as const)}
                value={warehouse.length === 0 ? null : warehouse}
                onChanged={(v) => {
                  const next = v ?? '';
                  setWarehouse(next);
                  setPreview(null);
                  void loadCarry(facilityId, next, date);
                }}
                colors={c}
              />
            </ImdLabeled>
          </ImdF2>
          <div className="h-[10px]" />
          <ImdF2 cols={3}>
            <ImdLabeled
              label={`عدد الحاضرين (فارغ = ${nf(auto)} ${meals.isExplicit(meal) ? 'من قوة الوجبة' : 'من التفريدة'})`}
              size={11}
              colors={c}
            >
              <ImdFld
                controller={headcountCtrl}
                number
                hint={nf(auto)}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="وحدة الصرف في السند" size={11} colors={c}>
              <ImdSelect<DispenseUnitMode>
                items={DISPENSE_UNIT_MODES.map(
                  (m) => [m, dispenseUnitModeLabel(m)] as const,
                )}
                value={unitMode}
                onChanged={(v) => {
                  const next = v ?? unitMode;
                  setUnitMode(next);
                  if (preview !== null) {
                    void evaluate({ keepEdits: true, nextUnitMode: next });
                  }
                }}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="السياسة" size={11} colors={c}>
              <ImdChipsRow bottom={0}>
                <ImdChip
                  label={`الهدر ${nf(policy.wastePct)}٪`}
                  tone={ImdTone.off}
                  colors={c}
                />
                {policy.wholePacks && (
                  <ImdChip
                    label="عبوات كاملة"
                    tone={ImdTone.code}
                    colors={c}
                  />
                )}
                {policy.mixSubstitute && (
                  <ImdChip
                    label="استكمال بالبديل"
                    tone={ImdTone.info}
                    colors={c}
                  />
                )}
                <ImdChip
                  label={`كفاية ${nf(policy.supplyDays)} أيام · خطر ${nf(policy.criticalDays)}`}
                  tone={ImdTone.off}
                  colors={c}
                />
              </ImdChipsRow>
            </ImdLabeled>
          </ImdF2>
          <div className="h-3" />
          <div className="flex justify-start">
            <ImdButton
              label="تقييم الصرف"
              icon="calculator"
              busy={busy && preview === null}
              onPressed={
                busy || warehouse.length === 0 ? null : () => void evaluate()
              }
              colors={c}
            />
          </div>
        </div>
      </ImdICard>

      <CarryBanner
        facilityName={facilityName}
        alerts={carryAlerts}
        added={addCarried && preview !== null && preview.addCarried}
        colors={c}
        onAdd={
          busy || warehouse.length === 0
            ? null
            : () => {
                setAddCarried(true);
                void evaluate({ nextAddCarried: true });
              }
        }
      />

      <ImdICard title="قوة الوجبات لهذا اليوم" icon="users" colors={c}>
        <div className="flex flex-col items-stretch">
          <ImdNote
            text={`قوة اليوم من التفريدة: **${nf(meals.dayTotal)}**. الوجبة التي يُترك عددها فارغًا تأخذ قوة اليوم كاملة.`}
            colors={c}
          />
          <div className="h-[10px]" />
          <ImdF2 cols={3}>
            <ImdLabeled label="قوة الإفطار" size={11} colors={c}>
              <ImdFld
                controller={bfCtrl}
                number
                hint={nf(meals.dayTotal)}
                enabled={canHeadcount}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="قوة الغداء" size={11} colors={c}>
              <ImdFld
                controller={lunchCtrl}
                number
                hint={nf(meals.dayTotal)}
                enabled={canHeadcount}
                colors={c}
              />
            </ImdLabeled>
            <ImdLabeled label="قوة العشاء" size={11} colors={c}>
              <ImdFld
                controller={dinnerCtrl}
                number
                hint={nf(meals.dayTotal)}
                enabled={canHeadcount}
                colors={c}
              />
            </ImdLabeled>
          </ImdF2>
          {ramadanShown && (
            <>
              <div className="h-[10px]" />
              <ImdF2>
                <ImdLabeled label="قوة السحور" size={11} colors={c}>
                  <ImdFld
                    controller={suhoorCtrl}
                    number
                    hint={nf(meals.dayTotal)}
                    enabled={canHeadcount}
                    colors={c}
                  />
                </ImdLabeled>
                <ImdLabeled label="قوة إفطار رمضان" size={11} colors={c}>
                  <ImdFld
                    controller={iftarCtrl}
                    number
                    hint={nf(meals.dayTotal)}
                    enabled={canHeadcount}
                    colors={c}
                  />
                </ImdLabeled>
              </ImdF2>
            </>
          )}
          {canHeadcount && (
            <>
              <div className="h-[10px]" />
              <div className="flex justify-start">
                <ImdButtonOutline
                  label="حفظ قوة الوجبات"
                  icon="save"
                  small
                  onPressed={() => void saveMeals()}
                  colors={c}
                />
              </div>
            </>
          )}
        </div>
      </ImdICard>

      {preview !== null && preview.ok && renderEvaluation(preview)}

      <ImdPanel title="سجل صرف الوجبات" icon="clipboard" colors={c}>
        <ImdTable
          minWidth={760}
          pageSize={50}
          empty="لم تُصرف وجبةٌ من الخطة بعد"
          onRowTap={(i) => void showDispatch(recent[i])}
          colors={c}
          columns={[
            new ImdCol('التاريخ'),
            new ImdCol('الوجبة'),
            new ImdCol('المرفق'),
            new ImdCol('الحاضرون', { numeric: true }),
            new ImdCol('السند'),
            new ImdCol('القرار'),
          ]}
          rows={recent.map((d) => [
            <span key="date">{arDay(d.date)}</span>,
            <span key="meal">{MealType.label(d.mealType)}</span>,
            <span key="fac">{d.facilityName}</span>,
            <span key="hc">{nf(d.headcount)}</span>,
            <span key="ref" className="font-bold">
              {d.issueRef}
            </span>,
            <ImdChip
              key="dec"
              label={decisionLabelFromCode(d.decision)}
              tone={
                d.decision === 'hard'
                  ? ImdTone.err
                  : d.decision === 'soft'
                    ? ImdTone.pend
                    : ImdTone.ok
              }
              colors={c}
            />,
          ])}
        />
      </ImdPanel>

      {perm.admin && repo && (
        <PolicyCard
          policy={policy}
          repo={repo}
          actor={actor}
          colors={c}
          onSaved={(p) => setPolicy(p)}
        />
      )}
    </div>
  );
}

/// سياسة الصرف — للمدير: الهدر، والعبوات، والبدائل، وأيام الكفاية، وهوامش القرار.
function PolicyCard({
  policy,
  repo,
  actor,
  colors: c,
  onSaved,
}: {
  readonly policy: DispensePolicy;
  readonly repo: MealDispatchRepo;
  readonly actor: string;
  readonly colors: ImdColors;
  readonly onSaved: (p: DispensePolicy) => void;
}) {
  const wasteRef = useRef<ImdTextController | null>(null);
  const supplyRef = useRef<ImdTextController | null>(null);
  const criticalRef = useRef<ImdTextController | null>(null);
  const softRef = useRef<ImdTextController | null>(null);
  const tolRef = useRef<ImdTextController | null>(null);
  const underRef = useRef<ImdTextController | null>(null);

  if (wasteRef.current === null) {
    wasteRef.current = new ImdTextController(formatNum(policy.wastePct));
  }
  if (supplyRef.current === null) {
    supplyRef.current = new ImdTextController(formatNum(policy.supplyDays));
  }
  if (criticalRef.current === null) {
    criticalRef.current = new ImdTextController(formatNum(policy.criticalDays));
  }
  if (softRef.current === null) {
    softRef.current = new ImdTextController(formatNum(policy.softExcessPct));
  }
  if (tolRef.current === null) {
    tolRef.current = new ImdTextController(formatNum(policy.tolerancePct));
  }
  if (underRef.current === null) {
    underRef.current = new ImdTextController(formatNum(policy.underPct));
  }

  const wasteCtrl = wasteRef.current;
  const supplyCtrl = supplyRef.current;
  const criticalCtrl = criticalRef.current;
  const softCtrl = softRef.current;
  const tolCtrl = tolRef.current;
  const underCtrl = underRef.current;

  const [packs, setPacks] = useState(policy.wholePacks);
  const [mix, setMix] = useState(policy.mixSubstitute);
  const [partial, setPartial] = useState(policy.allowPartialNonCritical);
  const [open, setOpen] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      wasteCtrl.dispose();
      supplyCtrl.dispose();
      criticalCtrl.dispose();
      softCtrl.dispose();
      tolCtrl.dispose();
      underCtrl.dispose();
    };
  }, [wasteCtrl, supplyCtrl, criticalCtrl, softCtrl, tolCtrl, underCtrl]);

  const save = async () => {
    const d = (ctrl: ImdTextController): number =>
      tryParseDouble(ctrl.text) ?? Number.NaN;
    const supply = d(supplyCtrl);
    const critical = d(criticalCtrl);
    const p = policy.copyWith({
      wastePct: d(wasteCtrl),
      supplyDays: Number.isNaN(supply) ? -1 : Math.round(supply),
      criticalDays: Number.isNaN(critical) ? -1 : Math.round(critical),
      softExcessPct: d(softCtrl),
      tolerancePct: d(tolCtrl),
      underPct: d(underCtrl),
      wholePacks: packs,
      mixSubstitute: mix,
      allowPartialNonCritical: partial,
    });
    const err = await repo.savePolicy(p, { actor });
    if (!mountedRef.current) return;
    if (err !== null) {
      showImdToast(err, { error: true, colors: c });
      return;
    }
    onSaved(p);
    showImdToast('✔ حُفظت سياسة الصرف', { colors: c });
  };

  return (
    <ImdPanel
      title="سياسة صرف الوجبات"
      icon="settings"
      colors={c}
      actions={[
        <ImdButtonOutline
          key="toggle"
          label={open ? 'إخفاء' : 'تعديل'}
          icon={open ? 'x' : 'edit'}
          small
          onPressed={() => setOpen((v) => !v)}
          colors={c}
        />,
      ]}
    >
      {!open ? (
        <ImdNote
          text="تُطبَّق على كل صرف وجبات في الأجهزة كلها (إعدادٌ مزامَن)."
          colors={c}
        />
      ) : (
        <div className="flex flex-col items-stretch">
          <ImdF2 cols={3}>
            <ImdLabeled label="نسبة الهدر ٪" size={11} colors={c}>
              <ImdFld controller={wasteCtrl} number colors={c} />
            </ImdLabeled>
            <ImdLabeled
              label="أيام الكفاية (حد إعادة الطلب)"
              size={11}
              colors={c}
            >
              <ImdFld controller={supplyCtrl} number colors={c} />
            </ImdLabeled>
            <ImdLabeled label="أيام الخطر الحرج" size={11} colors={c}>
              <ImdFld controller={criticalCtrl} number colors={c} />
            </ImdLabeled>
            <ImdLabeled
              label="هامش التجاوز الطفيف ٪ (فوقه قفل)"
              size={11}
              colors={c}
            >
              <ImdFld controller={softCtrl} number colors={c} />
            </ImdLabeled>
            <ImdLabeled label="هامش المعيار ٪ (الانحراف)" size={11} colors={c}>
              <ImdFld controller={tolCtrl} number colors={c} />
            </ImdLabeled>
            <ImdLabeled label="حد نقص الإمداد ٪" size={11} colors={c}>
              <ImdFld controller={underCtrl} number colors={c} />
            </ImdLabeled>
          </ImdF2>
          <div className="h-[10px]" />
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <ImdCheckbox
              value={packs}
              label="الصرف بالعبوات الكاملة وترحيل الكسور"
              onChanged={(v) => setPacks(v)}
              colors={c}
            />
            <ImdCheckbox
              value={mix}
              label="استكمال العجز بالبديل"
              onChanged={(v) => setMix(v)}
              colors={c}
            />
            <ImdCheckbox
              value={partial}
              label="صرف المتاح من التكميلي الناقص"
              onChanged={(v) => setPartial(v)}
              colors={c}
            />
          </div>
          <div className="h-3" />
          <div className="flex justify-start">
            <ImdButton
              label="حفظ السياسة"
              icon="save"
              onPressed={() => void save()}
              colors={c}
            />
          </div>
        </div>
      )}
    </ImdPanel>
  );
}
