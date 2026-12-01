import { useEffect, useRef, useState } from 'react';
import type { AuthService } from '../../core/security/auth_service';
import { useImdColors } from '../../core/theme/imd_theme';
import { ImdF2, ImdFld, ImdLabeled } from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdSizes, type ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdAlert,
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdNote,
  ImdTone,
  showImdModal,
} from '../../core/ui/imd_widgets';
import type { User } from '../../data/db/app_database';
import type { DispatchPreview } from '../../data/repos/meal_dispatch_repo';
import { ESignPolicy } from '../../domain/esign_policy';
import type { PlannedDeduction } from '../../domain/ration_dispenser';
import type { CarryAlert } from '../../domain/unit_carry';
import { OwnedControllers } from './owned_controllers';

/// نوافذ مسار صرف الوجبات: مراجعة البدائل والنقص قبل التنفيذ، ومبرّر التنبيه،
/// وتفويض الآمر للقفل. كل نافذةٍ تعيد قرارها ولا تكتب شيئًا: الكتابة في
/// `MealDispatchRepo.execute` وحده.

function tryParseDouble(s: string): number | null {
  const t = s.trim();
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/// نص تأكيد البديل كما يقرؤه الأمين.
export function substitutionPrompt(d: PlannedDeduction): string {
  return (
    `الصنف الأساسي «${d.substituteForName}» غير متوفر بالكامل، اقترح النظام صرف الصنف البديل ` +
    `«${d.itemName}» بكمية ${nf(d.actualDeducted)} ${d.unit}. هل تريد القبول والتأكيد؟`
  );
}

/// نص تنبيه الكسور المتجمّعة.
export function carryPrompt(facilityName: string, a: CarryAlert): string {
  return (
    `تجمّع للمطبخ «${facilityName}» عدد ${nf(a.packs)} ${a.packUnit} كاملة من فروقات الكسور السابقة للصنف ` +
    `«${a.itemName}»، هل تريد إضافتها لأمر الصرف الحالي؟`
  );
}

/// مراجعة ما اقترحه المحرّك قبل التنفيذ: البدائل التلقائية (تأكيدٌ صريح)، والنقص
/// في الأصناف التكميلية (تحذيرٌ لا يمنع). `true` ⇒ قبِل الأمين ويتابع.
///
/// صرفٌ بلا بديلٍ ولا نقصٍ تكميلي لا يفتح نافذة (`true` مباشرة) — فلا يُسأل الأمين
/// عمّا لا قرار فيه.
export async function confirmDispatchReview(
  p: DispatchPreview,
  options: { readonly colors?: ImdColors } = {},
): Promise<boolean> {
  const subs = p.substitutions;
  const partials = p.partials;
  if (subs.length === 0 && partials.length === 0) return true;

  const ok = await showImdModal<boolean>({
    title: subs.length > 0 ? 'أصنافٌ بديلة تلقائية' : 'نقصٌ في أصنافٍ تكميلية',
    icon: subs.length > 0 ? 'refresh' : 'alert',
    maxWidth: 560,
    colors: options.colors,
    builder: (ctx) => {
      const c = ctx.colors;
      return (
        <div className="flex flex-col items-stretch">
          {subs.map((d, idx) => (
            <div key={`sub-${idx}-${d.itemId}`} className="pb-2">
              <ImdAlert
                text={substitutionPrompt(d)}
                tone={ImdTone.info}
                margin="0px"
                colors={c}
              />
            </div>
          ))}
          {partials.length > 0 && (
            <>
              {subs.length > 0 && <div className="h-1" />}
              <div className="font-bold" style={{ color: c.text.css }}>
                أصنافٌ تكميلية ناقصة — سيُصرف المتاح منها فقط، ولا يمنع ذلك الصرف:
              </div>
              <div className="h-1.5" />
              {partials.map((d, idx) => (
                <div
                  key={`part-${idx}-${d.itemId}`}
                  style={{ fontSize: 12.5, color: c.muted.css }}
                >
                  • {d.itemName}: المطلوب {nf(d.requiredQty)} — يُصرف{' '}
                  {nf(d.actualDeducted)} {d.unit}
                </div>
              ))}
            </>
          )}
        </div>
      );
    },
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="رجوع"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label={subs.length > 0 ? 'قبول البدائل والمتابعة' : 'متابعة بالمتاح'}
          icon="check"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  return ok === true;
}

function OverrideReasonBody({
  reasons,
  colors: c,
  onClose,
}: {
  readonly reasons: readonly string[];
  readonly colors: ImdColors;
  readonly onClose: (value?: string | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);

  return (
    <OwnedControllers
      initial={['']}
      builder={(cs) => (
        <div className="flex flex-col items-stretch">
          {reasons.map((r, idx) => (
            <div
              key={`reason-${idx}`}
              style={{ fontSize: 12.5, color: c.muted.css }}
            >
              • {r}
            </div>
          ))}
          <div className="h-[10px]" />
          <ImdLabeled label="سبب التجاوز *" colors={c}>
            <ImdFld
              controller={cs[0]}
              maxLines={3}
              hint="لماذا يُصرف رغم التنبيه؟"
              errorText={error}
              colors={c}
            />
          </ImdLabeled>
          <div className="h-1.5" />
          <ImdNote
            text="يُحفظ المبرّر في سند الصرف وسجل الصرف ويُدقَّق."
            colors={c}
          />
          <div className="h-3" />
          <div className="flex items-center gap-[10px]">
            <div className="flex-1">
              <ImdButtonOutline
                label="إلغاء"
                expand
                onPressed={() => onClose(null)}
                colors={c}
              />
            </div>
            <div className="flex-1">
              <ImdButton
                label="متابعة"
                icon="check"
                expand
                onPressed={() => {
                  const t = cs[0].text.trim();
                  if (t.length < 5) {
                    setError('اكتب المبرّر (خمسة أحرف على الأقل)');
                    return;
                  }
                  onClose(t);
                }}
                colors={c}
              />
            </div>
          </div>
        </div>
      )}
    />
  );
}

/// مبرّر التنبيه (الدرجة الثانية): لا يُغلق بـ«متابعة» والحقل فارغ أو أقصر من
/// خمسة أحرف — الحدّ نفسه الذي يفرضه المستودع. `null` ⇒ أُلغي.
export async function askOverrideReason({
  reasons,
  colors,
}: {
  readonly reasons: readonly string[];
  readonly colors?: ImdColors;
}): Promise<string | null> {
  return showImdModal<string>({
    title: 'تنبيه — يلزمه مبرّر التجاوز',
    icon: 'alert',
    maxWidth: 520,
    colors,
    builder: (ctx) => (
      <OverrideReasonBody
        reasons={reasons}
        colors={ctx.colors}
        onClose={(val) => ctx.close(val)}
      />
    ),
  });
}

/// ما يعود من تفويض الآمر: مبرّره والحساب الذي تحقّق منه.
export class CommanderAuthorization {
  readonly reason: string;
  readonly signer: User;
  readonly permissions: Record<string, unknown>;

  constructor({
    reason,
    signer,
    permissions,
  }: {
    readonly reason: string;
    readonly signer: User;
    readonly permissions: Record<string, unknown>;
  }) {
    this.reason = reason;
    this.signer = signer;
    this.permissions = permissions;
  }
}

function CommanderAuthorizationBody({
  auth,
  reasons,
  selfCanSign,
  initialUsername,
  colors: c,
  onClose,
}: {
  readonly auth: AuthService;
  readonly reasons: readonly string[];
  readonly selfCanSign: boolean;
  readonly initialUsername: string;
  readonly colors: ImdColors;
  readonly onClose: (value?: CommanderAuthorization | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return (
    <OwnedControllers
      initial={['', initialUsername, '']}
      builder={(cs) => {
        const reason = cs[0];
        const user = cs[1];
        const pass = cs[2];

        const submit = async () => {
          if (reason.text.trim().length < 5) {
            setError('اكتب مبرّر التجاوز (خمسة أحرف على الأقل)');
            return;
          }
          setBusy(true);
          setError(null);
          const res = await auth.verifySigner(user.text, pass.text, {
            purpose: 'تجاوز قفل صرف الوجبات',
          });
          if (!mountedRef.current) return;
          const signer = res.user;
          if (signer === null) {
            setBusy(false);
            setError(res.message.length === 0 ? '✖ تعذّر التحقق' : res.message);
            return;
          }
          const perms = auth.permissionsOf(signer);
          if (!ESignPolicy.canSign({ role: signer.role, permissions: perms })) {
            setBusy(false);
            setError(
              `✖ «${signer.username}» لا يملك توقيع الآمر (المالك أو من مُنح «التوقيع الإلكتروني — اعتماد»)`,
            );
            return;
          }
          onClose(
            new CommanderAuthorization({
              reason: reason.text.trim(),
              signer,
              permissions: perms,
            }),
          );
        };

        return (
          <div className="flex flex-col items-stretch">
            <ImdAlert
              text="الصرف يمسّ المخزون الاستراتيجي الحرج أو يتجاوز السقف الأعلى — لا يمرّ إلا بتوقيع الآمر."
              margin="0 0 8px 0"
              colors={c}
            />
            {reasons.map((r, idx) => (
              <div
                key={`lock-reason-${idx}`}
                style={{ fontSize: 12.5, color: c.muted.css }}
              >
                • {r}
              </div>
            ))}
            <div className="h-[10px]" />
            <ImdLabeled label="مبرّر التجاوز *" colors={c}>
              <ImdFld controller={reason} maxLines={2} colors={c} />
            </ImdLabeled>
            <div className="h-[10px]" />
            <ImdF2>
              <ImdLabeled
                label={selfCanSign ? 'الآمر (حسابك)' : 'اسم مستخدم الآمر *'}
                colors={c}
              >
                <ImdFld
                  controller={user}
                  enabled={!selfCanSign && !busy}
                  colors={c}
                />
              </ImdLabeled>
              <ImdLabeled label="كلمة مرور الآمر *" colors={c}>
                <ImdFld
                  controller={pass}
                  obscure
                  enabled={!busy}
                  colors={c}
                />
              </ImdLabeled>
            </ImdF2>
            <div className="h-2" />
            <ImdNote
              text="يُختم التجاوز بالتوقيع الإلكتروني للآمر على مرجع السند وسطوره، ويُسجَّل من نفّذ ومن أجاز. المحاولات الخاطئة تُعدّ وتقفل الحساب كما في الدخول."
              colors={c}
            />
            {error !== null && (
              <div
                className="pt-2 font-bold"
                style={{ color: c.danger.css }}
              >
                {error}
              </div>
            )}
            <div className="h-3" />
            <div className="flex items-center gap-[10px]">
              <div className="flex-1">
                <ImdButtonOutline
                  label="إلغاء"
                  expand
                  onPressed={busy ? null : () => onClose(null)}
                  colors={c}
                />
              </div>
              <div className="flex-1">
                <ImdButton
                  label="تحقّق وتوقيع"
                  icon="lock"
                  expand
                  busy={busy}
                  kind={ImdBtnKind.danger}
                  onPressed={busy ? null : () => void submit()}
                  colors={c}
                />
              </div>
            </div>
          </div>
        );
      }}
    />
  );
}

/// تفويض الآمر للقفل (الدرجة الثالثة): مبرّرٌ + اسم الآمر وكلمة مروره.
///
/// الأمين لا يملك التوقيع عادةً، فيحضر الآمر ويُدخل بياناته على الجلسة نفسها
/// (`AuthService.verifySigner`: عدّاد المحاولات والقفل كالدخول، ولا تتبدّل الجلسة).
/// وإن كان صاحب الجلسة نفسه يملك التوقيع، يكفي تأكيد كلمة مروره. والحساب الذي
/// تحقّق يُفحص أنه يملك «التوقيع الإلكتروني — اعتماد» قبل العودة.
export async function askCommanderAuthorization({
  auth,
  reasons,
  colors,
}: {
  readonly auth: AuthService;
  readonly reasons: readonly string[];
  readonly colors?: ImdColors;
}): Promise<CommanderAuthorization | null> {
  const me = auth.currentUser;
  const selfCanSign =
    me !== null &&
    ESignPolicy.canSign({
      role: me.role,
      permissions: auth.permissionsOf(me),
    });

  return showImdModal<CommanderAuthorization>({
    title: 'قفل — يلزمه توقيع الآمر',
    icon: 'lock',
    maxWidth: 540,
    colors,
    builder: (ctx) => (
      <CommanderAuthorizationBody
        auth={auth}
        reasons={reasons}
        selfCanSign={selfCanSign}
        initialUsername={selfCanSign && me !== null ? me.username : ''}
        colors={ctx.colors}
        onClose={(val) => ctx.close(val)}
      />
    ),
  });
}

export interface CarryBannerProps {
  readonly facilityName: string;
  readonly alerts: readonly CarryAlert[];
  readonly onAdd?: (() => void) | null;
  /// أُضيف المرحَّل إلى التقييم الحالي.
  readonly added?: boolean;
  readonly colors?: ImdColors;
}

/// شريط الكسور المتجمّعة: ما بلغ عبوةً كاملة للمطبخ من فروقات الصرف السابقة،
/// وزرّ «إضافة وتصفير الكسور». لا شيء يُضاف إلا بالزر.
export function CarryBanner({
  facilityName,
  alerts,
  onAdd = null,
  added = false,
  colors,
}: CarryBannerProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  if (alerts.length === 0) return null;

  return (
    <div
      className="mb-3 flex flex-col items-stretch p-3"
      style={{
        backgroundColor: (added ? c.successSoft : c.warnSoft).css,
        border: `1px solid ${(added ? c.success : c.warn).css}`,
        borderRadius: ImdSizes.radius,
      }}
    >
      <div className="font-black" style={{ color: c.text.css }}>
        {added
          ? '✔ أُضيفت العبوات المتجمّعة إلى هذا الصرف'
          : 'كسورٌ متجمّعة بلغت عبواتٍ كاملة'}
      </div>
      <div className="h-1.5" />
      {alerts.map((a, idx) => (
        <div
          key={`carry-${idx}-${a.itemId}`}
          className="pb-1"
          style={{ fontSize: 12.5, color: c.text.css }}
        >
          {added
            ? `• ${a.itemName}: ${nf(a.packs)} ${a.packUnit} — يبقى مرحَّلًا ${nf(a.remainder)} ${a.unit}`
            : `• ${carryPrompt(facilityName, a)}`}
        </div>
      ))}
      {!added && onAdd !== null && (
        <>
          <div className="h-1.5" />
          <div className="flex justify-start">
            <ImdButton
              label="إضافة وتصفير الكسور"
              icon="plus-square"
              small
              onPressed={onAdd}
              colors={c}
            />
          </div>
        </>
      )}
    </div>
  );
}

interface EditQuantityRow {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
}

function formatEditNum(v: number): string {
  return v === Math.round(v) ? `${Math.trunc(v)}` : `${v}`;
}

/// تعديل الكميات المقترحة قبل التنفيذ — بوحدة الأساس للصنف.
///
/// القائمة ما سيُصرف فعلًا (بما فيه البدائل). الكمية لا تتجاوز رصيد المستودع
/// ولا تكون صفرًا (يُفحص ذلك في `prepare`)، وأي تعديلٍ يرفع الصرف إلى درجة
/// «تنبيه» فيُطلب مبرّره ويُدقَّق. تعيد الخريطة `itemId → الكمية`؛ فارغة ⇒ العودة
/// إلى ما حسبه النظام؛ و`null` ⇒ أُلغي.
export async function askEditQuantities(
  p: DispatchPreview,
  options: { readonly colors?: ImdColors } = {},
): Promise<Record<string, number> | null> {
  const ev = p.evaluation!;
  const totals = ev.totalsByItem;
  const rows: EditQuantityRow[] = Object.keys(totals).map((id) => {
    const d = ev.deductions.find((x) => x.itemId === id)!;
    return { id, name: d.itemName, unit: d.unit };
  });

  return showImdModal<Record<string, number>>({
    title: 'تعديل الكميات المصروفة',
    icon: 'edit',
    maxWidth: 560,
    colors: options.colors,
    builder: (ctx) => {
      const c = ctx.colors;
      return (
        <OwnedControllers
          initial={rows.map((r) => formatEditNum(totals[r.id]))}
          builder={(cs) => (
            <div className="flex flex-col items-stretch">
              <ImdNote
                text="الكميات بوحدة الأساس لكل صنف. التعديل اليدوي يتطلب **مبرّرًا مكتوبًا** ويُدقَّق، ولا تتجاوز الكمية رصيد المستودع."
                colors={c}
              />
              <div className="h-[10px]" />
              {rows.map((r, i) => (
                <div key={r.id} className="pb-2">
                  <ImdLabeled
                    label={`${r.name} (${r.unit})`}
                    size={11}
                    colors={c}
                  >
                    <ImdFld controller={cs[i]} number colors={c} />
                  </ImdLabeled>
                </div>
              ))}
              <div className="h-2" />
              <div className="flex items-center gap-[10px]">
                <div className="flex-1">
                  <ImdButtonOutline
                    label="إلغاء"
                    expand
                    onPressed={() => ctx.close(null)}
                    colors={c}
                  />
                </div>
                <div className="flex-1">
                  <ImdButtonOutline
                    label="إعادة المحسوب"
                    expand
                    onPressed={() => ctx.close({})}
                    colors={c}
                  />
                </div>
                <div className="flex-1">
                  <ImdButton
                    label="اعتماد التعديل"
                    icon="check"
                    expand
                    onPressed={() => {
                      const m: Record<string, number> = {};
                      for (let i = 0; i < rows.length; i++) {
                        const r = rows[i];
                        const v = tryParseDouble(
                          cs[i].text.trim().replace(/,/g, '.'),
                        );
                        if (v === null) continue;
                        m[r.id] = v;
                      }
                      ctx.close(m);
                    }}
                    colors={c}
                  />
                </div>
              </div>
            </div>
          )}
        />
      );
    },
  });
}
