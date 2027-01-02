import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, CheckSquare, Save } from 'lucide-react';
import type { SetupType, Trade, UserSettings } from '../types/trade';
import { DB_MAX_NOTE_LEN } from '../lib/dbLimits';
import { isWinningTrade, round2 } from '../utils/quantMath';
import {
  reconcilePlaybookDefinitions,
  type PlaybookDefinitions,
} from '../utils/settings';

interface PlaybookTabProps {
  trades?: Trade[];
  settings: UserSettings;
  onSaveSettings: (next: UserSettings) => boolean | void;
}

export function PlaybookTab({
  trades = [],
  settings,
  onSaveSettings,
}: PlaybookTabProps) {
  const [def1, setDef1] = useState(settings.setup1Definition ?? '');
  const [def2, setDef2] = useState(settings.setup2Definition ?? '');
  const [def3, setDef3] = useState(settings.setup3Definition ?? '');
  const [savedNotice, setSavedNotice] = useState(false);

  const syncedRef = useRef<PlaybookDefinitions>({
    def1: settings.setup1Definition ?? '',
    def2: settings.setup2Definition ?? '',
    def3: settings.setup3Definition ?? '',
  });
  const draftRef = useRef<PlaybookDefinitions>({ def1, def2, def3 });
  draftRef.current = { def1, def2, def3 };
  const savedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  const isDirty =
    def1.trim() !== (settings.setup1Definition ?? '').trim() ||
    def2.trim() !== (settings.setup2Definition ?? '').trim() ||
    def3.trim() !== (settings.setup3Definition ?? '').trim();

  useEffect(() => {
    const incoming: PlaybookDefinitions = {
      def1: settings.setup1Definition ?? '',
      def2: settings.setup2Definition ?? '',
      def3: settings.setup3Definition ?? '',
    };
    const { nextDraft, nextSynced } = reconcilePlaybookDefinitions(
      draftRef.current,
      syncedRef.current,
      incoming,
    );
    syncedRef.current = nextSynced;
    if (nextDraft.def1 !== draftRef.current.def1) setDef1(nextDraft.def1);
    if (nextDraft.def2 !== draftRef.current.def2) setDef2(nextDraft.def2);
    if (nextDraft.def3 !== draftRef.current.def3) setDef3(nextDraft.def3);
  }, [
    settings.setup1Definition,
    settings.setup2Definition,
    settings.setup3Definition,
  ]);

  const statsBySetup = useMemo(() => {
    const closed = trades.filter((t) => t.status !== 'Running');
    const calc = (setup: SetupType) => {
      const sub = closed.filter((t) => t.setup === setup);
      const count = sub.length;
      const netR = round2(sub.reduce((s, t) => s + t.actualGrowthR, 0));
      const wins = sub.filter(isWinningTrade).length;
      const winRate =
        count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0;
      return { count, netR, winRate };
    };
    return {
      'Setup 1': calc('Setup 1'),
      'Setup 2': calc('Setup 2'),
      'Setup 3': calc('Setup 3'),
    };
  }, [trades]);

  const handleSave = () => {
    const trimmed1 = def1.trim();
    const trimmed2 = def2.trim();
    const trimmed3 = def3.trim();
    setDef1(trimmed1);
    setDef2(trimmed2);
    setDef3(trimmed3);
    const saved = onSaveSettings({
      ...settings,
      setup1Definition: trimmed1,
      setup2Definition: trimmed2,
      setup3Definition: trimmed3,
    });
    if (saved === false) return;
    setSavedNotice(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      setSavedNotice(false);
    }, 2000);
  };

  const setups = [
    {
      id: 'playbook-setup-1',
      key: 'Setup 1' as const,
      name: settings.setup1Name,
      value: def1,
      onChange: setDef1,
    },
    {
      id: 'playbook-setup-2',
      key: 'Setup 2' as const,
      name: settings.setup2Name,
      value: def2,
      onChange: setDef2,
    },
    {
      id: 'playbook-setup-3',
      key: 'Setup 3' as const,
      name: settings.setup3Name,
      value: def3,
      onChange: setDef3,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="card-sheen flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#222228] bg-[#101013] p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1197e2]/15 text-[#1197e2]">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Setup Playbook</h2>
            <p className="text-xs text-slate-400">
              Define your 3 setups, entry criteria, and invalidation rules.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
            Rule: SL -1R · BE 0R · TP +{settings.partialTriggerR}R
          </span>
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400"
          >
            {savedNotice && (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Saved</span>
              </>
            )}
          </span>
          <button
            type="button"
            disabled={!isDirty}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a74b3] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#085f93] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Save Playbook</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {setups.map((setup, idx) => {
          const st = statsBySetup[setup.key];
          return (
            <div
              key={setup.id}
              className="card-sheen flex flex-col rounded-xl border border-[#222228] bg-[#101013] p-4"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor={setup.id}
                  className="truncate text-sm font-semibold text-white"
                >
                  {setup.name}
                </label>
                <span className="tabular-nums shrink-0 whitespace-nowrap text-[11px] font-medium text-slate-400">
                  Setup {idx + 1}
                </span>
              </div>

              <div className="mb-3 grid grid-cols-3 gap-2 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-[11px]">
                <div>
                  <div className="text-[10px] text-slate-400">Trades</div>
                  <div className="tabular-nums font-semibold text-slate-200">
                    {st.count}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Win %</div>
                  <div className="tabular-nums font-semibold text-slate-200">
                    {st.count > 0 ? `${st.winRate}%` : '-'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400">Net R</div>
                  <div
                    className={`tabular-nums font-semibold ${
                      st.netR > 0
                        ? 'text-emerald-400'
                        : st.netR < 0
                          ? 'text-rose-400'
                          : 'text-slate-300'
                    }`}
                  >
                    {st.count > 0
                      ? `${st.netR > 0 ? '+' : ''}${st.netR}R`
                      : '-'}
                  </div>
                </div>
              </div>

              <textarea
                id={setup.id}
                rows={7}
                maxLength={DB_MAX_NOTE_LEN}
                value={setup.value}
                onChange={(e) => {
                  setSavedNotice(false);
                  setup.onChange(e.target.value);
                }}
                placeholder="Write the definition, entry criteria, and invalidation rules for this setup..."
                className="w-full flex-1 rounded-lg border border-[#222228] bg-[#08080a] p-3 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400"
              />
              <div className="mt-1.5 text-right text-[10px] tabular-nums text-slate-500">
                {setup.value.length} / {DB_MAX_NOTE_LEN}
              </div>
            </div>
          );
        })}
      </div>

      {settings.checklistRules.length > 0 && (
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Pre-Trade Execution Checklist
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              {settings.checklistRules.length} active rule
              {settings.checklistRules.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {settings.checklistRules.map((rule, i) => (
              <div
                key={rule}
                className="flex items-start gap-2.5 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-slate-200"
              >
                <span className="tabular-nums text-[11px] font-semibold text-[#1197e2]">
                  {i + 1}.
                </span>
                <span className="min-w-0 break-words">{rule}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
