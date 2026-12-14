import { useEffect, useRef, useState } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Copy,
  Edit3,
  Image as ImageIcon,
  Maximize2,
  X,
} from 'lucide-react';
import type { ChartSlide, Trade, UserSettings } from '../types/trade';
import { buildChartSlides, isCloudRef } from '../utils/image';
import { getSetupLabel } from '../utils/settings';
import { formatFixed, round2 } from '../utils/quantMath';

interface TradeReviewDrawerProps {
  trade: Trade;
  settings: UserSettings;
  hasPrev: boolean;
  hasNext: boolean;
  lightboxOpen?: boolean;
  shortcutsOpen?: boolean;
  isCombinedLiveView?: boolean;
  accountNameById?: Map<string, string>;
  onPrev: () => void;
  onNext: () => void;
  onEdit: (trade: Trade) => void;
  onDuplicate: (trade: Trade) => void;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
  onClose: () => void;
}

export function TradeReviewDrawer({
  trade,
  settings,
  hasPrev,
  hasNext,
  lightboxOpen = false,
  shortcutsOpen = false,
  isCombinedLiveView = false,
  accountNameById,
  onPrev,
  onNext,
  onEdit,
  onDuplicate,
  onOpenLightbox,
  onClose,
}: TradeReviewDrawerProps) {
  const [brokenSlides, setBrokenSlides] = useState<Record<string, boolean>>({});
  const drawerRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(drawerRef, true);

  useEffect(() => {
    setBrokenSlides({});
  }, [trade.id, trade.uuid]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopmostDialog(drawerRef.current)) {
        onClose();
        return;
      }
      if (lightboxOpen || shortcutsOpen) return;
      if (!isTopmostDialog(drawerRef.current)) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && hasPrev) {
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext) {
        onNext();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightboxOpen, shortcutsOpen, hasPrev, hasNext, onPrev, onNext, onClose]);

  const accountLabel =
    isCombinedLiveView && trade.mode === 'live_account' && trade.accountId
      ? accountNameById?.get(trade.accountId)
      : undefined;

  const slides = buildChartSlides(trade);
  const pctVal = round2(trade.actualGrowthR * settings.riskPercentPerTrade);
  const pctStr = formatFixed(pctVal);
  const triggerLabel = `${settings.partialTriggerR}R`;

  const statusLabel =
    trade.status === 'Trailing SL' && trade.reached3R
      ? trade.closedRR !== undefined
        ? `${triggerLabel} + Trailing SL (${trade.closedRR}R)`
        : `${triggerLabel} + Trailing SL`
      : trade.status === 'Trailing SL' && trade.closedRR !== undefined
        ? `Trailing SL (${trade.closedRR}R)`
        : trade.status;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-review-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-4xl flex-col border-l border-slate-800 bg-[#101013] shadow-2xl outline-none"
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="trade-review-title"
              className="rounded-lg bg-slate-800 px-2.5 py-1 text-sm font-bold text-white"
            >
              {trade.pair}
            </h2>
            {trade.direction && (
              <span
                className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                  trade.direction === 'Long'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-rose-500/15 text-rose-300'
                }`}
              >
                {trade.direction}
              </span>
            )}
            {trade.grade && (
              <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-xs font-bold text-cyan-300">
                Grade {trade.grade}
              </span>
            )}
            {accountLabel && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300">
                {accountLabel}
              </span>
            )}
            <span className="text-xs text-slate-400">
              {trade.dateTime.replace('T', ' ')}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={onPrev}
              aria-label="Previous trade"
              title="Previous trade (â†)"
              className="rounded-lg border border-slate-700 bg-[#08080a] p-1.5 text-slate-300 transition hover:bg-slate-800 disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={onNext}
              aria-label="Next trade"
              title="Next trade (â†’)"
              className="rounded-lg border border-slate-700 bg-[#08080a] p-1.5 text-slate-300 transition hover:bg-slate-800 disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onDuplicate(trade);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#08080a] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
            >
              <Copy className="h-3.5 w-3.5 text-emerald-400" />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(trade);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit Trade</span>
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Split Content */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-12">
          {/* Left: Charts Gallery */}
          <div className="space-y-3 lg:col-span-7">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Chart Captures ({slides.length})
            </h3>
            {slides.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-[#08080a] text-xs text-slate-500">
                <ImageIcon className="mb-2 h-6 w-6" />
                <span>No chart screenshots attached to this trade.</span>
              </div>
            ) : (
              <div className="space-y-3">
                {slides.map((slide, idx) => {
                  const slideKey = `${trade.id ?? trade.uuid ?? ''}:${idx}:${slide.src}`;
                  return (
                  <div
                    key={`${slide.label}-${idx}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open ${slide.label} in lightbox`}
                    onClick={() => onOpenLightbox(slides, idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenLightbox(slides, idx);
                      }
                    }}
                    className="group relative cursor-pointer overflow-hidden rounded-xl border border-slate-800 bg-[#08080a] focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  >
                    {isCloudRef(slide.src) ? (
                      <div className="flex h-44 flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-slate-400">
                        <CloudOff className="h-6 w-6 text-cyan-400 animate-pulse" />
                        <span>Cloud chart (loading / offline)</span>
                      </div>
                    ) : brokenSlides[slideKey] ? (
                      <div className="flex h-44 flex-col items-center justify-center gap-1 px-4 text-center text-xs text-slate-500">
                        <ImageIcon className="h-6 w-6" />
                        <span>Image link unavailable or expired</span>
                      </div>
                    ) : (
                      <img
                        src={slide.src}
                        alt={slide.label}
                        onError={() =>
                          setBrokenSlides((prev) => ({ ...prev, [slideKey]: true }))
                        }
                        className="max-h-80 w-full object-contain transition group-hover:scale-[1.01]"
                      />
                    )}
                    <div className="flex items-center justify-between border-t border-slate-800 px-3 py-1.5 text-[11px] text-slate-300">
                      <span className="font-medium">{slide.label}</span>
                      <span className="inline-flex items-center gap-1 text-cyan-400">
                        <Maximize2 className="h-3 w-3" />
                        <span>Expand</span>
                      </span>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Execution Scorecard */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-slate-800 bg-[#08080a] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Realized Result
              </div>
              <div
                className={`tabular-nums mt-1 text-2xl font-bold ${
                  trade.actualGrowthR > 0
                    ? 'text-emerald-400'
                    : trade.actualGrowthR < 0
                      ? 'text-rose-400'
                      : 'text-slate-200'
                }`}
              >
                {trade.actualGrowthR > 0 ? '+' : ''}
                {trade.actualGrowthR}R{' '}
                <span className="text-sm font-semibold">
                  ({pctVal > 0 ? '+' : ''}
                  {pctStr}%)
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#101013] p-2.5">
                  <div className="text-[10px] text-slate-400">Status</div>
                  <div className="mt-0.5 font-semibold text-white">
                    {statusLabel}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#101013] p-2.5">
                  <div className="text-[10px] text-slate-400">Aimed RR</div>
                  <div className="tabular-nums mt-0.5 font-semibold text-white">
                    {trade.aimedRR}R
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#101013] p-2.5">
                  <div className="text-[10px] text-slate-400">
                    Setup &amp; Session
                  </div>
                  <div className="mt-0.5 font-semibold text-slate-200">
                    {getSetupLabel(trade.setup, settings)} Â· {trade.session}
                  </div>
                </div>
                {trade.status === 'Trailing SL' && (
                  <div className="rounded-lg border border-[#222228] bg-[#08080a] p-2.5">
                    <div className="text-[10px] text-slate-400">
                      {triggerLabel} Partial
                    </div>
                    <div
                      className={`mt-0.5 font-semibold ${
                        trade.reached3R ? 'text-cyan-300' : 'text-slate-400'
                      }`}
                    >
                      {trade.reached3R
                        ? `${triggerLabel} Secured`
                        : `${triggerLabel} Not Secured`}
                    </div>
                  </div>
                )}
                {(trade.maeR !== undefined || trade.mfeR !== undefined) && (
                  <>
                    <div className="rounded-lg border border-slate-800 bg-[#101013] p-2.5">
                      <div className="text-[10px] text-slate-400">MAE (R)</div>
                      <div className="tabular-nums mt-0.5 font-semibold text-rose-300">
                        {trade.maeR !== undefined ? `${trade.maeR}R` : '-'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#101013] p-2.5">
                      <div className="text-[10px] text-slate-400">MFE (R)</div>
                      <div className="tabular-nums mt-0.5 font-semibold text-emerald-300">
                        {trade.mfeR !== undefined ? `+${trade.mfeR}R` : '-'}
                      </div>
                    </div>
                  </>
                )}
              </div>
              {(trade.marketCondition ||
                trade.htfBias ||
                trade.liquidityState ||
                trade.marketStructure ||
                trade.newsImpact) && (
                <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-800 pt-2.5 text-[10px]">
                  {trade.marketCondition && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                      {trade.marketCondition}
                    </span>
                  )}
                  {trade.htfBias && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-cyan-200">
                      HTF: {trade.htfBias}
                    </span>
                  )}
                  {trade.liquidityState && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                      {trade.liquidityState}
                    </span>
                  )}
                  {trade.marketStructure && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                      {trade.marketStructure}
                    </span>
                  )}
                  {trade.newsImpact && (
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-amber-200">
                      {trade.newsImpact}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Discipline & Checklist */}
            <div className="rounded-2xl border border-slate-800 bg-[#08080a] p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Discipline &amp; Checklist
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                    trade.followedRules ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {trade.followedRules ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Followed Rules</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>Broke Rules</span>
                    </>
                  )}
                </span>
              </div>
              {trade.checklist && Object.keys(trade.checklist).length > 0 ? (
                <div className="space-y-1.5">
                  {Object.entries(trade.checklist).map(([rule, ok]) => (
                    <div
                      key={rule}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#101013] px-2.5 py-1.5 text-xs"
                    >
                      <span className="text-slate-300">{rule}</span>
                      <span
                        className={
                          ok
                            ? 'font-semibold text-emerald-400'
                            : 'font-semibold text-rose-400'
                        }
                      >
                        {ok ? 'Pass' : 'Missed'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No rule checklist saved on this trade.
                </p>
              )}
            </div>

            {/* Tags & Notes */}
            <div className="rounded-2xl border border-slate-800 bg-[#08080a] p-4">
              <h4 className="mb-2 text-xs font-semibold text-slate-200">
                Tags &amp; Review Notes
              </h4>
              {trade.tags && trade.tags.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {trade.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
                {trade.notes || 'No notes written for this execution.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
