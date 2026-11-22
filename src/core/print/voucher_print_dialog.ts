// MISSING: lib/core/print/voucher_print_dialog.dart (المرحلة 18)
// بديل صوري أدنى لحوار خيارات طباعة السند دون اختراع منطق.

import type { AppDatabase } from '../../data/db/app_database';
import type { VoucherKind } from './voucher_print';

// MISSING: lib/core/print/voucher_print_dialog.dart
export class VoucherPrintOptions {
  constructor(readonly raw: Record<string, unknown> = {}) {}
}

// MISSING: lib/core/print/voucher_print_dialog.dart
export async function askVoucherPrint(
  _db: AppDatabase,
  _kind: VoucherKind,
  _opts?: { readonly afterSave?: boolean },
): Promise<VoucherPrintOptions | null> {
  return null;
}
