import type { AppDatabase, Issue } from '../db/app_database';

/// صرفٌ سابق مطابق لما يُراد حفظه الآن: الجهة والمستودع والتاريخ والأصناف والكميات.
export class IssueDuplicate {
  readonly refNo: string;
  readonly createdBy: string;
  readonly status: string;

  constructor({
    refNo,
    createdBy,
    status,
  }: {
    readonly refNo: string;
    readonly createdBy: string;
    readonly status: string;
  }) {
    this.refNo = refNo;
    this.createdBy = createdBy;
    this.status = status;
  }
}

/// كشف تكرار الصرف — سندٌ نافذ لنفس الجهة والمستودع واليوم بالأصناف والكميات نفسها.
///
/// التكرار بالخطأ (نقرتان، أو أمينان في نوبتين) يخصم المخزون مرتين ولا يظهر في
/// أي فحصٍ آخر، لأن كل سندٍ منفردًا سليم. والكشف تنبيهٌ لا منع: صرفٌ مكرّر
/// بقصد (دفعتان متطابقتان) ممكن، لكن بمبرر.
export async function duplicateIssues(
  db: AppDatabase,
  {
    warehouse,
    date,
    baseTotals,
    facilityId = '',
    unitId = '',
    recipientDisplay = '',
    excludeRef = '',
  }: {
    readonly warehouse: string;
    readonly date: string;
    readonly baseTotals: Readonly<Record<string, number>>;
    readonly facilityId?: string;
    readonly unitId?: string;
    readonly recipientDisplay?: string;
    readonly excludeRef?: string;
  },
): Promise<IssueDuplicate[]> {
  if (Object.keys(baseTotals).length === 0) return [];
  const rows = await db
    .select(db.issues)
    .where((t) =>
      t.warehouse
        .equals(warehouse)
        .and(t.date.equals(date))
        .and(t.status.isNotIn(['DRAFT', 'ORDER', 'CANCELLED', 'REJECTED'])),
    )
    .get();
  const byRef = new Map<string, Issue[]>();
  for (const r of rows) {
    if (r.refNo === excludeRef) continue;
    const sameParty =
      facilityId.length > 0
        ? r.facilityId === facilityId
        : unitId.length > 0
          ? r.unitId === unitId
          : recipientDisplay.length > 0 && r.recipientDisplay === recipientDisplay;
    if (!sameParty) continue;
    let list = byRef.get(r.refNo);
    if (!list) {
      list = [];
      byRef.set(r.refNo, list);
    }
    list.push(r);
  }
  const out: IssueDuplicate[] = [];
  for (const [refNo, list] of byRef.entries()) {
    const totals: Record<string, number> = {};
    for (const r of list) {
      totals[r.itemId] = (totals[r.itemId] ?? 0) + r.baseQty;
    }
    if (_same(totals, baseTotals)) {
      out.push(
        new IssueDuplicate({
          refNo,
          createdBy: list[0].createdBy,
          status: list[0].status,
        }),
      );
    }
  }
  return out;
}

function _same(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    const o = b[key];
    if (o === undefined || Math.abs(o - a[key]) > 1e-6) return false;
  }
  return true;
}

export const IssueDuplicates = {
  duplicateIssues,
};
