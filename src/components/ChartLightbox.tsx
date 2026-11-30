import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ChartSlide } from '../types/trade';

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
  const [zoomed, setZoomed] = useState(false);
  const [imgError, setImgError] = useState(false);

  const current = slides[index];

  useEffect(() => {
    setImgError(false);
    setZoomed(false);
  }, [index]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && slides.length > 1) {
        setIndex((prev) => (prev - 1 + slides.length) % slides.length);
      } else if (e.key === 'ArrowRight' && slides.length > 1) {
        setIndex((prev) => (prev + 1) % slides.length);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, slides.length]);

  if (!current) return null;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/95 backdrop-blur-md">
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-300">
            {current.label}
          </span>
          <span className="text-xs text-slate-400">
            {index + 1} / {slides.length}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            {zoomed ? (
              <>
                <ZoomOut className="h-4 w-4" />
                <span>Fit</span>
              </>
            ) : (
              <>
                <ZoomIn className="h-4 w-4" />
                <span>Zoom</span>
              </>
            )}
          </button>

          {current.rawUrl && (
            <a
              href={current.rawUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open Link</span>
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Image Area */}
      <div className="relative flex flex-1 items-center justify-center overflow-auto p-4">
        {slides.length > 1 && (
          <button
            type="button"
            onClick={() =>
              setIndex((prev) => (prev - 1 + slides.length) % slides.length)
            }
            aria-label="Previous chart"
            className="fixed left-4 top-1/2 z-10 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/90 p-2.5 text-slate-200 shadow-xl transition hover:bg-slate-800"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {imgError ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-800 bg-[#0b1120] p-6 text-center">
            <p className="text-sm text-slate-300">
              Unable to render image directly.
            </p>
            <a
              href={current.rawUrl || current.src}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <ExternalLink className="h-4 w-4" />
              <span>Open Link</span>
            </a>
          </div>
        ) : (
          <img
            src={current.src}
            alt={current.label}
            onError={() => setImgError(true)}
            onClick={() => setZoomed((z) => !z)}
            className={`rounded-lg border border-slate-800 object-contain transition-transform duration-200 ${
              zoomed
                ? 'max-w-none scale-125 cursor-zoom-out'
                : 'max-h-[82vh] max-w-full cursor-zoom-in'
            }`}
          />
        )}

        {slides.length > 1 && (
          <button
            type="button"
            onClick={() => setIndex((prev) => (prev + 1) % slides.length)}
            aria-label="Next chart"
            className="fixed right-4 top-1/2 z-10 -translate-y-1/2 rounded-full border border-slate-700 bg-slate-900/90 p-2.5 text-slate-200 shadow-xl transition hover:bg-slate-800"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
}
