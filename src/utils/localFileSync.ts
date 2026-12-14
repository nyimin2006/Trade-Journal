import { db } from '../db/database';
import type { DailyNote, Trade, TradingAccount, UserSettings } from '../types/trade';

const LAST_BACKUP_KEY = 'trade_journal_last_backup_at';
const LAST_MODIFIED_KEY = 'trade_journal_last_modified_at';
export const AUTO_BACKUP_HANDLE_META_KEY = 'autoBackupFileHandle';

export interface WritableFileHandleLike {
  name: string;
  queryPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (descriptor?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<'granted' | 'denied' | 'prompt'>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
    abort?: () => Promise<void>;
  }>;
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<WritableFileHandleLike>;
}

export function isFileSystemSyncSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as SavePickerWindow).showSaveFilePicker === 'function'
  );
}

export async function savePersistedBackupFileHandle(
  handle: WritableFileHandleLike | null,
): Promise<void> {
  try {
    if (!handle) {
      await db.appMeta.delete(AUTO_BACKUP_HANDLE_META_KEY);
      return;
    }
    await db.appMeta.put({ key: AUTO_BACKUP_HANDLE_META_KEY, value: handle });
  } catch {
    // Ignore IDB structured-clone failure on unsupported browsers
  }
}

export async function loadPersistedBackupFileHandle(): Promise<WritableFileHandleLike | null> {
  try {
    const entry = await db.appMeta.get(AUTO_BACKUP_HANDLE_META_KEY);
    if (!entry || !entry.value || typeof entry.value !== 'object') return null;
    const handle = entry.value as WritableFileHandleLike;
    if (typeof handle.createWritable !== 'function') return null;
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      if (state === 'denied') return null;
    }
    return handle;
  } catch {
    return null;
  }
}

export async function pickAutoBackupFile(): Promise<WritableFileHandleLike | null> {
  const win = window as SavePickerWindow;
  if (typeof win.showSaveFilePicker !== 'function') return null;
  try {
    const handle = await win.showSaveFilePicker({
      suggestedName: 'trade-journal-backup.json',
      types: [
        {
          description: 'EdgeJournal JSON Backup',
          accept: { 'application/json': ['.json'] },
        },
      ],
    });
    return handle;
  } catch {
    return null;
  }
}

export interface WriteBackupHandleResult {
  ok: boolean;
  permissionNeeded?: boolean;
}

export async function writeBackupToHandle(
  handle: WritableFileHandleLike,
  trades: Trade[],
  dailyNotes: DailyNote[],
  accounts: TradingAccount[] = [],
  settings?: UserSettings,
): Promise<WriteBackupHandleResult> {
  try {
    if (typeof handle.queryPermission === 'function') {
      let state = await handle.queryPermission({ mode: 'readwrite' });
      if (state === 'prompt' && typeof handle.requestPermission === 'function') {
        try {
          state = await handle.requestPermission({ mode: 'readwrite' });
        } catch {
          return { ok: false, permissionNeeded: true };
        }
      }
      if (state !== 'granted') {
        return { ok: false, permissionNeeded: true };
      }
    }

    const payload = {
      version: 3,
      exportedAt: new Date().toISOString(),
      activeMode: settings?.activeMode ?? 'rr',
      accounts,
      trades,
      dailyNotes,
      settings,
    };
    let writable: Awaited<ReturnType<WritableFileHandleLike['createWritable']>> | null =
      null;
    try {
      writable = await handle.createWritable();
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
      return { ok: true };
    } catch {
      await writable?.abort?.().catch(() => {});
      return { ok: false };
    }
  } catch {
    return { ok: false };
  }
}

function readTimestamp(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function getBackupTimestamps(): {
  lastBackupAt: number;
  lastModifiedAt: number;
} {
  return {
    lastBackupAt: readTimestamp(LAST_BACKUP_KEY),
    lastModifiedAt: readTimestamp(LAST_MODIFIED_KEY),
  };
}

export function markJournalModified(): number {
  const now = Date.now();
  try {
    localStorage.setItem(LAST_MODIFIED_KEY, String(now));
  } catch {
    // Ignore storage quota errors
  }
  return now;
}

export function markBackupSaved(ts?: number): number {
  const stamp =
    typeof ts === 'number' && Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  const prev = readTimestamp(LAST_BACKUP_KEY);
  const next = Math.max(prev, stamp);
  try {
    if (next > prev) {
      localStorage.setItem(LAST_BACKUP_KEY, String(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearBackupTimestamps(): void {
  try {
    localStorage.removeItem(LAST_BACKUP_KEY);
    localStorage.removeItem(LAST_MODIFIED_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function formatRelativeTime(ts: number): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}
