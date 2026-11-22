/// قواعد الأصول الثابتة — التحقق والتسميات وحساب العمر.
///
/// منطق خالص بلا قاعدة بيانات ولا واجهة، فيُختبر وحده كما تُختبر [StockLedger]
/// و[AccessControl]: القاعدة التي لا تُختبر تُخرق.

export class AssetType {
  private constructor() {}

  static readonly kitchen = 'kitchen';
  static readonly oven = 'oven';
  static readonly warehouse = 'warehouse';
  static readonly equipment = 'equipment';
  static readonly vehicle = 'vehicle';
  static readonly office = 'office';
  static readonly furniture = 'furniture';
  static readonly electronics = 'electronics';
  static readonly tools = 'tools';

  /// الأنواع المضمَّنة. ويضيف المستخدم أنواعه (إعدادٌ مزامَن `assetTypes`):
  /// **اسم النوع المضاف هو مفتاحه**، فيُعرض كما كُتب ولا يتيه لو حُذف من القائمة.
  static readonly all: readonly string[] = [
    AssetType.kitchen,
    AssetType.oven,
    AssetType.warehouse,
    AssetType.equipment,
    AssetType.vehicle,
    AssetType.office,
    AssetType.furniture,
    AssetType.electronics,
    AssetType.tools,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [AssetType.kitchen]: 'أدوات ومعدات مطابخ',
    [AssetType.oven]: 'أفران ومعداتها',
    [AssetType.warehouse]: 'تجهيزات مستودعات',
    [AssetType.equipment]: 'معدات',
    [AssetType.vehicle]: 'آليات',
    [AssetType.office]: 'أدوات مكتبية',
    [AssetType.furniture]: 'أثاث',
    [AssetType.electronics]: 'أجهزة إلكترونية',
    [AssetType.tools]: 'عدد وأدوات',
  };

  /// أيقونة من مكتبة النظام لكل نوع.
  static readonly icons: Readonly<Record<string, string>> = {
    [AssetType.kitchen]: 'utensils',
    [AssetType.oven]: 'flame',
    [AssetType.warehouse]: 'warehouse',
    [AssetType.equipment]: 'wrench',
    [AssetType.vehicle]: 'truck',
    [AssetType.office]: 'clipboard',
    [AssetType.furniture]: 'package',
    [AssetType.electronics]: 'zap',
    [AssetType.tools]: 'wrench',
  };

  static label(v: string): string {
    return AssetType.labels[v] ?? v;
  }

  static icon(v: string): string {
    return AssetType.icons[v] ?? 'package';
  }
}

export class AssetStatus {
  private constructor() {}

  static readonly isNew = 'NEW';
  static readonly used = 'USED';
  static readonly maintenance = 'MAINTENANCE';
  static readonly damaged = 'DAMAGED';
  static readonly consumed = 'CONSUMED';

  static readonly all: readonly string[] = [
    AssetStatus.isNew,
    AssetStatus.used,
    AssetStatus.maintenance,
    AssetStatus.damaged,
    AssetStatus.consumed,
  ];

  static readonly labels: Readonly<Record<string, string>> = {
    [AssetStatus.isNew]: 'جديد',
    [AssetStatus.used]: 'مستعمل',
    [AssetStatus.maintenance]: 'تحت الصيانة',
    [AssetStatus.damaged]: 'تالف',
    [AssetStatus.consumed]: 'مستهلك',
  };

  /// الحالات التي يخرج بها الأصل من الخدمة — لا يُسلَّم عهدةً وهو كذلك.
  static readonly outOfService: readonly string[] = [
    AssetStatus.damaged,
    AssetStatus.consumed,
  ];

  static label(v: string): string {
    return AssetStatus.labels[v] ?? v;
  }
}

/// حالة عمر الأصل مقارنةً بعمره الافتراضي.
export enum AssetLife {
  /// لا تاريخ اقتناء أو لا عمر افتراضي — لا حكم.
  unknown = 'unknown',

  /// في نصف عمره الأول.
  healthy = 'healthy',

  /// بقي أقل من [AssetRules.warnWithin].
  nearingEnd = 'nearingEnd',

  /// انقضى عمره الافتراضي.
  expired = 'expired',
}

/// تحليل تاريخ ISO مطابق لسلوك `DateTime.tryParse` في Dart (التاريخ المحلي دون إزاحة UTC).
function tryParseDartDateTime(raw: string): Date | null {
  const m =
    /^([+-]?\d{4,6})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      raw,
    );
  if (!m) return null;
  const tz = m[8];
  if (tz) {
    const dt = new Date(raw);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const hour = m[4] ? Number.parseInt(m[4], 10) : 0;
  const minute = m[5] ? Number.parseInt(m[5], 10) : 0;
  const second = m[6] ? Number.parseInt(m[6], 10) : 0;
  const ms = m[7] ? Number.parseInt(m[7].padEnd(3, '0').slice(0, 3), 10) : 0;
  const dt = new Date(0);
  dt.setFullYear(year, month - 1, day);
  dt.setHours(hour, minute, second, ms);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function tryParseDouble(raw: string): number | null {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function tryParseInt(raw: string): number | null {
  if (!/^[+-]?\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) ? n : null;
}

export class AssetRules {
  private constructor() {}

  /// يُنبَّه على الأصل قبل انقضاء عمره بشهر: مدةٌ تكفي لطلب بديل واستلامه،
  /// ولا تطول فيصير التنبيه ضجيجًا يُتجاهل.
  static readonly warnWithin = {
    inDays: 30,
    inMilliseconds: 30 * 24 * 60 * 60 * 1000,
  } as const;

  // ───────────────────────── التحقق

  static validateDraft(d: AssetDraft): string | null {
    if (d.name.trim().length === 0) return 'اسم الأصل مطلوب';
    if (d.quantity <= 0) return 'الكمية أكبر من صفر';
    if (d.quantity !== Math.round(d.quantity)) {
      return 'الكمية عدد صحيح — الأصول تُعدّ لا تُوزن';
    }
    if (d.value < 0) return 'القيمة لا تكون سالبة';
    if (d.lifespanMonths < 0) return 'العمر الافتراضي لا يكون سالبًا';
    // الرقم التسلسلي يعرّف **قطعة واحدة**. فسطرٌ بعشر قطع ورقمٍ واحد يجعل
    // عشرة أصول تحمل الرقم نفسه، فلا يُعرف أيّها المقصود في أي عهدة.
    if (d.serial.trim().length > 0 && d.quantity !== 1) {
      return 'الرقم التسلسلي لقطعة واحدة — اجعل الكمية ١ أو امسح الرقم';
    }
    return null;
  }

  /// تحقّق من دفعة: الأرقام التسلسلية لا تتكرر.
  static validateBatch(rows: readonly AssetDraft[]): string | null {
    if (rows.length === 0) return 'أضف سطرًا واحدًا على الأقل';
    for (const d of rows) {
      const error = AssetRules.validateDraft(d);
      if (error !== null) return error;
    }
    const serials = new Set<string>();
    for (const d of rows) {
      const s = d.serial.trim();
      if (s.length === 0) continue;
      if (serials.has(s)) return `رقم تسلسلي مكرر في الدفعة: ${s}`;
      serials.add(s);
    }
    return null;
  }

  /// إجمالي القطع في دفعة — ما يُعرض في الملخّص قبل الحفظ.
  static totalPieces(rows: readonly AssetDraft[]): number {
    return rows.reduce((sum, d) => sum + d.quantity, 0);
  }

  /// إجمالي القيمة: القيمة في السطر **للقطعة الواحدة**، فتُضرب في كميتها.
  static totalValue(rows: readonly AssetDraft[]): number {
    return rows.reduce((sum, d) => sum + d.value * d.quantity, 0);
  }

  static validateName(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return 'اسم الأصل مطلوب';
    if (v.length < 3) return 'اسم الأصل ثلاثة أحرف على الأقل';
    return null;
  }

  /// النوع مطلوب؛ وما ليس من المضمَّنة نوعٌ أضافه المستخدم فيُقبل.
  static validateType(value: string | null | undefined): string | null {
    if (value == null || value.trim().length === 0) return 'نوع الأصل مطلوب';
    return null;
  }

  static validateValue(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return null;
    const d = tryParseDouble(v);
    if (d === null) return 'القيمة يجب أن تكون رقمًا';
    if (d < 0) return 'القيمة لا تكون سالبة';
    return null;
  }

  static validateLifespan(value: string | null | undefined): string | null {
    const v = (value ?? '').trim();
    if (v.length === 0) return null;
    const n = tryParseInt(v);
    if (n === null) return 'العمر الافتراضي يجب أن يكون عدد أشهر';
    if (n <= 0) return 'العمر الافتراضي أكبر من صفر';
    if (n > 1200) return 'العمر الافتراضي لا يتجاوز مئة سنة';
    return null;
  }

  /// [date] بصيغة yyyy-MM-dd. الفراغ مقبول، والمستقبل مرفوض.
  static validateAcquisitionDate(
    date: string | null | undefined,
    options?: { readonly now?: Date },
  ): string | null {
    const v = (date ?? '').trim();
    if (v.length === 0) return null;
    const parsed = tryParseDartDateTime(v);
    if (parsed === null) return 'تاريخ الاقتناء غير صالح';
    const today = options?.now ?? new Date();
    const todayStart = new Date(0);
    todayStart.setFullYear(today.getFullYear(), today.getMonth(), today.getDate());
    todayStart.setHours(0, 0, 0, 0);
    if (parsed.getTime() > todayStart.getTime()) {
      return 'تاريخ الاقتناء لا يكون في المستقبل';
    }
    return null;
  }

  /// الأصل يقف في مكان: مرفق أو وحدة مستفيدة أو مستودع. أصلٌ بلا موضع لا
  /// يُجرد ولا يُسأل عنه أحد.
  static validatePlacement(options?: {
    readonly facilityId?: string;
    readonly beneficiaryUnitId?: string;
    readonly warehouse?: string;
  }): string | null {
    const facilityId = options?.facilityId ?? '';
    const beneficiaryUnitId = options?.beneficiaryUnitId ?? '';
    const warehouse = options?.warehouse ?? '';
    if (
      facilityId.trim().length === 0 &&
      beneficiaryUnitId.trim().length === 0 &&
      warehouse.trim().length === 0
    ) {
      return 'حدّد موضع الأصل: مرفق أو وحدة مستفيدة أو مستودع';
    }
    return null;
  }

  // ───────────────────────── العمر

  /// تاريخ انتهاء العمر الافتراضي، أو `null` إن لم يكن محسوبًا.
  static expiryOf(options: {
    readonly acquisitionDate: string;
    readonly lifespanMonths: number;
  }): Date | null {
    if (options.lifespanMonths <= 0) return null;
    const start = tryParseDartDateTime(options.acquisitionDate.trim());
    if (start === null) return null;
    // الشهور تُضاف بالبناء لا بالأيام: `DateTime` يعالج تجاوز الشهر والسنة،
    // وإضافة ٣٠ يومًا لكل شهر تنحرف أسبوعًا كاملًا في السنة الواحدة.
    const out = new Date(0);
    out.setFullYear(start.getFullYear(), start.getMonth() + options.lifespanMonths, start.getDate());
    out.setHours(0, 0, 0, 0);
    return out;
  }

  static lifeOf(options: {
    readonly acquisitionDate: string;
    readonly lifespanMonths: number;
    readonly now?: Date;
  }): AssetLife {
    const expiry = AssetRules.expiryOf({
      acquisitionDate: options.acquisitionDate,
      lifespanMonths: options.lifespanMonths,
    });
    if (expiry === null) return AssetLife.unknown;
    const today = options.now ?? new Date();
    if (expiry.getTime() <= today.getTime()) return AssetLife.expired;
    if (expiry.getTime() - today.getTime() <= AssetRules.warnWithin.inMilliseconds) {
      return AssetLife.nearingEnd;
    }
    return AssetLife.healthy;
  }

  /// الأيام المتبقية على انقضاء العمر — سالبة إن انقضى، و`null` إن لم يُحسب.
  static daysLeft(options: {
    readonly acquisitionDate: string;
    readonly lifespanMonths: number;
    readonly now?: Date;
  }): number | null {
    const expiry = AssetRules.expiryOf({
      acquisitionDate: options.acquisitionDate,
      lifespanMonths: options.lifespanMonths,
    });
    if (expiry === null) return null;
    const today = options.now ?? new Date();
    const diffMs =
      Date.UTC(expiry.getFullYear(), expiry.getMonth(), expiry.getDate()) -
      Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.trunc(diffMs / 86_400_000);
  }

  /// الباركود المطبوع على الأصل: رقمه التسلسلي إن وُجد، وإلا معرّف مشتقّ ثابت.
  ///
  /// لا يُترك بلا رمز: أصلٌ بلا باركود لا يُجرد بالماسح، وإدخال اسمه يدويًا في
  /// جردٍ ميداني هو ما يجعل الجرد يستغرق يومًا بدل ساعة.
  static barcodeOf(options: {
    readonly id: string;
    readonly serialNumber: string;
  }): string {
    const serial = options.serialNumber.trim();
    if (serial.length > 0) return serial;
    // المعرّف الداخلي طويل؛ يُختصر بآخر ثمانية محارف وهي الأكثر تمايزًا.
    const tail =
      options.id.length <= 8 ? options.id : options.id.substring(options.id.length - 8);
    return `AST-${tail.toUpperCase()}`;
  }
}

export interface AssetDraftOptions {
  readonly name: string;
  readonly quantity?: number;
  readonly serial?: string;
  readonly value?: number;
  readonly lifespanMonths?: number;
}

/// سطر أصل في دفعة إدخال — بلا ارتباط بجدول، فيُختبر وحده.
export class AssetDraft {
  readonly name: string;
  readonly quantity: number;
  readonly serial: string;
  readonly value: number;
  readonly lifespanMonths: number;

  constructor(options: AssetDraftOptions) {
    this.name = options.name;
    this.quantity = options.quantity ?? 1;
    this.serial = options.serial ?? '';
    this.value = options.value ?? 0;
    this.lifespanMonths = options.lifespanMonths ?? 0;
  }
}
