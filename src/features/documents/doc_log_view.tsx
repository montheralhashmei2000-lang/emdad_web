// MISSING: lib/features/documents/doc_log_view.dart (المرحلة 11)
// بديل صوري أدنى لعرض سجل المستندات دون اختراع منطق سجل أو تعديل.

import type { ReactNode } from 'react';
import type { DocKind, DocumentSummary } from '../../data/repos/documents_repo';

export interface DocLogViewProps {
  readonly kinds: ReadonlySet<DocKind> | readonly DocKind[];
  readonly embedded?: boolean;
  readonly extraActions?: (
    doc: DocumentSummary,
    reload: () => Promise<void>,
  ) => readonly ReactNode[];
}

// MISSING: lib/features/documents/doc_log_view.dart
export function DocLogView(_props: DocLogViewProps) {
  return null;
}
