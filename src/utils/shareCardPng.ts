import type { SessionType, Trade } from '../types/trade';
import {
  computeNonBeWinRate,
  formatLocalDateKey,
  formatSignedPct,
  formatSignedR,
} from './formatters';
import {
  extractDateKey,
  normalizeRiskPct,
  round2,
} from './quantMath';

export interface RecapCardStats {
  totalTrades: number;
  tpCount: number;
  beCount: number;
  slCount: number;
  netR: number;
  netPct: number;
  winRateExclBe: number | null;
  rulesFollowedPct: number | null;
  activeDays: number;
  beDays: number;
  greenDays: number;
  redDays: number;
  bestSession: SessionType | null;
  topPair: string | null;
}

export interface MonthlyCardDayCell {
  dayNum: number;
  dateKey: string;
  monthShort?: string;
  isOutsideMonth: boolean;
  isWeekend: boolean;
  rawR: number;
  growthR: number;
  count: number;
}

export interface MonthlyCardWeekRow {
  weekNum: number;
  days: MonthlyCardDayCell[];
  growthR: number;
  count: number;
}

export interface MonthlyCardGrid {
  includeWeekends: boolean;
  weeks: MonthlyCardWeekRow[];
}

export interface WeeklyCardDayTile {
  dateKey: string;
  dayName: string;
  rawR: number;
  growthR: number;
  count: number;
}

const PALETTE = {
  bg: '#08080a',
  card: '#101013',
  cardInner: '#15151a',
  border: '#222228',
  text: '#f4f4f4',
  muted: '#94a3b8',
  dim: '#64748b',
  green: '#10b981',
  greenBg: 'rgba(16, 185, 129, 0.14)',
  greenBorder: 'rgba(16, 185, 129, 0.42)',
  red: '#f43f5e',
  redBg: 'rgba(244, 63, 94, 0.14)',
  redBorder: 'rgba(244, 63, 94, 0.42)',
  yellow: '#eab308',
  yellowBg: 'rgba(234, 179, 8, 0.14)',
  yellowBorder: 'rgba(234, 179, 8, 0.42)',
  blue: '#3b82f6',
  accent: '#1197e2',
} as const;

export function computeRecapCardStats(
  trades: Trade[],
  riskPercentPerTrade: number,
): RecapCardStats {
  const closed = trades.filter((t) => t.status !== 'Running');
  const safeRiskPct = normalizeRiskPct(riskPercentPerTrade);

  let tpCount = 0;
  let slCount = 0;
  let beCount = 0;
  let rawNetR = 0;
  let rulesYes = 0;

  const dayMap = new Map<string, number>();
  const sessionMap = new Map<SessionType, number>();
  const pairMap = new Map<string, number>();

  for (const t of closed) {
    rawNetR += t.actualGrowthR;
    if (t.actualGrowthR > 1e-9) tpCount += 1;
    else if (t.actualGrowthR < -1e-9) slCount += 1;
    else beCount += 1;

    if (t.followedRules) rulesYes += 1;

    const dk = extractDateKey(t.dateTime);
    if (dk) {
      dayMap.set(dk, (dayMap.get(dk) ?? 0) + t.actualGrowthR);
    }
    sessionMap.set(
      t.session,
      (sessionMap.get(t.session) ?? 0) + t.actualGrowthR,
    );
    pairMap.set(t.pair, (pairMap.get(t.pair) ?? 0) + 1);
  }

  const netR = round2(rawNetR);
  const netPct = round2(rawNetR * safeRiskPct);
  const winRateExclBe = computeNonBeWinRate(tpCount, slCount);
  const rulesFollowedPct =
    closed.length > 0 ? round2((rulesYes / closed.length) * 100) : null;

  let greenDays = 0;
  let redDays = 0;
  for (const val of dayMap.values()) {
    const r = round2(val);
    if (r > 0) greenDays += 1;
    else if (r < 0) redDays += 1;
  }

  let bestSession: SessionType | null = null;
  let bestSessionR = -Infinity;
  for (const [sess, r] of sessionMap.entries()) {
    if (r > bestSessionR) {
      bestSessionR = r;
      bestSession = sess;
    }
  }

  let topPair: string | null = null;
  let topPairCount = 0;
  for (const [pair, cnt] of pairMap.entries()) {
    if (cnt > topPairCount) {
      topPairCount = cnt;
      topPair = pair;
    }
  }

  const activeDays = dayMap.size;
  const beDays = activeDays - greenDays - redDays;

  return {
    totalTrades: closed.length,
    tpCount,
    beCount,
    slCount,
    netR,
    netPct,
    winRateExclBe,
    rulesFollowedPct,
    activeDays,
    beDays,
    greenDays,
    redDays,
    bestSession,
    topPair,
  };
}

export function buildMonthlyCardGrid(
  trades: Trade[],
  viewMonth: string,
): MonthlyCardGrid {
  const [yStr, mStr] = viewMonth.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const mIdx = (Number(mStr) || 1) - 1;

  const dayMap = new Map<string, { rawR: number; count: number }>();
  let includeWeekends = false;

  for (const t of trades) {
    if (t.status === 'Running') continue;
    const key = extractDateKey(t.dateTime);
    if (!key) continue;
    const prev = dayMap.get(key) ?? { rawR: 0, count: 0 };
    dayMap.set(key, {
      rawR: prev.rawR + t.actualGrowthR,
      count: prev.count + 1,
    });
    if (key.startsWith(`${y}-${String(mIdx + 1).padStart(2, '0')}-`)) {
      const [ky, km, kd] = key.split('-').map(Number);
      const dow = new Date(ky, km - 1, kd).getDay();
      if (dow === 0 || dow === 6) includeWeekends = true;
    }
  }

  const firstDay = new Date(y, mIdx, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(y, mIdx + 1, 0).getDate();
  const allCells: MonthlyCardDayCell[] = [];

  for (let i = 0; i < startOffset; i += 1) {
    const d = new Date(y, mIdx, 1 - startOffset + i);
    const dateKey = formatLocalDateKey(d);
    const stat = dayMap.get(dateKey);
    const dow = d.getDay();
    allCells.push({
      dayNum: d.getDate(),
      dateKey,
      monthShort: d.toLocaleDateString(undefined, { month: 'short' }),
      isOutsideMonth: true,
      isWeekend: dow === 0 || dow === 6,
      rawR: stat?.rawR ?? 0,
      growthR: stat ? round2(stat.rawR) : 0,
      count: stat?.count ?? 0,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(y, mIdx, day);
    const dateKey = formatLocalDateKey(d);
    const stat = dayMap.get(dateKey);
    const dow = d.getDay();
    allCells.push({
      dayNum: day,
      dateKey,
      isOutsideMonth: false,
      isWeekend: dow === 0 || dow === 6,
      rawR: stat?.rawR ?? 0,
      growthR: stat ? round2(stat.rawR) : 0,
      count: stat?.count ?? 0,
    });
  }

  const trailing = (7 - (allCells.length % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) {
    const d = new Date(y, mIdx, daysInMonth + 1 + i);
    const dateKey = formatLocalDateKey(d);
    const stat = dayMap.get(dateKey);
    const dow = d.getDay();
    allCells.push({
      dayNum: d.getDate(),
      dateKey,
      monthShort: d.toLocaleDateString(undefined, { month: 'short' }),
      isOutsideMonth: true,
      isWeekend: dow === 0 || dow === 6,
      rawR: stat?.rawR ?? 0,
      growthR: stat ? round2(stat.rawR) : 0,
      count: stat?.count ?? 0,
    });
  }

  const weeks: MonthlyCardWeekRow[] = [];
  for (let i = 0; i < allCells.length; i += 7) {
    const slice = allCells.slice(i, i + 7);
    const days = includeWeekends ? slice : slice.slice(1, 6);
    if (!includeWeekends && days.every((c) => c.isOutsideMonth)) continue;
    const rawR = slice.reduce((acc, c) => acc + c.rawR, 0);
    const count = slice.reduce((acc, c) => acc + c.count, 0);
    weeks.push({
      weekNum: weeks.length + 1,
      days,
      growthR: round2(rawR),
      count,
    });
  }

  return { includeWeekends, weeks };
}

export function buildWeeklyCardDays(
  trades: Trade[],
  weekStartKey: string,
): { includeWeekends: boolean; days: WeeklyCardDayTile[] } {
  const m = weekStartKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const start = m
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    : new Date();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
  const allDays: WeeklyCardDayTile[] = [];

  for (let i = 0; i < 7; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const dateKey = formatLocalDateKey(d);
    const dayTrades = trades.filter(
      (t) =>
        t.status !== 'Running' && extractDateKey(t.dateTime) === dateKey,
    );
    const rawR = dayTrades.reduce((s, t) => s + t.actualGrowthR, 0);
    allDays.push({
      dateKey,
      dayName: dayNames[d.getDay()],
      rawR,
      growthR: round2(rawR),
      count: dayTrades.length,
    });
  }

  const includeWeekends = allDays[0].count > 0 || allDays[6].count > 0;
  return {
    includeWeekends,
    days: includeWeekends ? allDays : allDays.slice(1, 6),
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

async function downloadCanvasPng(
  canvas: HTMLCanvasElement,
  filename: string,
): Promise<boolean> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  );
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function createHiDpiCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(dpr, dpr);
  return { canvas, ctx };
}

export async function exportMonthlyCalendarPng(opts: {
  trades: Trade[];
  viewMonth: string;
  monthLabel: string;
  riskPercentPerTrade: number;
  partialTriggerR: number;
  brandName: string;
  scopeLabel: string;
}): Promise<boolean> {
  const width = 1200;
  const height = 760;
  const setup = createHiDpiCanvas(width, height);
  if (!setup) return false;
  const { canvas, ctx } = setup;

  const monthTrades = opts.trades.filter(
    (t) =>
      t.status !== 'Running' &&
      extractDateKey(t.dateTime).startsWith(`${opts.viewMonth}-`),
  );
  const stats = computeRecapCardStats(monthTrades, opts.riskPercentPerTrade);
  const grid = buildMonthlyCardGrid(opts.trades, opts.viewMonth);

  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, width, height);

  // Outer card
  drawRoundedRect(ctx, 24, 24, width - 48, height - 48, 20);
  ctx.fillStyle = PALETTE.card;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header
  ctx.fillStyle = PALETTE.text;
  ctx.font = '700 24px Inter, system-ui, sans-serif';
  ctx.fillText(opts.monthLabel, 52, 68);

  ctx.fillStyle = PALETTE.muted;
  ctx.font = '500 13px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${opts.brandName}  ·  ${opts.scopeLabel}  ·  SL -1R · BE 0R · TP +${opts.partialTriggerR}R`,
    52,
    92,
  );

  // 4 KPI boxes
  const kpiY = 116;
  const kpiW = (width - 104 - 36) / 4;
  const kpiH = 74;
  const kpis = [
    {
      label: 'NET RETURN',
      value: formatSignedR(stats.netR),
      sub: formatSignedPct(stats.netPct),
      color:
        stats.netR > 0
          ? PALETTE.green
          : stats.netR < 0
            ? PALETTE.red
            : PALETTE.text,
    },
    {
      label: 'WIN % (EXCL. BE)',
      value: stats.winRateExclBe !== null ? `${stats.winRateExclBe}%` : '-',
      sub: `${stats.tpCount}W · ${stats.slCount}L`,
      color: PALETTE.text,
    },
    {
      label: 'TRADES',
      value: String(stats.totalTrades),
      sub: `${stats.tpCount} TP · ${stats.beCount} BE · ${stats.slCount} SL`,
      color: PALETTE.text,
    },
    {
      label: 'ACTIVE DAYS',
      value: String(stats.activeDays),
      sub:
        stats.beDays > 0
          ? `${stats.greenDays} green · ${stats.beDays} BE · ${stats.redDays} red`
          : `${stats.greenDays} green · ${stats.redDays} red`,
      color: PALETTE.text,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = 52 + idx * (kpiW + 12);
    drawRoundedRect(ctx, x, kpiY, kpiW, kpiH, 12);
    ctx.fillStyle = PALETTE.cardInner;
    ctx.fill();
    ctx.strokeStyle = PALETTE.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = PALETTE.dim;
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.fillText(kpi.label, x + 14, kpiY + 22);

    ctx.fillStyle = kpi.color;
    ctx.font = '700 22px Inter, system-ui, sans-serif';
    ctx.fillText(kpi.value, x + 14, kpiY + 48);

    ctx.fillStyle = PALETTE.muted;
    ctx.font = '500 11px Inter, system-ui, sans-serif';
    ctx.fillText(kpi.sub, x + 14, kpiY + 64);
  });

  // Calendar grid
  const headers = grid.includeWeekends
    ? ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'WEEK']
    : ['MON', 'TUE', 'WED', 'THU', 'FRI', 'WEEK'];
  const cols = headers.length;
  const gridX = 52;
  const gridY = 214;
  const gridW = width - 104;
  const colGap = 10;
  const cellW = (gridW - colGap * (cols - 1)) / cols;

  ctx.font = '700 11px Inter, system-ui, sans-serif';
  headers.forEach((h, i) => {
    ctx.fillStyle = h === 'WEEK' ? PALETTE.accent : PALETTE.dim;
    ctx.fillText(h, gridX + i * (cellW + colGap) + 6, gridY);
  });

  const rowsCount = Math.max(1, grid.weeks.length);
  const availH = height - 64 - (gridY + 14);
  const rowGap = 10;
  const cellH = Math.min(88, (availH - rowGap * (rowsCount - 1)) / rowsCount);

  grid.weeks.forEach((week, rIdx) => {
    const ry = gridY + 14 + rIdx * (cellH + rowGap);
    week.days.forEach((cell, cIdx) => {
      const cx = gridX + cIdx * (cellW + colGap);
      const hasTrades = cell.count > 0;
      const isPos = hasTrades && cell.growthR > 0;
      const isNeg = hasTrades && cell.growthR < 0;
      const isBe = hasTrades && cell.growthR === 0;

      ctx.save();
      if (cell.isOutsideMonth) {
        ctx.globalAlpha = 0.42;
      }
      drawRoundedRect(ctx, cx, ry, cellW, cellH, 10);
      ctx.fillStyle = isPos
        ? PALETTE.greenBg
        : isNeg
          ? PALETTE.redBg
          : isBe
            ? PALETTE.yellowBg
            : PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = isPos
        ? PALETTE.greenBorder
        : isNeg
          ? PALETTE.redBorder
          : isBe
            ? PALETTE.yellowBorder
            : PALETTE.border;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = cell.isOutsideMonth ? PALETTE.dim : PALETTE.muted;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      const dayLabel = cell.monthShort
        ? `${cell.monthShort} ${cell.dayNum}`
        : String(cell.dayNum);
      ctx.fillText(dayLabel, cx + 10, ry + 20);

      if (hasTrades) {
        ctx.fillStyle = PALETTE.dim;
        ctx.font = '500 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${cell.count}t`, cx + cellW - 10, ry + 20);
        ctx.textAlign = 'left';

        ctx.fillStyle = isPos
          ? PALETTE.green
          : isNeg
            ? PALETTE.red
            : PALETTE.yellow;
        ctx.font = '700 15px Inter, system-ui, sans-serif';
        ctx.fillText(formatSignedR(cell.growthR), cx + 10, ry + cellH - 16);
      }
      ctx.restore();
    });

    // Week summary cell
    const wx = gridX + (cols - 1) * (cellW + colGap);
    const wPos = week.count > 0 && week.growthR > 0;
    const wNeg = week.count > 0 && week.growthR < 0;
    const wBe = week.count > 0 && week.growthR === 0;

    drawRoundedRect(ctx, wx, ry, cellW, cellH, 10);
    ctx.fillStyle = wPos
      ? PALETTE.greenBg
      : wNeg
        ? PALETTE.redBg
        : wBe
          ? PALETTE.yellowBg
          : PALETTE.cardInner;
    ctx.fill();
    ctx.strokeStyle = wPos
      ? PALETTE.greenBorder
      : wNeg
        ? PALETTE.redBorder
        : wBe
          ? PALETTE.yellowBorder
          : PALETTE.border;
    ctx.stroke();

    ctx.fillStyle = PALETTE.dim;
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.fillText(`W${week.weekNum} · ${week.count}t`, wx + 10, ry + 20);

    ctx.fillStyle =
      week.count === 0
        ? PALETTE.dim
        : wPos
          ? PALETTE.green
          : wNeg
            ? PALETTE.red
            : PALETTE.yellow;
    ctx.font = '700 15px Inter, system-ui, sans-serif';
    ctx.fillText(
      week.count === 0 ? '0R' : formatSignedR(week.growthR),
      wx + 10,
      ry + cellH - 16,
    );
  });

  // Footer
  ctx.fillStyle = PALETTE.dim;
  ctx.font = '500 11px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${opts.brandName} · Monthly Performance Recap`,
    52,
    height - 36,
  );

  return downloadCanvasPng(canvas, `edgejournal-calendar-${opts.viewMonth}.png`);
}

export async function exportWeeklyRecapPng(opts: {
  trades: Trade[];
  weekStartKey: string;
  weekLabel: string;
  riskPercentPerTrade: number;
  partialTriggerR: number;
  brandName: string;
  scopeLabel: string;
}): Promise<boolean> {
  const width = 1080;
  const height = 620;
  const setup = createHiDpiCanvas(width, height);
  if (!setup) return false;
  const { canvas, ctx } = setup;

  const { days } = buildWeeklyCardDays(opts.trades, opts.weekStartKey);
  const weekKeySet = new Set(days.map((d) => d.dateKey));

  const weekTrades = opts.trades.filter(
    (t) =>
      t.status !== 'Running' && weekKeySet.has(extractDateKey(t.dateTime)),
  );
  const stats = computeRecapCardStats(weekTrades, opts.riskPercentPerTrade);

  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, width, height);

  drawRoundedRect(ctx, 24, 24, width - 48, height - 48, 20);
  ctx.fillStyle = PALETTE.card;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header
  ctx.fillStyle = PALETTE.text;
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillText('Weekly Performance Recap', 52, 68);

  ctx.fillStyle = PALETTE.muted;
  ctx.font = '500 13px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${opts.weekLabel}  ·  ${opts.scopeLabel}  ·  SL -1R · BE 0R · TP +${opts.partialTriggerR}R`,
    52,
    92,
  );

  // Hero Net R + 4 Stat Chips
  drawRoundedRect(ctx, 52, 118, width - 104, 114, 14);
  ctx.fillStyle = PALETTE.cardInner;
  ctx.fill();
  ctx.strokeStyle = PALETTE.border;
  ctx.stroke();

  ctx.fillStyle = PALETTE.dim;
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText('WEEKLY NET RETURN', 74, 146);

  ctx.fillStyle =
    stats.netR > 0
      ? PALETTE.green
      : stats.netR < 0
        ? PALETTE.red
        : PALETTE.text;
  ctx.font = '700 38px Inter, system-ui, sans-serif';
  ctx.fillText(formatSignedR(stats.netR), 74, 190);

  ctx.fillStyle = PALETTE.muted;
  ctx.font = '600 14px Inter, system-ui, sans-serif';
  ctx.fillText(formatSignedPct(stats.netPct), 74, 214);

  const chipItems = [
    { label: 'TRADES', value: String(stats.totalTrades) },
    {
      label: 'TP / BE / SL',
      value: `${stats.tpCount} / ${stats.beCount} / ${stats.slCount}`,
    },
    {
      label: 'WIN % (EXCL. BE)',
      value: stats.winRateExclBe !== null ? `${stats.winRateExclBe}%` : '-',
    },
    {
      label: 'RULES FOLLOWED',
      value:
        stats.rulesFollowedPct !== null ? `${stats.rulesFollowedPct}%` : '-',
    },
  ];

  const chipStartX = 360;
  const chipW = (width - 74 - chipStartX - 30) / 4;
  chipItems.forEach((chip, i) => {
    const cx = chipStartX + i * (chipW + 10);
    ctx.fillStyle = PALETTE.dim;
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.fillText(chip.label, cx, 152);

    ctx.fillStyle = PALETTE.text;
    ctx.font = '700 20px Inter, system-ui, sans-serif';
    ctx.fillText(chip.value, cx, 184);
  });

  const tileY = 264;
  const tileH = 196;
  const tileGap = days.length === 7 ? 10 : 14;
  const tileW = (width - 104 - tileGap * (days.length - 1)) / days.length;

  days.forEach((day, idx) => {
    const tx = 52 + idx * (tileW + tileGap);
    const hasTrades = day.count > 0;
    const isPos = hasTrades && day.growthR > 0;
    const isNeg = hasTrades && day.growthR < 0;
    const isBe = hasTrades && day.growthR === 0;

    drawRoundedRect(ctx, tx, tileY, tileW, tileH, 14);
    ctx.fillStyle = isPos
      ? PALETTE.greenBg
      : isNeg
        ? PALETTE.redBg
        : isBe
          ? PALETTE.yellowBg
          : PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = isPos
      ? PALETTE.greenBorder
      : isNeg
        ? PALETTE.redBorder
        : isBe
          ? PALETTE.yellowBorder
          : PALETTE.border;
    ctx.stroke();

    ctx.fillStyle = PALETTE.muted;
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText(`${day.dayName} · ${day.dateKey.slice(5)}`, tx + 12, tileY + 30);

    ctx.fillStyle = !hasTrades
      ? PALETTE.dim
      : isPos
        ? PALETTE.green
        : isNeg
          ? PALETTE.red
          : PALETTE.yellow;
    ctx.font =
      days.length === 7
        ? '700 20px Inter, system-ui, sans-serif'
        : '700 26px Inter, system-ui, sans-serif';
    ctx.fillText(
      hasTrades ? formatSignedR(day.growthR) : '—',
      tx + 12,
      tileY + 108,
    );

    ctx.fillStyle = PALETTE.muted;
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.fillText(
      hasTrades
        ? `${day.count} trade${day.count === 1 ? '' : 's'}`
        : 'No trades',
      tx + 12,
      tileY + tileH - 22,
    );
  });

  // Bottom strip: Top Pair & Best Session
  ctx.fillStyle = PALETTE.muted;
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  const sessionText = stats.bestSession ?? '—';
  const pairText = stats.topPair ?? '—';
  ctx.fillText(
    `Top Pair: ${pairText}   ·   Best Session: ${sessionText}`,
    52,
    512,
  );

  ctx.fillStyle = PALETTE.dim;
  ctx.font = '500 11px Inter, system-ui, sans-serif';
  ctx.fillText(`${opts.brandName} · Weekly Performance Recap`, 52, height - 38);

  return downloadCanvasPng(canvas, `edgejournal-week-${opts.weekStartKey}.png`);
}
