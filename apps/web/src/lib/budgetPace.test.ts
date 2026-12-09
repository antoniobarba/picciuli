import { describe, expect, it } from 'vitest';
import { budgetTone, periodPace } from './budgetPace';

describe('periodPace', () => {
  const start = '2026-03-01';
  const end = '2026-03-31'; // 31 days, inclusive

  it('counts the first day as elapsed', () => {
    expect(periodPace(start, end, start)).toBeCloseTo(1 / 31, 10);
  });

  it('is the elapsed fraction mid-period', () => {
    // The 16th is the 16th of 31 days.
    expect(periodPace(start, end, '2026-03-16')).toBeCloseTo(16 / 31, 10);
  });

  it('reaches 1 on the last day', () => {
    expect(periodPace(start, end, end)).toBe(1);
  });

  it('clamps to 0 before the period and to 1 after it', () => {
    expect(periodPace(start, end, '2026-02-27')).toBe(0);
    expect(periodPace(start, end, '2026-04-05')).toBe(1);
  });

  it('handles a single-day period', () => {
    expect(periodPace('2026-03-01', '2026-03-01', '2026-03-01')).toBe(1);
    expect(periodPace('2026-03-01', '2026-03-01', '2026-03-02')).toBe(1);
  });

  it('returns null for open periods, which get no pace marker', () => {
    expect(periodPace(start, null, '2026-03-16')).toBeNull();
  });

  it('returns null for a degenerate period that ends before it starts', () => {
    expect(periodPace('2026-03-31', '2026-03-01', '2026-03-10')).toBeNull();
  });
});

describe('budgetTone', () => {
  it('is over whenever the budget is exceeded, whatever the pace says', () => {
    expect(budgetTone(1.2, 0.5, true)).toBe('over');
    expect(budgetTone(0.2, null, true)).toBe('over');
  });

  it('is normal when spending stays on or below pace', () => {
    expect(budgetTone(0.5, 0.5, false)).toBe('normal');
    expect(budgetTone(0.3, 0.5, false)).toBe('normal');
    expect(budgetTone(1, 1, false)).toBe('normal');
  });

  it('is not near at exactly +10 percentage points ahead of pace', () => {
    expect(budgetTone(0.6, 0.5, false)).toBe('normal');
    expect(budgetTone(0.9, 0.8, false)).toBe('normal');
  });

  it('is near once spending is more than 10 points ahead of pace', () => {
    expect(budgetTone(0.59, 0.5, false)).toBe('normal');
    expect(budgetTone(0.75, 0.6, false)).toBe('near');
    expect(budgetTone(0.95, 0.5, false)).toBe('near');
  });

  it('can only be normal or over without a pace', () => {
    expect(budgetTone(0.95, null, false)).toBe('normal');
    expect(budgetTone(-0.2, null, false)).toBe('normal');
  });
});
