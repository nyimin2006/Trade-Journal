import { useEffect, useRef, useState } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import {
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Columns2,
  ExternalLink,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ChartSlide } from '../types/trade';
import { isCloudRef, isSafeHttpUrl } from '../utils/image';

interface ChartLightboxProps {
  slides: ChartSlide[];
  initialIndex?: number;
  onClose: () => void;
}

export function ChartLightbox({
  slides,
  initialIndex = 0,
  onClose,
}: ChartLightboxProps) {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, slides.length - 1)),
  );
  const [splitMode, setSplitMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<0 | 1>(0);
  const [leftIndex, setLeftIndex] = useState(0);
  const [rightIndex, setRightIndex] = useState(() => (slides.length > 1 ? 1 : 0));
  const [zoomed, setZoomed] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [splitErrors, setSplitErrors] = useState<Record<number, boolean>>({});
  const maxIndex = Math.max(0, slides.length - 1);
  const safeIndex = Math.min(index, maxIndex);
  const safeLeftIndex = Math.min(leftIndex, maxIndex);
  const safeRightIndex = Math.min(rightIndex, maxIndex);
  const canSplit = slides.length >= 2;
  const current = slides[safeIndex];
  const leftSlide = slides[safeLeftIndex];
  const rightSlide = slides[safeRightIndex];
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, Boolean(current));

  useEffect(() => {
    setImgError(false);
    setZoomed(false);
  }, [index, current?.src]);

  useEffect(() => {
    setSplitErrors((prev) => (prev[0] ? { ...prev, 0: false } : prev));
  }, [leftIndex, leftSlide?.src]);

  useEffect(() => {
    setSplitErrors((prev) => (prev[1] ? { ...prev, 1: false } : prev));
  }, [rightIndex, rightSlide?.src]);

  useEffect(() => {
    if (!splitMode) {
      setSplitErrors({});
    }
  }, [splitMode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const isNarrowViewport =
        typeof window !== 'undefined' && window.innerWidth < 1024;
      const stepIndex = (prev: number, delta: 1 | -1) =>
        (Math.min(prev, slides.length - 1) + delta + slides.length) %
        slides.length;
      if (e.key === 'ArrowLeft' && slides.length > 1) {
        if (splitMode) {
          if (isNarrowViewport && mobilePane === 0) {
            setLeftIndex((prev) => stepIndex(prev, -1));
          } else {
            setRightIndex((prev) => stepIndex(prev, -1));
          }
        } else {
          setIndex((prev) => stepIndex(prev, -1));
        }
      } else if (e.key === 'ArrowRight' && slides.length > 1) {
        if (splitMode) {
          if (isNarrowViewport && mobilePane === 0) {
            setLeftIndex((prev) => stepIndex(prev, 1));
          } else {
            setRightIndex((prev) => stepIndex(prev, 1));
          }
        } else {
          setIndex((prev) => stepIndex(prev, 1));
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, slides.length, splitMode, mobilePane]);

  if (!current) return null;

  const getExternalHref = (slide: ChartSlide | undefined): string | undefined => {
    if (!slide) return undefined;
    if (slide.rawUrl && isSafeHttpUrl(slide.rawUrl)) return slide.rawUrl;
    if (isSafeHttpUrl(slide.src)) return slide.src;
    return undefined;
  };

  const externalHref = getExternalHref(current);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Chart Lightbox"
      className="no-print lightbox-dark fixed inset-0 z-[70] flex flex-col bg-black/95 backdrop-blur-md outline-none"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-300">
            {splitMode ? 'Split Review (HTF + Entry)' : current.label}
          </span>
          {!splitMode && (
            <span className="text-xs text-slate-400">
              {safeIndex + 1} / {slides.length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSplit && (
            <button
              type="button"
              aria-label={splitMode ? 'Single View' : 'Split View'}
              onClick={() => {
                const next = !splitMode;
                setSplitMode(next);
                if (next) {
                  setLeftIndex(0);
                  setRightIndex(safeIndex === 0 ? 1 : safeIndex);
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition sm:px-3 ${
                splitMode
                  ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <Columns2 className="h-4 w-4" />
              <span className="hidden sm:inline">
                {splitMode ? 'Single View' : 'Split View'}
              </span>
            </button>
          )}

          {!splitMode && !isCloudRef(current.src) && !imgError && (
            <button
              type="button"
              aria-label={zoomed ? 'Fit image' : 'Zoom image'}
              onClick={() => setZoomed((z) => !z)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 sm:px-3"
            >
              {zoomed ? (
                <>
                  <ZoomOut className="h-4 w-4" />
                  <span className="hidden sm:inline">Fit</span>
                </>
              ) : (
                <>
                  <ZoomIn className="h-4 w-4" />
                  <span className="hidden sm:inline">Zoom</span>
                </>
              )}
            </button>
          )}

          {!splitMode && externalHref && (
            <a
              href={externalHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open chart link in new tab"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 sm:px-3"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Open Link</span>
            </a>
          )}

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

      {/* Main Image Area */}
      {splitMode && canSplit ? (
        <div className="flex flex-1 flex-col overflow-hidden p-3 sm:p-4">
          <div
            role="group"
            aria-label="Split view pane"
            className="mb-2.5 flex items-center gap-1 rounded-xl border border-slate-800 bg-[#101013] p-1 lg:hidden"
          >
            {([0, 1] as const).map((paneIdx) => (
              <button
                key={paneIdx}
                type="button"
                aria-pressed={mobilePane === paneIdx}
                onClick={() => setMobilePane(paneIdx)}
                className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition ${
                  mobilePane === paneIdx
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {paneIdx === 0 ? 'Left (HTF)' : 'Right (Execution)'}
              </button>
            ))}
          </div>

          <div className="grid flex-1 grid-cols-1 gap-3 overflow-auto lg:grid-cols-2">
            {[
              { paneKey: 0 as const, slide: leftSlide, selectedIdx: safeLeftIndex, setSelectedIdx: setLeftIndex, title: 'Left Pane (HTF)' },
              { paneKey: 1 as const, slide: rightSlide, selectedIdx: safeRightIndex, setSelectedIdx: setRightIndex, title: 'Right Pane (Execution)' },
            ].map(({ paneKey, slide, selectedIdx, setSelectedIdx, title }) => {
              const paneHref = getExternalHref(slide);
              const broken = Boolean(splitErrors[paneKey]);
              return (
                <div
                  key={paneKey}
                  className={`${
                    mobilePane === paneKey ? 'flex' : 'hidden lg:flex'
                  } min-h-[280px] flex-col overflow-hidden rounded-xl border border-slate-800 bg-[#101013]`}
                >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
                  <span className="text-[11px] font-semibold text-slate-400">
                    {title}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={`Select chart for ${title}`}
                      value={selectedIdx}
                      onChange={(e) => setSelectedIdx(Number(e.target.value))}
                      className="rounded-md border border-slate-700 bg-[#08080a] px-2 py-1 text-xs font-medium text-cyan-300 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
                    >
                      {slides.map((s, idx) => (
                        <option key={`${s.label}-${idx}`} value={idx}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    {paneHref && (
                      <a
                        href={paneHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${title} chart in new tab`}
                        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-md border border-slate-700 bg-slate-800/80 p-1 text-slate-300 hover:text-white"
                        title="Open in new tab"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
                <div className="flex flex-1 items-center justify-center overflow-auto p-3">
                  {!slide ? (
                    <p className="text-xs text-slate-400">
                      Unable to render image directly.
                    </p>
                  ) : isCloudRef(slide.src) ? (
                    <div className="flex max-w-xs flex-col items-center gap-2 rounded-xl border border-dashed border-slate-700 bg-[#08080a] p-5 text-center">
                      <CloudOff className="h-7 w-7 text-cyan-400 animate-pulse" />
                      <p className="text-xs font-semibold text-slate-200">
                        Cloud screenshot syncing or unavailable offline
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Sign in and reconnect to load this chart.
                      </p>
                    </div>
                  ) : broken ? (
                    <p className="text-xs text-slate-400">
                      Unable to render image directly.
                    </p>
                  ) : (
                    <img
                      src={slide.src}
                      alt={slide.label}
                      onError={() =>
                        setSplitErrors((prev) => ({ ...prev, [paneKey]: true }))
                      }
                      className="max-h-[75vh] max-w-full rounded-lg border border-slate-800 object-contain"
                    />
                  )}
                </div>
              </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className={`relative flex flex-1 overflow-auto p-4 ${
            zoomed ? 'items-start justify-start' : 'items-center justify-center'
          }`}
        >
          {slides.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setIndex(
                  (prev) =>
                    (Math.min(prev, slides.length - 1) - 1 + slides.length) %
                    slides.length,
                )
              }
              aria-label="Previous chart"
              className="fixed left-4 top-1/2 z-10 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/90 p-2.5 text-slate-200 shadow-xl transition hover:bg-slate-800"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}

          {isCloudRef(current.src) ? (
            <div className="flex max-w-sm flex-col items-center gap-2.5 rounded-2xl border border-dashed border-slate-700 bg-[#101013] p-6 text-center">
              <CloudOff className="h-8 w-8 text-cyan-400 animate-pulse" />
              <p className="text-sm font-semibold text-slate-200">
                Cloud screenshot syncing or unavailable offline
              </p>
              <p className="text-xs text-slate-400">
                Sign in and reconnect to load this chart.
              </p>
            </div>
          ) : imgError ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-800 bg-[#101013] p-6 text-center">
              <p className="text-sm text-slate-300">
                Unable to render image directly.
              </p>
              {externalHref && (
                <a
                  href={externalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>Open Link</span>
                </a>
              )}
            </div>
          ) : (
            <img
              src={current.src}
              alt={current.label}
              onError={() => setImgError(true)}
              onClick={() => setZoomed((z) => !z)}
              className={`rounded-lg border border-slate-800 object-contain transition-all duration-200 ${
                zoomed
                  ? 'm-auto w-[140%] max-w-none cursor-zoom-out'
                  : 'max-h-[82vh] max-w-full cursor-zoom-in'
              }`}
            />
          )}

          {slides.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setIndex(
                  (prev) => (Math.min(prev, slides.length - 1) + 1) % slides.length,
                )
              }
              aria-label="Next chart"
              className="fixed right-4 top-1/2 z-10 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/90 p-2.5 text-slate-200 shadow-xl transition hover:bg-slate-800"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
