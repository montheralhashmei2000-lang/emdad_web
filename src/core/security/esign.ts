// MISSING: lib/core/security/esign.dart (مرحلة لاحقة)
// بديل صوري أدنى لخدمة التوقيع الإلكتروني دون اختراع منطق تشفير أو توقيع.

import type { AppDatabase } from '../../data/db/app_database';

export class ESign {
  constructor(readonly db: AppDatabase) {}

  // MISSING: lib/core/security/esign.dart
  async sign(_options: {
    readonly docRef: string;
    readonly payload: Record<string, unknown>;
  }): Promise<string | null> {
    return null;
  }
}
