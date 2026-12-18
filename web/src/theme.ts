export type ThemeMode = 'light' | 'dark';

export interface Palette {
  mode: ThemeMode;
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  text2: string;
  text3: string;
  line: string;
  accent: string;
  accent2: string;
  e2ee: string;
  bubbleIn: string;
  bubbleOutA: string;
  bubbleOutB: string;
  bubbleOutE2eeA: string;
  bubbleOutE2eeB: string;
  bubbleInText: string;
  bubbleOutText: string;
  bubbleMetaIn: string;
  bubbleMetaOut: string;
  pillBg: string;
  pillText: string;
  patternStroke: string;
  wallpaper: [
    number, number, number,
    number, number, number,
    number, number, number,
    number, number, number
  ];
  wallpaperE2ee: [
    number, number, number,
    number, number, number,
    number, number, number,
    number, number, number
  ];
  particles: [string, string, string, string];
}

export const LIGHT: Palette = {
  mode: 'light',
  bg: '#fdfbfc',
  surface: '#ffffff',
  surface2: '#f7f2f5',
  text: '#1c1620',
  text2: '#625668',
  text3: '#8f8196',
  line: 'rgba(110, 74, 98, 0.14)',
  accent: '#e84c88',
  accent2: '#9333ea',
  e2ee: '#15803d',
  bubbleIn: 'rgba(255, 255, 255, 0.96)',
  bubbleOutA: '#f25794',
  bubbleOutB: '#a845e8',
  bubbleOutE2eeA: '#10b981',
  bubbleOutE2eeB: '#0d9488',
  bubbleInText: '#1c1620',
  bubbleOutText: '#ffffff',
  bubbleMetaIn: 'rgba(98, 86, 104, 0.78)',
  bubbleMetaOut: 'rgba(255, 255, 255, 0.84)',
  pillBg: 'rgba(28, 22, 32, 0.34)',
  pillText: '#ffffff',
  patternStroke: 'rgba(168, 85, 138, 0.085)',
  wallpaper: [
    253, 232, 243,
    237, 228, 255,
    255, 222, 235,
    226, 239, 255,
  ],
  wallpaperE2ee: [
    224, 249, 238,
    232, 246, 255,
    214, 245, 232,
    240, 236, 255,
  ],
  particles: ['#f45b98', '#a855f7', '#fb7185', '#f59e0b'],
};

export const DARK: Palette = {
  mode: 'dark',
  bg: '#0f0d14',
  surface: '#17141f',
  surface2: '#201b2b',
  text: '#f5f2f8',
  text2: '#b5abc0',
  text3: '#867a94',
  line: 'rgba(220, 196, 232, 0.12)',
  accent: '#f45b98',
  accent2: '#a855f7',
  e2ee: '#34d399',
  bubbleIn: 'rgba(34, 28, 46, 0.96)',
  bubbleOutA: '#d9468f',
  bubbleOutB: '#7e3af2',
  bubbleOutE2eeA: '#059669',
  bubbleOutE2eeB: '#0f766e',
  bubbleInText: '#f5f2f8',
  bubbleOutText: '#ffffff',
  bubbleMetaIn: 'rgba(181, 171, 192, 0.72)',
  bubbleMetaOut: 'rgba(255, 255, 255, 0.80)',
  pillBg: 'rgba(10, 8, 15, 0.56)',
  pillText: '#f1eaf7',
  patternStroke: 'rgba(244, 168, 212, 0.065)',
  wallpaper: [
    36, 20, 48,
    21, 18, 38,
    52, 22, 46,
    18, 26, 44,
  ],
  wallpaperE2ee: [
    14, 40, 36,
    18, 28, 42,
    12, 34, 30,
    24, 24, 46,
  ],
  particles: ['#f472b6', '#c084fc', '#34d399', '#fbbf24'],
};

export function getPalette(mode: ThemeMode): Palette {
  return mode === 'dark' ? DARK : LIGHT;
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.dataset.theme = mode === 'dark' ? 'dark' : '';
  try {
    localStorage.setItem('rb_theme', mode);
  } catch {
    // ignore private browsing quota errors
  }
}

export function detectInitialTheme(): ThemeMode {
  if (document.documentElement.dataset.theme === 'dark') return 'dark';
  return 'light';
}

export const ART_PALETTES: Array<{
  name: string;
  bgA: string;
  bgB: string;
  accent: string;
  ink: string;
  swatches: [string, string, string];
  motif: 'bow' | 'pleat' | 'blush' | 'moon' | 'ribbon' | 'lace' | 'cat' | 'star';
}> = [
  { name: '樱奶甜粉', bgA: '#ffe4ef', bgB: '#f3d9fa', accent: '#e84c88', ink: '#4a1d34', swatches: ['#ff85b3', '#fff5f9', '#d8b4fe'], motif: 'bow' },
  { name: '丝绒地雷', bgA: '#241328', bgB: '#4a1638', accent: '#fb7185', ink: '#ffe4ee', swatches: ['#120a14', '#f43f5e', '#fbcfe8'], motif: 'lace' },
  { name: '薰衣草雾', bgA: '#ede9fe', bgB: '#dbeafe', accent: '#7c3aed', ink: '#2e1065', swatches: ['#c4b5fd', '#eff6ff', '#f472b6'], motif: 'pleat' },
  { name: '白桃腮红', bgA: '#ffedd5', bgB: '#fce7f3', accent: '#f43f5e', ink: '#5c1d2e', swatches: ['#fda4af', '#fff7ed', '#f9a8d4'], motif: 'blush' },
  { name: '星夜月光', bgA: '#131836', bgB: '#311b58', accent: '#c084fc', ink: '#ede9fe', swatches: ['#1e1b4b', '#a855f7', '#f9a8d4'], motif: 'moon' },
  { name: '薄荷苏打', bgA: '#d1fae5', bgB: '#e0f2fe', accent: '#0d9488', ink: '#115e59', swatches: ['#6ee7b7', '#ffffff', '#7dd3fc'], motif: 'cat' },
  { name: '草莓奶油', bgA: '#ffe4e6', bgB: '#fef3c7', accent: '#e11d48', ink: '#6b1229', swatches: ['#fb7185', '#fef9c3', '#fff1f2'], motif: 'ribbon' },
  { name: '流光紫罗兰', bgA: '#fae8ff', bgB: '#e0e7ff', accent: '#a21caf', ink: '#4a044e', swatches: ['#f0abfc', '#c7d2fe', '#f472b6'], motif: 'star' },
];
