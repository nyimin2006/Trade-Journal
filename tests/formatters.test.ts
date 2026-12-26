import { describe, expect, test } from 'bun:test';
import {
  computeBreakevenWinRate,
  computeNonBeWinRate,
  formatBreakevenPayoffContext,
  formatLocalDateTime,
  formatMonthWeekOrdinal,
  formatSignedPct,
  formatSignedR,
  formatWeekOrdinal,
  formatWeeklyNoteLabel,
} from '../src/utils/formatters';

describe('formatters', () => {
  test('formatSignedR and formatSignedPct snap tiny values below 0.005 to 0', () => {
    expect(formatSignedR(3)).toBe('+3.00R');
    expect(formatSignedR(-1)).toBe('-1.00R');
    expect(formatSignedR(0)).toBe('0.00R');
    expect(formatSignedR(-0.004)).toBe('0.00R');
    expect(formatSignedR(0.004)).toBe('0.00R');

    expect(formatSignedPct(12.5)).toBe('+12.50%');
    expect(formatSignedPct(-2.25)).toBe('-2.25%');
    expect(formatSignedPct(0)).toBe('0.00%');
    expect(formatSignedPct(-0.004)).toBe('0.00%');
    expect(formatSignedPct(0.004)).toBe('0.00%');
    expect(formatSignedR(1.005)).toBe('+1.01R');
    expect(formatSignedR(-1.005)).toBe('-1.01R');
    expect(formatSignedPct(1.005)).toBe('+1.01%');
    expect(formatLocalDateTime(new Date(2026, 11, 5, 9, 7))).toBe(
      '2026-12-05T09:07',
    );
  });

  test('formatWeekOrdinal handles weeks 1-6 and fallback', () => {
    expect(formatWeekOrdinal(1)).toBe('First Week');
    expect(formatWeekOrdinal(5)).toBe('Fifth Week');
    expect(formatWeekOrdinal(6)).toBe('Sixth Week');
    expect(formatWeekOrdinal(7)).toBe('Week 7');
  });

  test('computeNonBeWinRate and computeBreakevenWinRate handle normal and zero inputs', () => {
    expect(computeNonBeWinRate(3, 1)).toBe(75);
    expect(computeNonBeWinRate(0, 0)).toBeNull();

    expect(computeBreakevenWinRate(3)).toBe(25);
    expect(computeBreakevenWinRate(2)).toBe(33.3);
    expect(computeBreakevenWinRate(0)).toBe(25);
    expect(computeBreakevenWinRate(-1)).toBe(25);
  });

  test('formatMonthWeekOrdinal and formatWeeklyNoteLabel include short month name', () => {
    expect(formatMonthWeekOrdinal(11, 2)).toBe('Dec Second Week');
    expect(formatMonthWeekOrdinal(99, 2)).toBe('Second Week');

    expect(formatWeeklyNoteLabel('WEEK-2026-12-06', '2026-12')).toBe(
      'Dec Second Week (2026-12-06)',
    );
    expect(formatWeeklyNoteLabel('WEEK-2026-11-29', '2026-12')).toBe(
      'Dec First Week (2026-11-29)',
    );
    expect(formatWeeklyNoteLabel('WEEK-2026-11-08')).toBe(
      'Nov Second Week (2026-11-08)',
    );
    expect(formatWeeklyNoteLabel('WEEK-2026-11-29')).toBe(
      'Dec First Week (2026-11-29)',
    );
    expect(formatWeeklyNoteLabel('WEEK-invalid')).toBe('Week of invalid');
  });

  test('formatBreakevenPayoffContext formats realized payoff or falls back to triggerR', () => {
    expect(formatBreakevenPayoffContext(24.1, 3.15, 3)).toBe(
      'at your 3.15:1 average payoff',
    );
    expect(formatBreakevenPayoffContext(null, Infinity, 3)).toBe('at 3R');
    expect(formatBreakevenPayoffContext(null, null, 3)).toBe('at 3R');
  });
});
