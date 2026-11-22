import { useEffect, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdItabs, ImdLd, ImdLdText } from '../../core/ui/imd_form';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdMenuButton,
  ImdPage,
  ImdPageTitle,
  ImdTab,
} from '../../core/ui/imd_widgets';
import { DocKind } from '../../data/repos/documents_repo';
import { DocLogView } from '../documents/doc_log_view';
import { ImdDocTabsBar, ImdStickyActions, ImdStickyPage } from './doc_kit';
import { IssueDraftsView } from './issue_drafts_view';
import {
  issueIsPristine,
  issueLoadForm,
  issueScheduleAutosave,
  issueSwitchTab,
} from './issue/issue_autosave_part';
import { IssueBaseState } from './issue/issue_base_part';
import { issueRefreshBal } from './issue/issue_beneficiary_part';
import {
  issueActiveTabLabel,
  issueCloseDocTab,
  issueOpenNewTab,
  issueSwitchDocTab,
} from './issue/issue_doc_tabs_part';
import { IssueFormBody } from './issue/issue_form_body_part';
import { issueEditEntByRef } from './issue/issue_log_part';
import { issueAutoConsolidate } from './issue/issue_rows_part';
import { issuePrint, issueSubmit } from './issue/issue_submit_part';

export type { IssueBaseState } from './issue/issue_base_part';

export interface IssueScreenProps {
  /// مرجع اختياري لاختبارات حالة النموذج (مثل `debugIsPristine()`).
  readonly controllerRef?: { current: IssueBaseState | null };
}

/// صرف بضاعة — نقل مطابق لـ `renderIssue()`: سند صرف جديد (ثلاثة أنواع توجيه، القوة والاستحقاق،
/// موعد الصرف القادم)، المسودات والأوامر، وسجل الصادرات مع تعديل القوة/الأيام والطباعة المجمّعة.
export function IssueScreen({ controllerRef }: IssueScreenProps = {}) {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const [, setTick] = useState(0);
  const mountedRef = useRef(true);
  const authRef = useRef(auth);
  authRef.current = auth;
  const colorsRef = useRef(c);
  colorsRef.current = c;

  const stateRef = useRef<IssueBaseState | null>(null);
  if (db !== null && (stateRef.current === null || stateRef.current.db !== db)) {
    const s = new IssueBaseState(db, {
      getAuth: () => authRef.current,
      getPerm: () => Perm.of(authRef.current),
      getColors: () => colorsRef.current,
      isMounted: () => mountedRef.current,
      notify: () => {
        if (mountedRef.current) setTick((t) => t + 1);
      },
    });
    s.scheduleAutosave = () => issueScheduleAutosave(s);
    s.debugIsPristine = () => issueIsPristine(s);
    stateRef.current = s;
  }
  const s = stateRef.current;
  if (controllerRef) {
    controllerRef.current = s;
  }

  useEffect(() => {
    mountedRef.current = true;
    const current = stateRef.current;
    if (!current) return;

    const onEdit = () => current.scheduleAutosave();
    const headerControllers = [
      current.custom,
      current.receiver,
      current.days,
      current.notes,
    ];
    for (const ctrl of headerControllers) {
      ctrl.addListener(onEdit);
    }

    void issueLoadForm(current);

    screenActions?.register({
      onSave: () => {
        if (!current.busy) void issueSubmit(current, 'DRAFT');
      },
      onPrint: () => {
        if (!current.busy) void issuePrint(current);
      },
      onNewDoc: () => issueOpenNewTab(current),
      onRefresh: () => void issueRefreshBal(current),
    });

    return () => {
      mountedRef.current = false;
      screenActions?.clear();
      if (current.autosaveTimer !== null) {
        clearTimeout(current.autosaveTimer);
        current.autosaveTimer = null;
      }
      for (const ctrl of headerControllers) {
        ctrl.removeListener(onEdit);
        ctrl.dispose();
      }
      for (const r of current.rows) {
        r.dispose();
      }
      if (controllerRef) {
        controllerRef.current = null;
      }
    };
  }, [db, screenActions, controllerRef]);

  if (!s) {
    return (
      <ImdPage>
        <ImdLd text="جارٍ التهيئة…" />
      </ImdPage>
    );
  }

  const perm = Perm.of(auth);

  const head = (
    <>
      <ImdPageTitle
        title="صرف بضاعة"
        icon="upload"
        subtitle="سندات الصرف للوحدات والمطابخ والجهات المستفيدة والتحقق الآلي من الاستحقاق والمخزون"
        actions={[
          <ImdButtonOutline
            key="new-doc"
            label="سند جديد"
            icon="plus-square"
            small={true}
            onPressed={() => issueOpenNewTab(s)}
          />,
          <ImdItabs
            key="tabs"
            value={s.tab}
            onChanged={(t) => issueSwitchTab(s, t)}
            tabs={[
              new ImdTab('form', 'سند صرف جديد', { icon: 'file' }),
              new ImdTab('drafts', 'المسودات والأوامر', { icon: 'save' }),
              new ImdTab('hist', 'سجل الصادرات', { icon: 'file' }),
            ]}
          />,
        ]}
      />
      {s.suspended.length > 0 && (
        <ImdDocTabsBar<Record<string, unknown>>
          activeLabel={issueActiveTabLabel(s)}
          suspended={s.suspended}
          onSelect={(id) => issueSwitchDocTab(s, id)}
          onClose={(id) => issueCloseDocTab(s, id)}
        />
      )}
    </>
  );

  if (s.tab !== 'form') {
    return (
      <ImdPage>
        <div data-imd-issue-screen="true" className="flex flex-col items-stretch">
          {head}
          {s.tab === 'drafts' ? (
            <IssueDraftsView />
          ) : (
            <DocLogView
              kinds={new Set([DocKind.issue])}
              embedded={true}
              // «تعديل القوة» خاص بأوامر الصرف ولا يغطيه نموذج التعديل العام.
              extraActions={(doc, reload) => [
                <ImdButtonOutline
                  key="strength"
                  label="القوة"
                  icon="users"
                  small={true}
                  onPressed={() => void issueEditEntByRef(s, doc.refNo, reload)}
                />,
              ]}
            />
          )}
        </div>
      </ImdPage>
    );
  }

  if (!s.ready) {
    return (
      <ImdPage>
        <div data-imd-issue-screen="true" className="flex flex-col items-stretch">
          {head}
          <ImdLd text="جارٍ التهيئة…" />
        </div>
      </ImdPage>
    );
  }

  const w = perm.writable('issue');

  return (
    <ImdStickyPage
      sticky={
        <ImdStickyActions
          caption={
            s.autosavedAt === null
              ? 'الحفظ التلقائي محلي على هذا الجهاز'
              : 'حُفظت المسودة تلقائيًا على هذا الجهاز'
          }
        >
          {/* النسخ (المستودع مع الاستلام / المستلم / السائق) والورق الحراري من نافذة الطباعة. */}
          <ImdButtonOutline
            label="طباعة أمر الصرف…"
            icon="printer"
            small={true}
            onPressed={s.busy ? null : () => void issuePrint(s)}
          />
          <ImdMenuButton<number>
            label="خيارات إضافية"
            small={true}
            items={[{ value: 1, label: 'إضافة سطر صنف' }]}
            onSelected={(action) => {
              if (action === 1 && !s.busy) {
                issueAutoConsolidate(s);
                s.rows.push(s.newRow());
                s.notify();
                s.scheduleAutosave();
              }
            }}
          />
          {w ? (
            <>
              <ImdButton
                label="تنفيذ أمر الصرف وخصم الرصيد"
                icon="check"
                busy={s.busy}
                onPressed={() => void issueSubmit(s, 'COMPLETED')}
              />
              <ImdButton
                label="إرسال إشعار للمستودع"
                icon="upload"
                kind={ImdBtnKind.blue}
                busy={s.busy}
                onPressed={() => void issueSubmit(s, 'ORDER')}
              />
              <ImdButton
                label="حفظ كمسودة"
                icon="save"
                kind={ImdBtnKind.warn}
                busy={s.busy}
                onPressed={() => void issueSubmit(s, 'DRAFT')}
              />
            </>
          ) : (
            <div style={{ paddingBlock: 6 }}>
              <ImdLdText text="👁 عرض فقط — الصرف والاعتماد متاح لمدير النظام" />
            </div>
          )}
        </ImdStickyActions>
      }
    >
      <div data-imd-issue-screen="true" className="flex flex-col items-stretch">
        {head}
        <IssueFormBody state={s} />
      </div>
    </ImdStickyPage>
  );
}
