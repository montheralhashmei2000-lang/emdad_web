import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthService } from '../../core/security/auth_service';
import { usePerm } from '../../core/security/perm';
import { useAppDatabase, useImdColors } from '../../core/theme/imd_theme';
import { ImdICard, ImdLabeled, ImdLd } from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import { ImdIcon } from '../../core/ui/imd_icon';
import { ImdFit, ImdGrid2, ImdKpi, ImdKpis } from '../../core/ui/imd_layout';
import { useImdScreenActions } from '../../core/ui/imd_screen_actions';
import {
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdNote,
  ImdPanel,
  ImdSelect,
  ImdTable,
  ImdTone,
} from '../../core/ui/imd_widgets';
import type { Item } from '../../data/db/app_database';
import { CylindersRepo } from '../../data/repos/cylinders_repo';
import {
  CylHolderKind,
  type CylCustody,
  type CylStock,
  type CylinderPosition,
} from '../../domain/cylinders';

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const CYCLE_STEPS: readonly (readonly [string, string, string])[] = [
  ['التعريف', 'إدارة الأصناف', 'صنف واحد «أسطوانة غاز» مع تفعيل «صنف قابل للتعبئة» — لا يُسجَّل أصلًا ثابتًا.'],
  ['الشراء', 'استلام بضاعة', '«شراء جديد — ممتلئة» أو «شراء جديد — فارغة»: تُضاف إلى عدد المستودع.'],
  ['إلى مستودع آخر', 'تحويل مخزني', 'اختر حالتها (ممتلئة/فارغة): تنتقل إلى المستودع المستلم عند تأكيد الاستلام.'],
  ['عهدة لمطبخ أو وحدة', 'صرف بضاعة', 'وجّه الصرف للمطبخ أو الوحدة واختر «تسليم عهدة — ممتلئة/فارغة»: تخرج من المستودع إلى عهدة الجهة.'],
  ['الاستبدال', 'صرف بضاعة', '«استبدال»: الجهة تعيد فارغة وتأخذ ممتلئة — عهدتها وعدد المستودع ثابتان.'],
  ['إلى المورد للتعبئة', 'صرف بضاعة', 'مستلم «جهة أخرى» باسم المورد و«إرسال الفارغة للمورد للتعبئة»: تبقى ملك المستودع.'],
  ['العودة من التعبئة', 'استلام بضاعة', '«عودة من التعبئة»: تعود ممتلئة إلى المستودع نفسه، دون زيادة عددها.'],
  ['إرجاع العهدة', 'المرتجعات', 'مرتجع من الوحدة مع حالة الأسطوانة: تُسقط من عهدتها وتعود للمستودع (والتالفة لا تعود للرصيد).'],
];

/// دليل مختصر: أيّ سند لأيّ مرحلة من دورة الأسطوانة.
function CycleGuide({ onRefresh }: { readonly onRefresh: () => void }) {
  const c = useImdColors();
  const [open, setOpen] = useState(false);

  return (
    <ImdICard>
      <div className="flex flex-col items-stretch">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="flex min-w-0 flex-1 cursor-pointer items-center bg-transparent text-start"
          >
            <ImdIcon
              name={open ? 'chevron-down' : 'chevron-left'}
              size={14}
              color={c.accent}
            />
            <span className="ms-[6px] font-bold" style={{ color: c.text.css }}>
              دورة الأسطوانة: أيّ سند لكل مرحلة
            </span>
            <span
              className="ms-2 font-semibold"
              style={{ color: c.accent.css }}
            >
              {open ? 'إخفاء' : 'عرض'}
            </span>
          </button>
          <ImdButtonOutline
            label="تحديث"
            icon="refresh"
            small
            onPressed={onRefresh}
          />
        </div>
        {open && (
          <div className="mt-[10px] flex flex-col">
            {CYCLE_STEPS.map((s, i) => (
              <div key={i} className="flex items-start py-[5px]">
                <ImdChip label={nf(i + 1)} tone={ImdTone.code} />
                <div
                  className="ms-[10px] min-w-0 flex-1"
                  style={{ fontSize: 13, lineHeight: 1.6, color: c.text.css }}
                >
                  <span className="font-bold">{s[0]} — </span>
                  <span className="font-semibold" style={{ color: c.accent.css }}>
                    «{s[1]}»: 
                  </span>
                  <span>{s[2]}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ImdICard>
  );
}

/// تبويب «الأسطوانات» في شاشة الأصول الثابتة: موقف كل صنف قابل للتعبئة —
/// ممتلئة وفارغة وعند المورد في كل مستودع، وعُهد المطابخ والوحدات.
///
/// لا إدخال هنا: الموقف يُحسب من السندات نفسها (استلام، صرف، تحويل، مرتجع)،
/// فلا سجل ثانٍ يُحدَّث يدويًا فيختلف عن الأرصدة.
export function CylindersView() {
  const auth = useAuthService();
  const db = useAppDatabase() ?? auth?.db ?? null;
  const repo = useMemo(() => (db ? new CylindersRepo(db) : null), [db]);
  const perm = usePerm();
  const c = useImdColors();
  const screenActions = useImdScreenActions();

  const [items, setItems] = useState<Item[]>([]);
  const [pos, setPos] = useState<CylinderPosition | null>(null);
  const [itemId, setItemId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  const mountedRef = useRef(true);
  const itemIdRef = useRef(itemId);
  itemIdRef.current = itemId;
  const scopeRef = useRef(perm.scope);
  scopeRef.current = perm.scope;

  const load = useCallback(async () => {
    if (!repo) return;
    setLoading(true);
    const loadedItems = await repo.items();
    const loadedPos = await repo.position({ scope: scopeRef.current });
    if (!mountedRef.current) return;
    setItems(loadedItems);
    setPos(loadedPos);
    setItemId((cur) =>
      loadedItems.some((i) => i.id === cur)
        ? cur
        : loadedItems.length === 0
          ? ''
          : loadedItems[0].id,
    );
    setLoading(false);
  }, [repo]);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    mountedRef.current = true;
    screenActions?.register({
      onRefresh: () => {
        if (mountedRef.current) void loadRef.current();
      },
    });
    void loadRef.current();
    return () => {
      mountedRef.current = false;
      screenActions?.clear();
    };
  }, [screenActions]);

  if (loading) {
    return <ImdLd text="⏳ جارٍ حساب موقف الأسطوانات…" />;
  }

  const renderPosition = () => {
    if (!pos) return null;
    const total = pos.totalFor(itemId);
    const stockMap: Record<string, CylStock> = pos.stock[itemId] ?? {};
    const byWh = Object.entries(stockMap)
      .filter(([, v]) => v.total !== 0 || v.inTransit !== 0)
      .sort(([a], [b]) => compareStrings(a, b));
    const custodyMap: Record<string, CylCustody> = pos.custody[itemId] ?? {};
    const holders = Object.values(custodyMap)
      .filter((h) => h.count !== 0)
      .sort((a, b) => b.count - a.count);
    const custody = pos.custodyTotal(itemId);

    const holderKindLabel = (kind: CylHolderKind): string => {
      switch (kind) {
        case CylHolderKind.unit:
          return 'وحدة مستفيدة';
        case CylHolderKind.facility:
          return 'مطبخ / فرن';
        case CylHolderKind.other:
          return 'جهة أخرى';
      }
    };

    return (
      <>
        {items.length > 1 && (
          <ImdICard>
            <div className="flex items-center justify-start">
              <ImdFit width={280}>
                <ImdLabeled label="الصنف" size={11}>
                  <ImdSelect<string>
                    items={items.map(
                      (i) =>
                        [
                          i.id,
                          i.code.length === 0 ? i.name : `${i.code} — ${i.name}`,
                        ] as const,
                    )}
                    value={itemId}
                    onChanged={(v) => setItemId(v ?? itemId)}
                  />
                </ImdLabeled>
              </ImdFit>
            </div>
          </ImdICard>
        )}

        <ImdKpis>
          <ImdKpi label="ممتلئة في المستودعات" value={nf(total.full)} />
          <ImdKpi label="فارغة في المستودعات" value={nf(total.empty)} />
          <ImdKpi label="عند المورد للتعبئة" value={nf(total.atRefill)} />
          <ImdKpi label="عهدة لدى الجهات" value={nf(custody)} />
          <ImdKpi
            label="الإجمالي المملوك"
            value={nf(total.total + total.inTransit + custody)}
            extra={
              total.inTransit > 0 ? (
                <ImdChip
                  label={`منها ${nf(total.inTransit)} في الطريق`}
                  tone={ImdTone.pend}
                />
              ) : undefined
            }
          />
        </ImdKpis>

        {Math.abs(total.unknown) > 1e-9 && (
          <div className="mb-3">
            <ImdNote
              text={`${nf(total.unknown)} أسطوانة حالتها غير مسجلة (رصيد افتتاحي أو تسوية جرد أو سندات قبل تتبع الحالة). تصحّحها أول عملية استلام أو صرف بحالة محددة، أو جرد يُثبت الممتلئ والفارغ.`}
            />
          </div>
        )}

        <ImdGrid2>
          <ImdPanel margin="0" title="في المستودعات" icon="warehouse">
            <ImdTable
              columns={[
                new ImdCol('المستودع'),
                new ImdCol('ممتلئة', { numeric: true }),
                new ImdCol('فارغة', { numeric: true }),
                new ImdCol('عند المورد', { numeric: true }),
                new ImdCol('غير مسجلة', { numeric: true }),
                new ImdCol('الرصيد', { numeric: true }),
              ]}
              empty="لا أسطوانات في مستودعات نطاقك"
              rows={byWh.map(([whName, st]) => [
                <div key="wh" className="flex flex-col items-start">
                  <span className="font-bold">{whName}</span>
                  {st.inTransit > 0 && (
                    <span style={{ fontSize: 11, color: c.muted.css }}>
                      {nf(st.inTransit)} محوّلة بانتظار الاستلام
                    </span>
                  )}
                </div>,
                <span key="full" className="font-black">
                  {nf(st.full)}
                </span>,
                <span key="empty">{nf(st.empty)}</span>,
                <span key="refill">{st.atRefill === 0 ? '—' : nf(st.atRefill)}</span>,
                <span key="unk">{st.unknown === 0 ? '—' : nf(st.unknown)}</span>,
                <span key="tot" className="font-bold">
                  {nf(st.total)}
                </span>,
              ])}
            />
          </ImdPanel>

          <ImdPanel margin="0" title="العهد لدى المطابخ والوحدات" icon="users">
            <ImdTable
              pageSize={50}
              columns={[
                new ImdCol('الجهة'),
                new ImdCol('النوع'),
                new ImdCol('العدد', { numeric: true }),
              ]}
              empty="لا عهد قائمة — تُسجَّل من «صرف بضاعة» بعملية «تسليم عهدة»"
              rows={holders.map((h) => [
                <span key="name" className="font-bold">
                  {h.name.length === 0 ? '—' : h.name}
                </span>,
                <span key="kind">{holderKindLabel(h.kind)}</span>,
                h.count < 0 ? (
                  // إرجاع أكثر مما سُلِّم: عهدة سُلِّمت قبل النظام أو إرجاعٌ لغير صاحبه.
                  <ImdChip
                    key="cnt"
                    label={`${nf(h.count)} — راجِع`}
                    tone={ImdTone.err}
                  />
                ) : (
                  <span key="cnt" className="font-black">
                    {nf(h.count)}
                  </span>
                ),
              ])}
            />
          </ImdPanel>
        </ImdGrid2>
      </>
    );
  };

  return (
    <div className="flex flex-col items-stretch">
      <CycleGuide
        onRefresh={() => {
          void load();
        }}
      />
      {items.length === 0 ? (
        <ImdEmptyBox text="لا أصناف قابلة للتعبئة بعد — عرّف «أسطوانة غاز» في «إدارة الأصناف» وفعّل خيار «صنف قابل للتعبئة»، ثم سجّل شراءها من «استلام بضاعة»." />
      ) : (
        renderPosition()
      )}
    </div>
  );
}
