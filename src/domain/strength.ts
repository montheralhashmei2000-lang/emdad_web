// MISSING: lib/domain/strength.dart
// بديل هيكلي أدنى لحاسبة القوة اليومية (مطلوب لتوقيع StockForecasting.currentStrength) دون اختراع منطق حساب القوة.

export class StrengthRecord {
  readonly unitId: string;
  readonly campId: string;
  readonly date: string;
  readonly total: number;
  readonly mode: string;

  constructor({
    unitId,
    campId = '',
    date,
    total = 0,
    mode = 'detail',
  }: {
    readonly unitId: string;
    readonly campId?: string;
    readonly date: string;
    readonly total?: number;
    readonly mode?: string;
  }) {
    this.unitId = unitId;
    this.campId = campId;
    this.date = date;
    this.total = total;
    this.mode = mode;
  }
}

export class UnitNode {
  readonly id: string;
  readonly isCamp: boolean;

  constructor({
    id,
    isCamp = false,
  }: {
    readonly id: string;
    readonly isCamp?: boolean;
  }) {
    this.id = id;
    this.isCamp = isCamp;
  }
}

// MISSING: lib/domain/strength.dart
export enum StrengthSource {
  campRecord = 'campRecord',
}

export interface CampStrengthTotal {
  readonly total: number;
  readonly source?: StrengthSource;
  readonly unitsCounted?: number;
}

export class StrengthCalculator {
  readonly records: readonly StrengthRecord[];
  readonly units: readonly UnitNode[];

  constructor({
    records,
    units,
  }: {
    readonly records: readonly StrengthRecord[];
    readonly units: readonly UnitNode[];
  }) {
    this.records = records;
    this.units = units;
  }

  // MISSING: lib/domain/strength.dart
  campStrengthOn(_campId: string, _date: string): CampStrengthTotal {
    return { total: 0 };
  }

  // MISSING: lib/domain/strength.dart
  unitStrengthOn(_unitId: string, _date: string): number {
    return 0;
  }

  // MISSING: lib/domain/strength.dart
  facilityStrengthOn(_facilityId: string, _date: string): number {
    return 0;
  }
}
