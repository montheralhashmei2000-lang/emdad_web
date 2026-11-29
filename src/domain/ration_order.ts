/// قواعد طلبيات الإعاشة — دورة الحالة والتحقق.
///
/// دورة الطلبية: مسودة ← مرسلة ← معتمدة ← منفَّذة. والرفض يقطعها عند الإرسال
/// أو الاعتماد. كل انتقال له شرطه، ومنعُ الانتقال الخاطئ هنا أرخص من تصحيحه
/// بعد وقوعه.
///
/// **والطلبية طلبٌ لا حركة: لا تمسّ المخزون أبدًا.** ما يحرّك الرصيد مستندٌ
/// مستقل — سندُ تحويل للمخزن الفرعي، وسندُ توريد للمخزن الرئيسي — والطلبية
/// تُربط به بعد إنشائه فيُعرف ما وصل مما طُلب. ولو حرّكت الطلبيةُ الرصيدَ
/// بنفسها لصار لكل صنفٍ أثران: أثرُ الطلب وأثرُ السند، فيتضاعف المخزون ورقيًّا
/// وهو لم يزد حبّةً واحدة.

const _dartDateTimeRe =
  /^([+-]?\d{4,6})-?(\d{2})-?(\d{2})(?:[ T](\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,](\d+))?)?)?( ?[zZ]| ?[+-]\d{2}(?::?\d{2})?)?)?$/;

function _tryParseDateTime(raw: string): Date | null {
  const m = _dartDateTimeRe.exec(raw.trim());
  if (m === null) return null;
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  const hh = m[4] !== undefined ? Number.parseInt(m[4], 10) : 0;
  const mm = m[5] !== undefined ? Number.parseInt(m[5], 10) : 0;
  const ss = m[6] !== undefined ? Number.parseInt(m[6], 10) : 0;
  const ms = m[7] !== undefined ? Number.parseInt(m[7].slice(0, 3).padEnd(3, '0'), 10) : 0;
  const tz = m[8]?.trim();
  if (tz) {
    const dt = new Date(raw.trim().replace(' ', 'T'));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(y, mo - 1, d, hh, mm, ss, ms);
  if (y >= 0 && y < 100) {
    dt.setFullYear(y, mo - 1, d);
  }
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/// نوع الطلبية — ومن يُطلب منه يختلف باختلافه.
export class RationKind {
  /// المخزن الرئيسي يطلب من **جهة** في تسلسل الفرقة، لا من مستودع.
  ///
  /// واعتمادُها إشعارٌ للجهة لا أمرَ صرف: لا رصيد لديها يُنقَص. وتُطابَق
  /// لاحقًا بسند التوريد الذي تأتي به الإعاشة.
  static readonly main = 'MAIN';

  /// مخزن فرعي يطلب من المخزن الرئيسي.
  ///
  /// واعتمادُها إذنٌ بالتحويل: يسحبها أمين المخزن الرئيسي في شاشة التحويل
  /// فيُنشأ سندٌ حقيقي بين المستودعين.
  static readonly branch = 'BRANCH';

  static readonly all: readonly string[] = [RationKind.main, RationKind.branch];

  static readonly labels: Readonly<Record<string, string>> = {
    [RationKind.main]: 'طلبية المخزن الرئيسي (من جهة)',
    [RationKind.branch]: 'طلبية مخزن فرعي (من المخزن الرئيسي)',
  };

  static label(v: string): string {
    return RationKind.labels[v] ?? v;
  }

  static isMain(v: string): boolean {
    return v === RationKind.main;
  }
}

export class RationStatus {
  static readonly draft = 'DRAFT';
  static readonly pending = 'PENDING';
  static readonly approved = 'APPROVED';
  static readonly received = 'RECEIVED';
  static readonly rejected = 'REJECTED';

  static readonly all: readonly string[] = [
    RationStatus.draft,
    RationStatus.pending,
    RationStatus.approved,
    RationStatus.received,
    RationStatus.rejected,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [RationStatus.draft]: 'مسودة',
    [RationStatus.pending]: 'مرسلة',
    [RationStatus.approved]: 'معتمدة',
    [RationStatus.received]: 'منفَّذة',
    [RationStatus.rejected]: 'مرفوضة',
  };

  static label(v: string): string {
    return RationStatus.labels[v] ?? v;
  }

  /// الوصف الدقيق للحالة بحسب نوع الطلبية.
  ///
  /// «معتمدة» تعني في الفرعية إذنًا بالتحويل، وفي الرئيسية إشعارًا لجهةٍ لا
  /// مخزن لها. وخلطُ المعنيين في كلمةٍ واحدة يجعل أمين المخزن ينتظر بضاعةً
  /// لا أحد يرسلها.
  static labelOf(status: string, kind: string): string {
    switch (status) {
      case RationStatus.approved:
        return RationKind.isMain(kind)
          ? 'معتمدة — إشعار للجهة'
          : 'معتمدة — جاهزة للتحويل';
      case RationStatus.received:
        return RationKind.isMain(kind) ? 'مطابَقة بتوريد' : 'محوَّلة';
      default:
        return RationStatus.label(status);
    }
  }

  /// الحالات التي ما زالت تنتظر إجراءً — تُعدّ في لوحة «إجراءات تحتاج تدخل».
  static readonly open: readonly string[] = [
    RationStatus.draft,
    RationStatus.pending,
    RationStatus.approved,
  ];
}

/// المستند الذي نُفِّذت به الطلبية.
export class RationFulfillKind {
  /// سند تحويل بين مستودعين — طلبية مخزن فرعي.
  static readonly transfer = 'TRANSFER';

  /// سند توريد من خارج الفرقة — طلبية المخزن الرئيسي.
  static readonly receipt = 'RECEIPT';

  static readonly labels: Readonly<Record<string, string>> = {
    [RationFulfillKind.transfer]: 'سند تحويل',
    [RationFulfillKind.receipt]: 'سند توريد',
  };

  static label(v: string): string {
    return RationFulfillKind.labels[v] ?? v;
  }

  /// المستند الذي تنتظره طلبيةٌ من هذا النوع.
  static expectedFor(orderKind: string): string {
    return RationKind.isMain(orderKind)
      ? RationFulfillKind.receipt
      : RationFulfillKind.transfer;
  }
}

export class RationPriority {
  static readonly normal = 'NORMAL';
  static readonly urgent = 'URGENT';

  static readonly all: readonly string[] = [
    RationPriority.normal,
    RationPriority.urgent,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [RationPriority.normal]: 'عادي',
    [RationPriority.urgent]: 'عاجل',
  };

  static label(v: string): string {
    return RationPriority.labels[v] ?? v;
  }
}

/// سطر طلبية كما تراه القواعد — بلا ارتباط بجدول، فيُختبر وحده.
export class RationLineDraft {
  readonly itemId: string;
  readonly requestedQty: number;
  readonly approvedQty: number;

  constructor({
    itemId,
    requestedQty,
    approvedQty = 0,
  }: {
    readonly itemId: string;
    readonly requestedQty: number;
    readonly approvedQty?: number;
  }) {
    this.itemId = itemId;
    this.requestedQty = requestedQty;
    this.approvedQty = approvedQty;
  }
}

export class RationRules {
  private constructor() {}

  // ───────────────────────── انتقالات الحالة

  static canEdit(status: string): boolean {
    return status === RationStatus.draft;
  }

  static canSubmit(status: string): boolean {
    return status === RationStatus.draft;
  }

  static canApprove(status: string): boolean {
    return status === RationStatus.pending;
  }

  /// التنفيذ لا يقع إلا على طلبية **معتمدة**.
  ///
  /// والتنفيذ هنا ربطٌ بمستند لا حركةُ مخزون: سندُ التحويل أو التوريد هو من
  /// يحرّك الرصيد، وقد مرّ بفحوصه. لكن ربطَ طلبيةٍ لم يعتمدها أحدٌ بسندٍ
  /// يجعل السجل يشهد بإذنٍ لم يُعطَ.
  static canFulfill(status: string): boolean {
    return status === RationStatus.approved;
  }

  /** @deprecated استُبدل بـ canFulfill — الطلبية لا تُستلم بل تُربط بمستندها */
  static canReceive(status: string): boolean {
    return RationRules.canFulfill(status);
  }

  static canReject(status: string): boolean {
    return status === RationStatus.pending || status === RationStatus.approved;
  }

  static canDelete(status: string): boolean {
    return status === RationStatus.draft || status === RationStatus.rejected;
  }

  /// الحالة التالية لإجراءٍ ما، أو `null` إن كان الإجراء غير مسموح الآن.
  static next(status: string, action: string): string | null {
    switch (action) {
      case 'submit':
        return RationRules.canSubmit(status) ? RationStatus.pending : null;
      case 'approve':
        return RationRules.canApprove(status) ? RationStatus.approved : null;
      case 'fulfill':
        return RationRules.canFulfill(status) ? RationStatus.received : null;
      case 'receive':
        return RationRules.canFulfill(status) ? RationStatus.received : null;
      case 'reject':
        return RationRules.canReject(status) ? RationStatus.rejected : null;
      default:
        return null;
    }
  }

  // ───────────────────────── التحقق

  static validateWarehouses({
    requesting,
    supplying,
  }: {
    readonly requesting: string;
    readonly supplying: string;
  }): string | null {
    if (requesting.trim().length === 0) return 'المستودع الطالب مطلوب';
    if (supplying.trim().length === 0) return 'المستودع المورِّد مطلوب';
    if (requesting.trim() === supplying.trim()) {
      return 'المستودع الطالب هو نفسه المورِّد — اختر مستودعًا آخر';
    }
    return null;
  }

  /// توجيه الطلبية: المخزن الرئيسي يطلب من جهة، وغيره يطلب من المخزن الرئيسي.
  ///
  /// المسار ليس تفضيلًا تنظيميًّا: هو ما يحدد أثر الاعتماد. فلو طلب فرعٌ من
  /// فرعٍ آخر لم يُعرف من يحوّل، ولو طلب الرئيسي من مستودعٍ لانتظر بضاعةً من
  /// نفسه.
  static validateRouting({
    kind,
    requesting,
    supplying,
    authorityId,
    mainWarehouse,
  }: {
    readonly kind: string;
    readonly requesting: string;
    readonly supplying: string;
    readonly authorityId: string;
    readonly mainWarehouse: string;
  }): string | null {
    const main = mainWarehouse.trim();
    if (main.length === 0) {
      return 'لم يُعيَّن مخزن رئيسي بعد — عيّنه من شاشة المستودعات أولًا';
    }
    const req = requesting.trim();
    if (RationKind.isMain(kind)) {
      if (req !== main) {
        return `طلبية المخزن الرئيسي يطلبها «${main}» وحده — اختر «طلبية مخزن فرعي» لغيره`;
      }
      if (authorityId.trim().length === 0) {
        return 'اختر الجهة المطلوب منها';
      }
      return null;
    }
    if (req.length === 0) return 'المستودع الطالب مطلوب';
    if (req === main) {
      return 'المخزن الرئيسي لا يطلب من نفسه — اختر «طلبية المخزن الرئيسي»';
    }
    if (supplying.trim() !== main) {
      return `المخزن الفرعي يطلب من المخزن الرئيسي «${main}» وحده`;
    }
    return null;
  }

  /// [date] و[requiredDate] بصيغة yyyy-MM-dd. تاريخ الاحتياج الفارغ مقبول.
  static validateRequiredDate(date: string, requiredDate: string): string | null {
    const need = requiredDate.trim();
    if (need.length === 0) return null;
    const order = _tryParseDateTime(date.trim());
    const want = _tryParseDateTime(need);
    if (want === null) return 'تاريخ الاحتياج غير صالح';
    if (order !== null && want.getTime() < order.getTime()) {
      return 'تاريخ الاحتياج قبل تاريخ الطلبية';
    }
    return null;
  }

  static validateLines(lines: readonly RationLineDraft[]): string | null {
    if (lines.length === 0) return 'أضف صنفًا واحدًا على الأقل';
    for (const l of lines) {
      if (l.itemId.trim().length === 0) return 'كل سطر يحتاج صنفًا';
      if (l.requestedQty <= 0) return 'الكمية المطلوبة أكبر من صفر في كل سطر';
    }
    const ids = new Set(lines.map((l) => l.itemId));
    if (ids.size !== lines.length) {
      return 'صنف مكرر في الطلبية — ادمج سطريه في سطر واحد';
    }
    return null;
  }

  static validateQty(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return 'الكمية مطلوبة';
    const d = Number(v);
    if (!Number.isFinite(d)) return 'الكمية يجب أن تكون رقمًا';
    if (d <= 0) return 'الكمية أكبر من صفر';
    return null;
  }

  /// الكمية المعتمدة لا تتجاوز المطلوبة: الاعتماد تقليصٌ أو إقرار، لا زيادة
  /// من طرف واحد على ما طلبه الفرع.
  static validateApproved(lines: readonly RationLineDraft[]): string | null {
    for (const l of lines) {
      if (l.approvedQty < 0) return 'الكمية المعتمدة لا تكون سالبة';
      if (l.approvedQty > l.requestedQty) {
        return 'الكمية المعتمدة تتجاوز المطلوبة — راجع السطور';
      }
    }
    return null;
  }

  static validateRejectReason(reason: string | null | undefined): string | null {
    if ((reason ?? '').trim().length === 0) return 'اذكر سبب الرفض';
    return null;
  }
}
