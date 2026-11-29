/// معيار الاستهلاك: نسب الاستحقاق من الاستهلاك الفعلي في المطابخ والأفران.
///
/// يقرأ سجل الطهي (ما استُهلك فعلًا لكل مرفقٍ ويوم) ويقسمه على **أيام الأفراد**
/// (قوة المرفق في كل يومٍ سُجّل فيه استهلاك) خلال نافذةٍ يختارها المستخدم: يوم أو
/// أسبوع أو ١٠ أيام أو ١٥ يومًا أو شهر. فالناتج استهلاك الفرد اليومي الفعلي لكل
/// صنف، ومنه المقرر الشهري (× ٣٠) الذي يُدمج في «نسب الاستحقاق» أو يُحتسب به الطلب.
///
/// **قاعدتان تمنعان تضخيم المتوسط:**
/// • مرفقٌ وُجد له استهلاك يومَ لا قوة له يُسقط من الحساب (لا يُقسم على صفر ولا يُحسب
///   كأنه استهلك بلا أفراد) ويُعدّ في [ConsumptionResult.missingStrength].
/// • أيام الأفراد تُجمع **مرةً لكل مرفقٍ ويوم** لا مرةً لكل سطر استهلاك: وجبةٌ بعشرة
///   أصناف ليست عشرة أضعاف الأفراد.

import { EntitlementGroups } from './entitlement_groups';
import { Entitlement } from './entitlements';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// سطر استهلاك — بوحدة أساس الصنف.
export class ConsumptionRecord {
  readonly date: string;
  readonly facilityId: string;
  readonly itemId: string;
  readonly baseQty: number;

  constructor({
    date,
    facilityId,
    itemId,
    baseQty,
  }: {
    readonly date: string;
    readonly facilityId: string;
    readonly itemId: string;
    readonly baseQty: number;
  }) {
    this.date = date;
    this.facilityId = facilityId;
    this.itemId = itemId;
    this.baseQty = baseQty;
  }
}

export class ConsumptionResult {
  /// استهلاك الفرد اليومي لكل صنف بوحدة أساسه.
  readonly perPersonDaily: Readonly<Record<string, number>>;

  /// مجموع قوة المرافق في أيام الاستهلاك المسجّلة.
  readonly personDays: number;

  /// عدد الأيام المميّزة التي سُجّل فيها استهلاك.
  readonly recordedDays: number;
  readonly facilities: number;

  /// مرفق+يوم له استهلاك بلا قوة — أُسقط من الحساب.
  readonly missingStrength: number;

  constructor({
    perPersonDaily,
    personDays,
    recordedDays,
    facilities,
    missingStrength,
  }: {
    readonly perPersonDaily: Readonly<Record<string, number>>;
    readonly personDays: number;
    readonly recordedDays: number;
    readonly facilities: number;
    readonly missingStrength: number;
  }) {
    this.perPersonDaily = perPersonDaily;
    this.personDays = personDays;
    this.recordedDays = recordedDays;
    this.facilities = facilities;
    this.missingStrength = missingStrength;
  }

  get isEmpty(): boolean {
    return Object.keys(this.perPersonDaily).length === 0;
  }

  /// المقرر الشهري للفرد (× ٣٠) بوحدة الأساس.
  get monthly(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(this.perPersonDaily)) {
      out[k] = _r6(v * 30);
    }
    return out;
  }

  /// المقررات بصيغة نسب الاستحقاق، ومجموعاتٌ مقرّرها من الاستهلاك نفسه:
  /// أعضاء كل مجموعة يُجمعون بوحدتها فيكون استهلاكهم مقرّر المجموعة.
  asEntitlements(
    groups: EntitlementGroups,
  ): { readonly entitlements: Entitlement[]; readonly groups: EntitlementGroups } {
    const members = groups.memberIds;
    const pooled = groups.pool(this.perPersonDaily);
    const entitlements: Entitlement[] = [];
    for (const [k, v] of Object.entries(this.perPersonDaily)) {
      if (!members.has(k) && v > 0) {
        entitlements.push(
          new Entitlement({
            itemId: k,
            qtyPerPerson: _r6(v * 30),
            measureFactor: 1,
          }),
        );
      }
    }
    return {
      entitlements,
      groups: new EntitlementGroups(
        groups.groups.map((g) =>
          g.copyWith({ monthlyPerPerson: _r6((pooled[g.key] ?? 0) * 30) }),
        ),
      ),
    };
  }
}

export class ConsumptionStandard {
  private constructor() {}

  /// يحسب استهلاك الفرد اليومي من [records].
  ///
  /// [strengthOf] قوة المرفق في اليوم (صفر ⇒ غير معروفة). [only] يحصر الحساب في مرافق.
  static compute(
    records: Iterable<ConsumptionRecord>,
    {
      strengthOf,
      only = null,
    }: {
      readonly strengthOf: (facilityId: string, date: string) => number;
      readonly only?: ReadonlySet<string> | null;
    },
  ): ConsumptionResult {
    const strength = new Map<string, number>();
    const qty = new Map<string, number>();
    const days = new Set<string>();
    const facilities = new Set<string>();
    let missing = 0;
    const seenMissing = new Set<string>();

    for (const r of records) {
      if (r.itemId.length === 0 || r.baseQty <= 0) continue;
      if (only !== null && !only.has(r.facilityId)) continue;
      const key = `${r.facilityId}|${r.date}`;
      let s = strength.get(key);
      if (s === undefined) {
        s = strengthOf(r.facilityId, r.date);
        strength.set(key, s);
      }
      if (s <= 0) {
        if (!seenMissing.has(key)) {
          seenMissing.add(key);
          missing++;
        }
        continue;
      }
      days.add(r.date);
      facilities.add(r.facilityId);
      qty.set(r.itemId, (qty.get(r.itemId) ?? 0) + r.baseQty);
    }

    let personDays = 0;
    for (const [k, v] of strength.entries()) {
      if (v <= 0 || seenMissing.has(k)) continue;
      const sep = k.indexOf('|');
      const f = k.substring(0, sep);
      const d = k.substring(sep + 1);
      if (days.has(d) && facilities.has(f)) {
        personDays += v;
      }
    }

    const perPersonDaily: Record<string, number> = {};
    if (personDays > 0) {
      for (const [k, v] of qty.entries()) {
        perPersonDaily[k] = _r6(v / personDays);
      }
    }

    return new ConsumptionResult({
      perPersonDaily,
      personDays,
      recordedDays: days.size,
      facilities: facilities.size,
      missingStrength: missing,
    });
  }
}

function _r6(v: number): number {
  return dartRound(v * 1000000) / 1000000;
}
