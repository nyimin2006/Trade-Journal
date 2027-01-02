import { useEffect, useState } from 'react';
import { Bookmark, Plus, RotateCcw, X } from 'lucide-react';
import {
  HTF_BIASES,
  MARKET_CONDITIONS,
  TRADE_GRADES,
  type GlobalFilters,
  type UserSettings,
} from '../types/trade';
import {
  deleteFilterView,
  filtersMatchView,
  loadSavedFilterViews,
  MAX_VIEW_NAME_LEN,
  saveFilterView,
  type SavedFilterView,
} from '../utils/savedFilterViews';

interface FilterBarProps {
  open: boolean;
  filters: GlobalFilters;
  availablePairs: string[];
  availableTags: string[];
  settings: UserSettings;
  onChange: (next: GlobalFilters) => void;
  onReset: () => void;
}

export function FilterBar({
  open,
  filters,
  availablePairs,
  availableTags,
  settings,
  onChange,
  onReset,
}: FilterBarProps) {
  const [savedViews, setSavedViews] = useState<SavedFilterView[]>(() =>
    loadSavedFilterViews(),
  );
  const [namingView, setNamingView] = useState(false);
  const [viewNameDraft, setViewNameDraft] = useState('');

  const hasAny =
    filters.pair !== 'All' ||
    filters.direction !== 'All' ||
    filters.session !== 'All' ||
    filters.setup !== 'All' ||
    filters.grade !== 'All' ||
    filters.status !== 'All' ||
    filters.followedRules !== 'All' ||
    filters.marketCondition !== 'All' ||
    filters.htfBias !== 'All' ||
    filters.tag !== 'All' ||
    filters.datePreset !== 'All';

  useEffect(() => {
    if (open) {
      setSavedViews(loadSavedFilterViews());
    }
    if (!open || !hasAny) {
      setNamingView(false);
      setViewNameDraft('');
    }
  }, [open, hasAny]);

  if (!open) return null;

  const invertedCustomDates =
    filters.datePreset === 'Custom' &&
    Boolean(filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo);

  const pairOptions =
    filters.pair !== 'All' && !availablePairs.includes(filters.pair)
      ? [filters.pair, ...availablePairs]
      : availablePairs;

  const tagOptions =
    filters.tag !== 'All' && !availableTags.includes(filters.tag)
      ? [filters.tag, ...availableTags]
      : availableTags;

  const selectClass =
    'rounded-lg border border-[#222228] bg-[#101013] px-2.5 py-1.5 text-xs text-slate-200 outline-none transition focus:border-[#1197e2] focus-visible:ring-2 focus-visible:ring-cyan-400';

  return (
    <div
      id="global-filter-bar"
      className="no-print border-t border-[#222228] bg-[#08080a] px-4 py-2.5 sm:px-6"
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2">
        <select
          aria-label="Filter by Setup"
          value={filters.setup}
          onChange={(e) =>
            onChange({
              ...filters,
              setup: e.target.value as GlobalFilters['setup'],
            })
          }
          className={selectClass}
        >
          <option value="All">All Setups</option>
          <option value="Setup 1">{settings.setup1Name}</option>
          <option value="Setup 2">{settings.setup2Name}</option>
          <option value="Setup 3">{settings.setup3Name}</option>
        </select>

        <select
          aria-label="Filter by Pair"
          value={filters.pair}
          onChange={(e) => onChange({ ...filters, pair: e.target.value })}
          className={selectClass}
        >
          <option value="All">All Pairs</option>
          {pairOptions.map((pair) => (
            <option key={pair} value={pair}>
              {pair}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Direction"
          value={filters.direction}
          onChange={(e) =>
            onChange({
              ...filters,
              direction: e.target.value as GlobalFilters['direction'],
            })
          }
          className={selectClass}
        >
          <option value="All">Direction: All</option>
          <option value="Long">Long</option>
          <option value="Short">Short</option>
        </select>

        <select
          aria-label="Filter by Session"
          value={filters.session}
          onChange={(e) =>
            onChange({
              ...filters,
              session: e.target.value as GlobalFilters['session'],
            })
          }
          className={selectClass}
        >
          <option value="All">All Sessions</option>
          <option value="London">London</option>
          <option value="NY">NY</option>
          <option value="Asia">Asia</option>
          <option value="Sydney">Sydney</option>
        </select>

        <select
          aria-label="Filter by Grade"
          value={filters.grade}
          onChange={(e) =>
            onChange({
              ...filters,
              grade: e.target.value as GlobalFilters['grade'],
            })
          }
          className={selectClass}
        >
          <option value="All">All Grades</option>
          {TRADE_GRADES.map((g) => (
            <option key={g} value={g}>
              Grade {g}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Status"
          value={filters.status}
          onChange={(e) =>
            onChange({
              ...filters,
              status: e.target.value as GlobalFilters['status'],
            })
          }
          className={selectClass}
        >
          <option value="All">All Outcomes</option>
          <option value="TP Hit">TP Hit (+{settings.partialTriggerR}R)</option>
          <option value="Trailing SL">Trailing SL</option>
          {(settings.partialClosePct < 100 ||
            filters.status === '3R + Trailing SL') && (
            <option value="3R + Trailing SL">
              {settings.partialTriggerR}R + Trailing SL
            </option>
          )}
          <option value="BE Hit">BE Hit (0R)</option>
          <option value="SL Hit">SL Hit (-1R)</option>
          <option value="Running">Running</option>
        </select>

        <select
          aria-label="Filter by Followed Rules"
          value={filters.followedRules}
          onChange={(e) =>
            onChange({
              ...filters,
              followedRules: e.target.value as GlobalFilters['followedRules'],
            })
          }
          className={selectClass}
        >
          <option value="All">Rules: All</option>
          <option value="Yes">Rules: Yes</option>
          <option value="No">Rules: No</option>
        </select>

        <select
          aria-label="Filter by Market Condition"
          value={filters.marketCondition}
          onChange={(e) =>
            onChange({
              ...filters,
              marketCondition: e.target.value as GlobalFilters['marketCondition'],
            })
          }
          className={selectClass}
        >
          <option value="All">Condition: All</option>
          {MARKET_CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by HTF Bias"
          value={filters.htfBias}
          onChange={(e) =>
            onChange({
              ...filters,
              htfBias: e.target.value as GlobalFilters['htfBias'],
            })
          }
          className={selectClass}
        >
          <option value="All">HTF Bias: All</option>
          {HTF_BIASES.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Tag"
          value={filters.tag}
          onChange={(e) => onChange({ ...filters, tag: e.target.value })}
          className={selectClass}
        >
          <option value="All">Tags: All</option>
          {tagOptions.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Date Preset"
          value={filters.datePreset}
          onChange={(e) => {
            const nextPreset = e.target.value as GlobalFilters['datePreset'];
            onChange({
              ...filters,
              datePreset: nextPreset,
              ...(nextPreset !== 'Custom' ? { dateFrom: '', dateTo: '' } : {}),
            });
          }}
          className={selectClass}
        >
          <option value="All">Date: All Time</option>
          <option value="7D">Last 7 Days</option>
          <option value="30D">Last 30 Days</option>
          <option value="90D">Last 90 Days</option>
          <option value="This Month">This Month</option>
          <option value="This Year">This Year (YTD)</option>
          <option value="Custom">Custom Range</option>
        </select>

        {filters.datePreset === 'Custom' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label="From date"
              value={filters.dateFrom}
              onChange={(e) =>
                onChange({ ...filters, dateFrom: e.target.value })
              }
              className={selectClass}
            />
            <span className="text-[11px] text-slate-400">to</span>
            <input
              type="date"
              aria-label="To date"
              value={filters.dateTo}
              onChange={(e) => onChange({ ...filters, dateTo: e.target.value })}
              className={selectClass}
            />
            {invertedCustomDates && (
              <span
                role="alert"
                className="text-[11px] font-medium text-amber-400"
              >
                Start date is after end date
              </span>
            )}
          </div>
        )}

        {hasAny && (
          <button
            type="button"
            onClick={() => {
              setNamingView(false);
              setViewNameDraft('');
              onReset();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#222228] bg-[#17171b] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {(savedViews.length > 0 || hasAny) && (
        <div className="mx-auto mt-2 flex max-w-[1600px] flex-wrap items-center gap-1.5 border-t border-[#222228] pt-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
            <Bookmark className="h-3 w-3 text-slate-500" />
            <span>Views:</span>
          </span>

          {savedViews.map((view) => {
            const active = filtersMatchView(filters, view.filters);
            return (
              <div
                key={view.id}
                className={`inline-flex items-center rounded-md border text-[11px] transition ${
                  active
                    ? 'border-[#1197e2]/50 bg-[#1197e2]/15 text-sky-300'
                    : 'border-[#222228] bg-[#101013] text-slate-300 hover:border-[#32323a]'
                }`}
              >
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(view.filters)}
                  className="px-2 py-1 font-medium"
                >
                  {view.name}
                </button>
                <button
                  type="button"
                  aria-label={`Delete saved view ${view.name}`}
                  title={`Delete ${view.name}`}
                  onClick={() =>
                    setSavedViews((prev) => deleteFilterView(prev, view.id))
                  }
                  className="border-l border-[#222228] px-1.5 py-1 text-slate-500 hover:text-rose-400"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}

          {hasAny && !namingView && (
            <button
              type="button"
              onClick={() => {
                setViewNameDraft('');
                setNamingView(true);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#2c2c34] px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:border-[#1197e2]/50 hover:text-cyan-300"
            >
              <Plus className="h-3 w-3" />
              <span>Save View</span>
            </button>
          )}

          {hasAny && namingView && (
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                autoFocus
                maxLength={MAX_VIEW_NAME_LEN}
                aria-label="Saved view name"
                placeholder="e.g. London A+"
                value={viewNameDraft}
                onChange={(e) => setViewNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const clean = viewNameDraft.trim();
                    if (!clean) return;
                    setSavedViews((prev) =>
                      saveFilterView(prev, clean, filters),
                    );
                    setNamingView(false);
                    setViewNameDraft('');
                  } else if (e.key === 'Escape') {
                    setNamingView(false);
                    setViewNameDraft('');
                  }
                }}
                className="w-32 rounded-md border border-[#2c2c34] bg-[#101013] px-2 py-1 text-[11px] text-white outline-none focus:border-[#1197e2]"
              />
              <button
                type="button"
                disabled={!viewNameDraft.trim()}
                onClick={() => {
                  const clean = viewNameDraft.trim();
                  if (!clean) return;
                  setSavedViews((prev) =>
                    saveFilterView(prev, clean, filters),
                  );
                  setNamingView(false);
                  setViewNameDraft('');
                }}
                className="rounded-md bg-[#0a74b3] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#085f93] disabled:opacity-40"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setNamingView(false);
                  setViewNameDraft('');
                }}
                className="rounded-md border border-[#222228] px-2 py-1 text-[11px] text-slate-400 hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
