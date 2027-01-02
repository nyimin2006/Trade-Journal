import { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';

interface ShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS = [
  { key: 'N', desc: 'Open Log New Trade modal' },
  { key: '/', desc: 'Jump to Trades search bar' },
  { key: '1', desc: 'Switch to Dashboard view' },
  { key: '2', desc: 'Switch to Trades log view' },
  { key: '3', desc: 'Switch to Analytics lab view' },
  { key: '4', desc: 'Switch to Visual Playbook view' },
  { key: '5', desc: 'Switch to Plain-English Summary view' },
  { key: '← / →', desc: 'Navigate Previous / Next trade (Review Drawer) or chart (Lightbox)' },
  { key: '?', desc: 'Open or close Keyboard Shortcuts cheat sheet' },
  { key: 'Esc', desc: 'Close active drawer, modal, or lightbox' },
] as const;

export function ShortcutsModal({ onClose }: ShortcutsModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopmostDialog(dialogRef.current)) return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      {...useBackdropClose(onClose)}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="h-5 w-5 text-cyan-400" />
            <h2
              id="shortcuts-modal-title"
              className="text-base font-semibold text-white"
            >
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2">
          {SHORTCUTS.map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#08080a] px-3 py-2 text-xs"
            >
              <span className="text-slate-300">{item.desc}</span>
              <kbd className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-300">
                {item.key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
