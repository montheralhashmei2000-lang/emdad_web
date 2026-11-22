// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ImdUnitPicker } from '../doc_kit';

/// منتقي الوحدة: يُكتب فيه أو يُختار — بديل القائمة المنسدلة.
describe('unit_picker_test', () => {
  afterEach(() => {
    cleanup();
  });

  const units = ['كجم', 'كيس', 'كرتون', 'لتر'] as const;

  function mount(value = '', onChanged: (v: string) => void = () => {}) {
    return render(
      <div dir="rtl" style={{ width: 200 }}>
        <ImdUnitPicker units={units} value={value} onChanged={onChanged} />
      </div>,
    );
  }

  it('الكتابة تُصفّي الخيارات', async () => {
    mount();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'كي' } });
    });

    const options = screen.getAllByRole('option').map((el) => el.textContent);
    expect(options).toContain('كيس');
    expect(options).not.toContain('لتر');
    expect(options).not.toContain('كرتون');
  });

  it('النقر على خيارٍ يُبلّغ به', async () => {
    let picked = '';
    mount('', (v) => {
      picked = v;
    });
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(input);
    });

    const opt = screen.getByRole('option', { name: 'كرتون' });
    await act(async () => {
      fireEvent.mouseDown(opt);
    });

    expect(picked).toBe('كرتون');
    expect(input.value).toBe('كرتون');
  });

  it('Enter يختار أول نتيجةٍ مطابقة', async () => {
    let picked = '';
    mount('', (v) => {
      picked = v;
    });
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: 'لت' } });
    });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });

    expect(picked).toBe('لتر');
    expect(input.value).toBe('لتر');
  });

  it('المرور بالفأرة لا يرمي استثناء تخطيط', async () => {
    mount();
    const input = screen.getByRole('textbox') as HTMLInputElement;
    await act(async () => {
      fireEvent.focus(input);
    });

    const opts = screen.getAllByRole('option');
    expect(opts.length).toBe(units.length);
    expect(() => {
      for (const opt of opts) {
        fireEvent.mouseEnter(opt);
      }
    }).not.toThrow();
  });

  it('قيمةٌ مُمرَّرة تظهر في الحقل', () => {
    mount('كيس');
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('كيس');
  });
});
