// MISSING: lib/features/daily/official_ration_dialogs.dart (المرحلة 14)
// بديل صوري أدنى لحوار احتساب الطلبية من المعيار دون اختراع واجهة أو منطق.

import type { RationPlanConfig, RationSource } from '../../domain/official_rations';

export interface OfficialOrderRequest {
  readonly source: RationSource;
  readonly config: RationPlanConfig;
  readonly headcount: number;
  readonly days: number;
}

// MISSING: lib/features/daily/official_ration_dialogs.dart
export async function askOfficialOrder(
  _cfg: RationPlanConfig,
): Promise<OfficialOrderRequest | null> {
  return null;
}
