// MISSING: lib/domain/esign_policy.dart (المرحلة 5 / 18)
// بديل صوري مؤقت (Minimal Typed Stub) دون اختراع سياسات التوقيع الإلكتروني.

export enum ESignMode {
  auto = 'auto',
  manual = 'manual',
}

export const ESignPolicy = {
  settingsKey: 'esignPolicy',
  printableDocs: {} as Readonly<Record<string, string>>,
  parse(_value: unknown): ESignMode {
    return ESignMode.auto;
  },
  parsePrintOn(_value: unknown): Set<string> {
    return new Set<string>();
  },
  // MISSING: lib/domain/esign_policy.dart
  canSign(_opts: {
    readonly role: string;
    readonly permissions: Record<string, unknown>;
  }): boolean {
    return false;
  },
  // MISSING: lib/domain/esign_policy.dart
  signable(_status: string): boolean {
    return false;
  },
};
