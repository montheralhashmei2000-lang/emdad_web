// MISSING: lib/core/print/destruction_print.dart (المرحلة 18)
// بديل صوري أدنى لطباعة محضر الإتلاف دون اختراع قالب طباعة أو منطق.

import type { AppDatabase, Item } from '../../data/db/app_database';
import type { DestructionDoc } from '../../data/repos/destructions_repo';
import { PrintDoc } from './document_pdf';

export class DestructionPrint {
  private constructor() {}

  // MISSING: lib/core/print/destruction_print.dart
  static docOf(
    _doc: DestructionDoc,
    _options?: {
      readonly items?: Readonly<Record<string, Item>>;
    },
  ): PrintDoc {
    return new PrintDoc({ title: '' });
  }

  // MISSING: lib/core/print/destruction_print.dart
  static async print(_db: AppDatabase, _doc: DestructionDoc): Promise<void> {}
}
