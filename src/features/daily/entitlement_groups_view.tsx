import { useEffect, useRef, useState } from 'react';
import { Ids } from '../../core/ids';
import { useImdColors } from '../../core/theme/imd_theme';
import {
  ImdCheckbox,
  ImdF2,
  ImdFld,
  ImdICard,
  ImdLabeled,
  ImdTextController,
  imdSetText,
} from '../../core/ui/imd_form';
import { nf } from '../../core/ui/imd_format';
import type { ImdColors } from '../../core/ui/imd_tokens';
import {
  ImdBtnKind,
  ImdButton,
  ImdButtonOutline,
  ImdChip,
  ImdCol,
  ImdEmptyBox,
  ImdNote,
  ImdSelect,
  ImdTable,
  ImdTone,
  imdConfirm,
  showImdModal,
  showImdToast,
} from '../../core/ui/imd_widgets';
import type { Item } from '../../data/db/tables/core_tables';
import {
  EntitlementGroup,
  EntitlementGroups,
  GroupMember,
  GroupSplit,
  GroupUnitGuess,
  groupSplitLabel,
} from '../../domain/entitlement_groups';
import { ClassifierItem, GroupClassifier } from '../../domain/group_classifier';
import {
  OfficialMerge,
  RationPlanConfig,
  RationStandard,
} from '../../domain/official_rations';
import type { StandardMap } from '../../domain/standard_rations';

function _r3(v: number): number {
  const r = v < 0 ? -Math.round(-v * 1000) : Math.round(v * 1000);
  return r === 0 ? 0 : r / 1000;
}

function tryParseDouble(v: string): number | null {
  const s = v.trim();
  if (s.length === 0) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface EntitlementGroupsViewProps {
  readonly groups: EntitlementGroups;
  readonly items: readonly Item[];
  readonly writable: boolean;
  readonly config: RationPlanConfig;
  readonly map: StandardMap;
  /// يحفظ المجموعات كلها — `true` إن حُفظت.
  readonly onSave: (next: EntitlementGroups) => Promise<boolean>;
}

/// تبويب «مجموعات الاستحقاق» في نسب الاستحقاق: صنف التفريدة الواحد (بقوليات،
/// بهارات…) وأصنافه في المخزن، بمعامل كلٍّ منها وطريقة التوزيع.
///
/// القائمة تعرض ولا تكتب: الحفظ عبر [onSave] (`DailyRepo.saveEntitlementGroups`).
export function EntitlementGroupsView({
  groups,
  items,
  writable,
  config,
  map,
  onSave,
}: EntitlementGroupsViewProps) {
  const c = useImdColors();
  const standard = config.standard ?? RationStandard.detailed32;
  const byId = new Map<string, Item>(items.map((i) => [i.id, i]));

  const edit = async (g: EntitlementGroup | null): Promise<void> => {
    const next = await showEntitlementGroupDialog({
      items,
      group: g,
      config,
      others: groups,
    });
    if (next === null) return;
    await onSave(groups.upsert(next));
  };

  const remove = async (g: EntitlementGroup): Promise<void> => {
    const confirmed = await imdConfirm(
      `حذف مجموعة «${g.name}»؟ تعود أصنافها إلى مقرراتها الفردية.`,
      { danger: true },
    );
    if (!confirmed) return;
    await onSave(groups.remove(g.id));
  };

  /// يقترح مجموعةً لكل سطرٍ من المعيار رُبطت مكوّناته بصنفين فأكثر.
  const propose = async (): Promise<void> => {
    const taken = groups.memberIds;
    const proposals: EntitlementGroup[] = [];
    for (const spec of standard.specs) {
      if (
        !spec.hasQuantity ||
        groups.groups.some((g) => g.stdCode === spec.itemCode)
      ) {
        continue;
      }
      const ids = new Set<string>();
      for (const k of spec.keys) {
        const link = map.get(k);
        if (
          link !== undefined &&
          byId.has(link.itemId) &&
          !taken.has(link.itemId)
        ) {
          ids.add(link.itemId);
        }
      }
      if (ids.size < 2) continue;
      proposals.push(
        new EntitlementGroup({
          id: Ids.next('egr'),
          name: spec.itemName,
          unitName: spec.unitName,
          monthlyPerPerson: _r3(
            OfficialMerge.per30(spec, config.cycle, {
              variant: config.variantFor(standard),
            }),
          ),
          isCritical: spec.isCritical,
          stdCode: spec.itemCode,
          members: Array.from(ids, (id) => {
            const it = byId.get(id)!;
            return new GroupMember({
              itemId: id,
              itemName: it.name,
              perBase:
                GroupUnitGuess.perBase(spec.unitName, it.baseUnit, it.name) ??
                1,
            });
          }),
        }),
      );
    }
    if (proposals.length === 0) {
      showImdToast(
        `ℹ لا سطر في ${standard.label} رُبطت مكوّناته بأكثر من صنف — أنشئ المجموعة يدويًّا`,
      );
      return;
    }
    const confirmed = await imdConfirm(
      `إنشاء ${nf(proposals.length)} مجموعة من ${standard.label}: ${proposals.map((p) => p.name).join('، ')}؟\n` +
        'راجِع معامل كل صنف بعد الإنشاء (يُخمَّن من الوحدة واسم الصنف، وإلا ١).',
    );
    if (!confirmed) return;
    let next = groups;
    for (const p of proposals) {
      next = next.upsert(p);
    }
    await onSave(next);
  };

  /// يصنّف أصناف المخزن إلى مجموعاتٍ من أسمائها ([GroupClassifier]) — اقتراحٌ
  /// يُعرض بأسماء أصنافه ثم يُحفظ بعد التأكيد، ولا يمسّ صنفًا في مجموعةٍ قائمة.
  const classify = async (): Promise<void> => {
    const proposals = GroupClassifier.propose(
      items.map(
        (i) =>
          new ClassifierItem({
            id: i.id,
            name: i.name,
            baseUnit: i.baseUnit,
            isAsset: i.isAsset,
          }),
      ),
      {
        standard,
        cycle: config.cycle,
        variant: config.variantFor(standard),
        taken: groups.memberIds,
        existingCodes: new Set(groups.groups.map((g) => g.stdCode)),
        newId: () => Ids.next('egr'),
      },
    );
    if (proposals.length === 0) {
      showImdToast(
        `ℹ لم يُعثر على سطرٍ من ${standard.label} له صنفان أو أكثر في المخزن (أو صُنِّفت كلها)`,
      );
      return;
    }
    const names = new Map<string, string>(items.map((i) => [i.id, i.name]));
    const listing = proposals
      .map(
        (p) =>
          `• ${p.name} (${nf(p.members.length)}): ${p.members
            .slice(0, 4)
            .map((m) => names.get(m.itemId) ?? m.itemName)
            .join('، ')}${p.members.length > 4 ? '…' : ''}`,
      )
      .join('\n');
    const confirmed = await imdConfirm(
      `تصنيف أصناف المخزن إلى ${nf(proposals.length)} مجموعة:\n${listing}\n` +
        'المعامل يُخمَّن من الوحدة واسم الصنف — راجِعه بعد الإنشاء.',
    );
    if (!confirmed) return;
    let next = groups;
    for (const p of proposals) {
      next = next.upsert(p);
    }
    await onSave(next);
  };

  /// يحدّث مقرر كل مجموعةٍ أُخذت من المعيار بدورة الصرف المختارة.
  const refreshFromStandard = async (): Promise<void> => {
    let n = 0;
    let next = groups;
    for (const g of groups.groups) {
      const spec =
        g.stdCode.length === 0 ? null : standard.specOf(g.stdCode);
      if (spec === null) continue;
      next = next.upsert(
        g.copyWith({
          unitName: spec.unitName,
          monthlyPerPerson: _r3(
            OfficialMerge.per30(spec, config.cycle, {
              variant: config.variantFor(standard),
            }),
          ),
        }),
      );
      n++;
    }
    if (n === 0) {
      showImdToast(`ℹ لا مجموعة مأخوذة من ${standard.label}`);
      return;
    }
    const confirmed = await imdConfirm(
      `تحديث مقرر ${nf(n)} مجموعة من ${standard.label} — دورة ${config.cycle.label}؟`,
    );
    if (!confirmed) return;
    await onSave(next);
  };

  return (
    <div className="flex flex-col items-stretch">
      <ImdICard>
        <div className="flex flex-col items-stretch">
          <ImdNote
            text={
              'صنفٌ واحد في التفريدة (بقوليات، بهارات…) تقابله عدة أصناف في المخزن: مقرره للمجموعة **بوحدتها**، ' +
              'ولكل صنفٍ معامل (علبة فول ٤٠٠ جم في مجموعةٍ بالكجم ⇒ ٠٫٤). في الصرف والتحويل بالاستحقاق يُوزَّع ' +
              'مستحق المجموعة على أصنافها — حسب الرصيد، أو بنسبٍ ثابتة، أو بالأولوية — فيساوي مجموع المصروف ' +
              'منها مستحقَّها، وفي سجل المعسكر والاستحقاق الفعلي تُحسب المجموعة سطرًا واحدًا. **المجموعة تغلب ' +
              'مقرر الصنف العضو.**'
            }
          />
          <div className="h-2" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {writable && (
              <>
                <ImdButton
                  label="مجموعة جديدة"
                  icon="plus-square"
                  small
                  onPressed={() => {
                    void edit(null);
                  }}
                />
                <ImdButtonOutline
                  label="تصنيف تلقائي من أصناف النظام"
                  icon="search"
                  small
                  onPressed={() => {
                    void classify();
                  }}
                />
                <ImdButtonOutline
                  label={`اقتراح من ${standard.label}`}
                  icon="zap"
                  small
                  onPressed={() => {
                    void propose();
                  }}
                />
                <ImdButtonOutline
                  label="تحديث المقررات من المعيار"
                  icon="refresh"
                  small
                  onPressed={
                    groups.isEmpty
                      ? null
                      : () => {
                          void refreshFromStandard();
                        }
                  }
                />
              </>
            )}
          </div>
        </div>
      </ImdICard>

      {groups.isEmpty ? (
        <ImdEmptyBox text="لا مجموعات بعد — كل صنفٍ بمقرره الفردي" />
      ) : (
        groups.groups.map((g) => (
          <ImdICard key={g.id}>
            <div className="flex flex-col items-stretch">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span
                  className="font-extrabold"
                  style={{ fontSize: 15, color: c.text.css }}
                >
                  {g.name}
                </span>
                <ImdChip
                  label={`${nf(g.monthlyPerPerson)} ${g.unitName} للفرد/٣٠ يومًا`}
                  tone={ImdTone.code}
                />
                <ImdChip
                  label={groupSplitLabel(g.split)}
                  tone={ImdTone.info}
                />
                {g.wholeUnits && (
                  <ImdChip label="وحداتٌ صحيحة" tone={ImdTone.ok} />
                )}
                <ImdChip
                  label={g.isCritical ? 'أساسي حرج' : 'تكميلي'}
                  tone={g.isCritical ? ImdTone.err : ImdTone.pend}
                />
                {g.stdCode.length > 0 && (
                  <ImdChip label="من المعيار" tone={ImdTone.ok} />
                )}
                {writable && (
                  <>
                    <ImdButtonOutline
                      label="تعديل"
                      icon="edit"
                      small
                      onPressed={() => {
                        void edit(g);
                      }}
                    />
                    <ImdButton
                      label="حذف"
                      icon="trash"
                      small
                      kind={ImdBtnKind.danger}
                      onPressed={() => {
                        void remove(g);
                      }}
                    />
                  </>
                )}
              </div>
              <div className="h-2" />
              <ImdTable
                columns={[
                  new ImdCol('الصنف في المخزن'),
                  new ImdCol('وحدة الأساس'),
                  new ImdCol(`من «${g.unitName}» في وحدته`, { numeric: true }),
                  ...(g.split === GroupSplit.shares
                    ? [new ImdCol('النسبة', { numeric: true })]
                    : []),
                ]}
                rows={g.members.map((m) => [
                  <span key="name">
                    {byId.get(m.itemId)?.name ?? `${m.itemName} (محذوف)`}
                  </span>,
                  <span key="unit">{byId.get(m.itemId)?.baseUnit ?? '—'}</span>,
                  <span key="per">{nf(m.perBase)}</span>,
                  ...(g.split === GroupSplit.shares
                    ? [<span key="share">{nf(m.share)}٪</span>]
                    : []),
                ])}
              />
            </div>
          </ImdICard>
        ))
      )}
    </div>
  );
}

let _memberKeySeq = 0;

class MemberDraft {
  itemId: string;
  itemName: string;
  perBase: number;
  share: number;
  readonly key: string;

  constructor(
    itemId: string,
    itemName: string,
    perBase: number,
    share: number,
  ) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.perBase = perBase;
    this.share = share;
    this.key = `mbr-${++_memberKeySeq}`;
  }
}

/// مسودة المحرّر — تُبنى منها المجموعة عند الحفظ.
class GroupDraft {
  readonly id: string;
  name: string;
  unitName: string;
  monthly: number;
  isCritical: boolean;
  split: GroupSplit;
  wholeUnits: boolean;
  stdCode: string;
  notes: string;
  readonly members: MemberDraft[];

  constructor(g: EntitlementGroup) {
    this.id = g.id;
    this.name = g.name;
    this.unitName = g.unitName;
    this.monthly = g.monthlyPerPerson;
    this.isCritical = g.isCritical;
    this.split = g.split;
    this.wholeUnits = g.wholeUnits;
    this.stdCode = g.stdCode;
    this.notes = g.notes;
    this.members = g.members.map(
      (m) => new MemberDraft(m.itemId, m.itemName, m.perBase, m.share),
    );
  }

  build(): EntitlementGroup {
    return new EntitlementGroup({
      id: this.id,
      name: this.name.trim(),
      unitName: this.unitName.trim(),
      monthlyPerPerson: this.monthly,
      isCritical: this.isCritical,
      split: this.split,
      wholeUnits: this.wholeUnits,
      stdCode: this.stdCode,
      notes: this.notes,
      members: this.members
        .filter((m) => m.itemId.length > 0)
        .map(
          (m) =>
            new GroupMember({
              itemId: m.itemId,
              itemName: m.itemName,
              perBase: m.perBase,
              share: m.share,
            }),
        ),
    });
  }
}

function fmtDraftNum(v: number): string {
  const r = Math.round(v * 1000000) / 1000000;
  const rounded = r < 0 ? -Math.round(-r) : Math.round(r);
  return r === rounded ? Math.trunc(r).toString() : r.toString();
}

interface GroupEditorProps {
  readonly draft: GroupDraft;
  readonly items: readonly Item[];
  readonly config: RationPlanConfig;
  readonly colors: ImdColors;
}

/// جسم المحرّر — يملك متحكّماته فتُتلف بزواله لا بعد إغلاق النافذة.
function GroupEditor({ draft: d, items, config, colors: c }: GroupEditorProps) {
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  const nameRef = useRef<ImdTextController | null>(null);
  const unitRef = useRef<ImdTextController | null>(null);
  const monthlyRef = useRef<ImdTextController | null>(null);
  const perMapRef = useRef<Map<string, ImdTextController>>(new Map());
  const shareMapRef = useRef<Map<string, ImdTextController>>(new Map());

  if (nameRef.current === null) {
    nameRef.current = new ImdTextController(d.name);
  }
  if (unitRef.current === null) {
    unitRef.current = new ImdTextController(d.unitName);
  }
  if (monthlyRef.current === null) {
    monthlyRef.current = new ImdTextController(
      d.monthly > 0 ? fmtDraftNum(d.monthly) : '',
    );
  }

  const perOf = (m: MemberDraft): ImdTextController => {
    let ctrl = perMapRef.current.get(m.key);
    if (ctrl === undefined) {
      ctrl = new ImdTextController(m.perBase > 0 ? fmtDraftNum(m.perBase) : '');
      perMapRef.current.set(m.key, ctrl);
    }
    return ctrl;
  };

  const shareOf = (m: MemberDraft): ImdTextController => {
    let ctrl = shareMapRef.current.get(m.key);
    if (ctrl === undefined) {
      ctrl = new ImdTextController(m.share > 0 ? fmtDraftNum(m.share) : '');
      shareMapRef.current.set(m.key, ctrl);
    }
    return ctrl;
  };

  useEffect(() => {
    return () => {
      nameRef.current?.dispose();
      nameRef.current = null;
      unitRef.current?.dispose();
      unitRef.current = null;
      monthlyRef.current?.dispose();
      monthlyRef.current = null;
      for (const ctrl of perMapRef.current.values()) ctrl.dispose();
      perMapRef.current.clear();
      for (const ctrl of shareMapRef.current.values()) ctrl.dispose();
      shareMapRef.current.clear();
    };
  }, []);

  const standard = config.standard ?? RationStandard.detailed32;

  const fromSpec = (code: string): void => {
    const spec = standard.specOf(code);
    if (spec === null) return;
    d.stdCode = code;
    if (d.name.trim().length === 0) {
      d.name = spec.itemName;
      if (nameRef.current !== null) imdSetText(nameRef.current, spec.itemName);
    }
    d.unitName = spec.unitName;
    if (unitRef.current !== null) imdSetText(unitRef.current, spec.unitName);
    d.monthly = _r3(
      OfficialMerge.per30(spec, config.cycle, {
        variant: config.variantFor(standard),
      }),
    );
    if (monthlyRef.current !== null) {
      imdSetText(monthlyRef.current, fmtDraftNum(d.monthly));
    }
    d.isCritical = spec.isCritical;
    bump();
  };

  const onItem = (m: MemberDraft, id: string): void => {
    const it = items.find((i) => i.id === id) ?? null;
    m.itemId = id;
    m.itemName = it?.name ?? '';
    const g =
      it === null
        ? null
        : GroupUnitGuess.perBase(d.unitName, it.baseUnit, it.name);
    if (g !== null) {
      m.perBase = g;
      imdSetText(perOf(m), fmtDraftNum(g));
    }
    bump();
  };

  const removeMember = (m: MemberDraft): void => {
    const idx = d.members.indexOf(m);
    if (idx >= 0) d.members.splice(idx, 1);
    perMapRef.current.get(m.key)?.dispose();
    perMapRef.current.delete(m.key);
    shareMapRef.current.get(m.key)?.dispose();
    shareMapRef.current.delete(m.key);
    bump();
  };

  const specItems: (readonly [string, string])[] = [
    ['', '— يدوي —'],
    ...standard.specs
      .filter((s) => s.hasQuantity)
      .map((s) => [s.itemCode, `${s.itemName} (${s.unitName})`] as const),
  ];

  const catalogItems: (readonly [string, string])[] = [
    ['', '— اختر الصنف —'],
    ...items.map((i) => [i.id, `${i.code} · ${i.name} (${i.baseUnit})`] as const),
  ];

  return (
    <div className="flex flex-col items-stretch">
      <ImdF2 cols={3}>
        <ImdLabeled label="اسم المجموعة (صنف التفريدة) *" colors={c}>
          <ImdFld
            controller={nameRef.current}
            hint="بقوليات، بهارات…"
            onChanged={(v) => {
              d.name = v;
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="وحدة المجموعة *" colors={c}>
          <ImdFld
            controller={unitRef.current}
            hint="كجم، لتر، حبة"
            onChanged={(v) => {
              d.unitName = v;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="المقرر للفرد/٣٠ يومًا بوحدتها" colors={c}>
          <ImdFld
            controller={monthlyRef.current}
            number
            onChanged={(v) => {
              d.monthly = tryParseDouble(v) ?? 0;
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label={`من سطر في ${standard.label}`} colors={c}>
          <ImdSelect<string>
            items={specItems}
            value={standard.specOf(d.stdCode) === null ? '' : d.stdCode}
            onChanged={(v) => {
              if ((v ?? '').length === 0) {
                d.stdCode = '';
                bump();
              } else {
                fromSpec(v!);
              }
            }}
            colors={c}
          />
        </ImdLabeled>
        <ImdLabeled label="طريقة التوزيع" colors={c}>
          <ImdSelect<GroupSplit>
            items={Object.values(GroupSplit).map(
              (s) => [s, groupSplitLabel(s)] as const,
            )}
            value={d.split}
            onChanged={(v) => {
              d.split = v ?? d.split;
              bump();
            }}
            colors={c}
          />
        </ImdLabeled>
      </ImdF2>
      <div className="h-1.5" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <ImdCheckbox
          value={d.wholeUnits}
          label="وحداتٌ صحيحة (علبة، كيس) بأقل فرق"
          onChanged={(v) => {
            d.wholeUnits = v;
            bump();
          }}
          colors={c}
        />
        <ImdCheckbox
          value={d.isCritical}
          label="أساسيٌّ حرج"
          onChanged={(v) => {
            d.isCritical = v;
            bump();
          }}
          colors={c}
        />
      </div>
      <div className="h-2.5" />
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 font-bold" style={{ color: c.text.css }}>
          أصناف المجموعة في المخزن
        </div>
        <ImdButtonOutline
          label="إضافة صنف"
          icon="plus-square"
          small
          onPressed={() => {
            d.members.push(new MemberDraft('', '', 1, 0));
            bump();
          }}
          colors={c}
        />
      </div>
      <div className="h-1.5" />
      {d.members.length === 0 && (
        <ImdEmptyBox
          text="أضف أصناف المخزن التي تُصرف من هذه المجموعة"
          colors={c}
        />
      )}
      {d.members.map((m) => (
        <div key={m.key} className="mb-1.5">
          <ImdF2 cols={d.split === GroupSplit.shares ? 4 : 3}>
            <ImdSelect<string>
              items={catalogItems}
              value={m.itemId}
              onChanged={(v) => onItem(m, v ?? '')}
              colors={c}
            />
            <ImdFld
              controller={perOf(m)}
              number
              hint={`كم ${d.unitName.length === 0 ? 'وحدة' : d.unitName} في وحدة أساسه`}
              onChanged={(v) => {
                m.perBase = tryParseDouble(v) ?? 0;
              }}
              colors={c}
            />
            {d.split === GroupSplit.shares && (
              <ImdFld
                controller={shareOf(m)}
                number
                hint="النسبة ٪"
                onChanged={(v) => {
                  m.share = tryParseDouble(v) ?? 0;
                }}
                colors={c}
              />
            )}
            <div className="flex items-center justify-start">
              <ImdButtonOutline
                label="إزالة"
                icon="x"
                small
                onPressed={() => removeMember(m)}
                colors={c}
              />
            </div>
          </ImdF2>
        </div>
      ))}
      <div className="h-1.5" />
      <ImdNote
        text={
          `المعامل: كم «${d.unitName.length === 0 ? 'وحدة المجموعة' : d.unitName}» في وحدة أساس الصنف — ` +
          'صنفٌ بالكجم في مجموعةٍ بالكجم ⇒ ١، وعلبة ٤٠٠ جم ⇒ ٠٫٤، وكرتون ٢٤ علبة × ٤٠٠ جم ⇒ ٩٫٦. ' +
          'يُخمَّن من الوحدة واسم الصنف عند اختياره.'
        }
        colors={c}
      />
    </div>
  );
}

/// محرّر مجموعة — `null` ⇒ أُلغي. [others] للتحقق من صنفٍ في مجموعةٍ أخرى.
export async function showEntitlementGroupDialog({
  items,
  group = null,
  config,
  others,
}: {
  readonly items: readonly Item[];
  readonly group?: EntitlementGroup | null;
  readonly config: RationPlanConfig;
  readonly others: EntitlementGroups;
}): Promise<EntitlementGroup | null> {
  const holder = new GroupDraft(
    group ??
      new EntitlementGroup({
        id: Ids.next('egr'),
        name: '',
        unitName: 'كجم',
        monthlyPerPerson: 0,
      }),
  );
  let result: EntitlementGroup | null = null;
  await showImdModal<void>({
    title: group === null ? 'مجموعة استحقاق جديدة' : `تعديل «${group.name}»`,
    icon: 'package',
    maxWidth: 820,
    builder: (ctx) => (
      <GroupEditor
        draft={holder}
        items={items}
        config={config}
        colors={ctx.colors}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline label="إلغاء" onPressed={() => ctx.close()} />
        <ImdButton
          label="حفظ المجموعة"
          icon="check"
          onPressed={() => {
            const g = holder.build();
            const err = g.validate() ?? others.upsert(g).validate();
            if (err !== null) {
              showImdToast(`✖ ${err}`, { error: true });
              return;
            }
            result = g;
            ctx.close();
          }}
        />
      </>
    ),
  });
  return result;
}
