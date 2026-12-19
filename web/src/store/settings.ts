/** Local-only chat UI, customizable background ambiance, & screenshot protection settings. */
import { detectInitialPreset, isThemePresetId, type ThemePresetId } from '../theme';

export const SETTINGS_KEY = 'rb_settings_v1';

export type ChatFontSize = 13 | 14.5 | 16;
export type BubbleRadius = 12 | 18 | 22;
export type BackgroundStyle = 'mesh' | 'aurora' | 'grid' | 'stardust' | 'lace' | 'minimal';

export const BACKGROUND_STYLES: ReadonlyArray<{
  id: BackgroundStyle;
  name: string;
  desc: string;
}> = [
  { id: 'aurora', name: '微光极光', desc: '柔和流光幕布' },
  { id: 'mesh', name: '流光渐变', desc: '4 色丝绸渐变' },
  { id: 'grid', name: '丝绸格纹', desc: '编辑风建筑细格' },
  { id: 'stardust', name: '星屑微尘', desc: '静谧星点光斑' },
  { id: 'lace', name: '蕾丝暗纹', desc: '专属丝带细纹' },
  { id: 'minimal', name: '纯色留白', desc: '极致专注纯净' },
];

export interface AppSettings {
  themePreset: ThemePresetId;
  bgStyle: BackgroundStyle;
  bgIntensity: number; // 0 - 100
  bgDimmer: number; // 0 - 80
  bgApplyGlobal: boolean;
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
  themePreset: 'velvet',
  bgStyle: 'aurora',
  bgIntensity: 55,
  bgDimmer: 14,
  bgApplyGlobal: true,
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

function isBgStyle(v: unknown): v is BackgroundStyle {
  return v === 'mesh' || v === 'aurora' || v === 'grid' || v === 'stardust' || v === 'lace' || v === 'minimal';
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}

export function loadSettings(): AppSettings {
  const initialPreset = detectInitialPreset();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, themePreset: initialPreset };
    const p = JSON.parse(raw) as Partial<AppSettings>;
    const fontSize: ChatFontSize = p.fontSize === 13 || p.fontSize === 16 ? p.fontSize : 14.5;
    const bubbleRadius: BubbleRadius = p.bubbleRadius === 12 || p.bubbleRadius === 22 ? p.bubbleRadius : 18;
    return {
      themePreset: isThemePresetId(p.themePreset) ? p.themePreset : initialPreset,
      bgStyle: isBgStyle(p.bgStyle) ? p.bgStyle : DEFAULT_SETTINGS.bgStyle,
      bgIntensity: clampNum(p.bgIntensity, 0, 100, DEFAULT_SETTINGS.bgIntensity),
      bgDimmer: clampNum(p.bgDimmer, 0, 80, DEFAULT_SETTINGS.bgDimmer),
      bgApplyGlobal: typeof p.bgApplyGlobal === 'boolean' ? p.bgApplyGlobal : DEFAULT_SETTINGS.bgApplyGlobal,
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
    return { ...DEFAULT_SETTINGS, themePreset: initialPreset };
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}
