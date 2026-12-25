export interface MarketSessionSnapshot {
  londonOpen: boolean;
  nyOpen: boolean;
  isWeekend: boolean;
  nycTime: string;
  localTime: string;
  londonLocalWindow: string;
  nyLocalWindow: string;
  statusLabel: 'London' | 'NY' | 'Off-Hours' | 'Weekend';
  nextEventLabel: string;
}

interface NycParts {
  year: number;
  month: number;
  day: number;
  weekdayIndex: number; // 0 = Sun .. 6 = Sat
  hour: number;
  minute: number;
  totalMinutes: number;
  timeStr: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const NYC_TZ = 'America/New_York';
const LONDON_OPEN_MIN = 2 * 60; // 02:00 NYC
const LONDON_CLOSE_MIN = 8 * 60; // 08:00 NYC
const NY_OPEN_MIN = 8 * 60; // 08:00 NYC
const NY_CLOSE_MIN = 17 * 60; // 17:00 NYC

function getNycParts(date: Date): NycParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: NYC_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  let year = date.getUTCFullYear();
  let month = date.getUTCMonth() + 1;
  let day = date.getUTCDate();
  let weekday = 'Mon';
  let hour = 0;
  let minute = 0;

  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'weekday') weekday = p.value;
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }

  return {
    year,
    month,
    day,
    weekdayIndex: WEEKDAY_MAP[weekday] ?? 1,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function formatTimeInZone(date: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(timeZone ? { timeZone } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function nycHourToDate(
  nyYear: number,
  nyMonth: number,
  nyDay: number,
  targetHour: number,
): Date {
  // Start with UTC guess (NYC is UTC-4 or UTC-5), then converge in <= 2 steps
  let guess = new Date(Date.UTC(nyYear, nyMonth - 1, nyDay, targetHour + 5, 0));
  for (let i = 0; i < 2; i += 1) {
    const p = getNycParts(guess);
    const actualUtcDays = Date.UTC(p.year, p.month - 1, p.day);
    const targetUtcDays = Date.UTC(nyYear, nyMonth - 1, nyDay);
    const dayDiff = Math.round((targetUtcDays - actualUtcDays) / 86400000);
    const minDiff = dayDiff * 1440 + (targetHour * 60 - p.totalMinutes);
    if (minDiff === 0) break;
    guess = new Date(guess.getTime() + minDiff * 60000);
  }
  return guess;
}

export function formatDurationMinutes(totalMinutes: number): string {
  const clamped = Math.max(1, Math.round(totalMinutes));
  const h = Math.floor(clamped / 60);
  const rem = clamped % 60;
  if (h > 0 && rem > 0) return `${h}h ${rem}m`;
  if (h > 0) return `${h}h`;
  return `${rem}m`;
}

function isWeekday(dayIdx: number): boolean {
  return dayIdx >= 1 && dayIdx <= 5;
}

function minutesUntilNextWeekdayHour(
  parts: NycParts,
  targetHour: number,
): number {
  const targetMin = targetHour * 60;
  if (isWeekday(parts.weekdayIndex) && parts.totalMinutes < targetMin) {
    return targetMin - parts.totalMinutes;
  }
  for (let offset = 1; offset <= 4; offset += 1) {
    const nextDay = (parts.weekdayIndex + offset) % 7;
    if (isWeekday(nextDay)) {
      return offset * 24 * 60 - parts.totalMinutes + targetMin;
    }
  }
  return targetMin;
}

export function getMarketSessionSnapshot(
  now: Date = new Date(),
  localTimeZone?: string,
): MarketSessionSnapshot {
  const nyc = getNycParts(now);

  const isWeekend =
    nyc.weekdayIndex === 6 ||
    (nyc.weekdayIndex === 5 && nyc.totalMinutes >= NY_CLOSE_MIN) ||
    (nyc.weekdayIndex === 0 && nyc.totalMinutes < NY_CLOSE_MIN);

  const londonOpen =
    !isWeekend &&
    isWeekday(nyc.weekdayIndex) &&
    nyc.totalMinutes >= LONDON_OPEN_MIN &&
    nyc.totalMinutes < LONDON_CLOSE_MIN;

  const nyOpen =
    !isWeekend &&
    isWeekday(nyc.weekdayIndex) &&
    nyc.totalMinutes >= NY_OPEN_MIN &&
    nyc.totalMinutes < NY_CLOSE_MIN;

  const statusLabel: MarketSessionSnapshot['statusLabel'] = isWeekend
    ? 'Weekend'
    : londonOpen
      ? 'London'
      : nyOpen
        ? 'NY'
        : 'Off-Hours';

  let nextEventLabel = 'Market closed · Weekend';
  if (!isWeekend) {
    if (londonOpen) {
      nextEventLabel = `NY opens in ${formatDurationMinutes(NY_OPEN_MIN - nyc.totalMinutes)}`;
    } else if (nyOpen) {
      nextEventLabel = `NY closes in ${formatDurationMinutes(NY_CLOSE_MIN - nyc.totalMinutes)}`;
    } else {
      nextEventLabel = `London opens in ${formatDurationMinutes(minutesUntilNextWeekdayHour(nyc, 2))}`;
    }
  }

  const ldnStart = formatTimeInZone(
    nycHourToDate(nyc.year, nyc.month, nyc.day, 2),
    localTimeZone,
  );
  const ldnEnd = formatTimeInZone(
    nycHourToDate(nyc.year, nyc.month, nyc.day, 8),
    localTimeZone,
  );
  const nyStart = ldnEnd;
  const nyEnd = formatTimeInZone(
    nycHourToDate(nyc.year, nyc.month, nyc.day, 17),
    localTimeZone,
  );

  return {
    londonOpen,
    nyOpen,
    isWeekend,
    nycTime: nyc.timeStr,
    localTime: formatTimeInZone(now, localTimeZone),
    londonLocalWindow: `${ldnStart} – ${ldnEnd}`,
    nyLocalWindow: `${nyStart} – ${nyEnd}`,
    statusLabel,
    nextEventLabel,
  };
}

export function detectSessionFromLocalDateTime(
  rawDateTime: string,
  now: Date = new Date(),
): { session: 'London' | 'NY'; nycTime: string } {
  const trimmed = rawDateTime.trim();
  const hasExplicitTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  let date: Date | null = null;

  const dtMatch = !hasExplicitTz
    ? trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/)
    : null;
  if (dtMatch) {
    date = new Date(
      Number(dtMatch[1]),
      Number(dtMatch[2]) - 1,
      Number(dtMatch[3]),
      Number(dtMatch[4]),
      Number(dtMatch[5]),
    );
  } else {
    const dOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dOnly) {
      date = new Date(
        Number(dOnly[1]),
        Number(dOnly[2]) - 1,
        Number(dOnly[3]),
        0,
        0,
      );
    } else if (trimmed) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        date = parsed;
      }
    }
  }

  const target = date && !Number.isNaN(date.getTime()) ? date : now;
  const nyc = getNycParts(target);
  return {
    session: nyc.hour < 8 ? 'London' : 'NY',
    nycTime: nyc.timeStr,
  };
}
