import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  ImagePlus,
  Maximize2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_PAIRS,
  EMPTY_M1_CHARTS,
  type ChartSlide,
  type M1ChartsTuple,
  type SessionType,
  type SetupType,
  type Trade,
  type TradeStatus,
  type UserSettings,
} from '../types/trade';
import { compressImageToBase64Jpeg, resolveChartUrl } from '../utils/image';

interface TradeModalProps {
  initialTrade?: Trade | null;
  settings: UserSettings;
  onSave: (trade: Omit<Trade, 'id'>, existingId?: number) => Promise<void>;
  onClose: () => void;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
}

type PasteTarget = 'm15' | 0 | 1 | 2 | 3 | 4 | null;

function getCurrentLocalDateTime(): string {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

export function buildChartSlides(trade: {
  m15Chart: string;
  m1Charts: M1ChartsTuple;
}): ChartSlide[] {
  const slides: ChartSlide[] = [];
  if (trade.m15Chart.trim()) {
    slides.push({
      label: 'M15 Chart',
      src: resolveChartUrl(trade.m15Chart),
      rawUrl: trade.m15Chart.startsWith('http') ? trade.m15Chart : undefined,
    });
  }
  trade.m1Charts.forEach((chart, idx) => {
    if (chart.trim()) {
      slides.push({
        label: `1M #${idx + 1}`,
        src: resolveChartUrl(chart),
        rawUrl: chart.startsWith('http') ? chart : undefined,
      });
    }
  });
  return slides;
}

export function TradeModal({
  initialTrade,
  settings,
  onSave,
  onClose,
  onOpenLightbox,
}: TradeModalProps) {
  const isEditing = Boolean(initialTrade?.id);

  const [dateTime, setDateTime] = useState(
    initialTrade?.dateTime ?? getCurrentLocalDateTime(),
  );
  const [pair, setPair] = useState(initialTrade?.pair ?? 'XAUUSD');
  const [session, setSession] = useState<SessionType>(
    initialTrade?.session ?? 'London',
  );
  const [setup, setSetup] = useState<SetupType>(
    initialTrade?.setup ?? 'Setup 1',
  );
  const [followedRules, setFollowedRules] = useState<boolean>(
    initialTrade?.followedRules ?? true,
  );
  const [aimedRRStr, setAimedRRStr] = useState<string>(
    initialTrade ? String(initialTrade.aimedRR) : '5',
  );
  const [closedRRStr, setClosedRRStr] = useState<string>(
    initialTrade?.closedRR !== undefined ? String(initialTrade.closedRR) : '',
  );
  // Max Potential RR (MFE) is calculated automatically on save
  const [status, setStatus] = useState<TradeStatus>(
    initialTrade?.status ?? 'Running',
  );
  const [reached3R, setReached3R] = useState<boolean>(
    initialTrade?.reached3R ?? false,
  );
  const [actualGrowthStr, setActualGrowthStr] = useState<string>(
    initialTrade ? String(initialTrade.actualGrowthR) : '0',
  );
  const [m15Chart, setM15Chart] = useState<string>(
    initialTrade?.m15Chart ?? '',
  );
  const [m1Charts, setM1Charts] = useState<M1ChartsTuple>(
    initialTrade?.m1Charts
      ? ([...initialTrade.m1Charts] as M1ChartsTuple)
      : ([...EMPTY_M1_CHARTS] as M1ChartsTuple),
  );
  const [notes, setNotes] = useState<string>(initialTrade?.notes ?? '');
  const [activeSlot, setActiveSlot] = useState<PasteTarget>(null);
  const [saving, setSaving] = useState(false);
  const [pasteNotice, setPasteNotice] = useState('');

  const parsedAimedRR = parseFloat(aimedRRStr) || 0;
  const parsedActualR = parseFloat(actualGrowthStr) || 0;
  const parsedClosedRRRaw = parseFloat(closedRRStr);
  const hasValidClosedRR =
    status === 'Trailing SL' &&
    closedRRStr.trim() !== '' &&
    Number.isFinite(parsedClosedRRRaw);
  const equivalentPct = (parsedActualR * settings.riskPercentPerTrade).toFixed(
    2,
  );

  // Strategy calculator for structure-based Trailing SL:
  // If 3R partial was hit: 50% closed at 3R + 50% runner closed at Trailing SL RR.
  // Otherwise: 100% position closed at Trailing SL RR.
  const calculateTrailingGrowthR = (closeRR: number, hit3R: boolean): number => {
    if (hit3R) {
      return Number((0.5 * 3 + 0.5 * closeRR).toFixed(2));
    }
    return Number(closeRR.toFixed(2));
  };

  // Automatically calculate Max Potential RR (MFE) from Status, Aimed RR, Trailing SL Close RR, 3R Partial, and Actual Growth
  const computedMaxPotentialRR: number = (() => {
    if (status === 'TP Hit') {
      return Number(
        Math.max(parsedAimedRR, parsedActualR, reached3R ? 3 : 0).toFixed(2),
      );
    }
    if (status === 'Trailing SL') {
      return Number(
        Math.max(
          0,
          hasValidClosedRR ? parsedClosedRRRaw : 0,
          parsedActualR,
          reached3R ? 3 : 0,
        ).toFixed(2),
      );
    }
    if (reached3R) {
      return Number(Math.max(3, parsedActualR).toFixed(2));
    }
    if (parsedActualR > 0) {
      return Number(parsedActualR.toFixed(2));
    }
    return 0;
  })();

  // Auto-set Reached 3R and recalculate Trailing SL growth when status changes
  const handleStatusChange = (nextStatus: TradeStatus) => {
    setStatus(nextStatus);
    if (nextStatus === 'TP Hit' && parsedAimedRR >= 3) {
      setReached3R(true);
    } else if (nextStatus === 'Trailing SL') {
      const c = parseFloat(closedRRStr);
      if (closedRRStr.trim() !== '' && Number.isFinite(c)) {
        const next3R = c >= 3 ? true : reached3R;
        if (c >= 3) setReached3R(true);
        setActualGrowthStr(String(calculateTrailingGrowthR(c, next3R)));
      }
    }
  };

  const handleTrailingQuickFillChange = (val: string) => {
    setClosedRRStr(val);
    if (val.trim() === '') return;
    const c = parseFloat(val);
    if (Number.isFinite(c)) {
      setStatus('Trailing SL');
      const next3R = c >= 3 ? true : reached3R;
      if (c >= 3) setReached3R(true);
      setActualGrowthStr(String(calculateTrailingGrowthR(c, next3R)));
    }
  };

  const handleAimedRRChange = (val: string) => {
    setAimedRRStr(val);
    const num = parseFloat(val) || 0;
    if (status === 'TP Hit' && num >= 3) {
      setReached3R(true);
    }
  };

  const assignChartToSlot = (target: Exclude<PasteTarget, null>, value: string) => {
    if (target === 'm15') {
      setM15Chart(value);
    } else {
      setM1Charts((prev) => {
        const next = [...prev] as M1ChartsTuple;
        next[target] = value;
        return next;
      });
    }
  };

  const handleFileUpload = async (
    target: Exclude<PasteTarget, null>,
    file: File | undefined,
  ) => {
    if (!file) return;
    try {
      const compressed = await compressImageToBase64Jpeg(file);
      assignChartToSlot(target, compressed);
    } catch {
      setPasteNotice('Could not process image file.');
    }
  };

  // Smart Ctrl+V paste handler
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLInputElement &&
          activeEl.type !== 'file' &&
          activeEl.type !== 'button')
      ) {
        // Do not interfere with normal text pasting in Notes or URL/number inputs
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (!file) return;

          try {
            const compressed = await compressImageToBase64Jpeg(file);
            if (activeSlot !== null) {
              assignChartToSlot(activeSlot, compressed);
              setPasteNotice(
                activeSlot === 'm15'
                  ? 'Pasted into M15 Chart'
                  : `Pasted into 1M #${activeSlot + 1}`,
              );
            } else if (!m15Chart.trim()) {
              setM15Chart(compressed);
              setPasteNotice('Pasted into M15 Chart');
            } else {
              const emptyIdx = m1Charts.findIndex((c) => !c.trim());
              if (emptyIdx !== -1) {
                assignChartToSlot(emptyIdx as 0 | 1 | 2 | 3 | 4, compressed);
                setPasteNotice(`Pasted into 1M #${emptyIdx + 1}`);
              } else {
                setPasteNotice('All chart slots are full. Clear a slot first.');
              }
            }
          } catch {
            setPasteNotice('Failed to compress pasted image.');
          }
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [activeSlot, m15Chart, m1Charts]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(
        {
          dateTime,
          pair: pair.trim().toUpperCase() || 'XAUUSD',
          session,
          setup,
          followedRules,
          aimedRR: parseFloat(aimedRRStr) || 0,
          closedRR: hasValidClosedRR ? parsedClosedRRRaw : undefined,
          maxPotentialRR: computedMaxPotentialRR,
          reached3R,
          status,
          actualGrowthR: parseFloat(actualGrowthStr) || 0,
          m15Chart: m15Chart.trim(),
          m1Charts: m1Charts.map((c) => c.trim()) as M1ChartsTuple,
          notes: notes.trim(),
        },
        initialTrade?.id,
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const slides = buildChartSlides({ m15Chart, m1Charts });

  const renderChartSlot = (
    label: string,
    target: Exclude<PasteTarget, null>,
    value: string,
  ) => {
    const isFocused = activeSlot === target;
    const resolvedSrc = resolveChartUrl(value);
    const slideIndex = slides.findIndex((s) => s.src === resolvedSrc);

    return (
      <div
        key={String(target)}
        onClick={() => setActiveSlot(target)}
        className={`group relative flex flex-col rounded-xl border p-2.5 transition ${
          isFocused
            ? 'border-cyan-500 bg-cyan-500/5 ring-1 ring-cyan-500/40'
            : 'border-slate-800 bg-[#070b14] hover:border-slate-700'
        }`}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-300">
            {label}
          </span>
          <div className="flex items-center gap-1">
            {value.trim() && (
              <>
                <button
                  type="button"
                  title="View in Lightbox"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (slideIndex >= 0) onOpenLightbox(slides, slideIndex);
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Clear slot"
                  onClick={(e) => {
                    e.stopPropagation();
                    assignChartToSlot(target, '');
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {value.trim() ? (
          <div className="relative mb-2 h-28 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
            <img
              src={resolvedSrc}
              alt={label}
              onClick={(e) => {
                e.stopPropagation();
                if (slideIndex >= 0) onOpenLightbox(slides, slideIndex);
              }}
              className="h-full w-full cursor-pointer object-cover transition hover:scale-105"
            />
            {value.startsWith('http') && (
              <a
                href={value}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-1.5 right-1.5 rounded bg-black/75 p-1 text-slate-200 hover:text-cyan-300"
                title="Open original URL"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ) : (
          <label className="mb-2 flex h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700/80 bg-slate-900/40 text-center transition hover:border-cyan-500/60">
            <ImagePlus className="h-5 w-5 text-slate-500" />
            <span className="text-[11px] text-slate-400">
              Click to upload or Ctrl+V
            </span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFileUpload(target, e.target.files?.[0])}
            />
          </label>
        )}

        <input
          type="url"
          value={value.startsWith('data:image/') ? '' : value}
          onChange={(e) => assignChartToSlot(target, e.target.value)}
          onClick={(e) => e.stopPropagation()}
          placeholder={
            value.startsWith('data:image/')
              ? 'Compressed Base64 image'
              : 'Paste TradingView / image URL...'
          }
          className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-600 outline-none focus:border-cyan-500"
        />
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-white sm:text-lg">
              {isEditing ? 'Edit / Review Trade' : 'Log New Trade'}
            </h2>
            <p className="text-xs text-slate-400">
              Press <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200">Ctrl+V</kbd> anywhere outside text inputs to paste chart screenshots.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Row 1: Date, Pair, Session, Setup */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Date &amp; Time
              </label>
              <input
                type="datetime-local"
                required
                value={dateTime}
                onChange={(e) => setDateTime(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Trading Pair
              </label>
              <input
                type="text"
                list="pair-suggestions"
                required
                value={pair}
                onChange={(e) => setPair(e.target.value)}
                placeholder="e.g. XAUUSD"
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs font-semibold uppercase text-white outline-none focus:border-cyan-500"
              />
              <datalist id="pair-suggestions">
                {DEFAULT_PAIRS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Session
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-700 bg-[#070b14] p-1">
                {(['London', 'NY'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSession(s)}
                    className={`rounded-md py-1.5 text-xs font-semibold transition ${
                      session === s
                        ? s === 'London'
                          ? 'bg-blue-500/20 text-blue-300'
                          : 'bg-purple-500/20 text-purple-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Setup Type
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-700 bg-[#070b14] p-1">
                {(['Setup 1', 'Setup 2'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSetup(st)}
                    className={`truncate rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                      setup === st
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st === 'Setup 1' ? settings.setup1Name : settings.setup2Name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Row 2: Status, Aimed RR, Max MFE, Rules, 3R Partial */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Trade Status
              </label>
              <select
                value={status}
                onChange={(e) => handleStatusChange(e.target.value as TradeStatus)}
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs font-medium text-white outline-none focus:border-cyan-500"
              >
                <option value="Running">Running</option>
                <option value="TP Hit">TP Hit</option>
                <option value="SL Hit">SL Hit</option>
                <option value="BE Hit">BE Hit</option>
                <option value="Trailing SL">Trailing SL</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Aimed RR
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                required
                value={aimedRRStr}
                onChange={(e) => handleAimedRRChange(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Max Potential RR (Auto)
              </label>
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070b14]/70 px-3 py-2 text-xs font-semibold text-amber-300">
                <span>{computedMaxPotentialRR.toFixed(1)}R</span>
                <span className="text-[10px] font-normal text-slate-500">
                  Auto
                </span>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Reached 3R Partial?
              </label>
              <button
                type="button"
                onClick={() => {
                  const next = !reached3R;
                  setReached3R(next);
                  if (status === 'Trailing SL') {
                    const c = parseFloat(closedRRStr);
                    if (closedRRStr.trim() !== '' && Number.isFinite(c)) {
                      setActualGrowthStr(
                        String(calculateTrailingGrowthR(c, next)),
                      );
                    }
                  }
                }}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  reached3R
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                    : 'border-slate-700 bg-[#070b14] text-slate-400'
                }`}
              >
                {reached3R ? 'Yes (3R Secured)' : 'No'}
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Followed Rules?
              </label>
              <button
                type="button"
                onClick={() => setFollowedRules((prev) => !prev)}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  followedRules
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                }`}
              >
                {followedRules ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Yes</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" />
                    <span>No</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Row 3: Actual Growth (R) + Quick Calculator Helper Pills */}
          <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#070b14] p-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="w-full sm:w-56">
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Actual Growth (in R)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={actualGrowthStr}
                    onChange={(e) => setActualGrowthStr(e.target.value)}
                    placeholder="e.g. -1.0 or 4.0"
                    className="w-full rounded-lg border border-slate-700 bg-[#0b1120] px-3 py-2 text-sm font-semibold text-white outline-none focus:border-cyan-500"
                  />
                  <span
                    className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold ${
                      parsedActualR > 0
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : parsedActualR < 0
                          ? 'bg-rose-500/15 text-rose-400'
                          : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {parsedActualR > 0 ? '+' : ''}
                    {equivalentPct}%
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-slate-400">
                  Quick Fill:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setActualGrowthStr('-1');
                    setStatus('SL Hit');
                    setReached3R(false);
                    setClosedRRStr('');
                  }}
                  className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  SL (-1R)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActualGrowthStr('0');
                    setStatus('BE Hit');
                    setReached3R(false);
                    setClosedRRStr('');
                  }}
                  className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                >
                  Pure BE (0R)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActualGrowthStr('1.5');
                    setStatus('BE Hit');
                    setReached3R(true);
                    setClosedRRStr('');
                  }}
                  className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20"
                >
                  3R Partial + BE (+1.5R)
                </button>
                {parsedAimedRR >= 3 && (
                  <button
                    type="button"
                    onClick={() => {
                      const val = (0.5 * 3 + 0.5 * parsedAimedRR).toFixed(2);
                      setActualGrowthStr(val);
                      setStatus('TP Hit');
                      setReached3R(true);
                      setClosedRRStr('');
                    }}
                    className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    3R Partial + Aimed TP (+
                    {(0.5 * 3 + 0.5 * parsedAimedRR).toFixed(2)}R)
                  </button>
                )}

                <div
                  title="Enter any Trailing SL exit RR (e.g. 0.5, 2.5, 10, -0.5)"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    status === 'Trailing SL'
                      ? 'border-violet-400/60 bg-violet-500/15 text-violet-200'
                      : 'border-violet-500/30 bg-violet-500/10 text-violet-300'
                  }`}
                >
                  <span>Trailing SL:</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={closedRRStr}
                    onChange={(e) =>
                      handleTrailingQuickFillChange(e.target.value)
                    }
                    placeholder="Any R"
                    className="w-20 rounded border border-violet-500/30 bg-[#0b1120] px-1.5 py-0.5 text-center text-[11px] font-semibold text-white placeholder:text-slate-500 outline-none focus:border-violet-400"
                  />
                  <span>R</span>
                  {hasValidClosedRR && (
                    <span className="ml-0.5 font-semibold text-white">
                      (
                      {calculateTrailingGrowthR(parsedClosedRRRaw, reached3R) > 0
                        ? '+'
                        : ''}
                      {calculateTrailingGrowthR(parsedClosedRRRaw, reached3R)}R)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {status === 'Trailing SL' && hasValidClosedRR && (
              <p className="text-[11px] text-violet-300/90">
                {reached3R
                  ? `Trailing SL formula: 50% @ 3R + 50% @ ${parsedClosedRRRaw}R = ${
                      calculateTrailingGrowthR(parsedClosedRRRaw, true) > 0
                        ? '+'
                        : ''
                    }${calculateTrailingGrowthR(parsedClosedRRRaw, true)}R`
                  : `Trailing SL formula: 100% closed @ ${parsedClosedRRRaw}R = ${
                      calculateTrailingGrowthR(parsedClosedRRRaw, false) > 0
                        ? '+'
                        : ''
                    }${calculateTrailingGrowthR(parsedClosedRRRaw, false)}R`}
              </p>
            )}
          </div>

          {/* Row 4: Chart Screenshots */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardPaste className="h-4 w-4 text-cyan-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Chart Screenshots (M15 + 5x 1M)
                </h3>
              </div>
              {pasteNotice && (
                <span className="text-xs text-cyan-400">{pasteNotice}</span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {renderChartSlot('M15 Chart', 'm15', m15Chart)}
              {m1Charts.map((chart, idx) =>
                renderChartSlot(
                  `1M #${idx + 1}`,
                  idx as 0 | 1 | 2 | 3 | 4,
                  chart,
                ),
              )}
            </div>
          </div>

          {/* Row 5: Notes */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Psychology, Execution &amp; Management Notes
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document entry trigger, emotions, mistakes, or runner management..."
              className="w-full rounded-xl border border-slate-700 bg-[#070b14] p-3 text-xs text-slate-100 placeholder:text-slate-600 outline-none focus:border-cyan-500"
            />
          </div>

          {/* Footer */}
          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-cyan-500 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Save Trade'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
