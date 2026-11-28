import { Fragment, useEffect, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { Perm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import {
  ImdChipsRow,
  ImdICard,
  ImdLd,
  ImdLdText,
  ImdTextController,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdIcon } from '../../core/ui/imd_icon';
import { ImdRbar } from '../../core/ui/imd_layout';
import { ImdSizes, imdShadow } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdChip,
  ImdPage,
  ImdPageTitle,
  ImdTone,
  imdConfirm,
  imdFieldDecoration,
  imdPrompt,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Issue } from '../../data/db/app_database';
import { MovementsRepo } from '../../data/repos/movements_repo';

/// أوامر التوريد المعلقة — نقل مطابق لـ `renderPendingOrders()`:
/// أوامر الصرف (status=ORDER) مجمّعة برقم المرجع، مع اعتمادها وخصم الرصيد أو رفضها بسبب.
export function PendingScreen() {
  const db = useAppDatabase();
  const auth = useAuthService();
  const c = useImdColors();

  const qRef = useRef<ImdTextController | null>(null);
  if (qRef.current === null) qRef.current = new ImdTextController();
  const q = qRef.current;

  const mountedRef = useRef(true);
  const [docs, setDocs] = useState<Issue[] | null>(null);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  /// `poLoad()`
  async function load(): Promise<void> {
    if (!db) return;
    const rows = await new MovementsRepo(db).orderIssues();
    if (mountedRef.current) setDocs(rows);
  }

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      q.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  function groupsMap(): Map<string, Issue[]> {
    const needle = query.trim().toLowerCase();
    const groups = new Map<string, Issue[]>();
    for (const d of docs ?? []) {
      if (
        needle.length > 0 &&
        ![d.refNo, d.itemName, d.recipientDisplay, d.warehouse].some((v) =>
          v.toLowerCase().includes(needle),
        )
      ) {
        continue;
      }
      const key = d.refNo.length > 0 ? d.refNo : `_${d.id}`;
      let list = groups.get(key);
      if (!list) {
        list = [];
        groups.set(key, list);
      }
      list.push(d);
    }
    return groups;
  }

  async function approve(k: string, g: Issue[]): Promise<void> {
    if (!db) return;
    const perm = Perm.of(auth);
    if (!perm.guard('pendingOrders', 'approve')) return;
    if (!perm.canWh(g[0].warehouse)) {
      showImdToast(Perm.scopeBlock(g[0].warehouse));
      return;
    }
    if (
      !(await imdConfirm(`اعتماد أمر الصرف «${k}» وخصم الكميات من الرصيد؟`))
    ) {
      return;
    }
    if (!mountedRef.current) return;
    const actor = auth?.currentUser ?? null;
    try {
      // رصيد مستودع الأمر نفسه (لا مجموع كل المستودعات)، مع منع المستودع المجمّد بأمر جرد.
      const res = await new MovementsRepo(db).approveIssues(g, {
        actor,
        action: 'ISSUE_DRAFT_APPROVED',
        summary: 'اعتماد أمر صرف معلّق وخصم الرصيد',
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        showImdToast(res.error);
        return;
      }
      showImdToast('✔ اعتُمد الأمر وتم خصم الرصيد');
      await load();
    } catch (e) {
      if (mountedRef.current) showImdToast(`✖ ${e}`);
    }
  }

  async function reject(g: Issue[]): Promise<void> {
    if (!db) return;
    const perm = Perm.of(auth);
    if (!perm.guard('pendingOrders', 'approve')) return;
    if (!perm.canWh(g[0].warehouse)) {
      showImdToast(Perm.scopeBlock(g[0].warehouse));
      return;
    }
    const reason = await imdPrompt('سبب رفض الأمر:');
    if (reason === null || reason.trim().length === 0 || !mountedRef.current) {
      return;
    }
    const by = Perm.of(auth).email;
    try {
      await new MovementsRepo(db).rejectIssueRows(g, { reason, by });
      if (!mountedRef.current) return;
      showImdToast('✖ رُفض الأمر');
      await load();
    } catch (e) {
      if (mountedRef.current) showImdToast(`✖ ${e}`);
    }
  }

  const w = Perm.of(auth).writable('pendingOrders');
  const groups = groupsMap();
  const entries = Array.from(groups.entries());
  const deco = imdFieldDecoration({
    hint: 'المرجع أو الصنف أو الجهة المستفيدة…',
    colors: c,
  });
  const shadows = imdShadow(c);
  const boxShadowCss =
    shadows.length > 0 ? shadows.map((s) => s.css).join(', ') : undefined;

  return (
    <ImdPage>
      <ImdPageTitle
        title="أوامر التوريد المعلقة"
        icon="bell"
        subtitle="أوامر الصرف الموجّهة من الإدارة بانتظار اعتماد أمين المستودع أو رفضها مع كتابة المبررات"
      />
      <ImdICard>
        <div
          style={{
            ...deco.containerStyle(searchFocused),
            minHeight: ImdSizes.touchMin,
          }}
        >
          <input
            type="text"
            value={query}
            placeholder="المرجع أو الصنف أو الجهة المستفيدة…"
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onChange={(e) => {
              const v = e.target.value;
              q.text = v;
              setQuery(v);
            }}
            className="w-full bg-transparent placeholder:text-[color:var(--imd-faint)]"
            style={{ ...deco.inputStyle, fontSize: 14, color: c.text.css }}
          />
        </div>
      </ImdICard>

      {docs === null ? (
        <ImdLd text="جارٍ التحميل…" />
      ) : entries.length === 0 ? (
        <ImdICard>
          <ImdLdText text="لا توجد أوامر توريد/صرف معلقة حاليًا 👌" />
        </ImdICard>
      ) : (
        <>
          <ImdChipsRow>
            <ImdChip
              label={`أوامر معلقة: ${nf(entries.length)}`}
              tone={ImdTone.pend}
            />
          </ImdChipsRow>
          {entries.map(([k, g]) => {
            const f = g[0];
            return (
              <div
                key={k}
                className="flex flex-col items-stretch"
                style={{
                  marginBottom: 10,
                  padding: 12,
                  backgroundColor: c.surface.css,
                  border: `1px solid ${c.line.css}`,
                  borderRadius: ImdSizes.radius,
                  boxShadow: boxShadowCss,
                }}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-[6px]">
                  <ImdChip label={k} tone={ImdTone.code} />
                  <span
                    style={{
                      fontWeight: 700,
                      color: c.text.css,
                    }}
                  >
                    {f.recipientDisplay.length === 0 ? '—' : f.recipientDisplay}
                  </span>
                  <ImdChip
                    label={f.date.length === 0 ? '—' : f.date}
                    tone={ImdTone.off}
                  />
                  <ImdChip label={`${nf(g.length)} صنف`} tone={ImdTone.ok} />
                  <span className="inline-flex items-center gap-1">
                    <ImdIcon name="warehouse" size={13} color={c.muted} />
                    <span style={{ color: c.muted.css, fontSize: 12 }}>
                      {f.warehouse}
                    </span>
                  </span>
                </div>

                <div
                  style={{
                    paddingTop: 8,
                    fontSize: 13,
                    lineHeight: 1.9,
                    color: c.text.css,
                  }}
                >
                  {g.map((row, i) => (
                    <Fragment key={row.id}>
                      {i > 0 && ' · '}
                      <span>{`${row.itemName} `}</span>
                      <span style={{ fontWeight: 700 }}>{nf(row.qty)}</span>
                      <span>{` ${row.unitName}`}</span>
                    </Fragment>
                  ))}
                </div>

                {w && (
                  <div style={{ paddingTop: 10 }}>
                    <ImdRbar bottom={0}>
                      <ImdButton
                        label="اعتماد الصرف وخصم الرصيد"
                        icon="check"
                        small={true}
                        onPressed={() => {
                          void approve(k, g);
                        }}
                      />
                      <ImdButton
                        label="رفض الأمر"
                        icon="x"
                        small={true}
                        kind={ImdBtnKind.danger}
                        onPressed={() => {
                          void reject(g);
                        }}
                      />
                    </ImdRbar>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </ImdPage>
  );
}
