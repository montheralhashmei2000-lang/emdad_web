import { nf } from '../../../core/ui/imd_format';
import { ImdTone } from '../../../core/ui/imd_widgets';
import type { Item } from '../../../data/db/app_database';
import { DocKind } from '../../../data/repos/documents_repo';
import type { EditCheck } from '../../../domain/document_edit';

/// أنواع السندات المعروضة في السجل.
export class DocLogType {
  readonly kind: DocKind;
  readonly label: string;
  readonly icon: string;

  /// الشاشة التي تُشتق منها الصلاحية حين لا يملك المستخدم صلاحية `documents`.
  readonly perm: string;
  readonly partyLbl: string;

  constructor(
    kind: DocKind,
    label: string,
    icon: string,
    perm: string,
    partyLbl: string,
  ) {
    this.kind = kind;
    this.label = label;
    this.icon = icon;
    this.perm = perm;
    this.partyLbl = partyLbl;
  }
}

export const docLogTypes: readonly DocLogType[] = [
  new DocLogType(DocKind.receipt, 'استلام بضاعة', 'download', 'receive', 'المورد'),
  new DocLogType(DocKind.issue, 'صرف بضاعة', 'upload', 'issue', 'الجهة المستفيدة'),
  new DocLogType(
    DocKind.transfer,
    'تحويل مخزني',
    'repeat',
    'transfer',
    'إلى المستودع',
  ),
  new DocLogType(DocKind.returnDoc, 'مرتجعات', 'undo', 'returns', 'الجهة'),
];

export function docLogTypeOf(k: DocKind): DocLogType {
  const found = docLogTypes.find((t) => t.kind === k);
  if (!found) {
    throw new Error(`Unknown DocKind: ${k}`);
  }
  return found;
}

/// `STATUS` و`STATUS_CHIP`.
export const docLogStatusLabels: Readonly<Record<string, string>> = {
  COMPLETED: 'معتمد',
  DRAFT: 'مسودة',
  ORDER: 'أمر معلق',
  PENDING: 'قيد الاستلام',
  RECEIVED: 'مستلم',
  REJECTED: 'مرفوض',
  CANCELLED: 'ملغى',
};

/// رسالة نقص الرصيد بنص `editDoc()`: «✖ الرصيد لا يكفي للصنف …».
export function docLogStockMessage(check: EditCheck, item: Item | null): string {
  return check.error.length > 0
    ? check.error
    : `✖ الرصيد لا يكفي للصنف «${item?.name ?? check.itemId}»` +
        `${check.warehouse.length === 0 ? '' : ` في مستودع «${check.warehouse}»`} (المتاح ${nf(check.available)})`;
}

/// نص الكمية داخل حقل الإدخال — أرقام لاتينية كما في `input type=number`.
export function docLogPlain(v: number): string {
  const rounded = (v < 0 ? -Math.round(-v * 1000) : Math.round(v * 1000)) / 1000;
  const r = rounded === 0 ? 0 : rounded;
  return r % 1 === 0 ? Math.trunc(r).toString() : r.toString();
}

export function docLogStatusTone(s: string): ImdTone {
  switch (s) {
    case 'COMPLETED':
    case 'RECEIVED':
      return ImdTone.ok;
    case 'DRAFT':
      return ImdTone.off;
    case 'ORDER':
    case 'PENDING':
      return ImdTone.pend;
    case 'REJECTED':
    case 'CANCELLED':
      return ImdTone.err;
    default:
      return ImdTone.code;
  }
}
