// MISSING: lib/core/export/excel_export.dart (المرحلة 18/19)
// بديل صوري أدنى لتوقيع ExcelExport.build دون اختراع منطق بناء ملفات Excel.

export interface ExcelExportBuildOptions {
  readonly sheetName: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly numericColumns?: ReadonlySet<number>;
}

// MISSING: lib/core/export/excel_export.dart
export class ExcelExport {
  private constructor() {}

  // MISSING: lib/core/export/excel_export.dart
  static build(_options: ExcelExportBuildOptions): Uint8Array {
    return new Uint8Array();
  }
}
