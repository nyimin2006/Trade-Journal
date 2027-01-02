import { ClipboardList } from 'lucide-react';

interface TooltipEntry {
  name?: string;
  dataKey?: string;
  value?: unknown;
  color?: string;
  payload?: Record<string, unknown>;
}

interface DarkChartTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  mode?:
    | 'equity_fixed'
    | 'equity_compound'
    | 'dd_fixed'
    | 'dd_compound'
    | 'multi'
    | 'pie'
    | 'pair';
  negativeColors?: Record<string, string>;
}

function formatTooltipNumber(value: unknown, suffix = ''): string {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return `0${suffix}`;
  const normalized = Math.abs(num) < 1e-9 ? 0 : num;
  return `${normalized.toFixed(2)}${suffix}`;
}

function resolveEntryColor(
  entry: TooltipEntry,
  negativeColors?: Record<string, string>,
): string {
  if (
    entry.dataKey === 'drawdownR' ||
    entry.dataKey === 'drawdownPct' ||
    entry.dataKey === 'compoundDrawdownPct'
  ) {
    return '#f43f5e';
  }
  if (negativeColors && entry.dataKey && negativeColors[entry.dataKey]) {
    const val = Number(entry.value);
    if (Number.isFinite(val) && val < 0) {
      return negativeColors[entry.dataKey];
    }
  }
  const payloadFill = entry.payload?.fill;
  if (typeof payloadFill === 'string' && payloadFill) {
    return payloadFill;
  }
  if (
    typeof entry.color === 'string' &&
    entry.color &&
    entry.color !== '#000' &&
    entry.color !== '#000000'
  ) {
    return entry.color;
  }
  return '#06b6d4';
}

export function DarkChartTooltip({
  active,
  payload,
  label,
  mode = 'multi',
  negativeColors,
}: DarkChartTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const firstPayload = payload[0]?.payload;
  const isEquityLike =
    mode === 'equity_fixed' ||
    mode === 'equity_compound' ||
    mode === 'dd_fixed' ||
    mode === 'dd_compound';
  const headerText =
    isEquityLike && typeof firstPayload?.label === 'string'
      ? firstPayload.label
      : mode === 'pie'
        ? String(payload[0]?.name ?? firstPayload?.name ?? 'Outcome')
        : label !== undefined && label !== ''
          ? String(label)
          : '';

  return (
    <div className="rounded-xl border border-slate-700/80 bg-[#101013]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      {headerText && (
        <div className="mb-1.5 border-b border-slate-800 pb-1 font-semibold text-white">
          {headerText}
        </div>
      )}

      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const entryName = String(entry.name ?? entry.dataKey ?? 'Value');
          const dotColor = resolveEntryColor(entry, negativeColors);

          let formattedValue = '';
          if (mode === 'pie') {
            const count = Number(entry.value) || 0;
            const pct = entry.payload?.pct;
            const pctText =
              typeof pct === 'number' && Number.isFinite(pct)
                ? ` (${pct.toFixed(1)}%)`
                : '';
            formattedValue = `${count} trade${count === 1 ? '' : 's'}${pctText}`;
          } else {
            const suffix =
              entryName.includes('%') ||
              entry.dataKey === 'cumulativePct' ||
              entry.dataKey === 'compoundPct' ||
              entry.dataKey === 'compoundDrawdownPct'
                ? '%'
                : 'R';
            formattedValue = formatTooltipNumber(entry.value, suffix);
          }

          return (
            <div
              key={`${entryName}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: dotColor }}
                />
                <span>{entryName}</span>
              </span>
              <span className="font-semibold text-white">{formattedValue}</span>
            </div>
          );
        })}

        {mode === 'equity_fixed' &&
          typeof firstPayload?.cumulativePct === 'number' && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: '#34d399' }}
                />
                <span>Cumulative %</span>
              </span>
              <span className="font-semibold text-white">
                {formatTooltipNumber(firstPayload.cumulativePct, '%')}
              </span>
            </div>
          )}

        {mode === 'dd_fixed' &&
          typeof firstPayload?.drawdownPct === 'number' && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: '#be123c' }}
                />
                <span>Drawdown %</span>
              </span>
              <span className="font-semibold text-white">
                {formatTooltipNumber(firstPayload.drawdownPct, '%')}
              </span>
            </div>
          )}

        {(mode === 'multi' || mode === 'pair') &&
          typeof firstPayload?.trades === 'number' && (
            <div className="mt-1 border-t border-slate-800/80 pt-1 text-[11px] text-slate-400">
              {typeof firstPayload.wins === 'number'
                ? `${firstPayload.wins} win${firstPayload.wins === 1 ? '' : 's'} / ${firstPayload.trades} closed trade${firstPayload.trades === 1 ? '' : 's'}`
                : `${firstPayload.trades} closed trade${firstPayload.trades === 1 ? '' : 's'}`}
            </div>
          )}
      </div>
    </div>
  );
}

interface MatchedLegendItem {
  label: string;
  color: string;
  negativeColor?: string;
}

export function MatchedLegend({ items }: { items: MatchedLegendItem[] }) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
      {items.map((item, idx) => (
        <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{
              background: item.negativeColor
                ? `linear-gradient(135deg, ${item.color} 50%, ${item.negativeColor} 50%)`
                : item.color,
            }}
          />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

function computeNiceStep(span: number): number {
  const safeSpan = Math.max(span, 1e-6);
  const rawStep = safeSpan / 4;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / pow10;
  if (fraction <= 1) return pow10;
  if (fraction <= 2) return 2 * pow10;
  if (fraction <= 5) return 5 * pow10;
  return 10 * pow10;
}

function cleanFloat(n: number): number {
  const rounded = Math.round(n * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function buildStepTicks(
  negSteps: number,
  posSteps: number,
  step: number,
): number[] {
  const ticks: number[] = [];
  for (let i = -negSteps; i <= posSteps; i += 1) {
    ticks.push(cleanFloat(i * step));
  }
  return ticks;
}

export function getAlignedRAndPctDomains(rValues: number[]): {
  rDomain: [number, number];
  rTicks: number[];
  pctDomain: [number, number];
  pctTicks: number[];
  hasNegative: boolean;
} {
  const minVal = Math.min(0, ...rValues);
  const maxVal = Math.max(0, ...rValues);
  if (minVal >= 0) {
    const step = computeNiceStep(maxVal || 4);
    const posSteps = Math.max(1, Math.ceil((maxVal || step) / step));
    const niceMax = cleanFloat(posSteps * step);
    return {
      rDomain: [0, niceMax],
      rTicks: buildStepTicks(0, posSteps, step),
      pctDomain: [0, 100],
      pctTicks: [0, 25, 50, 75, 100],
      hasNegative: false,
    };
  }
  const step = computeNiceStep(maxVal - minVal);
  const posSteps = Math.max(1, Math.ceil(maxVal / step));
  const negSteps = Math.max(1, Math.ceil(Math.abs(minVal) / step));
  const niceMax = cleanFloat(posSteps * step);
  const niceMin = cleanFloat(-negSteps * step);
  const pctMin = cleanFloat((100 * niceMin) / niceMax);
  return {
    rDomain: [niceMin, niceMax],
    rTicks: buildStepTicks(negSteps, posSteps, step),
    pctDomain: [pctMin, 100],
    pctTicks: [0, 25, 50, 75, 100],
    hasNegative: true,
  };
}

export function getAlignedPnlDomains(
  rValues: number[],
  pctValues: number[],
): {
  rDomain: [number, number];
  rTicks: number[];
  pctDomain: [number, number];
  pctTicks: number[];
  hasNegative: boolean;
} {
  const rMin = Math.min(0, ...rValues);
  const rMax = Math.max(0, ...rValues);
  const pMin = Math.min(0, ...pctValues);
  const pMax = Math.max(0, ...pctValues);
  const hasNegative = rMin < 0 || pMin < 0;

  const rStep = computeNiceStep(rMax - rMin || 4);
  const pStep = computeNiceStep(pMax - pMin || 4);
  const rPosRaw = Math.ceil(rMax / rStep);
  const pPosRaw = Math.ceil(pMax / pStep);
  const rNegRaw = rMin < 0 ? Math.ceil(Math.abs(rMin) / rStep) : 0;
  const pNegRaw = pMin < 0 ? Math.ceil(Math.abs(pMin) / pStep) : 0;

  const posSteps =
    hasNegative && rMax <= 0 && pMax <= 0 ? 0 : Math.max(1, rPosRaw, pPosRaw);
  const negSteps = hasNegative ? Math.max(1, rNegRaw, pNegRaw) : 0;

  return {
    rDomain: [cleanFloat(-negSteps * rStep), cleanFloat(posSteps * rStep)],
    rTicks: buildStepTicks(negSteps, posSteps, rStep),
    pctDomain: [cleanFloat(-negSteps * pStep), cleanFloat(posSteps * pStep)],
    pctTicks: buildStepTicks(negSteps, posSteps, pStep),
    hasNegative,
  };
}

export function SubTabSummaryCard({
  title,
  points,
}: {
  title: string;
  points: string[];
}) {
  if (points.length === 0) return null;
  return (
    <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
      <div className="mb-2.5 flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-[#1197e2]" />
        <h3 className="text-sm font-semibold text-white">{title}</h3>
      </div>
      <ul className="space-y-1.5 text-xs leading-relaxed text-slate-300">
        {points.map((pt, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1197e2]" />
            <span>{pt}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
