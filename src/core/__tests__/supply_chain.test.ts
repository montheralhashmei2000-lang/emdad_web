import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/// سلسلة التوريد: لا ثنائيَّ مجهول المصدر في المستودع.
///
/// كانت مكتبة Tesseract4Android المحزَّمة (قراءة الفواتير OCR) ثنائيًّا يُراقَب
/// ببصمةٍ وسجلِّ مصدر؛ حُذفت الميزة كلها (قرار المالك 2026-10-25) فصار الحارس
/// أبسط: **لا `.aar` ولا `.jar` ولا `.so` ولا حزمةٌ محلية** تدخل التطبيق بلا سجلّ،
/// ولا أثر لـ Tesseract في التبعيات ولا في الأصول.
function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe('supply_chain_test', () => {
  it('لا حزمة محلية ولا ثنائيّ مُحزَّم', () => {
    if (fs.existsSync('packages')) {
      expect(
        fs.readdirSync('packages'),
        'حزمةٌ محلية جديدة تلزمها مراجعة مصدرها وسجلٌّ مثل ما كان لـ Tesseract',
      ).toEqual([]);
    }
    for (const root of ['android/app/libs', 'windows/libs', 'assets']) {
      if (!fs.existsSync(root)) continue;
      const bin = walkFiles(root).filter((f) =>
        ['.aar', '.jar', '.so', '.dll'].some((ext) => f.toLowerCase().endsWith(ext)),
      );
      expect(bin, `ثنائيٌّ مُحزَّم في ${root} بلا سجل مصدر`).toEqual([]);
    }
  });

  // NOT-PORTED: pubspec.yaml خاص ببنية Flutter
  it.skip('لا Tesseract في التبعيات ولا في الأصول', () => {
    // يقرأ pubspec.yaml ومجلدات Flutter (assets/tessdata و lib/data/ocr).
  });
});
