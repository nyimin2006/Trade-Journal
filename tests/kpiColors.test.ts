import { describe, expect, test } from 'bun:test';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiBadgeBoxClass,
  kpiBarClass,
  kpiHexColor,
  kpiTextClass,
  lowerIsBetterTier,
  netRTier,
  pValueTier,
  winExclBeTier,
} from '../src/utils/kpiColors';

describe('kpiColors 3-tier classification', () => {
  test('maps tiers to green (good), blue (average), red (bad), and slate (none)', () => {
    expect(kpiTextClass('good')).toBe('text-emerald-400');
    expect(kpiTextClass('average')).toBe('text-sky-400');
    expect(kpiTextClass('bad')).toBe('text-rose-400');
    expect(kpiTextClass('none')).toBe('text-slate-400');

    expect(kpiHexColor('good')).toBe('#34d399');
    expect(kpiHexColor('average')).toBe('#38bdf8');
    expect(kpiHexColor('bad')).toBe('#fb7185');
    expect(kpiHexColor('none')).toBe('#94a3b8');

    expect(kpiHexColor('good', true)).toBe('#047857');
    expect(kpiHexColor('average', true)).toBe('#0369a1');
    expect(kpiHexColor('bad', true)).toBe('#be123c');
    expect(kpiHexColor('none', true)).toBe('#5e5d57');

    expect(kpiBarClass('good')).toBe('bg-emerald-400');
    expect(kpiBarClass('average')).toBe('bg-sky-400');
    expect(kpiBarClass('bad')).toBe('bg-rose-400');
    expect(kpiBarClass('none')).toBe('bg-slate-400');

    expect(kpiBadgeBoxClass('good')).toBe('border-emerald-500/30 bg-emerald-500/10 text-emerald-300');
    expect(kpiBadgeBoxClass('average')).toBe('border-sky-500/30 bg-sky-500/10 text-sky-300');
    expect(kpiBadgeBoxClass('bad')).toBe('border-rose-500/30 bg-rose-500/10 text-rose-300');
    expect(kpiBadgeBoxClass('none')).toBe('border-slate-700 bg-slate-800/40 text-slate-400');
  });

  test('higherIsBetterTier & lowerIsBetterTier handle boundaries, null, and Infinity', () => {
    expect(higherIsBetterTier(null, 2, 1)).toBe('none');
    expect(higherIsBetterTier(Infinity, 2, 1)).toBe('good');
    expect(higherIsBetterTier(2, 2, 1)).toBe('good');
    expect(higherIsBetterTier(1.5, 2, 1)).toBe('average');
    expect(higherIsBetterTier(0.5, 2, 1)).toBe('bad');

    expect(lowerIsBetterTier(null, 2, 5)).toBe('none');
    expect(lowerIsBetterTier(2, 2, 5)).toBe('good');
    expect(lowerIsBetterTier(4, 2, 5)).toBe('average');
    expect(lowerIsBetterTier(6, 2, 5)).toBe('bad');
  });

  test('netRTier, winExclBeTier, drawdownRTier, and pValueTier classify accurately', () => {
    expect(netRTier(5, 0)).toBe('none');
    expect(netRTier(5, 3)).toBe('good');
    expect(netRTier(0, 3)).toBe('average');
    expect(netRTier(-1, 3)).toBe('bad');

    expect(winExclBeTier(null, 25)).toBe('none');
    expect(winExclBeTier(100, null)).toBe('good');
    expect(winExclBeTier(30, 25)).toBe('good');
    expect(winExclBeTier(26, 25)).toBe('average');
    expect(winExclBeTier(20, 25)).toBe('bad');

    expect(drawdownRTier(0, 0)).toBe('none');
    expect(drawdownRTier(0, 10)).toBe('bad');
    expect(drawdownRTier(-2, 10)).toBe('bad');
    expect(drawdownRTier(-5, 10)).toBe('bad');
    expect(drawdownRTier(-9, 10)).toBe('bad');

    expect(pValueTier(null, 1)).toBe('none');
    expect(pValueTier(0.01, -0.5)).toBe('bad');
    expect(pValueTier(0.024, 0.5)).toBe('good');
    expect(pValueTier(0.045, 2.03)).toBe('good');
    expect(pValueTier(0.045, -2.03)).toBe('bad');
    expect(pValueTier(0.18, 0.5)).toBe('average');
  });
});
