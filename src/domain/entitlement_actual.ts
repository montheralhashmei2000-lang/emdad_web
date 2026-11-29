/// حساب الاستحقاق الفعلي: ما يستحقه المستفيدون على مدى، مقابل ما صُرف لهم فعلًا.
///
/// **مصدران للاستحقاق لا واحد** ([EntitlementSource]):
/// • **نسب المقرر** — الحصة الشهرية الثابتة للفرد من كل صنف. تُجيب عن السؤال
///   المحاسبي: «كم يستحق اللواء هذا الشهر؟».
/// • **خطة الوجبات** — قائمة الطعام يومًا بيوم. تُجيب عن السؤال التشغيلي:
///   «كم كان يلزم فعلًا لما طُبخ؟».
///
/// والفرق بينهما ليس أكاديميًا: وحدةٌ تطبخ أقل مما تستحق يظهر لها فائضٌ بمقياس
/// المقرر وتوازنٌ بمقياس الخطة. الأول يقول «لم يأخذوا حقهم»، والثاني يقول
/// «طُبخ ما خُطط له». وكلاهما صحيح ويُسأل عنه.

import { Entitlement, EntitlementEngine } from './entitlements';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

export class EntitlementSource {
  /// من نسب المقرر الشهرية (`Entitlements`).
  static readonly scale = 'SCALE';

  /// من خطة وجبات نشطة (`MealPlans`).
  static readonly plan = 'PLAN';

  static readonly all: readonly string[] = [
    EntitlementSource.scale,
    EntitlementSource.plan,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [EntitlementSource.scale]: 'من نسب المقرر',
    [EntitlementSource.plan]: 'من خطة الوجبات',
  };

  static label(v: string): string {
    return EntitlementSource.labels[v] ?? v;
  }
}

/// حركة مبسّطة كما يحتاجها الحساب — تُبنى من `MoveRow` في طبقة التقارير.
export class ConsumptionMove {
  readonly itemId: string;

  /// `IN` | `OUT` | `RETURN_IN` | `RETURN_OUT` | `TRANSFER` | `OPENING`
  readonly type: string;
  readonly baseQty: number;

  /// سند مسودة أو ملغى ⇒ لا يدخل الحساب.
  readonly active: boolean;

  constructor({
    itemId,
    type,
    baseQty,
    active = true,
  }: {
    readonly itemId: string;
    readonly type: string;
    readonly baseQty: number;
    readonly active?: boolean;
  }) {
    this.itemId = itemId;
    this.type = type;
    this.baseQty = baseQty;
    this.active = active;
  }
}

/// مستويات الانحراف التمويني بين المعياري والفعلي.
export enum VarianceLevel {
  /// ضمن الهامش — أخضر.
  normal = 'normal',

  /// صُرف أقل من المعياري بأكثر من حدّ النقص — نقص إمداد، أصفر.
  underIssued = 'underIssued',

  /// صُرف أكثر من المعياري فوق الهامش — هدر أو تجاوز، أحمر.
  overIssued = 'overIssued',
}

export const varianceLevelLabels: Readonly<Record<VarianceLevel, string>> = {
  [VarianceLevel.normal]: 'ضمن المعيار',
  [VarianceLevel.underIssued]: 'نقص إمداد',
  [VarianceLevel.overIssued]: 'تجاوز / هدر',
};

export const varianceLevelTones: Readonly<Record<VarianceLevel, string>> = {
  [VarianceLevel.normal]: 'ok',
  [VarianceLevel.underIssued]: 'pend',
  [VarianceLevel.overIssued]: 'err',
};

export function varianceLevelLabel(level: VarianceLevel): string {
  return varianceLevelLabels[level];
}

export function varianceLevelTone(level: VarianceLevel): string {
  return varianceLevelTones[level];
}

/// سطر المقارنة لصنف واحد.
export class ActualRow {
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;

  /// المستحق بوحدة الأساس.
  readonly entitled: number;

  /// المصروف لهم.
  readonly issued: number;

  /// ما ردّوه — يُخصم من المصروف لأنهم لم يستهلكوه.
  readonly returned: number;

  /// المحوَّل إلى المعسكر أو مخزنه (نطاق المعسكر)، أو المحوَّل من المستودع (نطاقه).
  readonly transferred: number;

  /// صرف مخزن المعسكر لوحداته — يُعرض ولا يدخل الواصل (دخل مرةً بتحويله).
  readonly internal: number;

  constructor({
    itemId,
    itemName,
    unitName,
    entitled,
    issued,
    returned,
    transferred = 0,
    internal = 0,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly entitled: number;
    readonly issued: number;
    readonly returned: number;
    readonly transferred?: number;
    readonly internal?: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unitName = unitName;
    this.entitled = entitled;
    this.issued = issued;
    this.returned = returned;
    this.transferred = transferred;
    this.internal = internal;
  }

  /// الواصل فعلًا: المصروف والمحوَّل ناقص المرتجع.
  get consumed(): number {
    return this.issued + this.transferred - this.returned;
  }

  /// مفتاح مجموعة استحقاق (`grp:`) لا صنف.
  get isGroup(): boolean {
    return this.itemId.startsWith('grp:');
  }

  /// موجب ⇒ لهم، وسالب ⇒ عليهم.
  get balance(): number {
    return this.entitled - this.consumed;
  }

  /// نسبة الاستهلاك إلى الاستحقاق. استحقاق صفر ⇒ صفر، لا قسمة على صفر.
  get ratio(): number {
    return this.entitled <= 0 ? 0 : this.consumed / this.entitled;
  }

  /// صُرف لهم صنفٌ لا يستحقونه أصلًا — يستحق انتباه المراجع.
  get unentitled(): boolean {
    return this.entitled <= 0 && this.consumed > 0;
  }

  /// مؤشر الانحراف التمويني بالحدود الافتراضية.
  get variance(): VarianceLevel {
    return VarianceIndicator.classify({
      standard: this.entitled,
      actual: this.consumed,
    });
  }
}

/// مؤشر الانحراف: نسبة الفعلي إلى المعياري، وحكمها.
///
/// **الحدّان غير متناظرين عمدًا:** الزيادة فوق [tolerancePct] (٥٪) هدرٌ يُسأل عنه،
/// أما النقص فلا يصير «نقص إمداد» إلا بعد [underPct] (١٥٪) — النقص الطفيف أثرُ
/// غيابٍ أو تقريبٍ في العبوات لا خللٌ في الإمداد، ووسمُه أصفر يغرق التقرير
/// بإنذاراتٍ لا يتبعها عمل. ما بين ٥٪ و١٥٪ نقصًا يبقى «ضمن المعيار» ويظهر رقمه.
export class VarianceIndicator {
  private constructor() {}

  static readonly tolerancePct = 5;
  static readonly underPct = 15;

  /// نسبة الانحراف (٪): موجبة ⇒ زيادة، سالبة ⇒ نقص. معياري صفر ⇒ `null`.
  static deviationPct({
    standard,
    actual,
  }: {
    readonly standard: number;
    readonly actual: number;
  }): number | null {
    if (standard <= 0) return null;
    return dartRound(((actual - standard) / standard) * 1000) / 10;
  }

  static classify({
    standard,
    actual,
    tolerance = VarianceIndicator.tolerancePct,
    under = VarianceIndicator.underPct,
  }: {
    readonly standard: number;
    readonly actual: number;
    readonly tolerance?: number;
    readonly under?: number;
  }): VarianceLevel {
    // صرفٌ بلا معيار تجاوزٌ كامل؛ ولا صرف ولا معيار ⇒ لا شيء يُحكم عليه.
    if (standard <= 0) {
      return actual > 1e-9 ? VarianceLevel.overIssued : VarianceLevel.normal;
    }
    const pct = ((actual - standard) / standard) * 100;
    if (pct > tolerance + 1e-9) return VarianceLevel.overIssued;
    if (pct < -under - 1e-9) return VarianceLevel.underIssued;
    return VarianceLevel.normal;
  }

  /// تصنيف صفوف فترة: معرّف الصنف ⇦ المستوى.
  static classifyRows(
    rows: readonly ActualRow[],
    {
      tolerance = VarianceIndicator.tolerancePct,
      under = VarianceIndicator.underPct,
    }: {
      readonly tolerance?: number;
      readonly under?: number;
    } = {},
  ): Record<string, VarianceLevel> {
    const out: Record<string, VarianceLevel> = {};
    for (const r of rows) {
      out[r.itemId] = VarianceIndicator.classify({
        standard: r.entitled,
        actual: r.consumed,
        tolerance,
        under,
      });
    }
    return out;
  }

  /// عدد الأصناف في كل مستوى — لشريط المؤشرات.
  static summary(levels: Iterable<VarianceLevel>): Record<VarianceLevel, number> {
    const out: Record<VarianceLevel, number> = {
      [VarianceLevel.normal]: 0,
      [VarianceLevel.underIssued]: 0,
      [VarianceLevel.overIssued]: 0,
    };
    for (const l of levels) {
      out[l] = out[l] + 1;
    }
    return out;
  }
}

export class ActualEntitlement {
  private constructor() {}

  /// يبني سطور المقارنة.
  ///
  /// [entitled] معرّف الصنف ⇦ المستحق بوحدة الأساس، أيًّا كان مصدره.
  /// [moves] الحركات المرشَّحة مسبقًا بالمدى والمستودع والوحدة.
  ///
  /// **المرتجع يُخصم من المصروف.** حصرُ الاستهلاك في سندات الصرف وحدها — كما
  /// يفعل أكثر ما يُكتب في هذا الباب — يُظهر وحدةً ردّت نصف ما أخذت وكأنها
  /// استهلكته، فتُحرم من استحقاقها في الشهر التالي.
  static compute({
    entitled,
    moves,
    names = {},
    units = {},
  }: {
    readonly entitled: Readonly<Record<string, number>>;
    readonly moves: readonly ConsumptionMove[];
    readonly names?: Readonly<Record<string, string>>;
    readonly units?: Readonly<Record<string, string>>;
  }): ActualRow[] {
    const issued: Record<string, number> = {};
    const returned: Record<string, number> = {};
    for (const m of moves) {
      if (!m.active) continue;
      switch (m.type) {
        case 'OUT':
          issued[m.itemId] = (issued[m.itemId] ?? 0) + m.baseQty;
          break;
        case 'RETURN_IN':
          returned[m.itemId] = (returned[m.itemId] ?? 0) + m.baseQty;
          break;
        default:
          // الوارد والتحويل والرصيد الافتتاحي حركات مستودع لا استهلاك مستفيد.
          break;
      }
    }

    const ids = new Set<string>([
      ...Object.keys(entitled),
      ...Object.keys(issued),
      ...Object.keys(returned),
    ]);
    const out: ActualRow[] = [];
    for (const id of ids) {
      out.push(
        new ActualRow({
          itemId: id,
          itemName: names[id] ?? '',
          unitName: units[id] ?? '',
          entitled: ActualEntitlement._round3(entitled[id] ?? 0),
          issued: ActualEntitlement._round3(issued[id] ?? 0),
          returned: ActualEntitlement._round3(returned[id] ?? 0),
        }),
      );
    }
    // الأبعد عن التوازن أولًا: من يقرأ التقرير يبحث عن الخلل لا عن الاتزان.
    out.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
    return out;
  }

  /// المستحق من نسب المقرر: المعدل اليومي للفرد × متوسط القوة × عدد الأيام.
  ///
  /// المتوسط هنا صحيح — بخلاف خطة الوجبات: المقرر حصة شهرية لا ترتبط بيوم
  /// بعينه، فتوزيعها على أيام الفترة بمتوسط القوة هو معناها نفسه.
  ///
  /// و[personsByDay] تُهمَل أيامها الخالية من التسجيل عمدًا: يومٌ لا تفريدة له
  /// ليس يومًا بقوة صفر، بل يوم لم يُسجَّل. اعتباره صفرًا يخفض الاستحقاق
  /// بسبب إهمال إداري.
  static fromScale({
    scales,
    personsByDay,
    days,
  }: {
    readonly scales: readonly Entitlement[];
    readonly personsByDay: Readonly<Record<string, number>>;
    readonly days: number;
  }): Record<string, number> {
    const recorded = Object.values(personsByDay).filter((v) => v > 0);
    const avg =
      recorded.length === 0
        ? 0
        : dartRound(recorded.reduce((a, b) => a + b, 0) / recorded.length);
    const out: Record<string, number> = {};
    for (const s of scales) {
      out[s.itemId] = ActualEntitlement._round3(
        EntitlementEngine.compute({ entitlement: s, persons: avg, days }).totalBaseQty,
      );
    }
    return out;
  }

  /// إجماليات التقرير.
  static totals(
    rows: readonly ActualRow[],
  ): { readonly entitled: number; readonly consumed: number; readonly balance: number } {
    let e = 0.0;
    let c = 0.0;
    for (const r of rows) {
      e += r.entitled;
      c += r.consumed;
    }
    return {
      entitled: ActualEntitlement._round3(e),
      consumed: ActualEntitlement._round3(c),
      balance: ActualEntitlement._round3(e - c),
    };
  }

  private static _round3(v: number): number {
    return dartRound(v * 1000) / 1000;
  }
}

/// سطر مؤشر الانحراف لصنفٍ على فترة: المعياري والفعلي وحكمهما.
export class VarianceLine {
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly standard: number;
  readonly actual: number;
  readonly level: VarianceLevel;

  /// عدد السجلات التي جُمعت فيه.
  readonly records: number;

  constructor({
    itemId,
    itemName,
    unitName,
    standard,
    actual,
    level,
    records = 0,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unitName: string;
    readonly standard: number;
    readonly actual: number;
    readonly level: VarianceLevel;
    readonly records?: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unitName = unitName;
    this.standard = standard;
    this.actual = actual;
    this.level = level;
    this.records = records;
  }

  get delta(): number {
    return dartRound((this.actual - this.standard) * 1000) / 1000;
  }

  get pct(): number | null {
    return VarianceIndicator.deviationPct({
      standard: this.standard,
      actual: this.actual,
    });
  }
}

export interface VarianceRecordInput {
  readonly itemId: string;
  readonly itemName: string;
  readonly unitName: string;
  readonly standard: number;
  readonly actual: number;
}

/// تجميع سجلات الاستهلاك (معياري/فعلي لكل سجل) إلى مؤشرٍ لكل صنف.
///
/// **السجل بلا معيار لا يُجمع** ويُعدّ وحده ([VarianceSummary.unjudged]): سجلٌ
/// كُتب يوم لم تكن خطةٌ ولا مقرر لا يُحكم عليه بأنه «تجاوز»، ولو جُمع مع غيره
/// لنفخ الفعلي فوق معياره.
export class VarianceSummary {
  readonly lines: readonly VarianceLine[];
  readonly unjudged: number;

  constructor({
    lines,
    unjudged,
  }: {
    readonly lines: readonly VarianceLine[];
    readonly unjudged: number;
  }) {
    this.lines = lines;
    this.unjudged = unjudged;
  }

  get counts(): Record<VarianceLevel, number> {
    return VarianceIndicator.summary(this.lines.map((l) => l.level));
  }

  static of(
    records: Iterable<VarianceRecordInput>,
    {
      tolerance = VarianceIndicator.tolerancePct,
      under = VarianceIndicator.underPct,
    }: {
      readonly tolerance?: number;
      readonly under?: number;
    } = {},
  ): VarianceSummary {
    const std = new Map<string, number>();
    const act = new Map<string, number>();
    const names = new Map<string, string>();
    const units = new Map<string, string>();
    const n = new Map<string, number>();
    let unjudged = 0;

    for (const r of records) {
      if (r.standard <= 0) {
        unjudged++;
        continue;
      }
      std.set(r.itemId, (std.get(r.itemId) ?? 0) + r.standard);
      act.set(r.itemId, (act.get(r.itemId) ?? 0) + r.actual);
      if (!names.has(r.itemId)) names.set(r.itemId, r.itemName);
      if (!units.has(r.itemId)) units.set(r.itemId, r.unitName);
      n.set(r.itemId, (n.get(r.itemId) ?? 0) + 1);
    }

    const lines: VarianceLine[] = [];
    for (const id of std.keys()) {
      const s = std.get(id)!;
      const a = act.get(id)!;
      lines.push(
        new VarianceLine({
          itemId: id,
          itemName: names.get(id) ?? '',
          unitName: units.get(id) ?? '',
          standard: dartRound(s * 1000) / 1000,
          actual: dartRound(a * 1000) / 1000,
          level: VarianceIndicator.classify({
            standard: s,
            actual: a,
            tolerance,
            under,
          }),
          records: n.get(id) ?? 0,
        }),
      );
    }

    // الأحمر ثم الأصفر ثم الأخضر، والأبعد انحرافًا أولًا داخل كلٍّ.
    const rank = (l: VarianceLevel): number => {
      switch (l) {
        case VarianceLevel.overIssued:
          return 0;
        case VarianceLevel.underIssued:
          return 1;
        case VarianceLevel.normal:
          return 2;
      }
    };
    lines.sort((a, b) => {
      const r = rank(a.level) - rank(b.level);
      return r !== 0 ? r : Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0);
    });
    return new VarianceSummary({ lines, unjudged });
  }
}

/// أساس القوة في المستحق من نسب المقرر.
export enum StrengthBasis {
  /// متوسط القوة في الأيام المسجّلة × أيام الفترة — يومٌ بلا تفريدة لا يُعدّ صفرًا.
  average = 'average',

  /// مجموع التفريدات اليومية المسجّلة — كسجل حساب المعسكر وتصفية الشهر.
  recorded = 'recorded',
}

export const strengthBasisLabels: Readonly<Record<StrengthBasis, string>> = {
  [StrengthBasis.average]: 'متوسط القوة × أيام الفترة',
  [StrengthBasis.recorded]: 'مجموع التفريدات المسجّلة (كسجل المعسكر)',
};

export function strengthBasisLabel(basis: StrengthBasis): string {
  return strengthBasisLabels[basis];
}

/// أيام الأفراد على الفترة.
export function strengthBasisPersonDays(
  basis: StrengthBasis,
  personsByDay: Readonly<Record<string, number>>,
  days: number,
): number {
  const recorded = Object.values(personsByDay).filter((v) => v > 0);
  if (recorded.length === 0) return 0;
  const sum = recorded.reduce((a, b) => a + b, 0);
  switch (basis) {
    case StrengthBasis.average:
      return dartRound(sum / recorded.length) * (days <= 0 ? 1 : days);
    case StrengthBasis.recorded:
      return sum;
  }
}
