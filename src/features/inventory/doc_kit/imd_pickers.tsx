import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useImdColors } from '../../../core/theme/imd_theme';
import { ImdPageDirty, useImdPageDirtyFlag } from '../../../core/ui/imd_page_dirty';
import {
  type ImdColors,
  imdShadowOverlay,
  ImdSizes,
} from '../../../core/ui/imd_tokens';
import { imdFieldDecoration, useImdCompact } from '../../../core/ui/imd_widgets';
import type { Item } from '../../../data/db/app_database';

/// توحيد الحروف العربية للبحث (الهمزات، الألف المقصورة، التاء المربوطة، التشكيل).
export function normalizeArabicSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064b-\u0652]/g, '')
    .trim();
}

interface DropdownRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
}

function measureRect(el: HTMLElement | null, fallbackWidth: number): DropdownRect {
  if (!el) return { top: 0, left: 0, width: fallbackWidth };
  const r = el.getBoundingClientRect();
  return {
    top: r.bottom + 2,
    left: r.left,
    width: r.width > 0 ? r.width : fallbackWidth,
  };
}

export interface ImdTypeAheadProps {
  readonly options: readonly string[];
  readonly value: string;
  readonly onChanged: (value: string) => void;
  readonly hint?: string;
  readonly empty?: string;
  readonly colors?: ImdColors;
}

/// حقلٌ يُكتب فيه أو يُختار من قائمةٍ منسدلة — نصوصٌ بسيطة لا كائنات.
///
/// يتقاسم عقد التفاعل مع [ImdItemPicker] حرفيًّا (كتابةٌ تُصفّي، أسهمٌ
/// وEnter وEsc، إغلاقٌ بفقد التركيز).
export function ImdTypeAhead({
  options,
  value,
  onChanged,
  hint,
  empty = 'لا نتائج',
  colors,
}: ImdTypeAheadProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const compact = useImdCompact();
  const deco = imdFieldDecoration({ hint, colors: c });

  const [text, setText] = useState<string>(value);
  const [open, setOpen] = useState<boolean>(false);
  const [focused, setFocused] = useState<boolean>(false);
  const [rows, setRows] = useState<readonly string[]>([]);
  const [idx, setIdx] = useState<number>(-1);
  const [rect, setRect] = useState<DropdownRect>({ top: 0, left: 0, width: 160 });

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusedRef = useRef<boolean>(false);

  const clearBlurTimer = useCallback(() => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setText(value);
  }, [value, options]);

  useEffect(() => {
    return () => {
      clearBlurTimer();
    };
  }, [clearBlurTimer]);

  const openList = useCallback(
    (q: string) => {
      const nq = normalizeArabicSearch(q);
      const filtered =
        nq.length === 0
          ? options
          : options.filter((o) => normalizeArabicSearch(o).includes(nq));
      setRows(filtered);
      setIdx(-1);
      setRect(measureRect(anchorRef.current, 160));
      setOpen(true);
    },
    [options],
  );

  const closeList = useCallback(() => {
    setOpen(false);
    setIdx(-1);
  }, []);

  const pick = useCallback(
    (v: string) => {
      clearBlurTimer();
      onChanged(v);
      setText(v);
      closeList();
    },
    [clearBlurTimer, closeList, onChanged],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) openList(text);
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setIdx((prev) => {
        const max = rows.length === 0 ? 0 : rows.length - 1;
        return Math.max(0, Math.min(max, prev + delta));
      });
      return;
    }
    if (e.key === 'Enter' && open && rows.length > 0) {
      e.preventDefault();
      pick(rows[idx >= 0 && idx < rows.length ? idx : 0]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeList();
      setText(value);
    }
  };

  const overlayShadow = imdShadowOverlay(c)
    .map((s) => s.css)
    .join(', ');

  return (
    <div ref={anchorRef} className="w-full" data-imd-typeahead="true">
      <div
        className="flex w-full items-center"
        style={{
          ...deco.containerStyle(focused),
          minHeight: compact ? ImdSizes.compactField : ImdSizes.touchMin,
        }}
      >
        <input
          type="text"
          value={text}
          placeholder={hint}
          onFocus={() => {
            clearBlurTimer();
            focusedRef.current = true;
            setFocused(true);
            openList('');
          }}
          onBlur={() => {
            focusedRef.current = false;
            setFocused(false);
            clearBlurTimer();
            blurTimerRef.current = setTimeout(() => {
              if (focusedRef.current) return;
              closeList();
              setText(value);
            }, 150);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            openList(next);
          }}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 border-0 bg-transparent outline-none"
          style={{
            ...deco.inputStyle,
            fontSize: compact ? 13 : 14,
            color: c.text.css,
          }}
        />
      </div>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            dir="rtl"
            role="listbox"
            style={{
              position: 'fixed',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              maxHeight: 220,
              overflowY: 'auto',
              zIndex: 9999,
              backgroundColor: c.surface.css,
              border: `1px solid ${c.line.css}`,
              borderRadius: 10,
              boxShadow: overlayShadow || undefined,
            }}
          >
            {rows.length === 0 ? (
              <div
                style={{
                  padding: 10,
                  fontSize: 12,
                  color: c.muted.css,
                }}
              >
                {empty}
              </div>
            ) : (
              rows.map((opt, i) => (
                <div
                  key={`${i}-${opt}`}
                  role="option"
                  aria-selected={i === idx}
                  onMouseEnter={() => setIdx(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(opt);
                  }}
                  className="cursor-pointer truncate"
                  style={{
                    padding: '6px 8px',
                    backgroundColor: i === idx ? c.accentSoft.css : undefined,
                    borderBottom:
                      i === rows.length - 1
                        ? undefined
                        : `1px solid ${c.line.css}`,
                    fontSize: 12.5,
                    color: c.text.css,
                  }}
                >
                  {opt}
                </div>
              ))
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export interface ImdUnitPickerProps {
  /// أسماء الوحدات المتاحة لهذا الصنف.
  readonly units: readonly string[];
  readonly value: string;
  readonly onChanged: (value: string) => void;
  readonly colors?: ImdColors;
}

/// منتقي وحدة القياس: يُكتب أو يُختار.
///
/// **لا يقبل إلا وحدةً معرَّفة**: الكتابة تصفيةٌ لا إدخالٌ حرّ، فلا تدخل
/// وحدةٌ لا معامل تحويلٍ لها فتُفسد حساب الكمية بوحدة الأساس.
export function ImdUnitPicker({
  units,
  value,
  onChanged,
  colors,
}: ImdUnitPickerProps) {
  return (
    <ImdTypeAhead
      options={units}
      value={value}
      onChanged={onChanged}
      hint="الوحدة…"
      empty="لا وحدات لهذا الصنف"
      colors={colors}
    />
  );
}

export interface ImdItemPickerProps {
  readonly items: readonly Item[];
  readonly value: string;
  readonly onChanged: (itemId: string) => void;
  /// نص الخيار «الكود — الاسم» (قد يُضاف الرصيد كما في شاشة الصرف).
  readonly labelOf?: (item: Item) => string;
  /// سطرُ تفصيلٍ يظهر في الخيار وتلميحه — الرصيد والوحدة مثلًا.
  readonly detailOf?: (item: Item) => string;
  readonly colors?: ImdColors;
}

/// منتقي الصنف بالكتابة: بحث بالاسم أو الكود مع توحيد الحروف العربية،
/// قائمة منسدلة بحد 60 نتيجة (الاسم + الكود صغيرًا)، أسهم وEnter وEsc.
export function ImdItemPicker({
  items,
  value,
  onChanged,
  labelOf,
  detailOf,
  colors,
}: ImdItemPickerProps) {
  const ctxColors = useImdColors();
  const c = colors ?? ctxColors;
  const compact = useImdCompact();
  const dirtyFlag = useImdPageDirtyFlag();
  const deco = imdFieldDecoration({
    hint: 'اكتب اسم الصنف أو الكود…',
    colors: c,
  });

  const labelFor = useCallback(
    (it: Item): string => (labelOf ? labelOf(it) : `${it.code} — ${it.name}`),
    [labelOf],
  );

  const selected = useMemo(
    () => items.find((x) => x.id === value) ?? null,
    [items, value],
  );

  const selectedText = selected === null ? '' : labelFor(selected);

  const [text, setText] = useState<string>(selectedText);
  const [open, setOpen] = useState<boolean>(false);
  const [focused, setFocused] = useState<boolean>(false);
  const [rows, setRows] = useState<readonly Item[]>([]);
  const [idx, setIdx] = useState<number>(-1);
  const [rect, setRect] = useState<DropdownRect>({ top: 0, left: 0, width: 300 });

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusedRef = useRef<boolean>(false);

  const clearBlurTimer = useCallback(() => {
    if (blurTimerRef.current !== null) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setText(selectedText);
  }, [selectedText]);

  useEffect(() => {
    return () => {
      clearBlurTimer();
    };
  }, [clearBlurTimer]);

  /// نصٌّ يُبحث فيه: الكود والاسم والتسمية المخصّصة معًا — فمن يحفظ الكود
  /// يكتبه، ومن يحفظ الاسم يكتبه، ولا يُطالَب أحدهما بصيغة الآخر.
  const haystack = useCallback(
    (it: Item): string => `${it.code} ${it.name} ${labelFor(it)}`,
    [labelFor],
  );

  const openList = useCallback(
    (q: string) => {
      const nq = normalizeArabicSearch(q);
      const filtered = (
        nq.length === 0
          ? items
          : items.filter((it) => normalizeArabicSearch(haystack(it)).includes(nq))
      ).slice(0, 60);
      setRows(filtered);
      setIdx(-1);
      setRect(measureRect(anchorRef.current, 300));
      setOpen(true);
    },
    [haystack, items],
  );

  const closeList = useCallback(() => {
    setOpen(false);
    setIdx(-1);
  }, []);

  const pick = useCallback(
    (it: Item) => {
      clearBlurTimer();
      ImdPageDirty.mark(dirtyFlag);
      onChanged(it.id);
      setText(labelFor(it));
      closeList();
    },
    [clearBlurTimer, closeList, dirtyFlag, labelFor, onChanged],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) openList(text);
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setIdx((prev) => {
        const max = rows.length === 0 ? 0 : rows.length - 1;
        const next = Math.max(0, Math.min(max, prev + delta));
        if (listRef.current) {
          listRef.current.scrollTop = next * 38;
        }
        return next;
      });
      return;
    }
    if (e.key === 'Enter' && open && rows.length > 0) {
      e.preventDefault();
      pick(rows[idx >= 0 && idx < rows.length ? idx : 0]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeList();
      setText(selectedText);
    }
  };

  const overlayShadow = imdShadowOverlay(c)
    .map((s) => s.css)
    .join(', ');

  return (
    <div ref={anchorRef} className="w-full" data-imd-item-picker="true">
      <div
        className="flex w-full items-center"
        style={{
          ...deco.containerStyle(focused),
          minHeight: compact ? ImdSizes.compactField : ImdSizes.touchMin,
        }}
      >
        <input
          type="text"
          value={text}
          placeholder="اكتب اسم الصنف أو الكود…"
          onFocus={() => {
            clearBlurTimer();
            focusedRef.current = true;
            setFocused(true);
            openList(text === selectedText ? '' : text);
          }}
          onBlur={() => {
            focusedRef.current = false;
            setFocused(false);
            clearBlurTimer();
            blurTimerRef.current = setTimeout(() => {
              if (focusedRef.current) return;
              closeList();
              setText(selectedText);
            }, 150);
          }}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            openList(next);
          }}
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 border-0 bg-transparent outline-none"
          style={{
            ...deco.inputStyle,
            fontSize: compact ? 13 : 14,
            color: c.text.css,
          }}
        />
      </div>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={listRef}
            dir="rtl"
            role="listbox"
            style={{
              position: 'fixed',
              top: rect.top,
              left: rect.left,
              width: rect.width,
              maxHeight: 260,
              overflowY: 'auto',
              zIndex: 9999,
              backgroundColor: c.surface.css,
              border: `1px solid ${c.line.css}`,
              borderRadius: 10,
              boxShadow: overlayShadow || undefined,
            }}
          >
            {rows.length === 0 ? (
              <div
                style={{
                  padding: 10,
                  fontSize: 13,
                  color: c.muted.css,
                }}
              >
                لا توجد أصناف مطابقة
              </div>
            ) : (
              rows.map((it, i) => {
                const detail = detailOf ? detailOf(it) : '';
                return (
                  <div
                    key={it.id}
                    role="option"
                    aria-selected={i === idx}
                    aria-label={
                      detail.length > 0
                        ? `${it.code} — ${it.name}\n${detail}`
                        : undefined
                    }
                    onMouseEnter={() => setIdx(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(it);
                    }}
                    className="flex cursor-pointer items-center"
                    style={{
                      padding: '6px 8px',
                      backgroundColor: i === idx ? c.accentSoft.css : undefined,
                      borderBottom:
                        i === rows.length - 1
                          ? undefined
                          : `1px solid ${c.line.css}`,
                    }}
                  >
                    {/* **الكود شارةٌ لا نصٌّ ملتصق بالاسم**: العين تمسحه في عمودٍ واحد، والاسم يبقى أوّل ما يُقرأ. */}
                    <span
                      className="shrink-0"
                      style={{
                        marginInlineEnd: 8,
                        padding: '1px 5px',
                        backgroundColor: c.subtle.css,
                        borderRadius: 5,
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: c.muted.css,
                      }}
                    >
                      {it.code}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate"
                      style={{
                        fontSize: 13,
                        color: c.text.css,
                      }}
                    >
                      {it.name}
                    </span>
                    {detail.length > 0 && (
                      <span
                        className="ms-2 shrink-0"
                        style={{
                          fontSize: 10.5,
                          color: c.muted.css,
                        }}
                      >
                        {detail}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export namespace ImdItemPicker {
  export const norm = normalizeArabicSearch;
}
