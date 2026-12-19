/** Lightweight session pointer persistence (only opaque accountId, never the recovery key). */

export const SESSION_KEY = 'rb_session_v1';

export interface AnonAccount {
  accountId: string;
  recoveryKey: string;
  createdDate: string; // YYYY-MM-DD (data minimization: day precision only)
  displayName: string;
  handle: string;
  bio: string;
  avatarColor: string;
  avatarDataUrl?: string;
  inviteCode: string;
}

export function loadSessionAccountId(): { accountId: string | null; sessionOnly: boolean } {
  try {
    const ss = sessionStorage.getItem(SESSION_KEY);
    if (ss && /^anon_[0-9a-f]{16}$/.test(ss)) return { accountId: ss, sessionOnly: true };
  } catch {
    // ignore
  }
  try {
    const ls = localStorage.getItem(SESSION_KEY);
    if (ls && /^anon_[0-9a-f]{16}$/.test(ls)) return { accountId: ls, sessionOnly: false };
  } catch {
    // ignore
  }
  return { accountId: null, sessionOnly: false };
}

export function saveSessionAccountId(accountId: string, sessionOnly: boolean): void {
  try {
    if (sessionOnly) {
      sessionStorage.setItem(SESSION_KEY, accountId);
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, accountId);
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function clearSessionAccountId(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}
