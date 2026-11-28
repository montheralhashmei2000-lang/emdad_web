// MISSING: lib/domain/voucher_context.dart (المرحلة 18)
// بديل صوري أدنى لسياق طباعة السند دون اختراع منطق.

// MISSING: lib/domain/voucher_context.dart
export class IssueRecipientKind {
  readonly key: string;

  private constructor(key: string) {
    this.key = key;
  }

  // MISSING: lib/domain/voucher_context.dart
  static readonly unit = new IssueRecipientKind('unit');

  // MISSING: lib/domain/voucher_context.dart
  static fromTarget(
    _type: number,
    _opts?: { readonly facilityType?: string },
  ): IssueRecipientKind {
    return new IssueRecipientKind('');
  }
}

// MISSING: lib/domain/voucher_context.dart
export class StoreKind {
  readonly key: string;

  private constructor(key: string) {
    this.key = key;
  }

  // MISSING: lib/domain/voucher_context.dart
  static readonly unknown = new StoreKind('');

  // MISSING: lib/domain/voucher_context.dart
  static of(
    _warehouse: string,
    _mainWarehouses: ReadonlySet<string>,
  ): StoreKind {
    return new StoreKind('');
  }
}
