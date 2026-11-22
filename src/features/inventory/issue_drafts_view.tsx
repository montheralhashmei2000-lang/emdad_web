import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase } from '../../core/theme/imd_theme';
import { ImdChipsRow, ImdICard, ImdLd, ImdLdText } from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import {
  ImdBtnKind,
  ImdButton,
  ImdChip,
  ImdTone,
  imdConfirm,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Issue } from '../../data/db/app_database';
import { AuditRepo } from '../../data/repos/audit_repo';
import { MovementsRepo } from '../../data/repos/movements_repo';
import { ImdDocCard, ImdDocWarehouse } from './doc_kit';

/// تبويب «المسودات والأوامر» في شاشة الصرف: مسودات الصرف وأوامر التوجيه
/// المعلقة في نطاق المستخدم، مع اعتمادها أو حذفها.
export function IssueDraftsView() {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const mountedRef = useRef(true);
  const authRef = useRef(auth);
  authRef.current = auth;

  const [drafts, setDrafts] = useState<Issue[] | null>(null);

  const loadDrafts = useCallback(async () => {
    if (!db) return;
    setDrafts(null);
    const scope = Perm.of(authRef.current).scope;
    const rows = await new MovementsRepo(db).approvableIssues();
    if (!mountedRef.current) return;
    // مسودات المستودعات خارج نطاق المستخدم لا تُعرض له أصلًا، لا أن تُعرض ثم تُرفض.
    setDrafts(rows.filter((r) => scope === null || scope.includes(r.warehouse)));
  }, [db]);

  useEffect(() => {
    mountedRef.current = true;
    void loadDrafts();
    return () => {
      mountedRef.current = false;
    };
  }, [loadDrafts]);

  const groupDrafts = (docs: readonly Issue[]): Map<string, Issue[]> => {
    const g = new Map<string, Issue[]>();
    for (const d of docs) {
      const k = d.refNo.length > 0 ? d.refNo : `_${d.id}`;
      let list = g.get(k);
      if (!list) {
        list = [];
        g.set(k, list);
      }
      list.push(d);
    }
    return g;
  };

  const approveDraft = async (_k: string, g: readonly Issue[]): Promise<void> => {
    if (!db) return;
    const perm = Perm.of(authRef.current);
    if (!perm.guard('issue', 'approve')) return;
    if (!perm.canWh(g[0].warehouse)) {
      showImdToast(Perm.scopeBlock(g[0].warehouse));
      return;
    }
    if (
      !(await imdConfirm(
        'اعتماد أمر الصرف وخصم الرصيد المخزني لجميع الأصناف؟',
      ))
    ) {
      return;
    }
    if (!mountedRef.current) return;
    const actor = authRef.current?.currentUser ?? null;
    try {
      // فحص الرصيد والتجميد والاعتماد في مكان واحد: رصيد مستودع السند لا الإجمالي.
      const res = await new MovementsRepo(db).approveIssues(g, { actor });
      if (!mountedRef.current) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      showImdToast('✔ اعتُمد السند وتم خصم الرصيد');
      await loadDrafts();
    } catch (e) {
      if (mountedRef.current) showImdToast(`✖ ${e}`);
    }
  };

  const deleteDraft = async (k: string, g: readonly Issue[]): Promise<void> => {
    if (!db) return;
    const perm = Perm.of(authRef.current);
    if (!perm.guard('issue', 'create')) return;
    if (!perm.canWh(g[0].warehouse)) {
      showImdToast(Perm.scopeBlock(g[0].warehouse));
      return;
    }
    if (
      !(await imdConfirm('حذف هذه المسودة نهائياً؟', {
        ok: 'حذف',
        danger: true,
      }))
    ) {
      return;
    }
    if (!mountedRef.current) return;
    const actor = authRef.current?.currentUser ?? null;
    try {
      await new MovementsRepo(db).deleteIssueRows(g.map((d) => d.id));
      await new AuditRepo(db).write('ISSUE_DRAFT_DELETED', 'issue', 'حذف مسودة صرف', {
        details: {
          refNo: k,
          warehouse: g[0].warehouse,
          target: g[0].recipientDisplay,
          status: 'DELETED',
          itemCount: g.length,
          risk: 'sensitive',
        },
        actor,
      });
      if (mountedRef.current) showImdToast('✔ حُذفت المسودة');
      await loadDrafts();
    } catch (e) {
      if (mountedRef.current) showImdToast(`✖ ${e}`);
    }
  };

  if (drafts === null) return <ImdLd text="جارٍ تحميل المسودات…" />;
  const groups = groupDrafts(drafts);
  if (groups.size === 0) {
    return (
      <ImdICard>
        <ImdLdText text="لا توجد مسودات أو أوامر معلقة 👌" />
      </ImdICard>
    );
  }

  return (
    <div className="flex flex-col items-stretch">
      <ImdChipsRow>
        <ImdChip
          label={`أوامر ومسودات: ${nf(groups.size)}`}
          tone={ImdTone.code}
        />
      </ImdChipsRow>
      {Array.from(groups.entries()).map(([k, list]) => {
        const f = list[0];
        const isOrder = f.status === 'ORDER';
        return (
          <ImdDocCard
            key={k}
            head={[
              <ImdChip
                key="status"
                label={isOrder ? '📤 أمر توجيه' : '💾 مسودة'}
                tone={isOrder ? ImdTone.ok : ImdTone.pend}
              />,
              <ImdChip key="ref" label={k} tone={ImdTone.code} />,
              <span key="recipient" className="font-bold">
                {f.recipientDisplay.length === 0 ? '—' : f.recipientDisplay}
              </span>,
              <ImdChip
                key="date"
                label={f.date.length === 0 ? '—' : f.date}
                tone={ImdTone.off}
              />,
              <ImdChip
                key="cnt"
                label={`${nf(list.length)} صنف`}
                tone={ImdTone.ok}
              />,
              <ImdDocWarehouse key="wh" name={f.warehouse} />,
            ]}
            actions={[
              <ImdButton
                key="approve"
                label="اعتماد وصرف الرصيد"
                icon="check"
                small={true}
                onPressed={() => void approveDraft(k, list)}
              />,
              <ImdButton
                key="delete"
                label="حذف"
                icon="trash"
                small={true}
                kind={ImdBtnKind.danger}
                onPressed={() => void deleteDraft(k, list)}
              />,
            ]}
          />
        );
      })}
    </div>
  );
}
