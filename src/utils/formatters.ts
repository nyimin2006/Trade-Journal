const WEEK_ORDINALS = [
  'First Week',
  'Second Week',
  'Third Week',
  'Fourth Week',
  'Fifth Week',
  'Sixth Week',
] as const;

export function formatSignedR(val: number): string {
  const n = Math.abs(val) < 1e-9 ? 0 : val;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}R`;
}

export function formatSignedPct(val: number): string {
  const n = Math.abs(val) < 1e-9 ? 0 : val;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function formatWeekOrdinal(weekNum: number): string {
  return WEEK_ORDINALS[weekNum - 1] ?? `Week ${weekNum}`;
}

export function formatWeekKeyLabel(sundayStr: string): string {
  const [y, m, d] = sundayStr.split('-').map(Number);
  if (!y || !m || !d) return `Week of ${sundayStr}`;
  const sunday = new Date(y, m - 1, d);
  const firstDay = new Date(y, m - 1, 1);
  const firstWeekSunday = new Date(y, m - 1, 1 - firstDay.getDay());
  const weekNum =
    Math.round(
      (sunday.getTime() - firstWeekSunday.getTime()) / (7 * 86_400_000),
    ) + 1;
  const ordinal = WEEK_ORDINALS[weekNum - 1];
  return ordinal ? `${ordinal} (${sundayStr})` : `Week of ${sundayStr}`;
}

export function computeNonBeWinRate(
  winCount: number,
  lossCount: number,
): number {
  const nonBeCount = winCount + lossCount;
  return nonBeCount > 0
    ? Number(((winCount / nonBeCount) * 100).toFixed(1))
    : 0;
}

export function computeBreakevenWinRate(triggerR: number): number {
  const safeR = triggerR > 0 ? triggerR : 3;
  return Number(((1 / (1 + safeR)) * 100).toFixed(1));
}
