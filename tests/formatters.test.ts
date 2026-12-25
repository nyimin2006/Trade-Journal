import { describe, expect, test } from 'bun:test';
import {
  computeBreakevenWinRate,
  computeNonBeWinRate,
  formatSignedPct,
  formatSignedR,
  formatWeekOrdinal,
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
});
