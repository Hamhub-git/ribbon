/** Zero-dependency bridge for Telegram Mini App (WebApp) & Rust/Tauri 2 native shell. */
import type { ThemeMode } from '../theme';

interface TgWebApp {
  ready(): void;
  expand(): void;
  colorScheme?: 'light' | 'dark';
  initDataUnsafe?: { start_param?: string; user?: { first_name?: string; username?: string } };
  HapticFeedback?: { impactOccurred(style: 'light' | 'medium' | 'heavy'): void };
  openTelegramLink?(url: string): void;
  setHeaderColor?(color: string): void;
}

interface TauriGlobal {
  core?: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> };
}

function getTg(): TgWebApp | undefined {
  return (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
}

function getTauri(): TauriGlobal | undefined {
  return (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
}

export function runtimeLabel(): string {
  if (getTauri()?.core) return 'Rust + Tauri 2 桌面端 (零 Electron)';
  if (getTg()) return 'Telegram Mini App (TMA)';
  if (window.matchMedia('(display-mode: standalone)').matches) return 'PWA 独立应用';
  return 'Web 极速端 (Wasm + Canvas 2D)';
}

export function isTauri(): boolean {
  return Boolean(getTauri()?.core);
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const core = getTauri()?.core;
  if (!core) return null;
  return await core.invoke<T>(cmd, args);
}

export function initTelegramMiniApp(): {
  startParam?: string;
  theme?: ThemeMode;
  tgUser?: { name?: string; username?: string };
} {
  const tg = getTg();
  if (!tg) return {};
  try {
    tg.ready();
    tg.expand();
  } catch {
    // ignore outside Telegram
  }
  const u = tg.initDataUnsafe?.user;
  return {
    startParam: tg.initDataUnsafe?.start_param,
    theme: tg.colorScheme === 'dark' ? 'dark' : tg.colorScheme === 'light' ? 'light' : undefined,
    tgUser: u ? { name: u.first_name, username: u.username } : undefined,
  };
}

export function haptic(style: 'light' | 'medium' = 'light'): void {
  try {
    getTg()?.HapticFeedback?.impactOccurred(style);
  } catch {
    // ignore
  }
}

export function syncTgHeader(mode: ThemeMode): void {
  try {
    getTg()?.setHeaderColor?.(mode === 'dark' ? '#17141f' : '#ffffff');
  } catch {
    // ignore
  }
}

/** Toggles OS-level window capture blocking (WDA_EXCLUDEFROMCAPTURE / NSWindowSharingNone) in Tauri 2. */
export async function setNativeContentProtected(protectedFlag: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    await invokeTauri<void>('set_content_protected', { protected: protectedFlag });
    return true;
  } catch {
    return false;
  }
}
