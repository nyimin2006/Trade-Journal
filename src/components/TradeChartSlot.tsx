import { Cloud, ExternalLink, ImagePlus, Maximize2, X } from 'lucide-react';
import { DB_MAX_EXTERNAL_URL_LEN } from '../lib/dbLimits';
import { isR2SignedUrl } from '../lib/r2Media';
import type { ChartSlide, TradeAttachment } from '../types/trade';
import {
  isCloudRef,
  isSafeHttpUrl,
  isValidBase64DataImage,
  resolveChartUrl,
} from '../utils/image';

export type ChartSlotTarget = 'm15' | 0 | 1 | 2 | 3 | 4;

interface TradeChartSlotProps {
  label: string;
  target: ChartSlotTarget;
  value: string;
  isFocused: boolean;
  isEditing: boolean;
  uploadStatus?: TradeAttachment['uploadStatus'];
  initialSlotVal: string;
  slides: ChartSlide[];
  failed: boolean;
  replaceUrlDraft: string;
  onFocusSlot: (target: ChartSlotTarget) => void;
  onAssignChart: (target: ChartSlotTarget, value: string) => void;
  onFileUpload: (target: ChartSlotTarget, file: File | undefined) => void;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
  onMarkFailed: (target: ChartSlotTarget) => void;
  onReplaceDraftChange: (target: ChartSlotTarget, draft: string) => void;
  onPasteNotice: (msg: string) => void;
}

export function TradeChartSlot({
  label,
  target,
  value,
  isFocused,
  isEditing,
  uploadStatus,
  initialSlotVal,
  slides,
  failed,
  replaceUrlDraft,
  onFocusSlot,
  onAssignChart,
  onFileUpload,
  onOpenLightbox,
  onMarkFailed,
  onReplaceDraftChange,
  onPasteNotice,
}: TradeChartSlotProps) {
  const trimmedVal = value.trim();
  const isCloudPlaceholder = isCloudRef(trimmedVal);
  const isR2Signed = isR2SignedUrl(trimmedVal);
  const isBase64Image = isValidBase64DataImage(trimmedVal);
  const isManagedImage = isBase64Image || isCloudPlaceholder || isR2Signed;
  const resolvedSrc = resolveChartUrl(value);
  const slideIndex = slides.findIndex((s) => s.label === label);

  const commitReplaceDraft = () => {
    const draft = replaceUrlDraft.trim();
    if (!draft) return;
    if (!isSafeHttpUrl(draft)) {
      onPasteNotice('Please enter a valid http:// or https:// image URL.');
      return;
    }
    onAssignChart(target, draft);
    onReplaceDraftChange(target, '');
  };

  return (
    <div
      onClick={(e) => {
        onFocusSlot(target);
        if (
          !(
            e.target instanceof HTMLElement &&
            e.target.closest('button,a,input,textarea,select')
          ) &&
          document.activeElement instanceof HTMLElement &&
          (document.activeElement instanceof HTMLInputElement ||
            document.activeElement instanceof HTMLTextAreaElement)
        ) {
          document.activeElement.blur();
        }
      }}
      className={`group relative flex flex-col rounded-xl border p-2.5 transition ${
        isFocused
          ? 'border-cyan-500 bg-cyan-500/5 ring-1 ring-cyan-500/40'
          : 'border-slate-800 bg-[#08080a] hover:border-slate-700'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-300">
            {label}
          </span>
          {isEditing && uploadStatus && trimmedVal && trimmedVal === initialSlotVal && (
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                uploadStatus === 'uploaded'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : uploadStatus === 'failed'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {uploadStatus === 'uploaded'
                ? 'Synced'
                : uploadStatus === 'failed'
                  ? 'Failed'
                  : 'Pending'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {trimmedVal && (
            <>
              {!isCloudPlaceholder && Boolean(resolvedSrc) && slideIndex >= 0 && (
                <button
                  type="button"
                  aria-label={`View ${label} in lightbox`}
                  title="View in Lightbox"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (slideIndex >= 0) onOpenLightbox(slides, slideIndex);
                  }}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-label={`Clear ${label}`}
                title="Clear slot"
                onClick={(e) => {
                  e.stopPropagation();
                  onAssignChart(target, '');
                }}
                className="inline-flex min-h-6 min-w-6 items-center justify-center rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      {trimmedVal ? (
        <div className="relative mb-2 h-28 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
          {isCloudPlaceholder ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 px-3 text-center">
              <Cloud className="h-5 w-5 text-cyan-400 animate-pulse" />
              <span className="text-[11px] font-medium text-cyan-200">
                Cloud chart saved
              </span>
              <span className="text-[10px] text-slate-400">
                Preview loading or offline - preserved automatically
              </span>
            </div>
          ) : failed ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-3 text-center">
              <span className="text-[11px] text-slate-400">
                Preview unavailable
              </span>
              {isSafeHttpUrl(value) && (
                <a
                  href={value.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-slate-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Open Link</span>
                </a>
              )}
            </div>
          ) : !resolvedSrc ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 px-3 text-center">
              <span className="text-[11px] text-slate-400">
                Enter a valid http(s):// image URL
              </span>
            </div>
          ) : (
            <>
              <img
                src={resolvedSrc}
                alt={label}
                onError={() => onMarkFailed(target)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (slideIndex >= 0) onOpenLightbox(slides, slideIndex);
                }}
                className="h-full w-full cursor-pointer object-cover transition hover:scale-105"
              />
              {isSafeHttpUrl(value) && (
                <a
                  href={value.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${label} original URL`}
                  onClick={(e) => e.stopPropagation()}
                  className="overlay-pill-dark absolute bottom-1.5 right-1.5 inline-flex min-h-6 min-w-6 items-center justify-center rounded bg-black/75 p-1 text-slate-200 hover:text-cyan-300"
                  title="Open original URL"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="mb-2">
          <button
            type="button"
            onFocus={() => onFocusSlot(target)}
            onClick={(e) => {
              e.stopPropagation();
              onFocusSlot(target);
              const input = e.currentTarget
                .nextElementSibling as HTMLInputElement | null;
              input?.click();
            }}
            className="flex h-28 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700/80 bg-slate-900/40 text-center transition hover:border-cyan-500/60 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400"
          >
            <ImagePlus className="h-5 w-5 text-slate-500" />
            <span className="text-[11px] text-slate-400">
              Click to upload or Ctrl+V ({label})
            </span>
          </button>
          <input
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-hidden="true"
            className="hidden"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              onFileUpload(target, file);
            }}
          />
        </div>
      )}

      {isManagedImage ? (
        <div className="flex items-center gap-1">
          <input
            type="text"
            inputMode="url"
            aria-label={`${label} replacement image URL`}
            maxLength={DB_MAX_EXTERNAL_URL_LEN}
            value={replaceUrlDraft}
            onChange={(e) => onReplaceDraftChange(target, e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text').trim();
              if (isSafeHttpUrl(pasted)) {
                e.preventDefault();
                onAssignChart(target, pasted);
                onReplaceDraftChange(target, '');
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitReplaceDraft();
              }
            }}
            onClick={(e) => e.stopPropagation()}
            placeholder={
              isBase64Image
                ? 'Compressed Base64 (paste URL + Enter)'
                : 'Synced in R2 (paste URL + Enter to replace)'
            }
            className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-400 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
          />
          {replaceUrlDraft.trim() && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                commitReplaceDraft();
              }}
              className="shrink-0 rounded-md bg-slate-800 px-2 py-1 text-[10px] font-semibold text-cyan-300 hover:bg-slate-700"
            >
              Use
            </button>
          )}
        </div>
      ) : (
        <input
          type="url"
          aria-label={`${label} image URL`}
          maxLength={DB_MAX_EXTERNAL_URL_LEN}
          value={value}
          onChange={(e) => onAssignChart(target, e.target.value)}
          onClick={(e) => e.stopPropagation()}
          placeholder="Paste TradingView / image URL..."
          className="w-full rounded-md border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-400 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
        />
      )}
    </div>
  );
}
