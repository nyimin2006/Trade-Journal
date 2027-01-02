import { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { hasActiveDialog } from '../hooks/useDialogFocus';
import { getMarketSessionSnapshot } from '../utils/marketSessions';

export function SessionClockPill() {
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasActiveDialog()) {
        const shouldRestoreFocus = Boolean(
          containerRef.current?.contains(document.activeElement) &&
            document.activeElement !== triggerRef.current,
        );
        setOpen(false);
        if (shouldRestoreFocus) {
          triggerRef.current?.focus();
        }
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  const snap = getMarketSessionSnapshot(now);

  return (
    <div
      ref={containerRef}
      onBlur={(e) => {
        if (
          open &&
          e.relatedTarget instanceof Node &&
          !e.currentTarget.contains(e.relatedTarget)
        ) {
          setOpen(false);
        }
      }}
      className="relative hidden md:inline-flex"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={`Market session: ${snap.statusLabel}, NYC ${snap.nycTime}. ${snap.nextEventLabel}`}
        title={`Local ${snap.localTime} → NYC ${snap.nycTime} · ${snap.nextEventLabel}`}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#222228] bg-[#101013] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-[#32323a] hover:text-white"
      >
        {snap.londonOpen ? (
          <>
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="font-semibold text-emerald-300">London</span>
            <span className="tabular-nums text-[10px] text-slate-400">
              NYC {snap.nycTime}
            </span>
          </>
        ) : snap.nyOpen ? (
          <>
            <span className="h-2 w-2 rounded-full bg-blue-400" />
            <span className="font-semibold text-blue-300">NY</span>
            <span className="tabular-nums text-[10px] text-slate-400">
              NYC {snap.nycTime}
            </span>
          </>
        ) : (
          <>
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-400">{snap.statusLabel}</span>
            <span className="tabular-nums text-[10px] text-slate-500">
              NYC {snap.nycTime}
            </span>
          </>
        )}
      </button>

      {open && (
        <div
          tabIndex={-1}
          role="dialog"
          aria-label="Market session clocks"
          className="absolute left-0 top-full z-50 mt-2 w-72 rounded-xl border border-[#222228] bg-[#101013] p-3 text-xs shadow-2xl xl:left-auto xl:right-0"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="tabular-nums text-[11px] font-semibold text-slate-200">
              Local {snap.localTime} → NYC {snap.nycTime}
            </span>
            <span className="text-[10px] text-slate-400">
              {snap.nextEventLabel}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      snap.londonOpen ? 'bg-emerald-400' : 'bg-slate-600'
                    }`}
                  />
                  <span
                    className={`font-semibold ${
                      snap.londonOpen ? 'text-emerald-300' : 'text-slate-300'
                    }`}
                  >
                    London
                  </span>
                </div>
                <div className="mt-0.5 tabular-nums text-[10px] text-slate-500">
                  02:00 – 08:00 NYC
                </div>
              </div>
              <div className="text-right">
                <div className="tabular-nums text-[11px] font-semibold text-white">
                  {snap.londonLocalWindow} Local
                </div>
                <div
                  className={`text-[10px] font-medium ${
                    snap.londonOpen ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                >
                  {snap.londonOpen ? 'Open' : 'Closed'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      snap.nyOpen ? 'bg-blue-400' : 'bg-slate-600'
                    }`}
                  />
                  <span
                    className={`font-semibold ${
                      snap.nyOpen ? 'text-blue-300' : 'text-slate-300'
                    }`}
                  >
                    NY
                  </span>
                </div>
                <div className="mt-0.5 tabular-nums text-[10px] text-slate-500">
                  08:00 – 17:00 NYC
                </div>
              </div>
              <div className="text-right">
                <div className="tabular-nums text-[11px] font-semibold text-white">
                  {snap.nyLocalWindow} Local
                </div>
                <div
                  className={`text-[10px] font-medium ${
                    snap.nyOpen ? 'text-blue-400' : 'text-slate-500'
                  }`}
                >
                  {snap.nyOpen ? 'Open' : 'Closed'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
