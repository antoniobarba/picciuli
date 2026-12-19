import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DateField } from './DateField';

function renderField() {
  const onChange = vi.fn();
  render(<DateField label="Date" value="2026-12-19" onChange={onChange} today="2026-12-19" />);
  const picker = document.querySelector<HTMLInputElement>('input[type="date"]');
  if (!picker) throw new Error('no date input rendered');
  return { onChange, picker };
}

describe('DateField', () => {
  it('opens the native picker with showPicker() where it exists', async () => {
    const { picker } = renderField();
    const showPicker = vi.fn();
    picker.showPicker = showPicker;

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Pick a date' }));

    expect(showPicker).toHaveBeenCalled();
  });

  it('falls back to a click on the hidden input where showPicker is missing', async () => {
    const { picker } = renderField();
    expect(picker.showPicker).toBeUndefined();
    const clicked = vi.fn();
    picker.addEventListener('click', clicked);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Pick a date' }));

    expect(clicked).toHaveBeenCalled();
  });

  it('copies a date confirmed in the native picker into the text field', () => {
    const { onChange, picker } = renderField();

    fireEvent.change(picker, { target: { value: '2026-12-25' } });

    expect(onChange).toHaveBeenCalledWith('2026-12-25');
  });

  it('makes the input itself the tap target on touch screens', () => {
    // Safari on iOS has no showPicker() and never opens its date wheel for a
    // programmatically clicked hidden input; it only reacts to a real tap on
    // the input. There the input must therefore be the tap target, so the
    // component marks it and the stylesheet stretches it over the icon.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    try {
      const { picker } = renderField();
      expect(picker).toHaveClass('date-picker-touch');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});