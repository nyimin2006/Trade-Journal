const WEEK_ORDINALS = [
  'First Week',
  'Second Week',
  'Third Week',
  'Fourth Week',
  'Fifth Week',
  'Sixth Week',
] as const;

export function formatSignedR(val: number): string {
  const n = Math.abs(val) < 0.005 ? 0 : val;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}R`;
}

export function formatSignedPct(val: number): string {
  const n = Math.abs(val) < 0.005 ? 0 : val;
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function formatWeekOrdinal(weekNum: number): string {
  return WEEK_ORDINALS[weekNum - 1] ?? `Week ${weekNum}`;
}

export function computeNonBeWinRate(
  winCount: number,
  lossCount: number,
): number | null {
  const nonBeCount = winCount + lossCount;
  return nonBeCount > 0
    ? Number(((winCount / nonBeCount) * 100).toFixed(1))
    : null;
}

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeBreakevenWinRate(triggerR: number): number {
  const safeR = triggerR > 0 ? triggerR : 3;
  return Number(((1 / (1 + safeR)) * 100).toFixed(1));
}
