import { describe, expect, test } from 'bun:test';
import {
  detectSessionFromLocalDateTime,
  formatDurationMinutes,
  getMarketSessionSnapshot,
} from '../src/utils/marketSessions';

describe('marketSessions (NYC-anchored)', () => {
  test('formats durations cleanly across minutes and hours', () => {
    expect(formatDurationMinutes(0)).toBe('1m');
    expect(formatDurationMinutes(45)).toBe('45m');
    expect(formatDurationMinutes(60)).toBe('1h');
    expect(formatDurationMinutes(125)).toBe('2h 5m');
  });

  test('detects London session (02:00-08:00 NYC) in winter EST and converts to local time', () => {
    // 2026-01-15T09:00:00Z = 04:00 NYC (EST, UTC-5) = 13:00 Asia/Dubai (UTC+4)
    const snap = getMarketSessionSnapshot(
      new Date('2026-01-15T09:00:00Z'),
      'Asia/Dubai',
    );
    expect(snap.isWeekend).toBe(false);
    expect(snap.londonOpen).toBe(true);
    expect(snap.nyOpen).toBe(false);
    expect(snap.statusLabel).toBe('London');
    expect(snap.nycTime).toBe('04:00');
    expect(snap.localTime).toBe('13:00');
    expect(snap.londonLocalWindow).toBe('11:00 – 17:00');
    expect(snap.nyLocalWindow).toBe('17:00 – 02:00');
    expect(snap.nextEventLabel).toBe('NY opens in 4h');
  });

  test('detects NY session (08:00-17:00 NYC) in summer EDT and converts to local time', () => {
    // 2026-07-15T12:30:00Z = 08:30 NYC (EDT, UTC-4) = 16:30 Asia/Dubai (UTC+4)
    const snap = getMarketSessionSnapshot(
      new Date('2026-07-15T12:30:00Z'),
      'Asia/Dubai',
    );
    expect(snap.isWeekend).toBe(false);
    expect(snap.londonOpen).toBe(false);
    expect(snap.nyOpen).toBe(true);
    expect(snap.statusLabel).toBe('NY');
    expect(snap.nycTime).toBe('08:30');
    expect(snap.localTime).toBe('16:30');
    expect(snap.londonLocalWindow).toBe('10:00 – 16:00');
    expect(snap.nyLocalWindow).toBe('16:00 – 01:00');
    expect(snap.nextEventLabel).toBe('NY closes in 8h 30m');
  });

  test('detects Off-Hours before 02:00 NYC and after 17:00 NYC', () => {
    // 2026-01-15T06:00:00Z = 01:00 NYC -> London opens in 1h
    const snap = getMarketSessionSnapshot(
      new Date('2026-01-15T06:00:00Z'),
      'Asia/Dubai',
    );
    expect(snap.isWeekend).toBe(false);
    expect(snap.londonOpen).toBe(false);
    expect(snap.nyOpen).toBe(false);
    expect(snap.statusLabel).toBe('Off-Hours');
    expect(snap.nextEventLabel).toBe('London opens in 1h');
  });

  test('detects weekend on Saturday and Sunday before 17:00 NYC', () => {
    const sat = getMarketSessionSnapshot(new Date('2026-01-17T12:00:00Z'));
    expect(sat.isWeekend).toBe(true);
    expect(sat.statusLabel).toBe('Weekend');
    expect(sat.nextEventLabel).toBe('Market closed · Weekend');

    const sunEarly = getMarketSessionSnapshot(new Date('2026-01-18T16:00:00Z'));
    expect(sunEarly.isWeekend).toBe(true);
    expect(sunEarly.statusLabel).toBe('Weekend');
  });

  test('treats Sunday post-17:00 NYC as Off-Hours', () => {
    const sunOpen = getMarketSessionSnapshot(new Date('2026-01-18T22:30:00Z'));
    expect(sunOpen.isWeekend).toBe(false);
    expect(sunOpen.statusLabel).toBe('Off-Hours');
    expect(sunOpen.nextEventLabel).toContain('London opens in');
  });

  test('detectSessionFromLocalDateTime maps <08:00 NYC to London and >=08:00 NYC to NY', () => {
    // 04:00 NYC -> London
    const ldn = detectSessionFromLocalDateTime('2026-01-15T09:00:00Z');
    expect(ldn.session).toBe('London');
    expect(ldn.nycTime).toBe('04:00');

    // 08:30 NYC -> NY (both Z and explicit +04:00 offset)
    const ny = detectSessionFromLocalDateTime('2026-07-15T12:30:00Z');
    expect(ny.session).toBe('NY');
    expect(ny.nycTime).toBe('08:30');

    const nyOffset = detectSessionFromLocalDateTime('2026-07-15T16:30:00+04:00');
    expect(nyOffset.session).toBe('NY');
    expect(nyOffset.nycTime).toBe('08:30');

    // Bare local YYYY-MM-DDTHH:MM matches new Date(2026, 0, 15, 13, 0)
    const bareLocal = detectSessionFromLocalDateTime('2026-01-15T13:00');
    const expectedFromLocal = detectSessionFromLocalDateTime(
      new Date(2026, 0, 15, 13, 0).toISOString(),
    );
    expect(bareLocal).toEqual(expectedFromLocal);
  });
});
