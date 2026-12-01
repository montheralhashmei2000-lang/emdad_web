import { DocumentPdf, PrintDoc, PrintSection } from '../../core/print/document_pdf';
import { printDate, printNum } from '../../core/print/print_format';
import type { AppDatabase } from '../../data/db/app_database';
import { SettingsRepo } from '../../data/repos/settings_repo';
import {
  DailyFormKind,
  DailyFormTable,
  DailyFormTableKind,
  DailyFormVars,
  DailyMovementForm,
} from '../../domain/daily_movement_form';
import {
  DailyLedger,
  DailyLedgerRow,
  DailySectionedLedger,
  LedgerSection,
} from '../../domain/daily_movement_ledger';
import { PrintForms } from '../../domain/print_forms';

/// ورقة «تقرير الحركة اليومية بالمخزن» المطبوعة — بأشكالها الثلاثة ([DailyShape]):
/// الأبواب (الشكل الرسمي)، وكشف الأرصدة، والأبواب بالأرصدة (الشكل الرئيسي الجديد).
///
/// **بقالب النظام لا بقالبٍ خاص:** الترويسة (الجهة والشعار) والخط والذيل من تخطيط
/// المطبوعة في «رأس وتذييل النماذج»، وللرئيسي والفرعي مفتاحان منفصلان
/// ([PrintForms.dailyMovementMain]/[PrintForms.dailyMovementSub]). وما يخصّ
/// النموذج — العنوان والتواقيع — من [DailyFormVars] لا من الكود.
///
/// **هيئة الورقة (قرار المالك 2026-10-25):** لا أسطر حقولٍ تحت العنوان (المستودع
/// في العنوان نفسه)، ولا عمود ملاحظات، وجداول مضغوطة الخط والحشو والهوامش لتبقى
/// الصفوف سطرًا واحدًا، ورأسٌ مغلق الخانات، ورقمٌ للتقرير في سطر الذيل.
export class DailyMovementFormDocs {
  private constructor() {}

  static formKeyOf(kind: DailyFormKind): string {
    return kind === DailyFormKind.main
      ? PrintForms.dailyMovementMain
      : PrintForms.dailyMovementSub;
  }

  static async printDoc(
    db: AppDatabase,
    {
      doc,
      kind,
    }: {
      readonly doc: PrintDoc;
      readonly kind: DailyFormKind;
    },
  ): Promise<void> {
    return DocumentPdf.printDoc({
      layout: await new SettingsRepo(db).printLayoutFor(
        DailyMovementFormDocs.formKeyOf(kind),
      ),
      doc,
    });
  }

  /// اسم المخزن في العناوين — فارغٌ يعني «جميع المخازن».
  private static _whName(warehouse: string): string {
    const trimmed = warehouse.trim();
    return trimmed.length === 0 ? 'جميع المخازن' : trimmed;
  }

  private static _all(warehouse: string): boolean {
    return warehouse.trim().length === 0;
  }

  /// عنوان الورقة. الرئيسي: «تقرير الحركة اليومية بـ… بتاريخ …»، والفرعي:
  /// «تقرير بالوارد والمنصرف من مخزن … بتاريخ …»، والجميع: «… لجميع المخازن».
  static titleOf(f: DailyMovementForm): string {
    return DailyMovementFormDocs.titleFor(f.kind, f.warehouse, f.day);
  }

  static titleFor(kind: DailyFormKind, warehouse: string, day: string): string {
    const date = printDate(day);
    if (DailyMovementFormDocs._all(warehouse)) {
      return `تقرير الحركة اليومية لجميع المخازن بتاريخ ${date}`;
    }
    return kind === DailyFormKind.main
      ? `تقرير الحركة اليومية بـ${warehouse} بتاريخ ${date}`
      : `تقرير بالوارد والمنصرف من مخزن ${warehouse} بتاريخ ${date}`;
  }

  /// عنوان الباب: «التحويل المخزني من المخزن الرئيسي».
  static tableTitle(t: DailyFormTable, f: DailyMovementForm): string {
    return `${DailyFormTableKind.titlePrefix(t.kind)} ${DailyMovementFormDocs._whName(f.warehouse)}`;
  }

  /// «المسمّى\nالاسم» — بلا اسمٍ يبقى المسمّى وحده فيُوقَّع تحته بخط اليد.
  ///
  /// تواقيع المخزن المحدد ([DailyFormVars.signsFor])، وخانة «أمين …» بلا اسمٍ
  /// تأخذ مدير المستودع من تعريفه ([managers]) — فلكل مخزنٍ أمينه.
  static signatures(
    v: DailyFormVars,
    kind: DailyFormKind,
    {
      warehouse = '',
      managers = {},
    }: {
      readonly warehouse?: string;
      readonly managers?: Readonly<Record<string, string>>;
    } = {},
  ): string[] {
    const manager = (managers[warehouse.trim()] ?? '').trim();
    const out: string[] = [];
    for (const s of v.signsFor(warehouse, kind)) {
      const roleTrimmed = s.role.trim();
      const nameTrimmed = s.name.trim();
      if (roleTrimmed.length === 0 && nameTrimmed.length === 0) continue;
      const name =
        nameTrimmed.length > 0
          ? nameTrimmed
          : s.role.includes('أمين')
            ? manager
            : '';
      out.push(name.length === 0 ? roleTrimmed : `${roleTrimmed}\n${name}`);
    }
    return out;
  }

  /// الملاحظة الوحيدة التي تبقى بعد حذف عمودها: تحويلٌ لم يُستلم بعد.
  private static _pendingTag(notes: string): string {
    return notes.includes('قيد الاستلام') ? ' (قيد الاستلام)' : '';
  }

  // ───────────────────────── الشكل الأول: الأبواب

  /// بناء الورقة — مفصولٌ عن طباعتها ليُختبر بلا واجهة.
  static build(
    form: DailyMovementForm,
    vars: DailyFormVars,
    {
      number = '',
      signWarehouse = '',
      managers = {},
    }: {
      readonly number?: string;
      readonly signWarehouse?: string;
      readonly managers?: Readonly<Record<string, string>>;
    } = {},
  ): PrintDoc {
    const all = DailyMovementFormDocs._all(form.warehouse);
    const sections: PrintSection[] = form.tables.map(
      (t) =>
        new PrintSection({
          title: `• ${DailyMovementFormDocs.tableTitle(t, form)}`,
          headers: [
            'م',
            'الصنف',
            ...(all ? ['المخزن'] : []),
            'الكمية',
            'الوحدة',
            DailyFormTableKind.partyHeader(t.kind),
          ],
          columnFlex: [1, 8, ...(all ? [3] : []), 2, 2, 6],
          emptyText: 'لا توجد حركة',
          rows: t.rows.map((r) => [
            `${r.n}`,
            r.itemName,
            ...(all ? [r.warehouse] : []),
            printNum(r.qty),
            r.unitName,
            `${r.party}${DailyMovementFormDocs._pendingTag(r.notes)}`,
          ]),
        }),
    );

    return new PrintDoc({
      title: DailyMovementFormDocs.titleOf(form),
      sections,
      leftValues: { date: printDate(form.day) },
      fieldValues: { warehouse: form.warehouse },
      signatureLines: DailyMovementFormDocs.signatures(vars, form.kind, {
        warehouse: signWarehouse.length === 0 ? form.warehouse : signWarehouse,
        managers,
      }),
      showInfo: false,
      compact: true,
      docNumber: number,
    });
  }

  // ───────────────────────── أعمدة الأرصدة

  /// أعمدة الأرصدة (الأول أقصى اليمين): م · الصنف · [المخزن] · المتبقي السابق
  /// (كمية، وحدة) · حركة اليوم (كمية، وحدة، نوع الحركة) · المتبقي (كمية، وحدة).
  static ledgerColumns({ all = false }: { readonly all?: boolean } = {}): {
    readonly headers: string[];
    readonly flex: number[];
    readonly groups: (readonly [string, number])[];
  } {
    return {
      headers: [
        'م',
        'الصنف',
        ...(all ? ['المخزن'] : []),
        'الكمية',
        'الوحدة',
        'الكمية',
        'الوحدة',
        'نوع الحركة',
        'الكمية',
        'الوحدة',
      ],
      flex: [1, 8, ...(all ? [3] : []), 2, 2, 2, 2, 7, 2, 2],
      groups: [
        ['', 1],
        ['', 1],
        ...(all ? ([['', 1]] as (readonly [string, number])[]) : []),
        ['المتبقي السابق', 2],
        ['حركة اليوم', 3],
        ['المتبقي', 2],
      ],
    };
  }

  private static _ledgerRow(r: DailyLedgerRow, all: boolean): string[] {
    return [
      `${r.n}`,
      r.itemName,
      ...(all ? [r.warehouse] : []),
      printNum(r.prevQty),
      r.prevUnit,
      printNum(r.moveQty),
      r.moveUnit,
      `${r.moveType}${DailyMovementFormDocs._pendingTag(r.notes)}`,
      printNum(r.remainQty),
      r.remainUnit,
    ];
  }

  // ───────────────────────── الشكل الثاني: كشف الأرصدة

  /// كشف الأرصدة — جدولٌ واحد بمجموعات أعمدة، **أفقيّ** لاتساعه.
  static buildLedger(
    ledger: DailyLedger,
    kind: DailyFormKind,
    vars: DailyFormVars,
    {
      number = '',
      signWarehouse = '',
      managers = {},
    }: {
      readonly number?: string;
      readonly signWarehouse?: string;
      readonly managers?: Readonly<Record<string, string>>;
    } = {},
  ): PrintDoc {
    const all = DailyMovementFormDocs._all(ledger.warehouse);
    const cols = DailyMovementFormDocs.ledgerColumns({ all });
    return new PrintDoc({
      title: DailyMovementFormDocs.titleFor(kind, ledger.warehouse, ledger.day),
      landscape: true,
      sections: [
        new PrintSection({
          title: '',
          headers: cols.headers,
          columnFlex: cols.flex,
          groupHeaders: cols.groups,
          closedGroups: true,
          emptyText: 'لا توجد حركة',
          rows: ledger.rows.map((r) => DailyMovementFormDocs._ledgerRow(r, all)),
        }),
      ],
      leftValues: { date: printDate(ledger.day) },
      fieldValues: { warehouse: ledger.warehouse },
      signatureLines: DailyMovementFormDocs.signatures(vars, kind, {
        warehouse:
          signWarehouse.length === 0 ? ledger.warehouse : signWarehouse,
        managers,
      }),
      showInfo: false,
      compact: true,
      docNumber: number,
    });
  }

  // ───────────────────────── الشكل الثالث: الأبواب بالأرصدة

  /// الأبواب بالأرصدة: التحويل ثم المنصرف ثم الوارد، وفي كل بابٍ أعمدة الأرصدة.
  static buildSectionedLedger(
    ledger: DailySectionedLedger,
    kind: DailyFormKind,
    vars: DailyFormVars,
    {
      number = '',
      signWarehouse = '',
      managers = {},
    }: {
      readonly number?: string;
      readonly signWarehouse?: string;
      readonly managers?: Readonly<Record<string, string>>;
    } = {},
  ): PrintDoc {
    const all = DailyMovementFormDocs._all(ledger.warehouse);
    const cols = DailyMovementFormDocs.ledgerColumns({ all });
    return new PrintDoc({
      title: DailyMovementFormDocs.titleFor(kind, ledger.warehouse, ledger.day),
      landscape: true,
      sections: ledger.sections.map(
        ([section, rows]) =>
          new PrintSection({
            title: `• ${LedgerSection.titlePrefix(section)} ${DailyMovementFormDocs._whName(ledger.warehouse)}`,
            headers: cols.headers,
            columnFlex: cols.flex,
            groupHeaders: cols.groups,
            closedGroups: true,
            emptyText: 'لا توجد حركة',
            rows: rows.map((r) => DailyMovementFormDocs._ledgerRow(r, all)),
          }),
      ),
      leftValues: { date: printDate(ledger.day) },
      fieldValues: { warehouse: ledger.warehouse },
      signatureLines: DailyMovementFormDocs.signatures(vars, kind, {
        warehouse:
          signWarehouse.length === 0 ? ledger.warehouse : signWarehouse,
        managers,
      }),
      showInfo: false,
      compact: true,
      docNumber: number,
    });
  }
}
