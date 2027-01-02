import { describe, expect, test } from 'bun:test';
import {
  getAlignedPnlDomains,
  getAlignedRAndPctDomains,
} from '../src/components/analyticsChartHelpers';
import { computeTrailingSlGrowthR } from '../src/utils/quantMath';

describe('analyticsChartHelpers domain & tick alignment', () => {
  test('getAlignedPnlDomains avoids repeating fractions and aligns zero cleanly', () => {
    const res = getAlignedPnlDomains([-1, 7], [-1.5, 10.5]);
    expect(res.hasNegative).toBe(true);
    expect(res.rDomain).toEqual([-2, 8]);
    expect(res.pctDomain).toEqual([-5, 20]);
    expect(res.rTicks).toEqual([-2, 0, 2, 4, 6, 8]);
    expect(res.pctTicks).toEqual([-5, 0, 5, 10, 15, 20]);
  });

  test('getAlignedRAndPctDomains eliminates IEEE-754 float artifacts', () => {
    const res = getAlignedRAndPctDomains([-0.3, 0.1]);
    expect(res.hasNegative).toBe(true);
    expect(res.rDomain).toEqual([-0.3, 0.1]);
    expect(res.rTicks).toEqual([-0.3, -0.2, -0.1, 0, 0.1]);
  });

  test('getAlignedPnlDomains handles all-negative and all-positive ranges', () => {
    const neg = getAlignedPnlDomains([-10, -2], [-10, -2]);
    expect(neg.hasNegative).toBe(true);
    expect(neg.rDomain).toEqual([-10, 0]);
    expect(neg.rTicks).toEqual([-10, -5, 0]);

    const pos = getAlignedPnlDomains([1, 7], [1.5, 10.5]);
    expect(pos.hasNegative).toBe(false);
    expect(pos.rDomain).toEqual([0, 8]);
    expect(pos.rTicks).toEqual([0, 2, 4, 6, 8]);
  });

  test('computeTrailingSlGrowthR returns unscaled exitR when partialClosePct is 0', () => {
    expect(computeTrailingSlGrowthR(4.5, true, 3, 0)).toBe(4.5);
  });
});
