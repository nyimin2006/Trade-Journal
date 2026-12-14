import type { Trade, UserSettings } from '../types/trade';

const EPS = 1e-9;

export const EDGE_SCORE_VERSION = 2;

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const normalized = Math.abs(value) < EPS ? 0 : value;
  const rounded = Number(normalized.toFixed(2));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizeRiskPct(riskPct: number): number {
  return Number.isFinite(riskPct) && riskPct > 0 ? riskPct : 1;
}

/** toFixed() that never renders a negative zero (e.g. "-0.00"). */
export function formatFixed(value: number, digits = 2): string {
  const out = value.toFixed(digits);
  return /^-0(?:\.0+)?$/.test(out) ? out.slice(1) : out;
}

/** Normalizes 'YYYY-MM-DD HH:mm' and 'YYYY-MM-DDTHH:mm' to one sortable form. */
export function compareDateTimeStrings(a: string, b: string): number {
  const norm = (s: string) => s.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T');
  return norm(a).localeCompare(norm(b));
}

export function extractDateKey(dateTime: string): string {
  const clean = dateTime.trim();
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  const mo = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

// Two-sided 95% Student-t critical values by degrees of freedom (df = N - 1)
const T_CRIT_95: Record<number, number> = {
  1: 12.706, 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571,
  6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228,
  11: 2.201, 12: 2.179, 13: 2.16, 14: 2.145, 15: 2.131,
  16: 2.12, 17: 2.11, 18: 2.101, 19: 2.093, 20: 2.086,
  21: 2.08, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.06,
  26: 2.056, 27: 2.052, 28: 2.048, 29: 2.045, 30: 2.042,
};

// Two-sided 95% Student-t critical values for tail df > 30
const T_CRIT_95_TAIL: Array<[number, number]> = [
  [30, 2.042],
  [40, 2.021],
  [50, 2.009],
  [60, 2.0],
  [80, 1.99],
  [100, 1.984],
  [120, 1.98],
  [240, 1.97],
];

function studentTCrit95(df: number): number {
  if (df <= 0) return 1.96;
  if (df <= 30) return T_CRIT_95[df] ?? 1.96;
  for (let i = 1; i < T_CRIT_95_TAIL.length; i += 1) {
    const [d0, v0] = T_CRIT_95_TAIL[i - 1];
    const [d1, v1] = T_CRIT_95_TAIL[i];
    if (df <= d1) {
      const ratio = (df - d0) / (d1 - d0);
      return v0 + (v1 - v0) * ratio;
    }
  }
  return 1.96;
}

export function isWinningTrade(t: Trade): boolean {
  return t.actualGrowthR > EPS;
}

export function isLosingTrade(t: Trade): boolean {
  return t.actualGrowthR < -EPS;
}

export interface EquityPoint {
  index: number;
  label: string;
  cumulativeR: number;
  cumulativePct: number;
  compoundPct: number;
  drawdownR: number;
  drawdownPct: number;
  relativeDdPct: number;
  compoundDrawdownPct: number;
}

export interface DailySeriesPoint {
  date: string;
  dayR: number;
  cumR: number;
  relDdPct: number;
  compPct: number;
  compDdPct: number;
  count: number;
}

export interface EdgePillar {
  subject: string;
  score: number;
  weight: number;
  rawLabel: string;
}

export interface QuantSummary {
  closedTrades: Trade[];
  sortedChrono: Trade[];
  closedCount: number;
  winCount: number;
  lossCount: number;
  beCount: number;
  tpHitCount: number;
  profitTslCount: number;
  partialBeWinCount: number;
  reached3RCount: number;
  rulesFollowedCount: number;
  fullWinRate: number;
  lossRate: number;
  beRate: number;
  partial3RRate: number;
  rulesFollowedRate: number;
  totalGrowthR: number;
  totalGrowthPct: number;
  endingCompoundPct: number;
  grossProfitR: number;
  grossLossAbsR: number;
  avgWinR: number;
  avgLossR: number;
  payoffRatio: number | null;
  meanR: number;
  meanPct: number;
  stdDevR: number;
  stdErrorR: number;
  expectancyCiLowR: number | null;
  expectancyCiHighR: number | null;
  var95R: number | null;
  cvar95R: number | null;
  sampleReliability: 'insufficient' | 'low' | 'moderate' | 'high';
  downsideDevR: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  profitFactor: number | null;
  recoveryFactor: number | null;
  currentDrawdownR: number;
  maxDrawdownR: number;
  maxDrawdownPctFixed: number;
  maxRelativeDdPct: number;
  maxDrawdownPctCompound: number;
  maxWinStreak: number;
  maxLossStreak: number;
  currentStreak: { type: 'W' | 'L' | 'None'; count: number };
  tradingDays: number;
  profitableDays: number;
  profitableDaysPct: number;
  profitConcentration: number | null;
  equityCurve: EquityPoint[];
  dailySeries: DailySeriesPoint[];
  edgeScore: number | null;
  edgeScoreVersion: number;
  edgePillars: EdgePillar[];
  tStat: number | null;
  pValue: number | null;
  sqn: number | null;
  sqnLabel: string;
  breakEvenWinRate: number | null;
  nonBeWinRate: number | null;
  kellyPct: number | null;
  halfKellyPct: number | null;
  medianR: number | null;
  bestTradeR: number | null;
  worstTradeR: number | null;
  skewness: number | null;
  kurtosis: number | null;
  ulcerIndexR: number;
  fiveLossStreakProb50: number;
}

function clamp01(val: number): number {
  return Math.min(Math.max(val, 0), 1);
}

function logGamma(z: number): number {
  const coeffs = [
    76.18009172947146, -86.5053203294168, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < coeffs.length; j += 1) {
    y += 1;
    ser += coeffs[j] / y;
  }
  return -tmp + Math.log((2.506628274631001 * ser) / x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 100;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-7) break;
  }
  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function twoSidedStudentTPValue(tAbs: number, df: number): number {
  if (!Number.isFinite(tAbs) || df <= 0) return 1;
  if (tAbs <= 0) return 1;
  const x = df / (df + tAbs * tAbs);
  const p = regularizedIncompleteBeta(df / 2, 0.5, x);
  return Math.min(Math.max(p, 0), 1);
}

function probConsecutiveLossesInN(
  lossProb: number,
  streakLen: number,
  horizon: number,
): number {
  const p = clamp01(lossProb);
  if (p <= 0 || horizon < streakLen) return 0;
  if (p >= 1) return 100;
  let state = Array.from({ length: streakLen + 1 }, () => 0);
  state[0] = 1;
  for (let step = 0; step < horizon; step += 1) {
    const next = Array.from({ length: streakLen + 1 }, () => 0);
    for (let k = 0; k < streakLen; k += 1) {
      next[k + 1] += state[k] * p;
      next[0] += state[k] * (1 - p);
    }
    next[streakLen] += state[streakLen];
    state = next;
  }
  return round2(clamp01(state[streakLen]) * 100);
}

function getSqnLabel(sqn: number | null): string {
  if (sqn === null) return 'Insufficient Data';
  if (sqn < 1.6) return 'Poor / Hard to Trade';
  if (sqn < 2.0) return 'Below Average';
  if (sqn < 2.5) return 'Average';
  if (sqn < 3.0) return 'Good';
  if (sqn < 5.1) return 'Excellent';
  if (sqn < 7.0) return 'Superb';
  return 'Holy Grail';
}

export function computeQuantSummary(
  trades: Trade[],
  riskPct: number,
): QuantSummary {
  const safeRiskPct = normalizeRiskPct(riskPct);

  const closedTrades = trades.filter((t) => t.status !== 'Running');
  const closedCount = closedTrades.length;

  const sortedChrono = [...closedTrades].sort((a, b) => {
    const dt = compareDateTimeStrings(a.dateTime, b.dateTime);
    if (dt !== 0) return dt;
    return (a.id ?? 0) - (b.id ?? 0);
  });

  const winTrades = closedTrades.filter(isWinningTrade);
  const lossTrades = closedTrades.filter(isLosingTrade);
  const winCount = winTrades.length;
  const lossCount = lossTrades.length;
  const beCount = closedCount - winCount - lossCount;

  const tpHitCount = closedTrades.filter((t) => t.status === 'TP Hit').length;
  const profitTslCount = closedTrades.filter(
    (t) => t.status === 'Trailing SL' && t.actualGrowthR > EPS,
  ).length;
  const partialBeWinCount = closedTrades.filter(
    (t) => t.status === 'BE Hit' && t.reached3R && t.actualGrowthR > EPS,
  ).length;

  const fullWinRate = closedCount > 0 ? (winCount / closedCount) * 100 : 0;
  const lossRate = closedCount > 0 ? (lossCount / closedCount) * 100 : 0;
  const beRate = closedCount > 0 ? (beCount / closedCount) * 100 : 0;
  const reached3RCount = closedTrades.filter((t) => t.reached3R).length;
  const partial3RRate =
    closedCount > 0 ? (reached3RCount / closedCount) * 100 : 0;
  const rulesFollowedCount = closedTrades.filter((t) => t.followedRules).length;
  const rulesFollowedRate =
    closedCount > 0 ? (rulesFollowedCount / closedCount) * 100 : 0;

  const rawTotalGrowthR = closedTrades.reduce(
    (sum, t) => sum + t.actualGrowthR,
    0,
  );
  const totalGrowthR = Math.abs(rawTotalGrowthR) < EPS ? 0 : rawTotalGrowthR;
  const totalGrowthPct = totalGrowthR * safeRiskPct;

  const grossProfitR = winTrades.reduce((sum, t) => sum + t.actualGrowthR, 0);
  const grossLossAbsR = Math.abs(
    lossTrades.reduce((sum, t) => sum + t.actualGrowthR, 0),
  );

  const avgWinR = winCount > 0 ? grossProfitR / winCount : 0;
  const avgLossR = lossCount > 0 ? grossLossAbsR / lossCount : 0;
  const payoffRatio: number | null =
    avgLossR > EPS
      ? avgWinR / avgLossR
      : avgWinR > EPS
        ? Infinity
        : null;

  const profitFactor: number | null =
    grossLossAbsR > EPS
      ? grossProfitR / grossLossAbsR
      : grossProfitR > EPS
        ? Infinity
        : null;

  const meanR = closedCount > 0 ? totalGrowthR / closedCount : 0;
  const meanPct = meanR * safeRiskPct;

  // Per-trade Sharpe Ratio (Rf = 0, Bessel sample SD N-1)
  const varianceR =
    closedCount >= 2
      ? closedTrades.reduce((sum, t) => sum + (t.actualGrowthR - meanR) ** 2, 0) /
        (closedCount - 1)
      : 0;
  const stdDevR = Math.sqrt(varianceR);
  const stdErrorR = closedCount >= 2 ? stdDevR / Math.sqrt(closedCount) : 0;
  const tCrit = studentTCrit95(closedCount - 1);
  const expectancyCiLowR: number | null =
    closedCount >= 5 ? round2(meanR - tCrit * stdErrorR) : null;
  const expectancyCiHighR: number | null =
    closedCount >= 5 ? round2(meanR + tCrit * stdErrorR) : null;

  const sortedReturnsR = closedTrades
    .map((t) => t.actualGrowthR)
    .sort((a, b) => a - b);
  let var95R: number | null = null;
  let cvar95R: number | null = null;
  if (closedCount >= 5) {
    const varVal = quantile(sortedReturnsR, 0.05);
    var95R = round2(varVal);
    const tailCount = Math.max(1, Math.ceil(closedCount * 0.05));
    const tailSum = sortedReturnsR
      .slice(0, tailCount)
      .reduce((sum, v) => sum + v, 0);
    cvar95R = round2(tailSum / tailCount);
  }

  const sampleReliability: QuantSummary['sampleReliability'] =
    closedCount < 10
      ? 'insufficient'
      : closedCount < 30
        ? 'low'
        : closedCount < 100
          ? 'moderate'
          : 'high';

  const sharpeRatio: number | null =
    closedCount >= 2 && stdDevR > EPS ? meanR / stdDevR : null;

  // Institutional Sortino Ratio (Target MAR = 0, downside deviation over ALL N trades)
  const downsideMeanSq =
    closedCount > 0
      ? closedTrades.reduce(
          (sum, t) => sum + Math.min(0, t.actualGrowthR) ** 2,
          0,
        ) / closedCount
      : 0;
  const downsideDevR = Math.sqrt(downsideMeanSq);
  const sortinoRatio: number | null =
    closedCount < 2
      ? null
      : downsideDevR > EPS
        ? meanR / downsideDevR
        : meanR > EPS
          ? Infinity
          : null;

  // Chronological Return Curve, Fixed/Relative/Compounding Drawdowns, Streaks (base 100 index)
  let runningR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;
  let peakFixedIdx = 100;
  let maxRelativeDdPct = 0;
  let compIdx = 100;
  let compPeakIdx = 100;
  let maxCompDdPct = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;

  const equityCurve: EquityPoint[] = [];

  sortedChrono.forEach((t, idx) => {
    runningR += t.actualGrowthR;
    if (runningR > peakR) peakR = runningR;
    const ddR = runningR - peakR;
    if (ddR < maxDrawdownR) maxDrawdownR = ddR;

    const fixedIdx = Math.max(0, 100 + runningR * safeRiskPct);
    if (fixedIdx > peakFixedIdx) peakFixedIdx = fixedIdx;
    const relativeDdPct =
      peakFixedIdx > EPS ? ((fixedIdx - peakFixedIdx) / peakFixedIdx) * 100 : 0;
    if (relativeDdPct < maxRelativeDdPct) maxRelativeDdPct = relativeDdPct;

    const tradeReturnFrac = (t.actualGrowthR * safeRiskPct) / 100;
    compIdx = Math.max(0, compIdx * (1 + tradeReturnFrac));
    if (compIdx > compPeakIdx) compPeakIdx = compIdx;
    const compDdPct =
      compPeakIdx > EPS ? ((compIdx - compPeakIdx) / compPeakIdx) * 100 : 0;
    if (compDdPct < maxCompDdPct) maxCompDdPct = compDdPct;

    const compoundPct = compIdx - 100;

    if (isWinningTrade(t)) {
      curWinStreak += 1;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else if (isLosingTrade(t)) {
      curLossStreak += 1;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else {
      curWinStreak = 0;
      curLossStreak = 0;
    }

    equityCurve.push({
      index: idx + 1,
      label: `${t.pair} (${extractDateKey(t.dateTime) || t.dateTime.slice(0, 10)})`,
      cumulativeR: round2(runningR),
      cumulativePct: round2(runningR * safeRiskPct),
      compoundPct: round2(compoundPct),
      drawdownR: round2(ddR),
      drawdownPct: round2(ddR * safeRiskPct),
      relativeDdPct: round2(relativeDdPct),
      compoundDrawdownPct: round2(compDdPct),
    });
  });

  // Daily series (chronological date buckets for Cumulative R + Relative/Compound DD + Net Daily R)
  const dailyMap = new Map<
    string,
    {
      dayR: number;
      count: number;
      endCumR: number;
      endRelDdPct: number;
      endCompPct: number;
      endCompDdPct: number;
    }
  >();
  sortedChrono.forEach((t, idx) => {
    const key = extractDateKey(t.dateTime);
    if (!key) return;
    const eqPt = equityCurve[idx];
    const prev = dailyMap.get(key) ?? {
      dayR: 0,
      count: 0,
      endCumR: 0,
      endRelDdPct: 0,
      endCompPct: 0,
      endCompDdPct: 0,
    };
    dailyMap.set(key, {
      dayR: prev.dayR + t.actualGrowthR,
      count: prev.count + 1,
      endCumR: eqPt.cumulativeR,
      endRelDdPct: Math.min(prev.endRelDdPct, eqPt.relativeDdPct),
      endCompPct: eqPt.compoundPct,
      endCompDdPct: Math.min(prev.endCompDdPct, eqPt.compoundDrawdownPct),
    });
  });

  const dailySeries: DailySeriesPoint[] = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, d]) => ({
      date,
      dayR: round2(d.dayR),
      cumR: d.endCumR,
      relDdPct: d.endRelDdPct,
      compPct: d.endCompPct,
      compDdPct: d.endCompDdPct,
      count: d.count,
    }));

  const tradingDays = dailyMap.size;
  const positiveDaysR = Array.from(dailyMap.values())
    .map((d) => d.dayR)
    .filter((v) => v > EPS);
  const profitableDays = positiveDaysR.length;
  const profitableDaysPct =
    tradingDays > 0 ? (profitableDays / tradingDays) * 100 : 0;

  const totalPositiveDayR = positiveDaysR.reduce((s, v) => s + v, 0);
  const maxWinDayR =
    positiveDaysR.length > 0 ? Math.max(...positiveDaysR) : 0;
  const profitConcentration: number | null =
    totalPositiveDayR > EPS ? maxWinDayR / totalPositiveDayR : null;

  const endingCompoundPct = round2(compIdx - 100);

  const recoveryFactor: number | null =
    Math.abs(maxDrawdownR) > EPS
      ? totalGrowthR / Math.abs(maxDrawdownR)
      : totalGrowthR > EPS
        ? Infinity
        : null;

  const currentStreak: { type: 'W' | 'L' | 'None'; count: number } =
    curWinStreak > 0
      ? { type: 'W', count: curWinStreak }
      : curLossStreak > 0
        ? { type: 'L', count: curLossStreak }
        : { type: 'None', count: 0 };

  // LuxAlgo Edge Score v2 (exact weights & normalization from packages/core/src/edge-score.ts)
  const sWin = clamp01(fullWinRate / 100 / 0.6) * 100;
  const pfVal =
    profitFactor === Infinity ? 3 : (profitFactor ?? 0);
  const sPf = clamp01(pfVal / 3) * 100;
  const currentDrawdownR = runningR - peakR;
  const payoffVal =
    payoffRatio === Infinity ? 2.5 : (payoffRatio ?? 0);
  const sAvgWinLoss = clamp01(payoffVal / 2.5) * 100;
  const ddAbsR = Math.abs(maxDrawdownR);
  const sDrawdown =
    closedCount > 0 ? (1 - clamp01(ddAbsR / 25)) * 100 : 0;
  const sRecovery =
    Math.abs(maxDrawdownR) > EPS
      ? clamp01((recoveryFactor ?? 0) / 3) * 100
      : totalGrowthR > EPS
        ? 100
        : 0;
  const sConsistency =
    profitConcentration === null
      ? 0
      : profitConcentration <= 0.15
        ? 100
        : (1 - clamp01((profitConcentration - 0.15) / 0.85)) * 100;

  const edgePillars: EdgePillar[] = [
    {
      subject: 'Win %',
      score: Math.round(sWin),
      weight: 15,
      rawLabel: `${fullWinRate.toFixed(1)}%`,
    },
    {
      subject: 'Profit factor',
      score: Math.round(sPf),
      weight: 25,
      rawLabel:
        profitFactor === null
          ? '—'
          : profitFactor === Infinity
            ? '∞'
            : profitFactor.toFixed(2),
    },
    {
      subject: 'Avg win/loss',
      score: Math.round(sAvgWinLoss),
      weight: 20,
      rawLabel:
        payoffRatio === null
          ? '—'
          : payoffRatio === Infinity
            ? '∞'
            : `${payoffRatio.toFixed(2)}:1`,
    },
    {
      subject: 'Drawdown',
      score: Math.round(sDrawdown),
      weight: 15,
      rawLabel: closedCount > 0 ? `${round2(maxDrawdownR)}R` : '—',
    },
    {
      subject: 'Recovery',
      score: Math.round(sRecovery),
      weight: 10,
      rawLabel:
        recoveryFactor === null
          ? '—'
          : recoveryFactor === Infinity
            ? '∞'
            : `${formatFixed(recoveryFactor)}x`,
    },
    {
      subject: 'Consistency',
      score: Math.round(sConsistency),
      weight: 15,
      rawLabel:
        profitConcentration === null
          ? '—'
          : `${(profitConcentration * 100).toFixed(0)}% max day`,
    },
  ];

  const weighted =
    (sWin * 15 +
      sPf * 25 +
      sAvgWinLoss * 20 +
      sDrawdown * 15 +
      sRecovery * 10 +
      sConsistency * 15) /
    100;
  const edgeScore: number | null =
    closedCount >= 5 ? Math.round(weighted * 100) / 100 : null;

  const tStat: number | null =
    closedCount >= 2 && stdErrorR > EPS ? round2(meanR / stdErrorR) : null;
  const pValue: number | null =
    tStat !== null
      ? Number(twoSidedStudentTPValue(Math.abs(meanR / stdErrorR), closedCount - 1).toFixed(4))
      : null;

  const sqn: number | null =
    closedCount >= 2 && stdDevR > EPS
      ? round2(Math.sqrt(Math.min(closedCount, 100)) * (meanR / stdDevR))
      : null;
  const sqnLabel = getSqnLabel(sqn);

  const breakEvenWinRate: number | null =
    payoffRatio !== null && payoffRatio > 0 && Number.isFinite(payoffRatio)
      ? round2((1 / (1 + payoffRatio)) * 100)
      : null;
  const nonBeCount = winCount + lossCount;
  const nonBeWinRate: number | null =
    nonBeCount > 0 ? round2((winCount / nonBeCount) * 100) : null;

  let kellyPct: number | null = null;
  if (
    nonBeCount > 0 &&
    payoffRatio !== null &&
    payoffRatio > 0 &&
    Number.isFinite(payoffRatio)
  ) {
    const pWin = winCount / nonBeCount;
    const rawKelly = (pWin - (1 - pWin) / payoffRatio) * 100;
    kellyPct = round2(Math.min(Math.max(rawKelly, 0), 100));
  }
  const halfKellyPct: number | null =
    kellyPct !== null ? round2(kellyPct / 2) : null;

  const sortedR = closedTrades
    .map((t) => t.actualGrowthR)
    .sort((a, b) => a - b);
  const medianR: number | null =
    sortedR.length === 0
      ? null
      : sortedR.length % 2 === 1
        ? round2(sortedR[(sortedR.length - 1) / 2])
        : round2(
            (sortedR[sortedR.length / 2 - 1] + sortedR[sortedR.length / 2]) / 2,
          );
  const bestTradeR: number | null =
    sortedR.length > 0 ? round2(sortedR[sortedR.length - 1]) : null;
  const worstTradeR: number | null =
    sortedR.length > 0 ? round2(sortedR[0]) : null;

  let skewness: number | null = null;
  if (closedCount >= 3 && stdDevR > EPS) {
    const m3 = closedTrades.reduce(
      (sum, t) => sum + Math.pow((t.actualGrowthR - meanR) / stdDevR, 3),
      0,
    );
    skewness = round2(
      (closedCount / ((closedCount - 1) * (closedCount - 2))) * m3,
    );
  }

  let kurtosis: number | null = null;
  if (closedCount >= 4 && stdDevR > EPS) {
    const m4 = closedTrades.reduce(
      (sum, t) => sum + Math.pow((t.actualGrowthR - meanR) / stdDevR, 4),
      0,
    );
    const n = closedCount;
    const term1 = (n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3));
    const term2 = (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3));
    kurtosis = round2(term1 * m4 - term2);
  }

  const ulcerIndexR: number =
    closedCount > 0
      ? round2(
          Math.sqrt(
            equityCurve.reduce((sum, pt) => sum + pt.drawdownR * pt.drawdownR, 0) /
              closedCount,
          ),
        )
      : 0;

  const fiveLossStreakProb50 = probConsecutiveLossesInN(
    lossRate / 100,
    5,
    50,
  );

  return {
    closedTrades,
    sortedChrono,
    closedCount,
    winCount,
    lossCount,
    beCount,
    tpHitCount,
    profitTslCount,
    partialBeWinCount,
    reached3RCount,
    rulesFollowedCount,
    fullWinRate,
    lossRate,
    beRate,
    partial3RRate,
    rulesFollowedRate,
    totalGrowthR: round2(totalGrowthR),
    totalGrowthPct: round2(totalGrowthPct),
    endingCompoundPct,
    grossProfitR: round2(grossProfitR),
    grossLossAbsR: round2(grossLossAbsR),
    avgWinR: round2(avgWinR),
    avgLossR: round2(avgLossR),
    payoffRatio,
    meanR: round2(meanR),
    meanPct: round2(meanPct),
    stdDevR: round2(stdDevR),
    stdErrorR: round2(stdErrorR),
    expectancyCiLowR,
    expectancyCiHighR,
    var95R,
    cvar95R,
    sampleReliability,
    downsideDevR: round2(downsideDevR),
    sharpeRatio,
    sortinoRatio,
    profitFactor,
    recoveryFactor,
    currentDrawdownR: round2(currentDrawdownR),
    maxDrawdownR: round2(maxDrawdownR),
    maxDrawdownPctFixed: round2(maxDrawdownR * safeRiskPct),
    maxRelativeDdPct: round2(maxRelativeDdPct),
    maxDrawdownPctCompound: round2(maxCompDdPct),
    maxWinStreak,
    maxLossStreak,
    currentStreak,
    tradingDays,
    profitableDays,
    profitableDaysPct,
    profitConcentration,
    equityCurve,
    dailySeries,
    edgeScore,
    edgeScoreVersion: EDGE_SCORE_VERSION,
    edgePillars,
    tStat,
    pValue,
    sqn,
    sqnLabel,
    breakEvenWinRate,
    nonBeWinRate,
    kellyPct,
    halfKellyPct,
    medianR,
    bestTradeR,
    worstTradeR,
    skewness,
    kurtosis,
    ulcerIndexR,
    fiveLossStreakProb50,
  };
}

export interface MonteCarloBandPoint {
  step: number;
  p10: number;
  p50: number;
  p90: number;
}

export interface MonteCarloResult {
  bands: MonteCarloBandPoint[];
  medianEndValue: number;
  p10EndValue: number;
  p90EndValue: number;
  probProfitPct: number;
  medianMaxDdR: number;
  medianMaxDdPct: number;
  probBreachLimitPct: number;
  unit: 'R' | '%';
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function runMonteCarloSimulation(
  returnsR: number[],
  options: {
    horizon: number;
    simulations: number;
    riskPct: number;
    ddLimitR?: number;
    ddLimitPct: number;
    mode: 'fixed' | 'compound';
    seed: number;
  },
): MonteCarloResult {
  const { horizon, simulations, riskPct, ddLimitPct, mode, seed } = options;
  const safeRiskPct = normalizeRiskPct(riskPct);
  const effectiveDdLimitR =
    options.ddLimitR !== undefined && options.ddLimitR > 0
      ? options.ddLimitR
      : ddLimitPct / safeRiskPct;

  if (returnsR.length === 0 || horizon <= 0 || simulations <= 0) {
    return {
      bands: [],
      medianEndValue: 0,
      p10EndValue: 0,
      p90EndValue: 0,
      probProfitPct: 0,
      medianMaxDdR: 0,
      medianMaxDdPct: 0,
      probBreachLimitPct: 0,
      unit: mode === 'fixed' ? 'R' : '%',
    };
  }

  const rng = mulberry32(seed);
  const stepValues: number[][] = Array.from(
    { length: horizon + 1 },
    () => [],
  );
  const maxDdRs: number[] = [];
  const maxDdsPct: number[] = [];
  let profitableRuns = 0;
  let breachedRuns = 0;

  for (let sim = 0; sim < simulations; sim += 1) {
    stepValues[0].push(0);

    let cumR = 0;
    let peakR = 0;
    let eq = 1;
    let peakEq = 1;
    let worstDdR = 0;
    let worstDdPct = 0;

    for (let step = 1; step <= horizon; step += 1) {
      const pick = returnsR[Math.floor(rng() * returnsR.length)];

      if (mode === 'fixed') {
        cumR += pick;
        if (cumR > peakR) peakR = cumR;
        const ddR = peakR - cumR;
        if (ddR > worstDdR) worstDdR = ddR;
        const ddPct = ddR * safeRiskPct;
        if (ddPct > worstDdPct) worstDdPct = ddPct;
        stepValues[step].push(cumR);
      } else {
        eq = Math.max(0, eq * (1 + (pick * safeRiskPct) / 100));
        if (eq > peakEq) peakEq = eq;
        const ddPct = peakEq > EPS ? ((peakEq - eq) / peakEq) * 100 : 100;
        if (ddPct > worstDdPct) worstDdPct = ddPct;
        worstDdR = worstDdPct / safeRiskPct;
        stepValues[step].push((eq - 1) * 100);
      }
    }

    const endVal = mode === 'fixed' ? cumR : (eq - 1) * 100;
    if (endVal > EPS) profitableRuns += 1;
    if (mode === 'fixed') {
      if (worstDdR >= effectiveDdLimitR - EPS) breachedRuns += 1;
    } else if (worstDdPct >= ddLimitPct - EPS) {
      breachedRuns += 1;
    }
    maxDdRs.push(worstDdR);
    maxDdsPct.push(worstDdPct);
  }

  const bands: MonteCarloBandPoint[] = stepValues.map((vals, step) => {
    const sorted = [...vals].sort((a, b) => a - b);
    return {
      step,
      p10: round2(quantile(sorted, 0.1)),
      p50: round2(quantile(sorted, 0.5)),
      p90: round2(quantile(sorted, 0.9)),
    };
  });

  const last = bands[bands.length - 1];
  const sortedDdRs = [...maxDdRs].sort((a, b) => a - b);
  const sortedDds = [...maxDdsPct].sort((a, b) => a - b);

  return {
    bands,
    medianEndValue: last.p50,
    p10EndValue: last.p10,
    p90EndValue: last.p90,
    probProfitPct: Number(((profitableRuns / simulations) * 100).toFixed(1)),
    medianMaxDdR: round2(quantile(sortedDdRs, 0.5)),
    medianMaxDdPct: round2(quantile(sortedDds, 0.5)),
    probBreachLimitPct: Number(((breachedRuns / simulations) * 100).toFixed(1)),
    unit: mode === 'fixed' ? 'R' : '%',
  };
}


export interface DisciplineWhatIfPoint {
  index: number;
  date: string;
  pair: string;
  actualCumR: number;
  ruleFollowedCumR: number;
  aGradeCumR: number;
}

export interface MistakeCostItem {
  tag: string;
  count: number;
  totalR: number;
  avgR: number;
}

export interface DisciplineWhatIfSummary {
  series: DisciplineWhatIfPoint[];
  actualTotalR: number;
  ruleFollowedTotalR: number;
  aGradeTotalR: number;
  ruleBreakCostR: number;
  ruleBreakCount: number;
  aGradeCount: number;
  mistakeCostRanking: MistakeCostItem[];
}

export function computeDisciplineWhatIfSeries(
  trades: Trade[],
): DisciplineWhatIfSummary {
  const closedSorted = trades
    .filter((t) => t.status !== 'Running')
    .sort((a, b) => {
      const dt = compareDateTimeStrings(a.dateTime, b.dateTime);
      if (dt !== 0) return dt;
      return (a.id ?? 0) - (b.id ?? 0);
    });

  let actualCumR = 0;
  let ruleFollowedCumR = 0;
  let aGradeCumR = 0;
  let ruleBreakCount = 0;
  let aGradeCount = 0;

  const tagBuckets = new Map<string, { count: number; totalR: number }>();

  const series: DisciplineWhatIfPoint[] = closedSorted.map((t, idx) => {
    actualCumR += t.actualGrowthR;
    if (t.followedRules) {
      ruleFollowedCumR += t.actualGrowthR;
    } else {
      ruleBreakCount += 1;
    }
    if (t.followedRules && (t.grade === 'A+' || t.grade === 'A')) {
      aGradeCumR += t.actualGrowthR;
      aGradeCount += 1;
    }

    (t.tags ?? []).forEach((tag) => {
      const clean = tag.trim();
      if (!clean) return;
      const prev = tagBuckets.get(clean) ?? { count: 0, totalR: 0 };
      prev.count += 1;
      prev.totalR += t.actualGrowthR;
      tagBuckets.set(clean, prev);
    });

    return {
      index: idx + 1,
      date: extractDateKey(t.dateTime),
      pair: t.pair,
      actualCumR: round2(actualCumR),
      ruleFollowedCumR: round2(ruleFollowedCumR),
      aGradeCumR: round2(aGradeCumR),
    };
  });

  const mistakeCostRanking: MistakeCostItem[] = Array.from(tagBuckets.entries())
    .map(([tag, stats]) => ({
      tag,
      count: stats.count,
      totalR: round2(stats.totalR),
      avgR: round2(stats.totalR / stats.count),
    }))
    .filter((item) => item.totalR < 0)
    .sort((a, b) => a.totalR - b.totalR);

  return {
    series,
    actualTotalR: round2(actualCumR),
    ruleFollowedTotalR: round2(ruleFollowedCumR),
    aGradeTotalR: round2(aGradeCumR),
    ruleBreakCostR: round2(ruleFollowedCumR - actualCumR),
    ruleBreakCount,
    aGradeCount,
    mistakeCostRanking,
  };
}

export interface RollingEdgePoint {
  index: number;
  date: string;
  pair: string;
  winRatePct: number;
  expectancyR: number;
  profitFactor: number | null;
}

export interface RollingEdgeSeries {
  windowSize: number;
  points: RollingEdgePoint[];
}

export function computeRollingEdgeSeries(
  trades: Trade[],
  windowSize = 20,
): RollingEdgeSeries {
  const safeWindow = Math.max(2, Math.floor(windowSize));
  const closedSorted = trades
    .filter((t) => t.status !== 'Running')
    .sort((a, b) => {
      const dt = compareDateTimeStrings(a.dateTime, b.dateTime);
      if (dt !== 0) return dt;
      return (a.id ?? 0) - (b.id ?? 0);
    });

  if (closedSorted.length < safeWindow) {
    return { windowSize: safeWindow, points: [] };
  }

  const points: RollingEdgePoint[] = [];
  for (let i = safeWindow - 1; i < closedSorted.length; i += 1) {
    const slice = closedSorted.slice(i - safeWindow + 1, i + 1);
    const wins = slice.filter(isWinningTrade).length;
    const sumR = slice.reduce((acc, t) => acc + t.actualGrowthR, 0);
    const gp = slice
      .filter((t) => t.actualGrowthR > EPS)
      .reduce((acc, t) => acc + t.actualGrowthR, 0);
    const gl = slice
      .filter((t) => t.actualGrowthR < -EPS)
      .reduce((acc, t) => acc + Math.abs(t.actualGrowthR), 0);

    points.push({
      index: i + 1,
      date: extractDateKey(closedSorted[i].dateTime),
      pair: closedSorted[i].pair,
      winRatePct: round2((wins / safeWindow) * 100),
      expectancyR: round2(sumR / safeWindow),
      profitFactor: gl > EPS ? round2(gp / gl) : gp > EPS ? Infinity : null,
    });
  }

  return { windowSize: safeWindow, points };
}

export interface MaeMfePoint {
  pair: string;
  date: string;
  maeR: number | null;
  mfeR: number | null;
  actualGrowthR: number;
  status: string;
  isWin: boolean;
}

export interface MaeMfeAnalytics {
  points: MaeMfePoint[];
  sampleCount: number;
  winnerMaeCount: number;
  winnerMfeCount: number;
  avgWinnerMaeR: number | null;
  p80WinnerMaeR: number | null;
  avgWinnerMfeR: number | null;
  avgCaptureRatioPct: number | null;
  avgLeftOnTableR: number | null;
}

export function computeMaeMfeAnalytics(trades: Trade[]): MaeMfeAnalytics {
  const closedSorted = trades
    .filter(
      (t) =>
        t.status !== 'Running' &&
        ((typeof t.maeR === 'number' && Number.isFinite(t.maeR)) ||
          (typeof t.mfeR === 'number' && Number.isFinite(t.mfeR))),
    )
    .sort((a, b) => compareDateTimeStrings(a.dateTime, b.dateTime));

  const points: MaeMfePoint[] = closedSorted.map((t) => ({
    pair: t.pair,
    date: extractDateKey(t.dateTime),
    maeR:
      typeof t.maeR === 'number' && Number.isFinite(t.maeR)
        ? (() => {
            const v = round2(-Math.abs(t.maeR));
            return Object.is(v, -0) ? 0 : v;
          })()
        : null,
    mfeR:
      typeof t.mfeR === 'number' && Number.isFinite(t.mfeR)
        ? round2(Math.abs(t.mfeR))
        : null,
    actualGrowthR: round2(t.actualGrowthR),
    status: t.status,
    isWin: isWinningTrade(t),
  }));

  const winnerAbsMaes = points
    .filter((p) => p.isWin && p.maeR !== null)
    .map((p) => Math.abs(p.maeR as number))
    .sort((a, b) => a - b);

  const winnerMfes = points
    .filter((p) => p.isWin && p.mfeR !== null)
    .map((p) => p.mfeR as number);

  const captureSamples = points.filter(
    (p) => p.isWin && p.mfeR !== null && (p.mfeR as number) > EPS,
  );

  const avgWinnerMaeR =
    winnerAbsMaes.length > 0
      ? (() => {
          const meanAbs =
            winnerAbsMaes.reduce((s, v) => s + v, 0) / winnerAbsMaes.length;
          const v = round2(-meanAbs);
          return Object.is(v, -0) ? 0 : v;
        })()
      : null;

  const p80WinnerMaeR =
    winnerAbsMaes.length > 0
      ? (() => {
          const v = round2(-quantile(winnerAbsMaes, 0.8));
          return Object.is(v, -0) ? 0 : v;
        })()
      : null;

  const avgWinnerMfeR =
    winnerMfes.length > 0
      ? round2(winnerMfes.reduce((s, v) => s + v, 0) / winnerMfes.length)
      : null;

  const avgCaptureRatioPct =
    captureSamples.length > 0
      ? round2(
          captureSamples.reduce(
            (s, p) =>
              s +
              Math.min(Math.max(p.actualGrowthR / (p.mfeR as number), 0), 1) *
                100,
            0,
          ) / captureSamples.length,
        )
      : null;

  const avgLeftOnTableR =
    captureSamples.length > 0
      ? round2(
          captureSamples.reduce(
            (s, p) => s + Math.max(0, (p.mfeR as number) - p.actualGrowthR),
            0,
          ) / captureSamples.length,
        )
      : null;

  return {
    points,
    sampleCount: points.length,
    winnerMaeCount: winnerAbsMaes.length,
    winnerMfeCount: winnerMfes.length,
    avgWinnerMaeR,
    p80WinnerMaeR,
    avgWinnerMfeR,
    avgCaptureRatioPct,
    avgLeftOnTableR,
  };
}

export interface ModeComparisonSummary {
  rr: QuantSummary;
  live: QuantSummary;
  winRateDelta: number;
  expectancyDeltaR: number;
  profitFactorDelta: number | null;
  rulesFollowedDeltaPct: number;
  maxDrawdownDeltaR: number;
}

export function computeModeComparison(
  allTrades: Trade[],
  riskPct: number,
): ModeComparisonSummary {
  const rrTrades = allTrades.filter((t) => t.mode !== 'live_account');
  const liveTrades = allTrades.filter((t) => t.mode === 'live_account');
  const rr = computeQuantSummary(rrTrades, riskPct);
  const live = computeQuantSummary(liveTrades, riskPct);

  return {
    rr,
    live,
    winRateDelta: round2(live.fullWinRate - rr.fullWinRate),
    expectancyDeltaR: round2(live.meanR - rr.meanR),
    profitFactorDelta:
      rr.profitFactor !== null &&
      live.profitFactor !== null &&
      Number.isFinite(rr.profitFactor) &&
      Number.isFinite(live.profitFactor)
        ? round2(live.profitFactor - rr.profitFactor)
        : null,
    rulesFollowedDeltaPct: round2(live.rulesFollowedRate - rr.rulesFollowedRate),
    maxDrawdownDeltaR: round2(live.maxDrawdownR - rr.maxDrawdownR),
  };
}

export interface PartialWhatIfItem {
  strategy: string;
  netR: number;
  deltaR: number;
  fill: string;
}

export function reconstructUnscaledRunnerR(
  trade: Trade,
  partialTriggerR: number,
  partialClosePct: number,
): number {
  const p = Math.min(1, Math.max(0, partialClosePct / 100));
  const rem = 1 - p;

  if (trade.status === 'TP Hit') {
    if (!trade.reached3R) return trade.actualGrowthR;
    return trade.aimedRR > 0 ? trade.aimedRR : trade.actualGrowthR;
  }
  if (trade.status === 'BE Hit') {
    return 0;
  }
  if (trade.status === 'Trailing SL') {
    if (trade.closedRR !== undefined) return trade.closedRR;
    if (trade.reached3R && rem > 1e-6) {
      return (trade.actualGrowthR - p * partialTriggerR) / rem;
    }
    return trade.actualGrowthR;
  }
  if (trade.status === 'SL Hit') {
    if (trade.reached3R) {
      if (rem <= 1e-6) return -1;
      return (trade.actualGrowthR - p * partialTriggerR) / rem;
    }
    return trade.actualGrowthR;
  }
  return trade.actualGrowthR;
}

export function computePartialWhatIfComparison(
  trades: Trade[],
  settings: Pick<UserSettings, 'partialTriggerR' | 'partialClosePct'>,
): PartialWhatIfItem[] {
  const closed = trades.filter((t) => t.status !== 'Running');
  const triggerR = settings.partialTriggerR;
  const closePct = settings.partialClosePct;

  let actualR = 0;
  let hold100R = 0;
  let closeAtTriggerR = 0;

  closed.forEach((t) => {
    actualR += t.actualGrowthR;
    hold100R += reconstructUnscaledRunnerR(t, triggerR, closePct);
    closeAtTriggerR += t.reached3R
      ? triggerR
      : Math.min(t.actualGrowthR, triggerR);
  });

  const actualRounded = round2(actualR);
  const holdRounded = round2(hold100R);
  const closeTriggerRounded = round2(closeAtTriggerR);

  return [
    {
      strategy: `Actual (${closePct}% @ ${triggerR}R)`,
      netR: actualRounded,
      deltaR: 0,
      fill: '#06b6d4',
    },
    {
      strategy: 'Hold 100% to Exit',
      netR: holdRounded,
      deltaR: round2(holdRounded - actualRounded),
      fill: '#1197e2',
    },
    {
      strategy: `Close 100% @ ${triggerR}R`,
      netR: closeTriggerRounded,
      deltaR: round2(closeTriggerRounded - actualRounded),
      fill: '#10b981',
    },
  ];
}

export type WhatIfStrategyId = 'close_at_3r' | 'actual' | 'hold_100';

export interface WhatIfStrategyMetrics {
  id: WhatIfStrategyId;
  label: string;
  shortLabel: string;
  netR: number;
  netPct: number;
  deltaVsActualR: number;
  deltaVsClose3RR: number;
  winRate: number;
  expectancyR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  avgWinR: number;
  bestTradeR: number;
  wins: number;
  losses: number;
  breakevens: number;
  color: string;
}

export interface ThreeRWhatIfEquityPoint {
  index: number;
  label: string;
  dateTime: string;
  pair: string;
  actualCumR: number;
  closeAt3RCumR: number;
  hold100CumR: number;
}

export interface ThreeRWhatIfTradeRow {
  trade: Trade;
  actualR: number;
  hold100R: number;
  closeAt3RR: number;
  deltaVsActualR: number;
  deltaVsHoldR: number;
  holdVsClose3RR: number;
  actualVsClose3RR: number;
}

export interface ThreeRWhatIfAnalysis {
  triggerR: number;
  closePct: number;
  closedCount: number;
  runningCount: number;
  reached3RCount: number;
  reached3RRate: number;
  savedBy3RCount: number;
  savedBy3RTotalR: number;
  leftOnTableCount: number;
  leftOnTableTotalR: number;
  protectedBy3RCount: number;
  protectedBy3RTotalR: number;
  missedRunnersCount: number;
  missedRunnersTotalR: number;
  close3RVsActualR: number;
  close3RVsHoldR: number;
  holdVsClose3RR: number;
  actualVsClose3RR: number;
  bestStrategyId: WhatIfStrategyId;
  strategies: WhatIfStrategyMetrics[];
  equitySeries: ThreeRWhatIfEquityPoint[];
  tradeRows: ThreeRWhatIfTradeRow[];
}

function buildStrategyMetrics(
  id: WhatIfStrategyId,
  label: string,
  shortLabel: string,
  color: string,
  values: number[],
  riskPct: number,
  actualNetR: number,
  closeAt3RNetR: number,
): WhatIfStrategyMetrics {
  const count = values.length;
  let netR = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let bestTradeR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  values.forEach((r, idx) => {
    netR += r;
    if (r > 1e-9) {
      wins += 1;
      grossWinR += r;
    } else if (r < -1e-9) {
      losses += 1;
      grossLossR += Math.abs(r);
    } else {
      breakevens += 1;
    }
    if (idx === 0 || r > bestTradeR) {
      bestTradeR = r;
    }
    if (netR > peakR) {
      peakR = netR;
    }
    const dd = peakR - netR;
    if (dd > maxDrawdownR) {
      maxDrawdownR = dd;
    }
  });

  const roundedNetR = round2(netR);
  const netPct = round2(netR * riskPct);
  const winRate = count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0;
  const expectancyR = count > 0 ? round2(netR / count) : 0;
  const profitFactor =
    grossLossR > 1e-9
      ? round2(grossWinR / grossLossR)
      : grossWinR > 1e-9
        ? Infinity
        : null;
  const avgWinR = wins > 0 ? round2(grossWinR / wins) : 0;

  return {
    id,
    label,
    shortLabel,
    netR: roundedNetR,
    netPct,
    deltaVsActualR: id === 'actual' ? 0 : round2(roundedNetR - actualNetR),
    deltaVsClose3RR:
      id === 'close_at_3r' ? 0 : round2(roundedNetR - closeAt3RNetR),
    winRate,
    expectancyR,
    profitFactor,
    maxDrawdownR: round2(maxDrawdownR),
    avgWinR,
    bestTradeR: count > 0 ? round2(bestTradeR) : 0,
    wins,
    losses,
    breakevens,
    color,
  };
}

export function computeThreeRWhatIfAnalysis(
  trades: Trade[],
  settings: Pick<
    UserSettings,
    'partialTriggerR' | 'partialClosePct' | 'riskPercentPerTrade'
  >,
): ThreeRWhatIfAnalysis {
  const triggerR = settings.partialTriggerR;
  const closePct = settings.partialClosePct;
  const riskPct = normalizeRiskPct(settings.riskPercentPerTrade);

  const runningCount = trades.filter((t) => t.status === 'Running').length;
  const closedSorted = trades
    .filter((t) => t.status !== 'Running')
    .sort((a, b) => compareDateTimeStrings(a.dateTime, b.dateTime));

  const actualValues: number[] = [];
  const holdValues: number[] = [];
  const close3RValues: number[] = [];
  const equitySeries: ThreeRWhatIfEquityPoint[] = [];
  const tradeRowsAsc: ThreeRWhatIfTradeRow[] = [];

  let actualCum = 0;
  let holdCum = 0;
  let close3RCum = 0;
  let reached3RCount = 0;
  let savedBy3RCount = 0;
  let savedBy3RTotalR = 0;
  let leftOnTableCount = 0;
  let leftOnTableTotalR = 0;
  let protectedBy3RCount = 0;
  let protectedBy3RTotalR = 0;
  let missedRunnersCount = 0;
  let missedRunnersTotalR = 0;

  closedSorted.forEach((t, idx) => {
    const actualR = round2(t.actualGrowthR);
    const hold100R = round2(reconstructUnscaledRunnerR(t, triggerR, closePct));
    const closeAt3RR = round2(
      t.reached3R ? triggerR : Math.min(t.actualGrowthR, triggerR),
    );

    if (t.reached3R) {
      reached3RCount += 1;
    }

    const deltaVsActualR = round2(closeAt3RR - actualR);
    const deltaVsHoldR = round2(closeAt3RR - hold100R);
    const holdVsClose3RR = round2(hold100R - closeAt3RR);
    const actualVsClose3RR = round2(actualR - closeAt3RR);

    if (deltaVsActualR > 1e-9) {
      savedBy3RCount += 1;
      savedBy3RTotalR += deltaVsActualR;
    } else if (deltaVsActualR < -1e-9) {
      leftOnTableCount += 1;
      leftOnTableTotalR += actualR - closeAt3RR;
    }

    if (deltaVsHoldR > 1e-9) {
      protectedBy3RCount += 1;
      protectedBy3RTotalR += deltaVsHoldR;
    } else if (holdVsClose3RR > 1e-9) {
      missedRunnersCount += 1;
      missedRunnersTotalR += holdVsClose3RR;
    }

    actualValues.push(actualR);
    holdValues.push(hold100R);
    close3RValues.push(closeAt3RR);

    actualCum += actualR;
    holdCum += hold100R;
    close3RCum += closeAt3RR;

    equitySeries.push({
      index: idx + 1,
      label: `#${idx + 1}`,
      dateTime: t.dateTime,
      pair: t.pair,
      actualCumR: round2(actualCum),
      closeAt3RCumR: round2(close3RCum),
      hold100CumR: round2(holdCum),
    });

    tradeRowsAsc.push({
      trade: t,
      actualR,
      hold100R,
      closeAt3RR,
      deltaVsActualR,
      deltaVsHoldR,
      holdVsClose3RR,
      actualVsClose3RR,
    });
  });

  const actualNetR = round2(actualValues.reduce((s, v) => s + v, 0));
  const closeAt3RNetR = round2(close3RValues.reduce((s, v) => s + v, 0));

  const closeAt3RMetrics = buildStrategyMetrics(
    'close_at_3r',
    `${triggerR}R Plan (Close 100%)`,
    `${triggerR}R Plan`,
    '#10b981',
    close3RValues,
    riskPct,
    actualNetR,
    closeAt3RNetR,
  );
  const hold100Metrics = buildStrategyMetrics(
    'hold_100',
    'Hold 100% to Exit',
    'Hold 100%',
    '#1197e2',
    holdValues,
    riskPct,
    actualNetR,
    closeAt3RNetR,
  );
  const actualMetrics = buildStrategyMetrics(
    'actual',
    closePct >= 100 ? 'Logged Exits' : `Logged (${closePct}% @ ${triggerR}R)`,
    'Logged',
    '#06b6d4',
    actualValues,
    riskPct,
    actualNetR,
    closeAt3RNetR,
  );

  // Tie-break order: close_at_3r -> hold_100 -> actual
  const ranked = [closeAt3RMetrics, hold100Metrics, actualMetrics].sort(
    (a, b) => b.netR - a.netR,
  );
  const bestStrategyId = ranked[0].id;

  const closedCount = closedSorted.length;
  const reached3RRate =
    closedCount > 0 ? Number(((reached3RCount / closedCount) * 100).toFixed(1)) : 0;

  return {
    triggerR,
    closePct,
    closedCount,
    runningCount,
    reached3RCount,
    reached3RRate,
    savedBy3RCount,
    savedBy3RTotalR: round2(savedBy3RTotalR),
    leftOnTableCount,
    leftOnTableTotalR: round2(leftOnTableTotalR),
    protectedBy3RCount,
    protectedBy3RTotalR: round2(protectedBy3RTotalR),
    missedRunnersCount,
    missedRunnersTotalR: round2(missedRunnersTotalR),
    close3RVsActualR: round2(closeAt3RMetrics.netR - actualMetrics.netR),
    close3RVsHoldR: round2(closeAt3RMetrics.netR - hold100Metrics.netR),
    holdVsClose3RR: round2(hold100Metrics.netR - closeAt3RMetrics.netR),
    actualVsClose3RR: round2(actualMetrics.netR - closeAt3RMetrics.netR),
    bestStrategyId,
    strategies: [closeAt3RMetrics, hold100Metrics, actualMetrics],
    equitySeries,
    tradeRows: [...tradeRowsAsc].reverse(),
  };
}

export function extractCalendarParts(dateTime: string): {
  year: string;
  yearMonth: string;
  dayOfWeek: number;
} | null {
  const clean = dateTime.trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    return {
      year: m[1],
      yearMonth: `${m[1]}-${m[2]}`,
      dayOfWeek: new Date(y, mo - 1, d).getDay(),
    };
  }
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const mo = String(parsed.getMonth() + 1).padStart(2, '0');
  return {
    year: String(y),
    yearMonth: `${y}-${mo}`,
    dayOfWeek: parsed.getDay(),
  };
}
