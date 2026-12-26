import { round2, roundTo } from './quantMath';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const WEEK_ORDINALS = [
  'First Week',
  'Second Week',
  'Third Week',
  'Fourth Week',
  'Fifth Week',
  'Sixth Week',
] as const;

export function formatSignedR(val: number): string {
  const n = round2(val);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}R`;
}

export function formatSignedPct(val: number): string {
  const n = round2(val);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function formatWeekOrdinal(weekNum: number): string {
  return WEEK_ORDINALS[weekNum - 1] ?? `Week ${weekNum}`;
}

export function formatMonthWeekOrdinal(monthIdx: number, weekNum: number): string {
  const ordinal = formatWeekOrdinal(weekNum);
  const monthName = SHORT_MONTHS[monthIdx];
  return monthName ? `${monthName} ${ordinal}` : ordinal;
}

export function formatWeeklyNoteLabel(
  dateKey: string,
  selectedMonth?: string,
): string {
  const sundayStr = dateKey.slice(5);
  const m = sundayStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return `Week of ${sundayStr}`;
  const sunday = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(sunday.getTime())) return `Week of ${sundayStr}`;

  let targetYear: number;
  let targetMonthIdx: number;
  const sm = selectedMonth?.match(/^(\d{4})-(\d{2})$/);
  if (sm) {
    targetYear = Number(sm[1]);
    targetMonthIdx = Number(sm[2]) - 1;
  } else {
    const saturday = new Date(
      sunday.getFullYear(),
      sunday.getMonth(),
      sunday.getDate() + 6,
    );
    targetYear = saturday.getFullYear();
    targetMonthIdx = saturday.getMonth();
  }

  const firstOfMonth = new Date(targetYear, targetMonthIdx, 1);
  const firstWeekSunday = new Date(
    targetYear,
    targetMonthIdx,
    1 - firstOfMonth.getDay(),
  );
  const weekNum =
    Math.round(
      (sunday.getTime() - firstWeekSunday.getTime()) / (7 * 86_400_000),
    ) + 1;
  return weekNum >= 1 && weekNum <= 6
    ? `${formatMonthWeekOrdinal(targetMonthIdx, weekNum)} (${sundayStr})`
    : `Week of ${sundayStr}`;
}

export function formatBreakevenPayoffContext(
  breakEvenWinRate: number | null,
  payoffRatio: number | null,
  triggerR: number,
): string {
  if (
    breakEvenWinRate !== null &&
    payoffRatio !== null &&
    Number.isFinite(payoffRatio) &&
    payoffRatio > 0
  ) {
    return `at your ${payoffRatio.toFixed(2)}:1 average payoff`;
  }
  return `at ${triggerR}R`;
}

export function computeNonBeWinRate(
  winCount: number,
  lossCount: number,
): number | null {
  const nonBeCount = winCount + lossCount;
  return nonBeCount > 0 ? roundTo((winCount / nonBeCount) * 100, 1) : null;
}

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatLocalDateTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${formatLocalDateKey(date)}T${hh}:${mm}`;
}

export function computeBreakevenWinRate(triggerR: number): number {
  const safeR = triggerR > 0 ? triggerR : 3;
  return roundTo((1 / (1 + safeR)) * 100, 1);
}
