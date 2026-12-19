/**
 * Lazy-loaded Background & Visual Atmosphere Studio.
 * Reused inside both the dedicated Settings page and the quick Topbar Appearance modal,
 * giving users 6 curated themes, 6 procedural Canvas backdrops, live intensity/dimmer sliders,
 * global-vs-chat scope toggle, and EXIF-stripped custom background upload.
 */
import { renderBackdropThumb } from '../render/wallpaper';
import type { AppState } from '../store/fsm';
import {
  BACKGROUND_STYLES,
  type AppSettings,
  type BackgroundStyle,
} from '../store/settings';
import {
  getPalette,
  THEME_PRESET_LIST,
  type ThemePresetId,
} from '../theme';
import { processBackdropImage } from './avatar';
import { el, icon, ICONS, makeSwitch, settingRow } from './dom';

export interface AppearanceHost {
  getState: () => AppState;
  toast: (text: string) => void;
  onSelectPreset: (preset: ThemePresetId) => void;
  onUpdateSettings: (patch: Partial<AppSettings>, toastMsg?: string) => void;
  onSetCustomBg: (dataUrl: string | null) => void;
}

export interface StudioHandle {
  root: HTMLElement;
  sync: (st: AppState) => void;
}

export function createBackgroundStudio(host: AppearanceHost): StudioHandle {
  const st0 = host.getState();

  // 1. 6 Curated Atmosphere Presets
  const presetBtns = new Map<ThemePresetId, HTMLButtonElement>();
  const presetGrid = el('div', { className: 'rb-preset-grid' });
  for (const preset of THEME_PRESET_LIST) {
    const sw = el(
      'div',
      { className: 'rb-preset-swatches', 'aria-hidden': 'true' },
      el('span', { style: { background: preset.swatches[0] } }),
      el('span', { style: { background: preset.swatches[1] } }),
      el('span', { style: { background: preset.swatches[2] } })
    );
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'rb-preset-card press',
        'data-preset-id': preset.id,
        'data-active': st0.settings.themePreset === preset.id ? '1' : '0',
        onClick: () => host.onSelectPreset(preset.id),
      },
      sw,
      el(
        'div',
        { className: 'rb-preset-meta' },
        el('strong', null, preset.name),
        el('span', null, preset.en)
      )
    );
    presetBtns.set(preset.id, btn);
    presetGrid.appendChild(btn);
  }

  // 2. 6 Live-Previewed Procedural Canvas Background Styles
  const styleBtns = new Map<BackgroundStyle, HTMLButtonElement>();
  const thumbCanvases = new Map<BackgroundStyle, HTMLCanvasElement>();
  const styleGrid = el('div', { className: 'rb-bg-grid' });
  for (const style of BACKGROUND_STYLES) {
    const cv = el('canvas', { className: 'rb-bg-thumb' });
    thumbCanvases.set(style.id, cv);
    const btn = el(
      'button',
      {
        type: 'button',
        className: 'rb-bg-card press',
        'data-bg-style': style.id,
        'data-active': !st0.customBgDataUrl && st0.settings.bgStyle === style.id ? '1' : '0',
        onClick: () => {
          if (host.getState().customBgDataUrl) {
            host.onSetCustomBg(null);
          }
          host.onUpdateSettings({ bgStyle: style.id });
        },
      },
      cv,
      el(
        'div',
        { className: 'rb-bg-card-meta' },
        el('strong', null, style.name),
        el('span', null, style.desc)
      )
    );
    styleBtns.set(style.id, btn);
    styleGrid.appendChild(btn);
  }

  // 3. Intensity & Dimmer Live Sliders
  const intensityVal = el('span', { className: 'rb-range-val' }, `${st0.settings.bgIntensity}%`);
  const intensityIn = el('input', {
    className: 'rb-range',
    type: 'range',
    min: '0',
    max: '100',
    step: '5',
    value: String(st0.settings.bgIntensity),
    'aria-label': '背景纹理与光效强度',
    onInput: () => {
      const v = Number(intensityIn.value);
      intensityVal.textContent = `${v}%`;
      host.onUpdateSettings({ bgIntensity: v });
    },
  });

  const dimmerVal = el('span', { className: 'rb-range-val' }, `${st0.settings.bgDimmer}%`);
  const dimmerIn = el('input', {
    className: 'rb-range',
    type: 'range',
    min: '0',
    max: '80',
    step: '4',
    value: String(st0.settings.bgDimmer),
    'aria-label': '背景柔和压暗',
    onInput: () => {
      const v = Number(dimmerIn.value);
      dimmerVal.textContent = `${v}%`;
      host.onUpdateSettings({ bgDimmer: v });
    },
  });

  // 4. Custom Background Photo Upload (EXIF-stripped)
  const bgFileIn = el('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onChange: async () => {
      const file = bgFileIn.files?.[0];
      bgFileIn.value = '';
      if (!file) return;
      try {
        const dataUrl = await processBackdropImage(file);
        host.onSetCustomBg(dataUrl);
        host.toast('已应用自定义背景图（已自动剥离 EXIF/GPS）');
      } catch (err) {
        host.toast(err instanceof Error ? err.message : '背景图处理失败');
      }
    },
  });

  const clearBgBtn = el(
    'button',
    {
      type: 'button',
      className: 'rb-btn-soft press',
      hidden: !st0.customBgDataUrl,
      onClick: () => {
        host.onSetCustomBg(null);
        host.toast('已恢复系统内置背景样式');
      },
    },
    '恢复内置样式'
  );

  const customNote = el(
    'span',
    { style: { fontSize: '12px', color: 'var(--text-3)' } },
    st0.customBgDataUrl
      ? '当前使用自定义图片背景（可通过「柔和压暗」调节文字可读性）'
      : '支持 PNG/JPG/WebP（≤10 MB），本地压缩并自动剥离 EXIF/GPS，绝不上传'
  );

  const globalSwitch = makeSwitch(st0.settings.bgApplyGlobal, '同步应用至发现广场背景', (v) =>
    host.onUpdateSettings({ bgApplyGlobal: v }, v ? '背景氛围已同步至发现广场与聊天页' : '背景样式仅应用于聊天页')
  );

  const root = el(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
    el(
      'div',
      null,
      el('div', { className: 'rb-sec-label' }, '氛围色板 · 6 套高定主题'),
      presetGrid
    ),
    el(
      'div',
      null,
      el('div', { className: 'rb-sec-label' }, '背景纹理 · 6 种可调样式'),
      styleGrid
    ),
    el(
      'div',
      { className: 'rb-grid-2' },
      el(
        'div',
        { className: 'rb-slider-box' },
        el('div', { className: 'rb-slider-head' }, el('span', null, '光效 / 纹理强度'), intensityVal),
        intensityIn
      ),
      el(
        'div',
        { className: 'rb-slider-box' },
        el('div', { className: 'rb-slider-head' }, el('span', null, '柔和压暗（护眼对比）'), dimmerVal),
        dimmerIn
      )
    ),
    settingRow(
      '同步应用至发现广场背景',
      '开启后，上方背景样式与自定义背景图将同时柔和呈现于发现广场与聊天页。',
      globalSwitch
    ),
    el(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', paddingTop: '4px' } },
      el(
        'button',
        { type: 'button', className: 'rb-btn-soft press', onClick: () => bgFileIn.click() },
        icon(ICONS.image, 15),
        '上传自定义背景图'
      ),
      clearBgBtn,
      customNote,
      bgFileIn
    )
  );

  let lastRenderedPreset: ThemePresetId | null = null;
  const sync = (st: AppState) => {
    const s = st.settings;
    for (const [id, b] of presetBtns) {
      b.dataset.active = id === s.themePreset ? '1' : '0';
    }
    for (const [id, b] of styleBtns) {
      b.dataset.active = !st.customBgDataUrl && id === s.bgStyle ? '1' : '0';
    }
    intensityIn.value = String(s.bgIntensity);
    intensityVal.textContent = `${s.bgIntensity}%`;
    dimmerIn.value = String(s.bgDimmer);
    dimmerVal.textContent = `${s.bgDimmer}%`;
    globalSwitch.setAttribute('aria-checked', s.bgApplyGlobal ? 'true' : 'false');
    globalSwitch.dataset.on = s.bgApplyGlobal ? '1' : '0';
    clearBgBtn.hidden = !st.customBgDataUrl;
    customNote.textContent = st.customBgDataUrl
      ? '当前使用自定义图片背景（可通过「柔和压暗」调节文字可读性）'
      : '支持 PNG/JPG/WebP（≤10 MB），本地压缩并自动剥离 EXIF/GPS，绝不上传';

    if (lastRenderedPreset !== s.themePreset) {
      lastRenderedPreset = s.themePreset;
      const pal = getPalette(s.themePreset);
      for (const [id, cv] of thumbCanvases) {
        renderBackdropThumb(cv, pal, id);
      }
    }
  };

  sync(st0);
  return { root, sync };
}

export function openAppearanceModal(
  host: AppearanceHost & { showModal: (nodes: Node[]) => void; closeModal: () => void }
): StudioHandle {
  const studio = createBackgroundStudio(host);
  const header = el(
    'div',
    { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' } },
    el(
      'div',
      null,
      el('div', { className: 'rb-modal-title' }, '视觉氛围与背景定制'),
      el('div', { style: { fontSize: '12px', color: 'var(--text-2)', marginTop: '2px' } }, '所有配色、纹样与自定义背景图均实时生效且仅存于本地')
    ),
    el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => host.closeModal() }, icon(ICONS.close, 19))
  );
  host.showModal([header, studio.root]);
  return studio;
}
