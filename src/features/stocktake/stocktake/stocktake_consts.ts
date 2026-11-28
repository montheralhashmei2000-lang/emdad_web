import type { ReactNode } from 'react';
import { nf } from '../../../core/ui/imd_format';
import { ImdTone } from '../../../core/ui/imd_widgets';
import type { Stocktake, StocktakeLine } from '../../../data/db/app_database';
import type { ItemUnit } from '../../../data/repos/catalog_repo';

export const stocktakeTypes: Readonly<Record<string, string>> = {
  FULL: 'جرد كامل',
  PARTIAL: 'جرد جزئي (تصنيف)',
  SURPRISE: 'جرد مفاجئ',
  CYCLE: 'جرد دوري',
};

export const stocktakeStatuses: Readonly<Record<string, string>> = {
  COUNTING: 'قيد التنفيذ',
  CLOSED: 'معتمد ومغلق',
  CANCELLED: 'ملغى',
};

export function stocktakeStatusTone(s: string): ImdTone {
  switch (s) {
    case 'COUNTING':
      return ImdTone.pend;
    case 'CLOSED':
      return ImdTone.ok;
    case 'CANCELLED':
      return ImdTone.off;
    default:
      return ImdTone.code;
  }
}

export const stocktakeReasons: readonly string[] = [
  '',
  'تلف',
  'فقد / عجز',
  'خطأ في الإدخال',
  'حركة غير مسجلة',
  'خطأ في وحدة القياس',
  'زيادة غير مبررة',
  'أخرى',
];

export const stocktakeDecisions: Readonly<Record<string, string>> = {
  ADJUST: 'تسوية الرصيد',
  IGNORE: 'تجاهل الفرق',
  RECOUNT: 'إعادة العد',
};

export function dartRound3(n: number): number {
  const scaled = n * 1000;
  const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
  const v = rounded / 1000;
  return v === 0 ? 0 : v;
}

/// الفرق بإشارته كما في `SG()`.
export function stocktakeSg(n: number): string {
  const v = dartRound3(n);
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${nf(Math.abs(v))}`;
}

export type StocktakeAnalysisEdit = readonly [reason: string, decision: string];

export interface StocktakeAnalysisState {
  readonly order: Stocktake | null;
  readonly canWrite: boolean;
  readonly cur: string;
  readonly lines: readonly StocktakeLine[];
  readonly onlyVar: boolean;
  readonly setOnlyVar: (value: boolean) => void;
  readonly varOf: (line: StocktakeLine) => number | null;
  readonly unitsOf: (line: StocktakeLine) => ItemUnit[];
  readonly orderPicker: (opts: { readonly onlyOpen: boolean }) => ReactNode;
  readonly printOrder: (
    mode: string,
    opts?: {
      readonly order?: Stocktake;
      readonly lines?: readonly StocktakeLine[];
    },
  ) => Promise<void>;
  readonly saveAnalysis: (
    edits: Readonly<Record<string, StocktakeAnalysisEdit>>,
  ) => Promise<void>;
}
