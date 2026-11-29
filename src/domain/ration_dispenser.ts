/// محرّك صرف مكوّنات الوجبة (Smart BOM Dispenser): من قائمة مكوّنات الوجبة وعدد
/// حاضريها إلى ما يُخصم من المستودع — مع البدائل، والأصناف الحرجة، وترحيل الكسور.
///
/// **التقييم هنا والخصم في المستودع.** هذا الملف لا يلمس قاعدة: يأخذ أرصدةً ومرحَّلات
/// ويعيد خطة خصم. والخصم الفعلي سندُ صرفٍ إلى المطبخ يكتبه `MealDispatchRepo` في
/// معاملةٍ واحدة بعد إعادة التقييم داخلها — فالرصيد الذي حُكم عليه هو الرصيد
/// الذي خُصم منه.
///
/// **ثلاثة فروق عن النموذج المرجعي في خطة التطوير، كلها في صالح الدفتر:**
/// • **رصيدٌ جارٍ لا رصيدٌ لكل سطر:** سطران من الصنف نفسه (أو صنفٌ هو بديلُ
///   غيره) كانا يُفحصان كلٌّ بالرصيد كاملًا فيُعتمد ما لا يوجد.
/// • **البديل يستكمل ولا يستبدل:** سمكٌ يكفي ثلثي القوة يُصرف ويُستكمل الثلث
///   تونة، بدل ترك السمك في المستودع وصرف التونة كلها ([DispensePolicy.mixSubstitute]).
/// • **الكسور تُرحَّل** إن كان الصرف بالعبوات الكاملة ([FractionCarry]).

import { CarrySettlement, FractionCarry } from './unit_carry';

function dartRound(v: number): number {
  const r = v < 0 ? -Math.round(-v) : Math.round(v);
  return r === 0 ? 0 : r;
}

/// بأي وحدةٍ يُكتب سطر سند الصرف.
export enum DispenseUnitMode {
  /// حسب السياسة: عبوات كاملة إن فُعّلت، وإلا وحدة الأساس.
  auto = 'auto',

  /// وحدة الأساس لكل صنف (جم، علبة، لتر…).
  base = 'base',

  /// الوحدة الافتراضية للصنف (وحدة التقارير إن عُيّنت، وإلا أكبر وحداته).
  itemDefault = 'itemDefault',
}

export const dispenseUnitModeLabels: Readonly<Record<DispenseUnitMode, string>> = {
  [DispenseUnitMode.auto]: 'تلقائي (حسب السياسة)',
  [DispenseUnitMode.base]: 'الوحدة الأساسية',
  [DispenseUnitMode.itemDefault]: 'الوحدة الافتراضية للصنف',
};

export function dispenseUnitModeLabel(mode: DispenseUnitMode): string {
  return dispenseUnitModeLabels[mode];
}

/// سياسة الصرف — تُحفظ في الإعداد المزامَن `rationPolicy`.
export class DispensePolicy {
  /// نسبة الهدر المحسوبة فوق الحاجة (٪).
  readonly wastePct: number;

  /// التكميلي الناقص يُصرف منه المتاح ولا يوقف الوجبة.
  readonly allowPartialNonCritical: boolean;

  /// يُصرف المتاح من الأصل ويُستكمل العجز بالبديل.
  readonly mixSubstitute: boolean;

  /// الصرف بالعبوات الكاملة وترحيل الكسور.
  readonly wholePacks: boolean;

  /// أيام الكفاية لحدّ إعادة الطلب الديناميكي، وأيام حدّ الخطر.
  readonly supplyDays: number;
  readonly criticalDays: number;

  /// تجاوز الاستحقاق اليومي حتى هذه النسبة تنبيهٌ بمبرر، وفوقها قفلٌ بتوقيع.
  readonly softExcessPct: number;

  /// حدّا مؤشر الانحراف (٪).
  readonly tolerancePct: number;
  readonly underPct: number;

  constructor({
    wastePct = 0,
    allowPartialNonCritical = true,
    mixSubstitute = true,
    wholePacks = false,
    supplyDays = 7,
    criticalDays = 3,
    softExcessPct = 10,
    tolerancePct = 5,
    underPct = 15,
  }: {
    readonly wastePct?: number;
    readonly allowPartialNonCritical?: boolean;
    readonly mixSubstitute?: boolean;
    readonly wholePacks?: boolean;
    readonly supplyDays?: number;
    readonly criticalDays?: number;
    readonly softExcessPct?: number;
    readonly tolerancePct?: number;
    readonly underPct?: number;
  } = {}) {
    this.wastePct = wastePct;
    this.allowPartialNonCritical = allowPartialNonCritical;
    this.mixSubstitute = mixSubstitute;
    this.wholePacks = wholePacks;
    this.supplyDays = supplyDays;
    this.criticalDays = criticalDays;
    this.softExcessPct = softExcessPct;
    this.tolerancePct = tolerancePct;
    this.underPct = underPct;
  }

  static readonly defaults = new DispensePolicy();

  get wasteFraction(): number {
    return Number.isNaN(this.wastePct) || this.wastePct < 0 ? 0 : this.wastePct / 100;
  }

  /// تحقّق قبل الحفظ.
  validate(): string | null {
    if (this.wastePct < 0 || this.wastePct > 50) return 'نسبة الهدر بين ٠ و٥٠٪';
    if (this.supplyDays < 1 || this.supplyDays > 90) return 'أيام الكفاية بين ١ و٩٠';
    if (this.criticalDays < 0 || this.criticalDays >= this.supplyDays) {
      return 'أيام الخطر أقل من أيام الكفاية';
    }
    if (this.softExcessPct < 0 || this.softExcessPct > 100) return 'هامش التجاوز بين ٠ و١٠٠٪';
    if (this.tolerancePct < 0 || this.underPct < this.tolerancePct) {
      return 'حدّ النقص لا يقل عن هامش المعيار';
    }
    return null;
  }

  toMap(): Record<string, unknown> {
    return {
      wastePct: this.wastePct,
      allowPartialNonCritical: this.allowPartialNonCritical,
      mixSubstitute: this.mixSubstitute,
      wholePacks: this.wholePacks,
      supplyDays: this.supplyDays,
      criticalDays: this.criticalDays,
      softExcessPct: this.softExcessPct,
      tolerancePct: this.tolerancePct,
      underPct: this.underPct,
    };
  }

  /// قراءةٌ متسامحة: مفتاحٌ مفقود أو تالف يأخذ قيمته الافتراضية.
  static fromMap(m: Record<string, unknown>): DispensePolicy {
    const d = (k: string, def: number): number => {
      const v = m[k];
      let x: number;
      if (typeof v === 'number') {
        x = v;
      } else {
        const s = `${v ?? ''}`.trim();
        x = s.length === 0 ? Number.NaN : Number(s);
      }
      return Number.isNaN(x) ? def : x;
    };

    const b = (k: string, def: boolean): boolean =>
      typeof m[k] === 'boolean' ? (m[k] as boolean) : def;

    const p = new DispensePolicy({
      wastePct: d('wastePct', 0),
      allowPartialNonCritical: b('allowPartialNonCritical', true),
      mixSubstitute: b('mixSubstitute', true),
      wholePacks: b('wholePacks', false),
      supplyDays: dartRound(d('supplyDays', 7)),
      criticalDays: dartRound(d('criticalDays', 3)),
      softExcessPct: d('softExcessPct', 10),
      tolerancePct: d('tolerancePct', 5),
      underPct: d('underPct', 15),
    });
    // إعدادٌ وارد بقيمٍ خارج المدى لا يُعمل به: الافتراضي أسلم من حدٍّ مقلوب.
    return p.validate() === null ? p : DispensePolicy.defaults;
  }

  copyWith({
    wastePct,
    allowPartialNonCritical,
    mixSubstitute,
    wholePacks,
    supplyDays,
    criticalDays,
    softExcessPct,
    tolerancePct,
    underPct,
  }: {
    readonly wastePct?: number;
    readonly allowPartialNonCritical?: boolean;
    readonly mixSubstitute?: boolean;
    readonly wholePacks?: boolean;
    readonly supplyDays?: number;
    readonly criticalDays?: number;
    readonly softExcessPct?: number;
    readonly tolerancePct?: number;
    readonly underPct?: number;
  }): DispensePolicy {
    return new DispensePolicy({
      wastePct: wastePct ?? this.wastePct,
      allowPartialNonCritical: allowPartialNonCritical ?? this.allowPartialNonCritical,
      mixSubstitute: mixSubstitute ?? this.mixSubstitute,
      wholePacks: wholePacks ?? this.wholePacks,
      supplyDays: supplyDays ?? this.supplyDays,
      criticalDays: criticalDays ?? this.criticalDays,
      softExcessPct: softExcessPct ?? this.softExcessPct,
      tolerancePct: tolerancePct ?? this.tolerancePct,
      underPct: underPct ?? this.underPct,
    });
  }
}

/// مكوّن وجبة كما يحتاجه المحرّك — الكميات **بوحدة الأساس**.
export class BomItemEntry {
  readonly itemId: string;
  readonly itemName: string;
  readonly unit: string;
  readonly qtyPerPerson: number;

  /// رصيد الصنف في المستودع قبل هذه الوجبة. سطران للصنف نفسه يحملان الرقم
  /// نفسه، والمحرّك يخصم منه جاريًا.
  readonly currentStock: number;
  readonly isCritical: boolean;
  readonly substituteItemId: string | null;
  readonly substituteItemName: string | null;
  readonly substituteUnit: string | null;
  readonly substituteQtyPerPerson: number | null;
  readonly substituteStock: number | null;

  /// المرحَّل للجهة من الصنف (وبديله) قبل هذا الصرف.
  readonly carryIn: number;
  readonly substituteCarryIn: number;

  /// عبوة الصرف ومعاملها — للصرف بالعبوات الكاملة.
  readonly packFactor: number;
  readonly packUnit: string;
  readonly substitutePackFactor: number;
  readonly substitutePackUnit: string;

  constructor({
    itemId,
    itemName,
    unit,
    qtyPerPerson,
    currentStock,
    isCritical = true,
    substituteItemId = null,
    substituteItemName = null,
    substituteUnit = null,
    substituteQtyPerPerson = null,
    substituteStock = null,
    carryIn = 0,
    packFactor = 1,
    packUnit = '',
    substituteCarryIn = 0,
    substitutePackFactor = 1,
    substitutePackUnit = '',
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unit: string;
    readonly qtyPerPerson: number;
    readonly currentStock: number;
    readonly isCritical?: boolean;
    readonly substituteItemId?: string | null;
    readonly substituteItemName?: string | null;
    readonly substituteUnit?: string | null;
    readonly substituteQtyPerPerson?: number | null;
    readonly substituteStock?: number | null;
    readonly carryIn?: number;
    readonly packFactor?: number;
    readonly packUnit?: string;
    readonly substituteCarryIn?: number;
    readonly substitutePackFactor?: number;
    readonly substitutePackUnit?: string;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unit = unit;
    this.qtyPerPerson = qtyPerPerson;
    this.currentStock = currentStock;
    this.isCritical = isCritical;
    this.substituteItemId = substituteItemId;
    this.substituteItemName = substituteItemName;
    this.substituteUnit = substituteUnit;
    this.substituteQtyPerPerson = substituteQtyPerPerson;
    this.substituteStock = substituteStock;
    this.carryIn = carryIn;
    this.packFactor = packFactor;
    this.packUnit = packUnit;
    this.substituteCarryIn = substituteCarryIn;
    this.substitutePackFactor = substitutePackFactor;
    this.substitutePackUnit = substitutePackUnit;
  }

  get hasSubstitute(): boolean {
    return (
      this.substituteItemId !== null &&
      this.substituteItemId.length > 0 &&
      (this.substituteQtyPerPerson ?? 0) > 0 &&
      this.substituteStock !== null
    );
  }
}

/// نوع الخصم.
export enum DeductionKind {
  /// صرفٌ معياري كامل.
  full = 'full',

  /// بديلٌ تلقائي (كاملًا أو مستكملًا).
  substitute = 'substitute',

  /// المتاح من صنفٍ تكميلي ناقص.
  partial = 'partial',

  /// كله مرحَّل: الحاجة دون عبوةٍ كاملة.
  carried = 'carried',
}

export const deductionKindLabels: Readonly<Record<DeductionKind, string>> = {
  [DeductionKind.full]: 'معياري',
  [DeductionKind.substitute]: 'بديل تلقائي',
  [DeductionKind.partial]: 'جزئي — تكميلي',
  [DeductionKind.carried]: 'مرحَّل',
};

export function deductionKindLabel(kind: DeductionKind): string {
  return deductionKindLabels[kind];
}

export class PlannedDeduction {
  readonly itemId: string;
  readonly itemName: string;
  readonly unit: string;

  /// حاجة الوجبة من الصنف (مع الهدر) قبل المرحَّل.
  readonly requiredQty: number;
  readonly actualDeducted: number;
  readonly newStock: number;
  readonly note: string;
  readonly isSubstituted: boolean;
  readonly kind: DeductionKind;
  readonly isCritical: boolean;

  /// الصنف الأصلي الذي صُرف هذا بديلًا عنه.
  readonly substituteForId: string;
  readonly substituteForName: string;
  readonly carryIn: number;
  readonly carryOut: number;
  readonly packs: number;
  readonly packUnit: string;

  constructor({
    itemId,
    itemName,
    unit,
    requiredQty,
    actualDeducted,
    newStock,
    note,
    isSubstituted,
    kind = DeductionKind.full,
    isCritical = true,
    substituteForId = '',
    substituteForName = '',
    carryIn = 0,
    carryOut = 0,
    packs = 0,
    packUnit = '',
  }: {
    readonly itemId: string;
    readonly itemName: string;
    readonly unit: string;
    readonly requiredQty: number;
    readonly actualDeducted: number;
    readonly newStock: number;
    readonly note: string;
    readonly isSubstituted: boolean;
    readonly kind?: DeductionKind;
    readonly isCritical?: boolean;
    readonly substituteForId?: string;
    readonly substituteForName?: string;
    readonly carryIn?: number;
    readonly carryOut?: number;
    readonly packs?: number;
    readonly packUnit?: string;
  }) {
    this.itemId = itemId;
    this.itemName = itemName;
    this.unit = unit;
    this.requiredQty = requiredQty;
    this.actualDeducted = actualDeducted;
    this.newStock = newStock;
    this.note = note;
    this.isSubstituted = isSubstituted;
    this.kind = kind;
    this.isCritical = isCritical;
    this.substituteForId = substituteForId;
    this.substituteForName = substituteForName;
    this.carryIn = carryIn;
    this.carryOut = carryOut;
    this.packs = packs;
    this.packUnit = packUnit;
  }

  /// نسخةٌ بكمية صرفٍ أخرى (تعديل الأمين) — يُسقط العبوات لأن الكمية لم تعد
  /// عددًا صحيحًا منها، ويُبقي المرحَّل كما حُسب.
  withQty(qty: number, { note }: { readonly note: string }): PlannedDeduction {
    return new PlannedDeduction({
      itemId: this.itemId,
      itemName: this.itemName,
      unit: this.unit,
      requiredQty: this.requiredQty,
      actualDeducted: qty,
      newStock: SmartRationDispenserLogic.round3(this.newStock + this.actualDeducted - qty),
      note,
      isSubstituted: this.isSubstituted,
      kind: this.kind,
      isCritical: this.isCritical,
      substituteForId: this.substituteForId,
      substituteForName: this.substituteForName,
      carryIn: this.carryIn,
      carryOut: this.carryOut,
      packs: 0,
      packUnit: this.packUnit,
    });
  }
}

export class RationDispenseEvaluation {
  readonly canProceed: boolean;
  readonly deductions: readonly PlannedDeduction[];
  readonly criticalErrors: readonly string[];
  readonly warnings: readonly string[];

  constructor({
    canProceed,
    deductions,
    criticalErrors,
    warnings,
  }: {
    readonly canProceed: boolean;
    readonly deductions: readonly PlannedDeduction[];
    readonly criticalErrors: readonly string[];
    readonly warnings: readonly string[];
  }) {
    this.canProceed = canProceed;
    this.deductions = deductions;
    this.criticalErrors = criticalErrors;
    this.warnings = warnings;
  }

  /// ما يُخصم من كل صنف بعد جمع سطوره — عليه يُبنى سند الصرف.
  get totalsByItem(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const d of this.deductions) {
      if (d.actualDeducted <= 0) continue;
      out[d.itemId] = (out[d.itemId] ?? 0) + d.actualDeducted;
    }
    const rounded: Record<string, number> = {};
    for (const [k, v] of Object.entries(out)) {
      rounded[k] = SmartRationDispenserLogic.round3(v);
    }
    return rounded;
  }

  /// المرحَّل بعد الصرف لكل صنفٍ مسّه — آخر قيمةٍ له.
  get carryOutByItem(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const d of this.deductions) {
      out[d.itemId] = d.carryOut;
    }
    return out;
  }

  get hasSubstitutions(): boolean {
    return this.deductions.some((d) => d.isSubstituted);
  }

  /// نسخةٌ بكمياتٍ عدّلها الأمين: كل صنفٍ في [edits] تُوزَّع كميته الجديدة على
  /// سطوره بنسبة ما كان. صنفٌ ليس في الصرف يُتجاهل (الإضافة ليست تعديلًا).
  withEdits(edits: Record<string, number>): RationDispenseEvaluation {
    if (Object.keys(edits).length === 0) return this;
    const totals = this.totalsByItem;
    const out: PlannedDeduction[] = [];
    for (const d of this.deductions) {
      const want = edits[d.itemId];
      const total = totals[d.itemId] ?? 0;
      if (
        want === undefined ||
        total <= 0 ||
        d.actualDeducted <= 0 ||
        Math.abs(want - total) < 1e-9
      ) {
        out.push(d);
        continue;
      }
      const q = SmartRationDispenserLogic.round3((want * d.actualDeducted) / total);
      out.push(d.withQty(q, { note: `${d.note} — كمية معدّلة يدويًا` }));
    }
    return new RationDispenseEvaluation({
      canProceed: this.canProceed,
      deductions: out,
      criticalErrors: this.criticalErrors,
      warnings: this.warnings,
    });
  }
}

export class SmartRationDispenserLogic {
  private constructor() {}

  /// تقريبٌ لثلاث منازل (جرام/مل) بلا تحويلٍ إلى نص.
  static round3(val: number): number {
    return dartRound(val * 1000) / 1000;
  }

  /// تقييم مكوّنات الوجبة قبل الخصم الفعلي من المستودع.
  ///
  /// [wastePercentage] كسرٌ (٠٫٠٥ = ٥٪) كما في النموذج المرجعي. و[policy] يضيف
  /// الاستكمال بالبديل والعبوات الكاملة؛ وبلا تمريره يسلك المحرّك سلوك المرجع
  /// مع الرصيد الجاري.
  ///
  /// [addCarried] `false` ⇒ المرحَّل لا يدخل هذا الصرف ويبقى للجهة (ويُضاف إليه
  /// فرق تقريب العبوات): الشاشة تعرض ما تجمّع منه عبواتٍ كاملة ويقرّر الأمين
  /// إضافته («إضافة وتصفير الكسور») بدل أن يُضاف خفيةً.
  static evaluateMealBom({
    bomItems,
    headcount,
    wastePercentage = 0.0,
    allowPartialNonCritical = true,
    policy = null,
    addCarried = true,
  }: {
    readonly bomItems: readonly BomItemEntry[];
    readonly headcount: number;
    readonly wastePercentage?: number;
    readonly allowPartialNonCritical?: boolean;
    readonly policy?: DispensePolicy | null;
    readonly addCarried?: boolean;
  }): RationDispenseEvaluation {
    if (bomItems.length === 0) {
      throw new RangeError('لا توجد مكونات (BOM) معرّفة لهذه الوجبة.');
    }
    const mix = policy?.mixSubstitute ?? false;
    const wholePacks = policy?.wholePacks ?? false;
    const persons = headcount <= 0 ? 0.0 : headcount;
    const waste = wastePercentage < 0 ? 0.0 : wastePercentage;

    const deductions: PlannedDeduction[] = [];
    const criticalErrors: string[] = [];
    const warnings: string[] = [];

    // الرصيد الجاري والمرحَّل المستهلَك: الصنف يُرى مرةً واحدة مهما تكرّر.
    const remaining = new Map<string, number>();
    const carryUsed = new Set<string>();
    const stockOf = (id: string, initial: number): number => {
      const existing = remaining.get(id);
      if (existing !== undefined) return existing;
      remaining.set(id, initial);
      return initial;
    };
    const takeCarry = (id: string, carry: number): number => {
      if (carryUsed.has(id)) return 0;
      carryUsed.add(id);
      return carry;
    };

    /// يخصم [need] من [id] ويسجّل السطر؛ يعيد ما خُصم.
    const settle = ({
      id,
      name,
      unit,
      need,
      initialStock,
      carry,
      pack,
      packUnit,
      kind,
      critical,
      note,
      forId = '',
      forName = '',
      settleCarry = true,
    }: {
      readonly id: string;
      readonly name: string;
      readonly unit: string;
      readonly need: number;
      readonly initialStock: number;
      readonly carry: number;
      readonly pack: number;
      readonly packUnit: string;
      readonly kind: DeductionKind;
      readonly critical: boolean;
      readonly note: string;
      readonly forId?: string;
      readonly forName?: string;
      readonly settleCarry?: boolean;
    }): PlannedDeduction => {
      const avail = stockOf(id, initialStock);
      const carryIn = settleCarry && addCarried ? takeCarry(id, carry) : 0.0;
      const settled = FractionCarry.settle({
        need,
        carryIn,
        available: avail,
        packFactor: pack,
        wholePacks,
      });
      // في مسار العجز لا يُرحَّل فرق التقريب ولا يُسوّى المرحَّل القديم: العجز
      // يُبلَّغ تحذيرًا لا دَينًا، والمرحَّل السابق يبقى كما كان للصرف التالي.
      let s: CarrySettlement;
      if (!settleCarry) {
        s = new CarrySettlement({
          issuedBase: settled.issuedBase,
          carryOut: carryUsed.has(id) ? 0 : SmartRationDispenserLogic.round3(carry),
          packs: settled.packs,
          addedWholeUnit: false,
        });
      } else if (!addCarried) {
        // المرحَّل السابق يبقى كما هو ويُضاف إليه فرق تقريب هذا الصرف.
        s = new CarrySettlement({
          issuedBase: settled.issuedBase,
          carryOut: SmartRationDispenserLogic.round3(settled.carryOut + takeCarry(id, carry)),
          packs: settled.packs,
          addedWholeUnit: false,
        });
      } else {
        s = settled;
      }
      const nextStock = SmartRationDispenserLogic.round3(avail - s.issuedBase);
      remaining.set(id, nextStock);
      let finalNote = note;
      let finalKind = kind;
      if (s.addedWholeUnit) {
        warnings.push(
          `أُضيفت عبوةٌ كاملة (${packUnit.length === 0 ? unit : packUnit}) من «${name}» تراكمت من الكسور المرحّلة — صُفّر ما يقابلها`,
        );
        finalNote = `${finalNote} — أُضيفت عبوة من المرحَّل`;
      }
      if (s.issuedBase <= 0 && s.carryOut > 0) finalKind = DeductionKind.carried;
      if (s.carryOut > 0 && wholePacks) {
        finalNote = `${finalNote} — مرحَّل ${SmartRationDispenserLogic.round3(s.carryOut)} ${unit}`;
      }
      const d = new PlannedDeduction({
        itemId: id,
        itemName: name,
        unit,
        requiredQty: need,
        actualDeducted: s.issuedBase,
        newStock: nextStock,
        note: finalNote,
        isSubstituted: kind === DeductionKind.substitute,
        kind: finalKind,
        isCritical: critical,
        substituteForId: forId,
        substituteForName: forName,
        carryIn,
        carryOut: s.carryOut,
        packs: s.packs,
        packUnit,
      });
      deductions.push(d);
      return d;
    };

    for (const item of bomItems) {
      const totalRequired = SmartRationDispenserLogic.round3(
        item.qtyPerPerson * persons * (1 + waste),
      );
      if (totalRequired <= 0) continue;
      const available = stockOf(item.itemId, item.currentStock);

      // الحالة ١: الرصيد الأصلي كافٍ.
      if (available + 1e-9 >= totalRequired) {
        settle({
          id: item.itemId,
          name: item.itemName,
          unit: item.unit,
          need: totalRequired,
          initialStock: item.currentStock,
          carry: item.carryIn,
          pack: item.packFactor,
          packUnit: item.packUnit,
          kind: DeductionKind.full,
          critical: item.isCritical,
          note: 'صرف معياري كامل',
        });
        continue;
      }

      // الحالة ٢: الأصل لا يكفي ⇒ البديل، استكمالًا أو استبدالًا.
      if (item.hasSubstitute) {
        const subId = item.substituteItemId!;
        const subName = item.substituteItemName ?? subId;
        const subUnit = item.substituteUnit ?? item.unit;
        const subAvail = stockOf(subId, item.substituteStock!);
        const fullSub = SmartRationDispenserLogic.round3(
          item.substituteQtyPerPerson! * persons * (1 + waste),
        );
        const useOriginal = mix && available > 1e-9 ? available : 0.0;
        const deficitShare = (totalRequired - useOriginal) / totalRequired;
        const subRequired = SmartRationDispenserLogic.round3(fullSub * deficitShare);
        if (subRequired > 0 && subAvail + 1e-9 >= subRequired) {
          if (useOriginal > 0) {
            settle({
              id: item.itemId,
              name: item.itemName,
              unit: item.unit,
              need: SmartRationDispenserLogic.round3(useOriginal),
              initialStock: item.currentStock,
              carry: item.carryIn,
              pack: item.packFactor,
              packUnit: item.packUnit,
              kind: DeductionKind.full,
              critical: item.isCritical,
              note: 'صرف المتاح من الأصل واستُكمل العجز بالبديل',
              settleCarry: false,
            });
          }
          const d = settle({
            id: subId,
            name: subName,
            unit: subUnit,
            need: subRequired,
            initialStock: item.substituteStock!,
            carry: item.substituteCarryIn,
            pack: item.substitutePackFactor,
            packUnit: item.substitutePackUnit,
            kind: DeductionKind.substitute,
            critical: item.isCritical,
            note: `صرف كبديل تلقائي عن (${item.itemName})`,
            forId: item.itemId,
            forName: item.itemName,
          });
          warnings.push(
            useOriginal > 0
              ? `استُكمل عجز (${item.itemName}) بالبديل (${d.itemName}) بكمية ${subRequired} ${subUnit}`
              : `تم استبدال (${item.itemName}) بالبديل (${d.itemName}) بكمية ${subRequired} ${subUnit}`,
          );
          continue;
        }
      }

      // الحالة ٣: لا بديل يكفي ⇒ حرجٌ يوقف، وتكميليٌّ يُصرف منه المتاح.
      const deficit = SmartRationDispenserLogic.round3(totalRequired - available);
      const partialOk = policy?.allowPartialNonCritical ?? allowPartialNonCritical;
      if (!item.isCritical && partialOk) {
        if (available > 1e-9) {
          settle({
            id: item.itemId,
            name: item.itemName,
            unit: item.unit,
            need: SmartRationDispenserLogic.round3(available),
            initialStock: item.currentStock,
            carry: item.carryIn,
            pack: item.packFactor,
            packUnit: item.packUnit,
            kind: DeductionKind.partial,
            critical: false,
            note: `صرف جزئي للمتاح (عجز غير حرج: ${deficit} ${item.unit})`,
            settleCarry: false,
          });
        }
        warnings.push(
          `نقص في صنف تكميلي غير حرج (${item.itemName}): المطلوب ${totalRequired}، اعتُمد المتاح فقط (${SmartRationDispenserLogic.round3(available)})`,
        );
      } else {
        criticalErrors.push(
          `عجز أساسي في (${item.itemName}): المطلوب ${totalRequired} ${item.unit}، المتوفر ${SmartRationDispenserLogic.round3(available)} ${item.unit} (العجز: ${deficit})`,
        );
      }
    }

    return new RationDispenseEvaluation({
      canProceed: criticalErrors.length === 0,
      deductions,
      criticalErrors,
      warnings,
    });
  }
}
