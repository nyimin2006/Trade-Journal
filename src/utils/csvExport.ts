import type { Trade, UserSettings } from '../types/trade';
import { getSetupLabel } from './settings';
import { formatFixed } from './quantMath';
import { isSafeHttpUrl } from './image';

function stripUnsafeControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0d ||
      code >= 0x20
    ) {
      out += input[i];
    }
  }
  return out;
}

export function escapeCsvCell(
  value: string,
  opts?: { numeric?: boolean },
): string {
  // Strip non-whitespace C0 control characters so parsers cannot strip NUL/control bytes before '='
  const raw = String(value ?? '');
  let normalized = stripUnsafeControlChars(raw.replace(/\r\n|\r|\n/g, ' '));
  const isStrictNumeric =
    opts?.numeric && (normalized === '' || /^[+-]?\d+(?:\.\d+)?$/.test(normalized));
  if (
    !isStrictNumeric &&
    (/^[\t\r]/.test(normalized) || /^[=+\-@]/.test(normalized.trimStart()))
  ) {
    normalized = `'${normalized}`;
  }
  if (/[",\r\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function buildCsvContent(
  trades: Trade[],
  settings: UserSettings,
  accountNameById?: Map<string, string>,
): string {
  const triggerLabel = `${settings.partialTriggerR}R`;
  const headers = [
    'Date/Time',
    'Mode',
    'Account',
    'Pair',
    'Direction',
    'Session',
    'Setup',
    'Grade',
    'Aimed RR',
    'Trailing Close RR',
    `${triggerLabel} Partial`,
    'Status',
    'Actual Growth (R)',
    'Actual Growth (%)',
    'MAE (R)',
    'MFE (R)',
    'Followed Rules',
    'Market Condition',
    'HTF Bias',
    'Liquidity State',
    'Market Structure',
    'News Impact',
    'Checklist',
    'Chart Links',
    'Tags',
    'Notes',
  ];

  const rows = trades.map((trade) => {
    const rawPct = trade.actualGrowthR * settings.riskPercentPerTrade;
    const pct = formatFixed(Math.abs(rawPct) < 1e-9 ? 0 : rawPct);
    const modeLabel =
      trade.mode === 'live_account' ? 'Live Account' : 'R:R Mode';
    const accountLabel =
      trade.mode === 'live_account' && trade.accountId
        ? accountNameById?.get(trade.accountId) ??
          trade.legacyAccountLabel ??
          trade.accountId
        : '';
    const checklistText = trade.checklist
      ? Object.entries(trade.checklist)
          .map(([rule, ok]) => `${rule}: ${ok ? 'Yes' : 'No'}`)
          .join('; ')
      : '';
    const chartLinksText = [trade.m15Chart, ...(trade.m1Charts ?? [])]
      .map((c) => c.trim())
      .filter((c) => isSafeHttpUrl(c))
      .join('; ');
    const cells = [
      escapeCsvCell(trade.dateTime),
      escapeCsvCell(modeLabel),
      escapeCsvCell(accountLabel),
      escapeCsvCell(trade.pair),
      escapeCsvCell(trade.direction ?? ''),
      escapeCsvCell(trade.session),
      escapeCsvCell(getSetupLabel(trade.setup, settings)),
      escapeCsvCell(trade.grade ?? ''),
      escapeCsvCell(String(trade.aimedRR), { numeric: true }),
      escapeCsvCell(
        trade.closedRR !== undefined ? String(trade.closedRR) : '',
        { numeric: true },
      ),
      escapeCsvCell(trade.reached3R ? 'Yes' : 'No'),
      escapeCsvCell(
        trade.status === 'Trailing SL' && trade.reached3R
          ? `${triggerLabel} + Trailing SL`
          : trade.status,
      ),
      escapeCsvCell(String(trade.actualGrowthR), { numeric: true }),
      escapeCsvCell(pct, { numeric: true }),
      escapeCsvCell(trade.maeR !== undefined ? String(trade.maeR) : '', {
        numeric: true,
      }),
      escapeCsvCell(trade.mfeR !== undefined ? String(trade.mfeR) : '', {
        numeric: true,
      }),
      escapeCsvCell(trade.followedRules ? 'Yes' : 'No'),
      escapeCsvCell(trade.marketCondition ?? ''),
      escapeCsvCell(trade.htfBias ?? ''),
      escapeCsvCell(trade.liquidityState ?? ''),
      escapeCsvCell(trade.marketStructure ?? ''),
      escapeCsvCell(trade.newsImpact ?? ''),
      escapeCsvCell(checklistText),
      escapeCsvCell(chartLinksText),
      escapeCsvCell((trade.tags ?? []).join('; ')),
      escapeCsvCell(trade.notes),
    ];
    return cells.join(',');
  });

  return [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows,
  ].join('\r\n');
}

export function exportTradesToCsv(
  trades: Trade[],
  settings: UserSettings,
  accountNameById?: Map<string, string>,
): void {
  const csvContent = buildCsvContent(trades, settings, accountNameById);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const dateStamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `trade-journal-${dateStamp}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
