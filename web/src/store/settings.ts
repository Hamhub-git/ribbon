/** Local-only chat UI & screenshot protection settings (zero network upload). */

export const SETTINGS_KEY = 'rb_settings_v1';

export type ChatFontSize = 13 | 14.5 | 16;
export type BubbleRadius = 12 | 18 | 22;

export interface AppSettings {
  fontSize: ChatFontSize;
  bubbleRadius: BubbleRadius;
  animatedWallpaper: boolean;
  enterToSend: boolean;
  doubleTapReact: boolean;
  compactSpacing: boolean;
  allowScreenshots: boolean; // Privacy-first default: false (protected)
  blurOnUnfocus: boolean;
  showWatermark: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  fontSize: 14.5,
  bubbleRadius: 18,
  animatedWallpaper: true,
  enterToSend: true,
  doubleTapReact: true,
  compactSpacing: false,
  allowScreenshots: false,
  blurOnUnfocus: false,
  showWatermark: true,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const p = JSON.parse(raw) as Partial<AppSettings>;
    const fontSize: ChatFontSize = p.fontSize === 13 || p.fontSize === 16 ? p.fontSize : 14.5;
    const bubbleRadius: BubbleRadius = p.bubbleRadius === 12 || p.bubbleRadius === 22 ? p.bubbleRadius : 18;
    return {
      fontSize,
      bubbleRadius,
      animatedWallpaper: typeof p.animatedWallpaper === 'boolean' ? p.animatedWallpaper : DEFAULT_SETTINGS.animatedWallpaper,
      enterToSend: typeof p.enterToSend === 'boolean' ? p.enterToSend : DEFAULT_SETTINGS.enterToSend,
      doubleTapReact: typeof p.doubleTapReact === 'boolean' ? p.doubleTapReact : DEFAULT_SETTINGS.doubleTapReact,
      compactSpacing: typeof p.compactSpacing === 'boolean' ? p.compactSpacing : DEFAULT_SETTINGS.compactSpacing,
      allowScreenshots: typeof p.allowScreenshots === 'boolean' ? p.allowScreenshots : DEFAULT_SETTINGS.allowScreenshots,
      blurOnUnfocus: typeof p.blurOnUnfocus === 'boolean' ? p.blurOnUnfocus : DEFAULT_SETTINGS.blurOnUnfocus,
      showWatermark: typeof p.showWatermark === 'boolean' ? p.showWatermark : DEFAULT_SETTINGS.showWatermark,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}
