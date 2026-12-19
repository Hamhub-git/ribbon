/**
 * Telegram-grade consent & data minimization configuration.
 *
 * - `document.cookie` is strictly unused (0 bytes, 0 tracking cookies).
 * - Only coarse YYYY-MM-DD date is stored for consent records (no exact ms fingerprint).
 * - Optional local performance observer (INP/paint timings) is strictly opt-in and RAM-only.
 */

export const CONSENT_KEY = 'rb_consent_v1';
export const PRIVACY_KEY = 'rb_privacy_v1';
export const POLICY_VERSION = '1.1';
export const POLICY_DATE = '2026-12-19';

export interface ConsentState {
  v: 1;
  necessary: true;
  /** Strictly local, in-memory INP & Canvas frame timing diagnostics. Never uploaded. */
  localPerf: boolean;
  /** Coarse date only (`YYYY-MM-DD`) to avoid timestamp fingerprinting; null until user chooses. */
  updatedAt: string | null;
}

export type SecretTtlOption = 0 | 10 | 30 | 300 | 3600;
export type RetentionDays = 0 | 7 | 30 | 90;

export interface PrivacySettings {
  /** Automatically applied when a 1v1 E2EE Secret Chat finishes DH handshake. */
  defaultSecretTtl: SecretTtlOption;
  /** Auto-purge locally saved messages older than N days on startup (0 = keep until cleared). */
  retentionDays: RetentionDays;
  /** RAM-only session: new messages & posts are never persisted to IndexedDB. */
  ephemeralMode: boolean;
  /** Mask 1v1 E2EE last-message previews inside the dialog list. */
  hidePreviewInList: boolean;
  /** Clear locally stored 1v1 E2EE messages on `pagehide` / tab close. */
  autoPurgeOnClose: boolean;
  /** Re-encode uploaded images through Canvas to strip EXIF/GPS/camera metadata (enforced true). */
  stripImageExif: true;
}

export function defaultConsent(): ConsentState {
  return { v: 1, necessary: true, localPerf: false, updatedAt: null };
}

export function defaultPrivacySettings(): PrivacySettings {
  return {
    defaultSecretTtl: 0,
    retentionDays: 30,
    ephemeralMode: false,
    hidePreviewInList: false,
    autoPurgeOnClose: false,
    stripImageExif: true,
  };
}

export function coarseToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadConsent(): ConsentState {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return defaultConsent();
    const parsed = JSON.parse(raw) as Partial<ConsentState>;
    if (parsed.v !== 1) return defaultConsent();
    return {
      v: 1,
      necessary: true,
      localPerf: Boolean(parsed.localPerf),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt.slice(0, 10) : null,
    };
  } catch {
    return defaultConsent();
  }
}

export function saveConsent(next: ConsentState): void {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPrivacySettings(): PrivacySettings {
  try {
    const raw = localStorage.getItem(PRIVACY_KEY);
    if (!raw) return defaultPrivacySettings();
    const p = JSON.parse(raw) as Partial<PrivacySettings>;
    const ttl: SecretTtlOption =
      p.defaultSecretTtl === 10 || p.defaultSecretTtl === 30 || p.defaultSecretTtl === 300 || p.defaultSecretTtl === 3600
        ? p.defaultSecretTtl
        : 0;
    const ret: RetentionDays =
      p.retentionDays === 0 || p.retentionDays === 7 || p.retentionDays === 30 || p.retentionDays === 90
        ? p.retentionDays
        : 30;
    return {
      defaultSecretTtl: ttl,
      retentionDays: ret,
      ephemeralMode: Boolean(p.ephemeralMode),
      hidePreviewInList: Boolean(p.hidePreviewInList),
      autoPurgeOnClose: Boolean(p.autoPurgeOnClose),
      stripImageExif: true,
    };
  } catch {
    return defaultPrivacySettings();
  }
}

export function savePrivacySettings(next: PrivacySettings): void {
  try {
    localStorage.setItem(PRIVACY_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function countBrowserCookies(): number {
  const raw = document.cookie.trim();
  if (!raw) return 0;
  return raw.split(';').filter((s) => s.trim().length > 0).length;
}
