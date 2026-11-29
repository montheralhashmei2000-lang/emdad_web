/// الحسابات والانتقالات الآلية لحالات أفراد القوة البشرية.
///
/// الحالة المؤرَّخة ذات النهاية (إجازة، إذن، مهمة، وكل حالةٍ مضافة) إذا انقضى
/// تاريخ نهايتها ولم تُسجَّل عودة الفرد **تتحول وحدها** إلى «متجاوز …»
/// (`overdue:<الحالة>`) من اليوم التالي لنهايتها، فيظهر ذلك في العدّادات
/// والكشف والتنبيهات دون أن يتذكره أحد. وتسجيل العودة (مواصلة/مباشرة عمل) يعيده
/// «موجودًا» ويحفظ أيام التأخير. والتغيير اليدوي متاحٌ دائمًا، ومنه اختيار
/// «متجاوز …» نفسه أو تمديد الإجازة بتاريخ نهايةٍ جديد.
///
/// الغياب والفرار مفتوحان بطبيعتهما (لا يُتجاوزان)، و«موجود» لا مدى له.
///
/// نقيٌّ بلا Flutter ولا قاعدة: المفاتيح هنا مطابقةٌ لمفاتيح `LinkStatus`
/// (يحرس ذلك `personnel_status_test`).

import { parseIsoDay } from './iso_date';

export class PersonnelRules {
  private constructor() {}

  static readonly present = 'present';
  static readonly absent = 'absent';
  static readonly deserter = 'deserter';

  static readonly overduePrefix = 'overdue:';

  static overdueOf(status: string): string {
    return `${PersonnelRules.overduePrefix}${status}`;
  }

  static isOverdue(status: string): boolean {
    return status.startsWith(PersonnelRules.overduePrefix);
  }

  /// الحالة الأصلية لحالة «متجاوز …» (أو الحالة نفسها).
  static baseOf(status: string): string {
    return PersonnelRules.isOverdue(status)
      ? status.substring(PersonnelRules.overduePrefix.length)
      : status;
  }

  /// حالةٌ تنتهي بانقضاء مدتها فتُتجاوز.
  static expires(status: string): boolean {
    return (
      status.length > 0 &&
      status !== PersonnelRules.present &&
      status !== PersonnelRules.absent &&
      status !== PersonnelRules.deserter &&
      !PersonnelRules.isOverdue(status)
    );
  }
}

/// انتقالٌ آليٌّ مستحق: الحالة الجديدة وبدايتها، وملاحظة السجل.
export class PersonnelTransition {
  readonly status: string;

  /// أول يوم في الحالة الجديدة = اليوم التالي لنهاية السابقة.
  readonly fromIso: string;

  /// تاريخ نهاية الحالة السابقة كما كان مسجَّلًا.
  readonly endedIso: string;

  constructor({
    status,
    fromIso,
    endedIso,
  }: {
    readonly status: string;
    readonly fromIso: string;
    readonly endedIso: string;
  }) {
    this.status = status;
    this.fromIso = fromIso;
    this.endedIso = endedIso;
  }
}

function _utcMs(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

function _isoLocal(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function _isoUtc(d: Date): string {
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/// أيامٌ من [from] إلى [to] شاملةً الطرفين (من 5 إلى 5 = يومٌ واحد)، وصفرٌ إن سبقت النهايةُ البداية.
export function daysInclusive(from: Date, to: Date): number {
  const d = Math.round((_utcMs(to) - _utcMs(from)) / 86_400_000) + 1;
  return d > 0 ? d : 0;
}

/// الانتقال المستحق اليوم ([today]) لحالةٍ [status] من [fromIso] إلى [toIso]، أو `null`.
///
/// يستحق متى كانت الحالة مما ينتهي، ولها نهايةٌ صحيحة، و[today] بعدها.
export function dueTransition({
  status,
  toIso,
  today,
}: {
  readonly status: string;
  readonly toIso: string;
  readonly today: Date;
}): PersonnelTransition | null {
  if (!PersonnelRules.expires(status)) return null;
  const end = parseIsoDay(toIso);
  if (end === null || _utcMs(today) <= _utcMs(end)) return null;
  const nextUtc = new Date(_utcMs(end) + 86_400_000);
  return new PersonnelTransition({
    status: PersonnelRules.overdueOf(status),
    fromIso: _isoUtc(nextUtc),
    endedIso: _isoLocal(end),
  });
}

/// أيام الحالة كما تُعرض وتُطبع حتى [today]:
///
/// * لها نهاية: المدة المقررة ([storedDays] إن عُدِّلت يدويًّا، وإلا من..إلى).
/// * مفتوحة (غياب، فرار، متجاوز…، أو بلا نهاية): من بدايتها حتى اليوم — تزيد وحدها كل يوم.
/// * «موجود» أو بلا بداية: صفر.
export function statusDaysAsOf({
  status,
  fromIso,
  toIso,
  storedDays,
  today,
}: {
  readonly status: string;
  readonly fromIso: string;
  readonly toIso: string;
  readonly storedDays: number;
  readonly today: Date;
}): number {
  if (status.length === 0 || status === PersonnelRules.present) return 0;
  const from = parseIsoDay(fromIso);
  if (toIso.length > 0) {
    if (storedDays > 0) return storedDays;
    const to = parseIsoDay(toIso);
    return from === null || to === null ? 0 : daysInclusive(from, to);
  }
  return from === null ? storedDays : daysInclusive(from, today);
}

/// أيام التأخير لحالة «متجاوز …» بدأت في [fromIso]، حتى [today].
export function overdueDays({
  status,
  fromIso,
  today,
}: {
  readonly status: string;
  readonly fromIso: string;
  readonly today: Date;
}): number {
  if (!PersonnelRules.isOverdue(status)) return 0;
  const from = parseIsoDay(fromIso);
  return from === null ? 0 : daysInclusive(from, today);
}
