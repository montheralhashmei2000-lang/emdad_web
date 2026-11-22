import { useState } from 'react';
import {
  ImdButton,
  ImdButtonOutline,
  ImdField,
  showImdModal,
  showImdToast,
} from '../../../core/ui/imd_widgets';
import type { Issue } from '../../../data/db/app_database';
import {
  issueNum,
  issueTryParseDouble,
  issueTryParseInt,
  type IssueBaseState,
} from './issue_base_part';

/// سجل الصادرات: تعديل القوة.
///
/// نقلٌ حرفيّ من `_IssueLog`.

function EditStrengthBody({
  initialSoldiers,
  initialOfficers,
  initialDays,
  valuesRef,
}: {
  readonly initialSoldiers: string;
  readonly initialOfficers: string;
  readonly initialDays: string;
  readonly valuesRef: { soldiers: string; officers: string; days: string };
}) {
  const [soldiers, setSoldiers] = useState(initialSoldiers);
  const [officers, setOfficers] = useState(initialOfficers);
  const [days, setDays] = useState(initialDays);

  return (
    <div className="flex flex-col items-stretch gap-3">
      <ImdField
        label="عدد القوة (أفراد)"
        value={soldiers}
        keyboardType="number"
        onChanged={(v) => {
          valuesRef.soldiers = v;
          setSoldiers(v);
        }}
      />
      <ImdField
        label="عدد الضباط"
        value={officers}
        keyboardType="number"
        onChanged={(v) => {
          valuesRef.officers = v;
          setOfficers(v);
        }}
      />
      <ImdField
        label="مدة الإعاشة (أيام)"
        value={days}
        keyboardType="number"
        onChanged={(v) => {
          valuesRef.days = v;
          setDays(v);
        }}
      />
    </div>
  );
}

/// زر «تعديل القوة» داخل سجل الصادرات — قدرة لا يغطيها نموذج التعديل العام
/// (يحافظ على القوة والأيام ولا يسمح بتغييرهما).
export async function issueEditEntByRef(
  s: IssueBaseState,
  refNo: string,
  reload: () => Promise<void>,
): Promise<void> {
  const group = await s.moves.issueRowsByRef(refNo);
  if (group.length === 0) return;
  await issueEditEnt(s, group);
  await reload();
}

/// نافذة «تعديل بيانات السند والقوة» (`editEntOvl`).
export async function issueEditEnt(
  s: IssueBaseState,
  group: readonly Issue[],
): Promise<void> {
  const f = group[0];
  const valuesRef = {
    soldiers: issueNum(f.soldierCount),
    officers: issueNum(f.officerCount),
    days: `${f.durationDays}`,
  };
  const ok = await showImdModal<boolean>({
    title: 'تعديل بيانات السند والقوة',
    icon: 'edit',
    maxWidth: 420,
    builder: () => (
      <EditStrengthBody
        initialSoldiers={valuesRef.soldiers}
        initialOfficers={valuesRef.officers}
        initialDays={valuesRef.days}
        valuesRef={valuesRef}
      />
    ),
    actions: (ctx) => (
      <>
        <ImdButtonOutline
          label="إلغاء"
          onPressed={() => ctx.close(false)}
          colors={ctx.colors}
        />
        <ImdButton
          label="حفظ التعديل"
          icon="save"
          onPressed={() => ctx.close(true)}
          colors={ctx.colors}
        />
      </>
    ),
  });
  const soldiers = issueTryParseDouble(valuesRef.soldiers) ?? 0;
  const officers = issueTryParseDouble(valuesRef.officers) ?? 0;
  const days = issueTryParseInt(valuesRef.days) ?? 1;
  if (ok !== true) return;
  try {
    await s.moves.updateIssueStrength(group, { soldiers, officers, days });
    if (!s.isMounted()) return;
    showImdToast('✔ تم تحديث بيانات السند والقوة بنجاح');
  } catch (e) {
    if (s.isMounted()) showImdToast(`✖ ${e}`);
  }
}
