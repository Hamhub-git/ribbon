export type ThemeMode = 'light' | 'dark';
export type ThemePresetId = 'velvet' | 'ivory' | 'sakura' | 'nocturne' | 'celadon' | 'champagne';

export interface Palette {
  preset: ThemePresetId;
  mode: ThemeMode;
  bg: string;
  surface: string;
  surface2: string;
  surface3: string;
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
    number, number, number,
  ];
  wallpaperE2ee: [
    number, number, number,
    number, number, number,
    number, number, number,
    number, number, number,
  ];
  particles: [string, string, string, string];
}

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  en: string;
  mode: ThemeMode;
  swatches: [string, string, string];
  palette: Palette;
}

export const THEME_PRESETS: Record<ThemePresetId, ThemePreset> = {
  velvet: {
    id: 'velvet',
    name: '丝绒暗夜',
    en: 'Velvet Dusk',
    mode: 'dark',
    swatches: ['#100d13', '#231b2b', '#d97c9d'],
    palette: {
      preset: 'velvet',
      mode: 'dark',
      bg: '#100d13',
      surface: '#18131d',
      surface2: '#221c2a',
      surface3: '#2e2638',
      text: '#f5eff4',
      text2: '#b7aab9',
      text3: '#817487',
      line: 'rgba(236, 212, 228, 0.11)',
      accent: '#df7b9f',
      accent2: '#c9a185',
      e2ee: '#4cc99a',
      bubbleIn: 'rgba(29, 23, 36, 0.94)',
      bubbleOutA: '#b84b76',
      bubbleOutB: '#893a67',
      bubbleOutE2eeA: '#1d7d63',
      bubbleOutE2eeB: '#155e57',
      bubbleInText: '#f5eff4',
      bubbleOutText: '#fffafd',
      bubbleMetaIn: 'rgba(183, 170, 185, 0.72)',
      bubbleMetaOut: 'rgba(255, 244, 249, 0.80)',
      pillBg: 'rgba(14, 10, 18, 0.62)',
      pillText: '#efe5ee',
      patternStroke: 'rgba(232, 188, 208, 0.075)',
      wallpaper: [
        34, 21, 39,
        20, 16, 30,
        46, 24, 39,
        23, 21, 34,
      ],
      wallpaperE2ee: [
        15, 36, 34,
        17, 25, 36,
        13, 30, 29,
        22, 21, 38,
      ],
      particles: ['#df7b9f', '#c9a185', '#b594df', '#4cc99a'],
    },
  },
  ivory: {
    id: 'ivory',
    name: '奶油宣纸',
    en: 'Silk Ivory',
    mode: 'light',
    swatches: ['#f8f5f0', '#efe8df', '#b44972'],
    palette: {
      preset: 'ivory',
      mode: 'light',
      bg: '#f8f5f0',
      surface: '#ffffff',
      surface2: '#f2ece4',
      surface3: '#e7dfd4',
      text: '#1f1820',
      text2: '#635662',
      text3: '#958793',
      line: 'rgba(72, 52, 62, 0.12)',
      accent: '#b44972',
      accent2: '#a67b5b',
      e2ee: '#1f7a5c',
      bubbleIn: 'rgba(255, 255, 255, 0.96)',
      bubbleOutA: '#2d2232',
      bubbleOutB: '#4a2d44',
      bubbleOutE2eeA: '#1e7e62',
      bubbleOutE2eeB: '#166158',
      bubbleInText: '#1f1820',
      bubbleOutText: '#faf6f2',
      bubbleMetaIn: 'rgba(99, 86, 98, 0.76)',
      bubbleMetaOut: 'rgba(250, 246, 242, 0.80)',
      pillBg: 'rgba(34, 24, 34, 0.36)',
      pillText: '#ffffff',
      patternStroke: 'rgba(130, 82, 98, 0.085)',
      wallpaper: [
        249, 241, 236,
        242, 237, 245,
        251, 236, 233,
        239, 242, 244,
      ],
      wallpaperE2ee: [
        231, 245, 239,
        236, 244, 248,
        225, 241, 234,
        240, 239, 247,
      ],
      particles: ['#b44972', '#a67b5b', '#c97a9b', '#1f7a5c'],
    },
  },
  sakura: {
    id: 'sakura',
    name: '樱雾晨光',
    en: 'Sakura Mist',
    mode: 'light',
    swatches: ['#faf3f6', '#f2e4eb', '#c65482'],
    palette: {
      preset: 'sakura',
      mode: 'light',
      bg: '#faf3f6',
      surface: '#ffffff',
      surface2: '#f3e7ed',
      surface3: '#e9d8e1',
      text: '#241720',
      text2: '#6b5563',
      text3: '#9c8593',
      line: 'rgba(132, 74, 102, 0.13)',
      accent: '#c65482',
      accent2: '#8d68b0',
      e2ee: '#1f7d60',
      bubbleIn: 'rgba(255, 255, 255, 0.96)',
      bubbleOutA: '#c65482',
      bubbleOutB: '#9e4777',
      bubbleOutE2eeA: '#1e8064',
      bubbleOutE2eeB: '#16645a',
      bubbleInText: '#241720',
      bubbleOutText: '#ffffff',
      bubbleMetaIn: 'rgba(107, 85, 99, 0.76)',
      bubbleMetaOut: 'rgba(255, 248, 251, 0.84)',
      pillBg: 'rgba(54, 28, 44, 0.34)',
      pillText: '#ffffff',
      patternStroke: 'rgba(176, 86, 128, 0.085)',
      wallpaper: [
        252, 235, 243,
        242, 235, 252,
        253, 228, 238,
        237, 241, 252,
      ],
      wallpaperE2ee: [
        228, 246, 239,
        235, 244, 252,
        221, 242, 234,
        241, 237, 250,
      ],
      particles: ['#c65482', '#d98ab0', '#8d68b0', '#e5a49c'],
    },
  },
  nocturne: {
    id: 'nocturne',
    name: '月影鸢尾',
    en: 'Iris Nocturne',
    mode: 'dark',
    swatches: ['#0c101b', '#1b2238', '#a495ff'],
    palette: {
      preset: 'nocturne',
      mode: 'dark',
      bg: '#0c101b',
      surface: '#141929',
      surface2: '#1d243a',
      surface3: '#27304d',
      text: '#eef1fb',
      text2: '#a4aec9',
      text3: '#6f7b99',
      line: 'rgba(196, 210, 248, 0.12)',
      accent: '#a495ff',
      accent2: '#d989ba',
      e2ee: '#4ad1a5',
      bubbleIn: 'rgba(24, 30, 50, 0.95)',
      bubbleOutA: '#6c5fd0',
      bubbleOutB: '#4e44a8',
      bubbleOutE2eeA: '#1c7c66',
      bubbleOutE2eeB: '#165b5c',
      bubbleInText: '#eef1fb',
      bubbleOutText: '#ffffff',
      bubbleMetaIn: 'rgba(164, 174, 201, 0.72)',
      bubbleMetaOut: 'rgba(238, 241, 251, 0.80)',
      pillBg: 'rgba(9, 13, 24, 0.62)',
      pillText: '#e6ecfa',
      patternStroke: 'rgba(182, 194, 246, 0.075)',
      wallpaper: [
        19, 25, 49,
        15, 20, 38,
        34, 24, 54,
        14, 28, 46,
      ],
      wallpaperE2ee: [
        13, 35, 39,
        15, 25, 41,
        12, 31, 34,
        22, 23, 45,
      ],
      particles: ['#a495ff', '#d989ba', '#7dd3fc', '#4ad1a5'],
    },
  },
  celadon: {
    id: 'celadon',
    name: '青瓷薄荷',
    en: 'Celadon Silk',
    mode: 'light',
    swatches: ['#f2f6f5', '#e3eeec', '#277c6e'],
    palette: {
      preset: 'celadon',
      mode: 'light',
      bg: '#f2f6f5',
      surface: '#ffffff',
      surface2: '#e7efed',
      surface3: '#dae5e2',
      text: '#162120',
      text2: '#4f6461',
      text3: '#7e9491',
      line: 'rgba(38, 86, 78, 0.12)',
      accent: '#277c6e',
      accent2: '#5f76a8',
      e2ee: '#1f7a5c',
      bubbleIn: 'rgba(255, 255, 255, 0.96)',
      bubbleOutA: '#277c6e',
      bubbleOutB: '#1f6260',
      bubbleOutE2eeA: '#1e7e62',
      bubbleOutE2eeB: '#155c52',
      bubbleInText: '#162120',
      bubbleOutText: '#ffffff',
      bubbleMetaIn: 'rgba(79, 100, 97, 0.76)',
      bubbleMetaOut: 'rgba(244, 252, 250, 0.84)',
      pillBg: 'rgba(20, 42, 39, 0.36)',
      pillText: '#ffffff',
      patternStroke: 'rgba(42, 112, 100, 0.085)',
      wallpaper: [
        231, 245, 241,
        236, 243, 251,
        226, 241, 237,
        240, 242, 249,
      ],
      wallpaperE2ee: [
        224, 244, 238,
        232, 244, 249,
        218, 240, 233,
        236, 240, 248,
      ],
      particles: ['#277c6e', '#5f76a8', '#52b7a5', '#c88d9b'],
    },
  },
  champagne: {
    id: 'champagne',
    name: '玫瑰香槟',
    en: 'Rose Champagne',
    mode: 'dark',
    swatches: ['#151112', '#282022', '#d69c87'],
    palette: {
      preset: 'champagne',
      mode: 'dark',
      bg: '#151112',
      surface: '#1f191b',
      surface2: '#2a2224',
      surface3: '#362c2f',
      text: '#f6efe9',
      text2: '#bdaea8',
      text3: '#877872',
      line: 'rgba(238, 214, 198, 0.12)',
      accent: '#d69c87',
      accent2: '#d989a3',
      e2ee: '#58c9a0',
      bubbleIn: 'rgba(35, 28, 30, 0.95)',
      bubbleOutA: '#a66b59',
      bubbleOutB: '#854e49',
      bubbleOutE2eeA: '#227a63',
      bubbleOutE2eeB: '#185c52',
      bubbleInText: '#f6efe9',
      bubbleOutText: '#fffaf7',
      bubbleMetaIn: 'rgba(189, 174, 168, 0.72)',
      bubbleMetaOut: 'rgba(255, 248, 243, 0.80)',
      pillBg: 'rgba(16, 11, 12, 0.62)',
      pillText: '#f2e8e2',
      patternStroke: 'rgba(234, 198, 180, 0.075)',
      wallpaper: [
        42, 28, 28,
        26, 20, 22,
        48, 31, 34,
        30, 24, 24,
      ],
      wallpaperE2ee: [
        18, 36, 33,
        22, 26, 32,
        15, 31, 29,
        28, 24, 30,
      ],
      particles: ['#d69c87', '#d989a3', '#e5c1a8', '#58c9a0'],
    },
  },
};

export const THEME_PRESET_LIST: ThemePreset[] = [
  THEME_PRESETS.velvet,
  THEME_PRESETS.ivory,
  THEME_PRESETS.sakura,
  THEME_PRESETS.nocturne,
  THEME_PRESETS.celadon,
  THEME_PRESETS.champagne,
];

export function isThemePresetId(v: unknown): v is ThemePresetId {
  return typeof v === 'string' && v in THEME_PRESETS;
}

export function getPreset(id: ThemePresetId): ThemePreset {
  return THEME_PRESETS[id] ?? THEME_PRESETS.velvet;
}

export function getPalette(idOrMode: ThemePresetId | ThemeMode): Palette {
  if (idOrMode === 'dark') return THEME_PRESETS.velvet.palette;
  if (idOrMode === 'light') return THEME_PRESETS.ivory.palette;
  return (THEME_PRESETS[idOrMode] ?? THEME_PRESETS.velvet).palette;
}

export function applyThemePreset(id: ThemePresetId): ThemeMode {
  const preset = getPreset(id);
  document.documentElement.dataset.preset = preset.id;
  document.documentElement.dataset.theme = preset.mode === 'dark' ? 'dark' : '';
  try {
    localStorage.setItem('rb_theme', preset.id);
  } catch {
    // ignore private browsing quota errors
  }
  return preset.mode;
}

export function applyTheme(mode: ThemeMode): ThemePresetId {
  const cur = document.documentElement.dataset.preset;
  if (isThemePresetId(cur) && THEME_PRESETS[cur].mode === mode) {
    applyThemePreset(cur);
    return cur;
  }
  const target: ThemePresetId = mode === 'dark' ? 'velvet' : 'ivory';
  applyThemePreset(target);
  return target;
}

export function detectInitialPreset(): ThemePresetId {
  const p = document.documentElement.dataset.preset;
  if (isThemePresetId(p)) return p;
  if (document.documentElement.dataset.theme === 'dark') return 'velvet';
  return 'ivory';
}

export function detectInitialTheme(): ThemeMode {
  return getPreset(detectInitialPreset()).mode;
}

export const ART_PALETTES: Array<{
  name: string;
  en: string;
  bgA: string;
  bgB: string;
  accent: string;
  accent2: string;
  ink: string;
  dark: boolean;
  swatches: [string, string, string];
  motif: 'bow' | 'pleat' | 'blush' | 'moon' | 'ribbon' | 'lace' | 'cat' | 'star';
}> = [
  {
    name: '丝缎樱粉',
    en: 'Atelier Rose',
    bgA: '#f8e6ec',
    bgB: '#eadbe8',
    accent: '#c4557e',
    accent2: '#d8a692',
    ink: '#3a1d2b',
    dark: false,
    swatches: ['#d97c9d', '#fbf4f6', '#c89b8d'],
    motif: 'bow',
  },
  {
    name: '丝绒暗夜',
    en: 'Velvet Gothic',
    bgA: '#1c1120',
    bgB: '#35172c',
    accent: '#df7894',
    accent2: '#d6b19a',
    ink: '#f6e7ee',
    dark: true,
    swatches: ['#150b18', '#b84266', '#e6c2ce'],
    motif: 'lace',
  },
  {
    name: '薰衣草雾',
    en: 'Wisteria Drape',
    bgA: '#e8e4f6',
    bgB: '#dde5f4',
    accent: '#6d58b5',
    accent2: '#c58cb4',
    ink: '#241b42',
    dark: false,
    swatches: ['#a394de', '#f6f4fc', '#d5a3c4'],
    motif: 'pleat',
  },
  {
    name: '白桃瓷肌',
    en: 'Porcelain Peach',
    bgA: '#f8ebe3',
    bgB: '#f4dfe5',
    accent: '#c95c71',
    accent2: '#d8a484',
    ink: '#46222c',
    dark: false,
    swatches: ['#e89ba8', '#fcf6f2', '#e0b89e'],
    motif: 'blush',
  },
  {
    name: '月影星穹',
    en: 'Luna Editorial',
    bgA: '#11162c',
    bgB: '#261c46',
    accent: '#b4a2f8',
    accent2: '#e3a6c8',
    ink: '#ece9fb',
    dark: true,
    swatches: ['#151b38', '#8c7ce0', '#e5c6dd'],
    motif: 'moon',
  },
  {
    name: '青瓷薄荷',
    en: 'Celadon Pearl',
    bgA: '#dfeeea',
    bgB: '#e1ebf4',
    accent: '#277c6e',
    accent2: '#7a94b8',
    ink: '#173834',
    dark: false,
    swatches: ['#77bfb2', '#f7fbfa', '#9ab4d2'],
    motif: 'cat',
  },
  {
    name: '法式奶油',
    en: 'Crème Ruban',
    bgA: '#f7ece5',
    bgB: '#f5e4dc',
    accent: '#b8435f',
    accent2: '#c99b70',
    ink: '#431e28',
    dark: false,
    swatches: ['#d66e85', '#fbf6f0', '#d8b68e'],
    motif: 'ribbon',
  },
  {
    name: '鸢尾流光',
    en: 'Iris Prism',
    bgA: '#efe3f5',
    bgB: '#dfe3f7',
    accent: '#8a4ca8',
    accent2: '#d47ca6',
    ink: '#311740',
    dark: false,
    swatches: ['#c68ee0', '#f9f3fc', '#e29fc0'],
    motif: 'star',
  },
];
