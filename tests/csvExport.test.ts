import { describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../src/utils/settings';
import { buildCsvContent, escapeCsvCell } from '../src/utils/csvExport';
import type { Trade } from '../src/types/trade';

describe('csvExport security & completeness', () => {
  test('escapeCsvCell neutralizes spreadsheet formula injection in text fields only', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell('-100')).toBe("'-100");
    expect(escapeCsvCell('@IMPORTXML')).toBe("'@IMPORTXML");
    expect(escapeCsvCell('  =1+1')).toBe("'  =1+1");
    expect(escapeCsvCell("\tcmd|' /C calc'!A0")).toBe("'\tcmd|' /C calc'!A0");
    expect(escapeCsvCell('line1\rline2\r\nline3')).toBe('line1 line2 line3');
    expect(escapeCsvCell('-1.5', { numeric: true })).toBe('-1.5');
    expect(escapeCsvCell('+2.5', { numeric: true })).toBe('+2.5');
  });

  test('buildCsvContent exports dynamic partial labels, mode, account, MAE/MFE, and neutralized notes', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      partialTriggerR: 2,
      riskPercentPerTrade: 1,
    };
    const trades: Trade[] = [
      {
        id: 1,
        uuid: 't-1',
        mode: 'live_account',
        accountId: 'acc-1',
        dateTime: '2026-12-05T10:00',
        pair: 'XAUUSD',
        direction: 'Long',
        session: 'London',
        setup: 'Setup 1',
        grade: 'A+',
        followedRules: true,
        aimedRR: 4,
        closedRR: 3,
        reached3R: true,
        status: 'Trailing SL',
        actualGrowthR: 2.5,
        maeR: -0.4,
        mfeR: 4.2,
        m15Chart: 'https://www.tradingview.com/x/abcd1234/',
        m1Charts: ['data:image/jpeg;base64,abc', '', '', '', ''],
        marketCondition: 'Trending',
        htfBias: 'Bullish',
        checklist: { 'WAIT FOR HTF': true },
        tags: ['Sweep'],
        notes: '=HYPERLINK("https://evil.example","click")',
      },
    ];
    const accountsMap = new Map([['acc-1', 'FTMO Challenge']]);
    const csv = buildCsvContent(trades, settings, accountsMap);
    const [headerLine, rowLine] = csv.split('\r\n');

    expect(headerLine).toContain('Mode,Account');
    expect(headerLine).toContain('2R Partial');
    expect(headerLine).toContain('MAE (R),MFE (R)');
    expect(headerLine).toContain('Market Condition,HTF Bias');
    expect(headerLine).toContain('Checklist,Chart Links');
    expect(rowLine).toContain('Live Account,FTMO Challenge');
    expect(rowLine).toContain('2R + Trailing SL');
    expect(rowLine).toContain('-0.4,4.2');
    expect(rowLine).toContain('Trending,Bullish');
    expect(rowLine).toContain('WAIT FOR HTF: Yes');
    expect(rowLine).toContain('https://www.tradingview.com/x/abcd1234/');
    expect(rowLine).not.toContain('data:image/jpeg');
    expect(rowLine).toContain("'=HYPERLINK");
  });

  test('escapeCsvCell strips C0 control-char formula prefixes and rejects non-numeric opts.numeric bypass', () => {
    expect(escapeCsvCell('\x00=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeCsvCell('\x07+1+1', { numeric: true })).toBe("'+1+1");
    expect(escapeCsvCell('-2.5', { numeric: true })).toBe('-2.5');
    expect(escapeCsvCell(undefined as unknown as string)).toBe('');
  });
});
