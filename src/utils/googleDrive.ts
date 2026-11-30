import type { Trade } from '../types/trade';
import { sanitizeImportedTrades } from './jsonBackup';

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const BACKUP_FILE_NAME = 'edge-journal-backup.json';
const GOOGLE_AUTH_STORAGE_KEY = 'trade_journal_google_auth_v1';
const GOOGLE_LINKED_STORAGE_KEY = 'trade_journal_google_linked_v1';

export interface GoogleAuthSession {
  accessToken: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => TokenClient;
  revoke?: (token: string, done: () => void) => void;
}

interface GoogleGlobal {
  accounts?: {
    oauth2?: GoogleAccountsOAuth2;
  };
}

declare global {
  interface Window {
    google?: GoogleGlobal;
  }
}

let gisLoadPromise: Promise<void> | null = null;

export function loadSavedGoogleAuth(): GoogleAuthSession | null {
  try {
    const raw = localStorage.getItem(GOOGLE_AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleAuthSession>;
    if (
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken.trim() &&
      typeof parsed.expiresAt === 'number' &&
      Number.isFinite(parsed.expiresAt) &&
      parsed.expiresAt > Date.now()
    ) {
      return {
        accessToken: parsed.accessToken,
        expiresAt: parsed.expiresAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveGoogleAuth(session: GoogleAuthSession): void {
  localStorage.setItem(GOOGLE_AUTH_STORAGE_KEY, JSON.stringify(session));
  localStorage.setItem(GOOGLE_LINKED_STORAGE_KEY, '1');
}

export function isGoogleDriveLinkedPreference(): boolean {
  try {
    return localStorage.getItem(GOOGLE_LINKED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearGoogleAuth(accessToken?: string): void {
  localStorage.removeItem(GOOGLE_AUTH_STORAGE_KEY);
  localStorage.removeItem(GOOGLE_LINKED_STORAGE_KEY);
  if (accessToken) {
    window.google?.accounts?.oauth2?.revoke?.(accessToken, () => {});
  }
}

function loadGoogleGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () =>
        reject(new Error('Failed to load Google Identity Services.')),
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function requestGoogleAccessToken(
  clientId: string,
  options?: { silent?: boolean },
): Promise<GoogleAuthSession> {
  const trimmedId = clientId.trim();
  if (!trimmedId) {
    throw new Error('Please enter your Google OAuth Client ID first.');
  }

  await loadGoogleGisScript();

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services failed to initialize.');
  }

  const silent = options?.silent === true;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId: number | undefined;

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      reject(err);
    };

    if (silent) {
      timeoutId = window.setTimeout(() => {
        finishReject(new Error('Silent Google token refresh timed out.'));
      }, 12000);
    }

    const tokenClient = oauth2.initTokenClient({
      client_id: trimmedId,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (settled) return;
        if (response.error || !response.access_token) {
          finishReject(
            new Error(
              response.error_description ||
                response.error ||
                'Google sign-in was cancelled or failed.',
            ),
          );
          return;
        }
        settled = true;
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        const expiresInSec =
          typeof response.expires_in === 'number' && response.expires_in > 0
            ? response.expires_in
            : 3600;
        const session: GoogleAuthSession = {
          accessToken: response.access_token,
          expiresAt: Date.now() + (expiresInSec - 60) * 1000,
        };
        saveGoogleAuth(session);
        resolve(session);
      },
      error_callback: (err) => {
        finishReject(
          new Error(
            err.message || err.type || 'Google sign-in popup was closed or blocked.',
          ),
        );
      },
    });

    tokenClient.requestAccessToken({
      prompt: silent
        ? ''
        : isGoogleDriveLinkedPreference()
          ? ''
          : 'consent',
    });
  });
}

async function findBackupFileId(accessToken: string): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${BACKUP_FILE_NAME}' and trashed=false`,
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&spaces=drive`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!res.ok) {
    throw new Error(`Google Drive search failed (${res.status}).`);
  }

  const data = (await res.json()) as { files?: Array<{ id?: string }> };
  return data.files?.[0]?.id ?? null;
}

export async function backupTradesToGoogleDrive(
  accessToken: string,
  trades: Trade[],
): Promise<{ fileId: string; updatedAt: string }> {
  const jsonPayload = JSON.stringify(trades, null, 2);
  const existingId = await findBackupFileId(accessToken);

  if (existingId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: jsonPayload,
      },
    );

    if (!res.ok) {
      throw new Error(`Google Drive update failed (${res.status}).`);
    }

    return {
      fileId: existingId,
      updatedAt: new Date().toISOString(),
    };
  }

  const boundary = 'edge_journal_drive_boundary';
  const metadata = JSON.stringify({
    name: BACKUP_FILE_NAME,
    mimeType: 'application/json',
  });

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${jsonPayload}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
  );

  if (!res.ok) {
    throw new Error(`Google Drive upload failed (${res.status}).`);
  }

  const created = (await res.json()) as { id?: string };
  return {
    fileId: created.id ?? '',
    updatedAt: new Date().toISOString(),
  };
}

export async function restoreTradesFromGoogleDrive(
  accessToken: string,
): Promise<Trade[]> {
  const fileId = await findBackupFileId(accessToken);
  if (!fileId) {
    throw new Error(`No "${BACKUP_FILE_NAME}" backup found in Google Drive.`);
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!res.ok) {
    throw new Error(`Google Drive download failed (${res.status}).`);
  }

  const rawJson: unknown = await res.json();
  return sanitizeImportedTrades(rawJson);
}
