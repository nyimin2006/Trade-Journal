import { useState } from 'react';
import { X } from 'lucide-react';
import type { UserSettings } from '../types/trade';

interface SettingsModalProps {
  settings: UserSettings;
  onSave: (next: UserSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onSave, onClose }: SettingsModalProps) {
  const [setup1Name, setSetup1Name] = useState(settings.setup1Name);
  const [setup2Name, setSetup2Name] = useState(settings.setup2Name);
  const [riskStr, setRiskStr] = useState(String(settings.riskPercentPerTrade));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedRisk = parseFloat(riskStr);
    onSave({
      setup1Name: setup1Name.trim() || 'Setup 1',
      setup2Name: setup2Name.trim() || 'Setup 2',
      riskPercentPerTrade:
        Number.isFinite(parsedRisk) && parsedRisk > 0 ? parsedRisk : 1,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b1120] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Journal Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Setup 1 Label
            </label>
            <input
              type="text"
              value={setup1Name}
              onChange={(e) => setSetup1Name(e.target.value)}
              placeholder="e.g., Liquidity Sweep + BOS"
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Setup 2 Label
            </label>
            <input
              type="text"
              value={setup2Name}
              onChange={(e) => setSetup2Name(e.target.value)}
              placeholder="e.g., FVG Continuation"
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Default Risk % per Trade
            </label>
            <input
              type="number"
              step="0.1"
              min="0.05"
              value={riskStr}
              onChange={(e) => setRiskStr(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Used to convert R multiples into % account growth across tables and charts.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
