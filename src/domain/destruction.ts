/// قواعد «محضر الإتلاف»: إخراجُ صنفٍ تالف (مخزنيٍّ أو أصلٍ ثابت) من رصيد
/// المستودع بمحضرٍ رسمي تشهد عليه لجنة.
///
/// المحضر رأسٌ وأسطر؛ الأسطر تسوياتٌ سالبة في دفتر الحركة. المسودة لا تمسّ
/// الرصيد، والاعتماد يُخرج الكميات بعد التحقق من كفايتها، والإلغاء يعيدها.
///
/// نقيٌّ بلا قاعدة ولا واجهة.

import { parseIsoDay } from './iso_date';

/// حالة المحضر — بمفاتيح حالات الحركة نفسها، فتتبعها أسطره في الأرصدة.
export class DestructionStatus {
  static readonly draft = 'DRAFT';
  static readonly completed = 'COMPLETED';
  static readonly cancelled = 'CANCELLED';

  static readonly labels: Readonly<Record<string, string>> = {
    [DestructionStatus.draft]: 'مسودة',
    [DestructionStatus.completed]: 'معتمد',
    [DestructionStatus.cancelled]: 'ملغى',
  };

  static label(s: string): string {
    return DestructionStatus.labels[s] ?? s;
  }
}

/// اقتراحات الحقول (تُكتب بغيرها أيضًا).
export class DestructionChoices {
  static readonly reasons: readonly string[] = [
    'انتهاء الصلاحية',
    'تلف أثناء التخزين',
    'غير صالح للاستهلاك الآدمي',
    'عطب غير قابل للإصلاح',
    'انتهاء العمر الافتراضي',
    'كسر أو تلف أثناء النقل',
  ];

  static readonly methods: readonly string[] = [
    'الحرق',
    'الدفن',
    'التكسير والتقطيع',
    'الإتلاف الكيميائي',
    'الإعادة إلى المورد',
    'البيع خردة',
  ];

  /// صفات أعضاء اللجنة الشائعة.
  static readonly roles: readonly string[] = [
    'رئيس اللجنة',
    'عضو',
    'عضو',
    'مندوب الرقابة والتفتيش',
    'أمين المستودع',
  ];
}

/// عضوٌ في لجنة الإتلاف — بترتيب التوقيع.
export class CommitteeMember {
  readonly name: string;
  readonly rank: string;
  readonly role: string;

  constructor({
    name = '',
    rank = '',
    role = '',
  }: {
    readonly name?: string;
    readonly rank?: string;
    readonly role?: string;
  } = {}) {
    this.name = name;
    this.rank = rank;
    this.role = role;
  }

  get isEmpty(): boolean {
    return this.name.trim().length === 0 && this.rank.trim().length === 0;
  }

  toMap(): Record<string, string> {
    return {
      name: this.name.trim(),
      rank: this.rank.trim(),
      role: this.role.trim(),
    };
  }

  static decode(json: string): CommitteeMember[] {
    try {
      const raw: unknown = JSON.parse(json);
      if (!Array.isArray(raw)) return [];
      const out: CommitteeMember[] = [];
      for (const m of raw) {
        if (m !== null && typeof m === 'object' && !Array.isArray(m)) {
          const rec = m as Record<string, unknown>;
          out.push(
            new CommitteeMember({
              name: `${rec['name'] ?? ''}`,
              rank: `${rec['rank'] ?? ''}`,
              role: `${rec['role'] ?? ''}`,
            }),
          );
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  static encode(members: Iterable<CommitteeMember>): string {
    const out: Record<string, string>[] = [];
    for (const m of members) {
      if (!m.isEmpty) out.push(m.toMap());
    }
    return JSON.stringify(out);
  }

  /// سطر التوقيع في المطبوع: «الصفة\nالرتبة الاسم».
  get signatureLine(): string {
    const who = [this.rank.trim(), this.name.trim()]
      .filter((e) => e.length > 0)
      .join(' ');
    const roleText =
      this.role.trim().length === 0 ? 'عضو اللجنة' : this.role.trim();
    return `${roleText}\n${who.length === 0 ? '....................' : who}`;
  }
}

/// سطرٌ في المحضر بكميته بوحدة الأساس.
export class DestructionLine {
  readonly itemId: string;
  readonly itemName: string;
  readonly baseQty: number;

  constructor({
    itemId,
    itemName,
    baseQty,
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly baseQty: number;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.baseQty = baseQty;
  }
}

export class DestructionRules {
  private constructor() {}

  /// أقلّ عددٍ من أعضاء اللجنة يُعتمد به المحضر.
  static readonly minCommittee = 2;

  /// أسباب منع الحفظ ([approve] ⇒ شروط الاعتماد كاملةً)، فارغةٌ إن صحّ.
  static problems({
    warehouse,
    date,
    reason,
    lines,
    committee,
    approve,
    today,
  }: {
    readonly warehouse: string;
    readonly date: string;
    readonly reason: string;
    readonly lines: readonly DestructionLine[];
    readonly committee: readonly CommitteeMember[];
    readonly approve: boolean;
    readonly today: Date;
  }): string[] {
    const out: string[] = [];
    if (warehouse.trim().length === 0) {
      out.push('اختر المستودع الذي تُتلف منه الأصناف');
    }
    const d = parseIsoDay(date);
    if (d === null) {
      out.push('تاريخ المحضر غير صحيح');
    } else if (
      new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() >
      new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
    ) {
      out.push('تاريخ المحضر لا يكون في المستقبل');
    }
    if (lines.length === 0) out.push('أضف صنفًا واحدًا على الأقل');
    for (const l of lines) {
      if (!(l.baseQty > 0)) {
        out.push(`كمية «${l.itemName}» يجب أن تكون أكبر من صفر`);
      }
    }
    const seen = new Set<string>();
    for (const l of lines) {
      if (seen.has(l.itemId)) {
        out.push(`الصنف «${l.itemName}» مكرر — اجمع كميته في سطرٍ واحد`);
      } else {
        seen.add(l.itemId);
      }
    }
    if (approve) {
      if (reason.trim().length === 0) out.push('اكتب سبب الإتلاف');
      const named = committee.filter((m) => m.name.trim().length > 0).length;
      if (named < DestructionRules.minCommittee) {
        out.push(
          `لجنة الإتلاف ${DestructionRules.minCommittee} أعضاء على الأقل بأسمائهم`,
        );
      }
    }
    return out;
  }

  /// جملة المحضر الافتتاحية كما تُطبع.
  static preamble({
    date,
    warehouse,
    orderRef,
    reason,
    method,
    place,
  }: {
    readonly date: string;
    readonly warehouse: string;
    readonly orderRef: string;
    readonly reason: string;
    readonly method: string;
    readonly place: string;
  }): string {
    const order =
      orderRef.trim().length === 0
        ? ''
        : ` بموجب الأمر رقم (${orderRef.trim()})`;
    const how =
      method.trim().length === 0
        ? ''
        : ` وتمّ الإتلاف بطريقة ${method.trim()}`;
    const where =
      place.trim().length === 0 ? '' : ` في ${place.trim()}`;
    const why =
      reason.trim().length === 0 ? '' : ` لـ${reason.trim()}`;
    return (
      `إنه في يوم ${date} اجتمعت اللجنة المشكَّلة${order} للنظر في الأصناف التالفة بمستودع ${warehouse} المبيّنة ` +
      `في الجدول أدناه، وبعد المعاينة تقرّر إتلافها${why}${how}${where}، وعليه حُرِّر هذا المحضر وتُخصم الكميات من رصيد المستودع.`
    );
  }
}
