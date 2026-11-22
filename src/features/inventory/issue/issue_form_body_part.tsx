import { Fragment, type ReactNode } from 'react';
import { useImdColors } from '../../../core/theme/imd_theme';
import {
  ImdDateField,
  ImdFld,
  ImdICard,
  ImdLabeled,
} from '../../../core/ui/imd_form';
import { nf } from '../../../core/ui/imd_format';
import { ImdEmojiText } from '../../../core/ui/imd_icon';
import { ImdRbar } from '../../../core/ui/imd_layout';
import { ImdBp, ImdSizes } from '../../../core/ui/imd_tokens';
import {
  ImdButton,
  ImdChip,
  ImdCompact,
  ImdNote,
  ImdSelect,
  ImdTab,
  ImdTone,
} from '../../../core/ui/imd_widgets';
import { ActiveEntitlements } from '../../../domain/entitlement_source';
import { IssueRules } from '../../../domain/issue_rules';
import { kAssetIssueLabel } from '../../../domain/voucher_copies';
import {
  ImdBarcodeInput,
  ImdCollapsibleSection,
  ImdDashedBox,
  ImdFormGrid,
  ImdGuidePanel,
  ImdPrintTip,
  ImdQuickGrid,
  ImdReadonlyField,
  ImdSoftCard,
  ImdTargetPills,
  ImdValidationBox,
  ImdWorkflowSteps,
} from '../doc_kit';
import { issueNum, type IssueBaseState } from './issue_base_part';
import {
  issueAutoFillFromEntitlements,
  issueFeeds,
  issueFetchStrength,
  issueOnBen,
  issueOnParent,
  issueRecalcAll,
  issueRefreshBal,
  issueSetType,
  issueWhsForCamp,
} from './issue_beneficiary_part';
import { issueCollect, issueScan } from './issue_rows_part';
import { IssueDesktopTable, IssueMobileRowView } from './issue_rows_view_part';
import { issueHeader, issueValidate } from './issue_submit_part';

/// جسم نموذج الصرف (البطاقات والجدول والفحص).
///
/// نقلٌ حرفيّ من `_IssueFormBody`.
export function IssueFormBody({ state: s }: { readonly state: IssueBaseState }) {
  const c = useImdColors();
  const perm = s.getPerm();
  const headerReady =
    IssueRules.headerProblems(issueHeader(s), { today: new Date() }).length === 0;
  const collected = issueCollect(s);
  const validation = issueValidate(s);
  const hasRows = s.rows.some((row) => row.itemId.length > 0);
  const hasErrors = validation.some((x) => x.level === 'err');
  const activeStep = !headerReady
    ? 0
    : !hasRows
      ? 1
      : collected.err.length > 0 || hasErrors
        ? 2
        : 3;

  const nextSteps = [
    'أكمل المستودع والجهة المستفيدة وتأكد من صحة التاريخ.',
    'أضف صنفًا واحدًا على الأقل وحدد وحدته وكميته.',
    'راجع الرصيد والاستحقاق والملاحظات قبل الإرسال.',
    'اكتمل التحقق. اختر الحفظ كمسودة أو الإرسال أو التنفيذ النهائي.',
  ] as const;

  const camps = s.units.filter((u) => u.parentId.length === 0);
  const whOpts = issueWhsForCamp(s, s.parent);
  const campFiltered =
    s.parent.length === 0
      ? []
      : s.whs.filter((w) => issueFeeds(s, w, s.parent));
  const whNote =
    s.parent.length === 0
      ? ''
      : campFiltered.length > 0
        ? `🏕️ تمت التصفية تلقائيًا: ${nf(campFiltered.length)} مستودع يغذي هذا المعسكر`
        : '⚠ لا يوجد مستودع مرتبط بهذا المعسكر بعد — تُعرض كل المستودعات';
  const subs = s.units.filter(
    (u) => s.parent.length === 0 || u.parentId === s.parent,
  );
  const strDateLabel = s.strDate.length > 0 ? s.strDate : s.date;
  const assets = s.assetIssue;
  const noStrength =
    ((s.type === 0 && s.ben.length > 0) ||
      (s.type === 1 && s.fac.length > 0)) &&
    s.strength === 0;

  const lab = (l: string, f: ReactNode) => (
    <ImdLabeled label={l} size={11}>
      {f}
    </ImdLabeled>
  );

  const mobile = ImdBp.of().mobile;

  return (
    <>
      <ImdGuidePanel>
        <ImdSoftCard>
          <div className="flex flex-col items-stretch">
            <ImdWorkflowSteps
              steps={[
                'حدد الجهة المستفيدة',
                'اختر الأصناف',
                assets ? 'راجع الكميات والمستلم' : 'راجع الاستحقاق',
                'اطبع أو نفّذ أو احفظ مسودة',
              ]}
              activeIndex={activeStep}
              hints={nextSteps}
            />
            <ImdQuickGrid
              cards={[
                ['الأصناف', nf(s.items.length)],
                ['الوحدات', nf(s.units.length)],
                ['المستودعات', nf(s.whs.length)],
                ['المطابخ/الأفران', nf(s.facs.length)],
              ]}
            />
            <ImdPrintTip text="لو محتاج موافقة تشغيلية قبل الخصم الفعلي، استخدم «إشعار للمستودع» أو «مسودة» بدل التنفيذ المباشر." />
          </div>
        </ImdSoftCard>
      </ImdGuidePanel>
      <div style={{ height: 8 }} />
      <ImdICard title="نوع التوجيه والجهة المستفيدة" icon="target">
        <ImdCompact>
          <div className="flex flex-col items-stretch">
            <ImdTargetPills<number>
              value={s.type}
              onChanged={(t) => issueSetType(s, t)}
              tabs={[
                new ImdTab(0, 'وحدة مستفيدة', { icon: 'users' }),
                new ImdTab(1, 'مطبخ / فرن', { icon: 'utensils' }),
                new ImdTab(2, 'استثنائي / مخصص', { icon: 'star' }),
              ]}
            />
            <div style={{ height: ImdSizes.compactRowGap }} />
            <ImdFormGrid>
              <div className="flex flex-col items-stretch">
                {lab(
                  'المستودع المصروف منه *',
                  <ImdSelect<string>
                    value={s.wh}
                    items={
                      whOpts.length === 0
                        ? [
                            [
                              '',
                              perm.scope === null
                                ? '— لا مستودعات —'
                                : '— لا توجد مستودعات ضمن نطاقك —',
                            ],
                          ]
                        : whOpts.map((w) => [
                            w.name,
                            `${w.code.length > 0 ? `${w.code} — ` : ''}${w.name}`,
                          ])
                    }
                    onChanged={(v) => {
                      s.wh = v ?? '';
                      s.notify();
                      void issueRefreshBal(s);
                    }}
                  />,
                )}
                {whNote.length > 0 && (
                  <div style={{ paddingTop: 3 }}>
                    <ImdEmojiText
                      text={whNote}
                      iconSize={11}
                      style={{ fontSize: 11, color: c.muted.css }}
                    />
                  </div>
                )}
              </div>
              {lab(
                'تاريخ الصرف',
                <ImdDateField
                  value={s.date}
                  onChanged={(v) => {
                    s.date = v;
                    s.notify();
                    s.scheduleAutosave();
                  }}
                />,
              )}
              {lab('رقم السند/المرجع', <ImdReadonlyField text={s.ref} />)}
              {/* موعد الصرف القادم يخصّ الإعاشة؛ وفي صرف الأصول نوعُ السند مكانه. */}
              {assets
                ? lab(
                    'نوع الصرف',
                    <ImdReadonlyField
                      text={kAssetIssueLabel}
                      weight={800}
                      color={c.accent}
                    />,
                  )
                : lab(
                    'موعد الصرف القادم',
                    <ImdReadonlyField
                      text={s.nextDue}
                      weight={800}
                      bg={c.warnSoft}
                      color={s.nextDueColor ?? c.warn}
                    />,
                  )}
            </ImdFormGrid>
            <div style={{ height: ImdSizes.compactRowGap }} />
            <ImdFormGrid>
              {s.type === 0 && (
                <>
                  {lab(
                    'المعسكر / الوحدة الرئيسية',
                    <ImdSelect<string>
                      value={s.parent}
                      items={[
                        ['', 'الكل / لا يوجد'],
                        ...camps.map(
                          (cp) => [cp.id, `${cp.code} — ${cp.name}`] as const,
                        ),
                      ]}
                      onChanged={(v) => issueOnParent(s, v ?? '')}
                    />,
                  )}
                  {lab(
                    'الوحدة التابعة المستفيدة *',
                    <ImdSelect<string>
                      value={s.ben}
                      items={[
                        ['', '— اختر الوحدة —'],
                        ...subs.map(
                          (u) => [u.id, `${u.code} — ${u.name}`] as const,
                        ),
                      ]}
                      onChanged={(v) => void issueOnBen(s, v ?? '')}
                    />,
                  )}
                </>
              )}
              {s.type === 1 &&
                lab(
                  'المطبخ أو الفرن المستلم *',
                  <ImdSelect<string>
                    value={s.fac}
                    items={[
                      ['', '— اختر المطبخ/الفرن —'],
                      ...s.facs.map(
                        (f) =>
                          [
                            f.id,
                            `${f.name} (${f.fType.toUpperCase() === 'KITCHEN' ? 'مطبخ' : 'فرن'})`,
                          ] as const,
                      ),
                    ]}
                    onChanged={(v) => {
                      s.fac = v ?? '';
                      s.notify();
                      s.scheduleAutosave();
                      void issueFetchStrength(s);
                    }}
                  />,
                )}
              {s.type === 2 &&
                lab(
                  'اسم المستلم (للاستثناءات) *',
                  <ImdFld
                    controller={s.custom}
                    hint="اكتب اسم المستلم / الجهة..."
                    onChanged={() => s.notify()}
                  />,
                )}
              {/* المستلم بشخصه: يُطبع اسمه في إشعار الاستلام، وبه تُقيَّد عهدة الأصل الثابت. */}
              {lab(
                'اسم المستلم ورتبته',
                <ImdFld
                  controller={s.receiver}
                  hint="من يستلم الأصناف ويوقّع عليها"
                />,
              )}
            </ImdFormGrid>

            {/* القوة ومدة الإعاشة لصرف الإعاشة وحده: أمرُ صرف أصولٍ ثابتة عهدةٌ لا تُحسب بالأفراد. */}
            {(s.type === 0 || s.type === 1) && !assets && (
              <div style={{ paddingTop: 6 }}>
                <ImdDashedBox>
                  <ImdFormGrid>
                    {lab(
                      'تاريخ إلحاق القوة (حصر القوة)',
                      <ImdDateField
                        value={s.strDate}
                        onChanged={(v) => {
                          s.strDate = v;
                          s.notify();
                          s.scheduleAutosave();
                          void issueFetchStrength(s);
                        }}
                      />,
                    )}
                    <div className="flex flex-col items-stretch">
                      {lab(
                        'إجمالي القوة (أفراد/ضباط)',
                        <ImdReadonlyField
                          text={issueNum(s.strength)}
                          bg={c.surface}
                          color={c.accent}
                        />,
                      )}
                      {noStrength && (
                        <div style={{ paddingTop: 3 }}>
                          <span style={{ fontSize: 11, color: c.warn.css }}>
                            {`لا توجد تفريدة بتاريخ ${strDateLabel} — القوة صفر`}
                          </span>
                        </div>
                      )}
                    </div>
                    {lab(
                      'مدة الإعاشة (أيام)',
                      <ImdFld
                        controller={s.days}
                        number={true}
                        onChanged={() => issueRecalcAll(s)}
                      />,
                    )}
                  </ImdFormGrid>
                </ImdDashedBox>
              </div>
            )}

            <div style={{ height: ImdSizes.compactRowGap }} />
            <ImdCollapsibleSection title="ملاحظات السند / الغرض من الصرف">
              <ImdFld
                controller={s.notes}
                hint="ملاحظات توثيقية حول أمر الصرف..."
              />
            </ImdCollapsibleSection>
          </div>
        </ImdCompact>
      </ImdICard>

      {/* نفس أداة «الاحتساب التلقائي» في شاشة التحويل المخزني */}
      {s.strength > 0 && !assets && (
        <ImdICard
          title="احتساب تلقائي بالاستحقاقات (بدل إدخال كل صنف يدويًا)"
          icon="calculator"
        >
          <div className="flex flex-col items-stretch">
            <ImdPrintTip text="تُحسب الكمية = الاستحقاق اليومي للفرد × إجمالي القوة × مدة الإعاشة. القوة تُجلب من تفريدة الجهة المستفيدة أعلاه، والمقرر من شاشة الاستحقاقات." />
            <div style={{ height: 6 }} />
            <ImdNote
              text={`مصدر الاستحقاق: ${
                ActiveEntitlements.of(
                  Object.values(s.ents).map(
                    (e) => [e.itemId, e.itemName, e.qtyPerPerson] as const,
                  ),
                  s.groups,
                ).summary
              }`}
            />
            <div style={{ height: 10 }} />
            <ImdRbar bottom={0}>
              <ImdChip label={`القوة: ${nf(s.strength)}`} tone={ImdTone.ok} />
              <ImdChip
                label={`المدة: ${s.days.text.trim().length === 0 ? '1' : s.days.text.trim()} يوم`}
                tone={ImdTone.code}
              />
              <ImdButton
                label="احتساب الأصناف تلقائيًا"
                icon="calculator"
                onPressed={
                  s.busy ? null : () => issueAutoFillFromEntitlements(s)
                }
              />
            </ImdRbar>
          </div>
        </ImdICard>
      )}

      <ImdICard title="ماسح الباركود / الإضافة السريعة" icon="tag">
        <ImdBarcodeInput
          hint="مرّر قارئ الباركود أو اكتب الكود واضغط Enter…"
          onSubmit={(code) => issueScan(s, code)}
        />
      </ImdICard>

      {mobile ? (
        s.rows.map((r, i) => (
          <Fragment key={r.key}>
            <IssueMobileRowView state={s} index={i + 1} row={r} />
          </Fragment>
        ))
      ) : (
        <IssueDesktopTable state={s} />
      )}

      <ImdValidationBox
        title="فحص سريع قبل تنفيذ أمر الصرف"
        items={validation}
      />
    </>
  );
}
