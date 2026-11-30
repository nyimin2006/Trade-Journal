import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { GlobalFilters, UserSettings } from '../types/trade';

interface FilterBarProps {
  filters: GlobalFilters;
  availablePairs: string[];
  settings: UserSettings;
  onChange: (next: GlobalFilters) => void;
  onReset: () => void;
}

export function FilterBar({
  filters,
  availablePairs,
  settings,
  onChange,
  onReset,
}: FilterBarProps) {
  const hasActiveFilters =
    filters.pair !== 'All' ||
    filters.session !== 'All' ||
    filters.setup !== 'All' ||
    filters.status !== 'All' ||
    filters.reached3R !== 'All' ||
    filters.followedRules !== 'All';

  const selectClass =
    'rounded-lg border border-slate-700/80 bg-[#070b14] px-2.5 py-1.5 text-xs text-slate-200 outline-none transition focus:border-cyan-500';

  return (
    <section className="border-b border-slate-800/70 bg-[#0b1120]/60">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2.5 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
          <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
          <span>Filters:</span>
        </div>

        {/* Pair */}
        <select
          aria-label="Filter by Pair"
          value={filters.pair}
          onChange={(e) => onChange({ ...filters, pair: e.target.value })}
          className={selectClass}
        >
          <option value="All">All Pairs</option>
          {availablePairs.map((pair) => (
            <option key={pair} value={pair}>
              {pair}
            </option>
          ))}
        </select>

        {/* Session */}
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
        </select>

        {/* Setup */}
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
        </select>

        {/* Status */}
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
          <option value="All">All Statuses</option>
          <option value="TP Hit">TP Hit</option>
          <option value="SL Hit">SL Hit</option>
          <option value="BE Hit">BE Hit</option>
          <option value="Trailing SL">Trailing SL</option>
          <option value="Running">Running</option>
        </select>

        {/* 3R Reached */}
        <select
          aria-label="Filter by 3R Reached"
          value={filters.reached3R}
          onChange={(e) =>
            onChange({
              ...filters,
              reached3R: e.target.value as GlobalFilters['reached3R'],
            })
          }
          className={selectClass}
        >
          <option value="All">3R Reached: All</option>
          <option value="Yes">3R Reached: Yes</option>
          <option value="No">3R Reached: No</option>
        </select>

        {/* Followed Rules */}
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

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset Filters</span>
          </button>
        )}
      </div>
    </section>
  );
}
