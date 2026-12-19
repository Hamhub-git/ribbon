/**
 * Lazy-loaded dedicated Settings page:
 * 1. Profile & Avatar (EXIF-stripping Canvas crop, 8 gradients, name, handle, bio 0/120, invite code)
 * 2. Anonymous Account & Recovery Key (masked reveal, copy, .txt backup, 2-mode logout)
 * 3. Chat Settings (live preview, theme, font size, bubble radius, wallpaper, Enter to send, double-tap react, compact spacing)
 * 4. Screenshot Protection (global default + honest Tauri vs Web explanation + unfocus veil + watermark) & Privacy shortcuts
 * 5. Version footer (7 rapid clicks triggers creator unlock callback ONLY when built with `__RB_CREATOR_ENABLED__`)
 */
import { downloadRecoveryKeyFile, maskRecoveryKey } from '../store/auth';
import type { AppState, Store, UserProfile } from '../store/fsm';
import type { AppSettings, BubbleRadius, ChatFontSize } from '../store/settings';
import type { ThemePresetId } from '../theme';
import { createBackgroundStudio, type StudioHandle } from './appearance';
import { AVATAR_GRADIENTS, cropAvatarToDataUrl } from './avatar';
import { clear, el, icon, ICONS, makeSwitch, settingRow } from './dom';
import type { PrivacyTab } from './privacy';

export interface SettingsHost {
  store: Store;
  toast: (text: string) => void;
  onSaveProfile: (profile: UserProfile) => void;
  onUpdateSettings: (patch: Partial<AppSettings>, toastMsg?: string) => void;
  onSelectPreset: (preset: ThemePresetId) => void;
  onSetCustomBg: (dataUrl: string | null) => void;
  onLogout: (clearLocal: boolean) => void;
  onOpenPrivacy: (tab: PrivacyTab) => void;
  onVersionSecretTap: () => void;
}

export class SettingsView {
  private host: SettingsHost;
  private mountedAccountId: string | null = null;
  private container: HTMLElement | null = null;

  // Live-synced sub-elements (so toggling settings does not reset unsaved profile drafts)
  private previewBox: HTMLElement | null = null;
  private previewWm: HTMLElement | null = null;
  private previewIn: HTMLElement | null = null;
  private previewOut: HTMLElement | null = null;
  private studio: StudioHandle | null = null;
  private fontBtns = new Map<ChatFontSize, HTMLButtonElement>();
  private radiusBtns = new Map<BubbleRadius, HTMLButtonElement>();
  private shieldBadge: HTMLElement | null = null;
  private shieldSubWrap: HTMLElement | null = null;

  private versionTaps = 0;
  private versionTapTimer = 0;

  constructor(host: SettingsHost) {
    this.host = host;
  }

  mount(container: HTMLElement): void {
    const st = this.host.store.get();
    const curId = st.account?.accountId ?? st.profile.accountId ?? 'anon';
    if (this.container === container && this.mountedAccountId === curId && container.childElementCount > 0) {
      this.sync(st);
      return;
    }
    this.container = container;
    this.mountedAccountId = curId;
    clear(container);

    const p = st.profile;
    let draftColor = p.avatarColor || AVATAR_GRADIENTS[0];
    let draftAvatarUrl = p.avatarDataUrl;
    let revealKey = false;
    let clearLogoutArmed = false;

    const wrap = el('div', {
      style: { maxWidth: '820px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' },
    });

    // === 1. Profile & Avatar ===
    const avPreview = el('div', {
      className: 'rb-avatar',
      style: { width: '76px', height: '76px', flex: '0 0 76px', background: draftColor, fontSize: '28px', overflow: 'hidden' },
    });
    const removeAvBtn = el(
      'button',
      {
        type: 'button',
        className: 'rb-btn-soft press',
        hidden: !draftAvatarUrl,
        style: { height: '32px', fontSize: '12.5px' },
        onClick: () => {
          draftAvatarUrl = undefined;
          refreshAvatar();
        },
      },
      '移除头像'
    );
    const swatchBtns: HTMLButtonElement[] = [];
    const nameIn = el('input', {
      className: 'rb-input',
      value: p.displayName,
      maxLength: 24,
      placeholder: '任意匿名昵称，无需真实姓名',
    });
    const refreshAvatar = () => {
      clear(avPreview);
      avPreview.style.background = draftColor;
      if (draftAvatarUrl) {
        avPreview.appendChild(el('img', { className: 'rb-avatar-img', src: draftAvatarUrl, alt: '我的头像' }));
      } else {
        avPreview.textContent = (nameIn.value.trim() || p.displayName || 'R').slice(0, 1);
      }
      removeAvBtn.hidden = !draftAvatarUrl;
      swatchBtns.forEach((b, i) => {
        b.dataset.active = !draftAvatarUrl && AVATAR_GRADIENTS[i] === draftColor ? '1' : '0';
      });
    };
    nameIn.addEventListener('input', () => {
      if (!draftAvatarUrl) refreshAvatar();
    });

    const fileIn = el('input', {
      type: 'file',
      accept: 'image/*',
      hidden: true,
      onChange: async () => {
        const f = fileIn.files?.[0];
        fileIn.value = '';
        if (!f) return;
        try {
          draftAvatarUrl = await cropAvatarToDataUrl(f);
          refreshAvatar();
          this.host.toast('头像已裁剪并剥离 EXIF/GPS，点击「保存资料」生效');
        } catch (err) {
          this.host.toast(err instanceof Error ? err.message : '头像处理失败');
        }
      },
    });

    const swatchRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' } });
    AVATAR_GRADIENTS.forEach((grad) => {
      const b = el('button', {
        type: 'button',
        className: 'rb-swatch press',
        'aria-label': '选择头像底色',
        style: { background: grad },
        onClick: () => {
          draftColor = grad;
          draftAvatarUrl = undefined;
          refreshAvatar();
        },
      });
      swatchBtns.push(b);
      swatchRow.appendChild(b);
    });
    refreshAvatar();

    const handleIn = el('input', { className: 'rb-input', value: p.handle, maxLength: 28, placeholder: '@handle' });
    const bioCounter = el('span', { style: { fontSize: '11.5px', color: 'var(--text-3)' } }, `${p.bio.length} / 120`);
    const bioIn = el('textarea', {
      className: 'rb-input',
      rows: 2,
      value: p.bio,
      maxLength: 120,
      style: { resize: 'vertical', minHeight: '62px' },
      placeholder: '介绍一下你的穿搭风格或兴趣标签…',
      onInput: () => {
        bioCounter.textContent = `${bioIn.value.length} / 120`;
      },
    });
    const codeIn = el('input', { className: 'rb-input', value: p.inviteCode, maxLength: 18, placeholder: 'RBXXXXXX' });

    const saveBtn = el(
      'button',
      {
        type: 'button',
        className: 'rb-btn-primary press',
        onClick: () => {
          const rawHandle = handleIn.value.trim();
          const cleanHandle = rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : p.handle;
          const next: UserProfile = {
            ...this.host.store.get().profile,
            displayName: nameIn.value.trim() || p.displayName,
            handle: cleanHandle,
            bio: bioIn.value.trim().slice(0, 120),
            inviteCode: codeIn.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || p.inviteCode,
            avatarColor: draftColor,
            avatarDataUrl: draftAvatarUrl,
          };
          handleIn.value = next.handle;
          codeIn.value = next.inviteCode;
          this.host.onSaveProfile(next);
          this.sync(this.host.store.get());
        },
      },
      '保存资料'
    );

    const profileCard = el(
      'section',
      { className: 'rb-card' },
      el('h3', { style: { margin: '0 0 14px', fontSize: '16px' } }, '个人资料与头像'),
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px', flexWrap: 'wrap' } },
        avPreview,
        el(
          'div',
          { style: { flex: '1', minWidth: '200px' } },
          el(
            'div',
            { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            el('button', { type: 'button', className: 'rb-btn-soft press', style: { height: '32px', fontSize: '12.5px' }, onClick: () => fileIn.click() }, icon(ICONS.camera, 14), '上传头像'),
            removeAvBtn
          ),
          el('div', { style: { fontSize: '11.5px', color: 'var(--text-3)', marginTop: '4px' } }, '支持 PNG/JPG/WebP（≤10 MB），本地自动裁剪为 256×256 并剥离 EXIF/GPS'),
          swatchRow,
          fileIn
        )
      ),
      el(
        'div',
        { className: 'rb-grid-2' },
        el('div', { className: 'rb-field' }, el('label', null, '姓名 / 匿名昵称（无需实名）'), nameIn),
        el('div', { className: 'rb-field' }, el('label', null, '账号 Handle'), handleIn)
      ),
      el(
        'div',
        { className: 'rb-field' },
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, el('label', null, '简介'), bioCounter),
        bioIn
      ),
      el(
        'div',
        { style: { display: 'flex', alignItems: 'flex-end', gap: '10px', flexWrap: 'wrap' } },
        el('div', { className: 'rb-field', style: { flex: '1', minWidth: '180px', marginBottom: '0' } }, el('label', null, '专属邀请码'), codeIn),
        saveBtn
      )
    );

    // === 2. Anonymous Account & Recovery Key ===
    const acc = st.account;
    const keyDisplay = el(
      'div',
      { className: 'rb-key-box', style: { fontSize: '12.5px', marginBottom: '10px' } },
      acc ? maskRecoveryKey(acc.recoveryKey) : '未登录'
    );
    const revealBtn = el(
      'button',
      {
        type: 'button',
        className: 'rb-btn-soft press',
        onClick: () => {
          if (!acc) return;
          revealKey = !revealKey;
          keyDisplay.textContent = revealKey ? acc.recoveryKey : maskRecoveryKey(acc.recoveryKey);
          clear(revealBtn);
          revealBtn.append(icon(revealKey ? ICONS.eyeOff : ICONS.eye, 15), revealKey ? '隐藏' : '显示密钥');
        },
      },
      icon(ICONS.eye, 15),
      '显示密钥'
    );

    const logoutClearBtn = el(
      'button',
      {
        type: 'button',
        className: 'rb-btn-danger press',
        onClick: () => {
          if (!clearLogoutArmed) {
            clearLogoutArmed = true;
            logoutClearBtn.textContent = '再次点击确认：退出并清除本机记录';
            window.setTimeout(() => {
              if (clearLogoutArmed) {
                clearLogoutArmed = false;
                logoutClearBtn.textContent = '退出并清除本机记录';
              }
            }, 5000);
            return;
          }
          this.host.onLogout(true);
        },
      },
      '退出并清除本机记录'
    );

    const accountCard = el(
      'section',
      { className: 'rb-card' },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' } },
        el('h3', { style: { margin: '0', fontSize: '16px', display: 'inline-flex', alignItems: 'center', gap: '8px' } }, icon(ICONS.key, 17), '匿名账号与恢复密钥'),
        st.sessionOnly
          ? el('span', { className: 'rb-chip', style: { background: 'var(--accent-soft)', color: 'var(--accent)', cursor: 'default' } }, '一次性会话')
          : el('span', { className: 'rb-chip', style: { background: 'var(--e2ee-soft)', color: 'var(--e2ee)', cursor: 'default' } }, '无需实名')
      ),
      el(
        'div',
        { style: { display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '12.5px', color: 'var(--text-2)', marginBottom: '10px' } },
        el('span', null, '匿名 ID：', el('code', { style: { fontFamily: 'var(--mono)', color: 'var(--text)', userSelect: 'text' } }, acc?.accountId ?? '—')),
        el('span', null, `创建日期：${acc?.createdDate ?? '—'}`)
      ),
      keyDisplay,
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' } },
        revealBtn,
        el('button', {
          type: 'button',
          className: 'rb-btn-soft press',
          onClick: async () => {
            if (!acc) return;
            await navigator.clipboard?.writeText(acc.recoveryKey).catch(() => {});
            this.host.toast('已复制匿名恢复密钥');
          },
        }, icon(ICONS.copy, 15), '复制密钥'),
        el('button', {
          type: 'button',
          className: 'rb-btn-soft press',
          onClick: () => {
            if (!acc) return;
            downloadRecoveryKeyFile(acc.recoveryKey, acc.accountId);
            this.host.toast('已下载 .txt 密钥备份');
          },
        }, icon(ICONS.download, 15), '下载备份')
      ),
      el('div', { style: { height: '1px', background: 'var(--line)', margin: '12px 0' } }),
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
        el('button', {
          type: 'button',
          className: 'rb-btn-soft press',
          onClick: () => this.host.onLogout(false),
        }, icon(ICONS.logout, 15), '退出 / 切换匿名账号'),
        logoutClearBtn
      )
    );

    // === 2.5 Background & Atmosphere Studio ===
    this.studio = createBackgroundStudio({
      getState: () => this.host.store.get(),
      toast: (t) => this.host.toast(t),
      onSelectPreset: (preset) => this.host.onSelectPreset(preset),
      onUpdateSettings: (patch, msg) => this.host.onUpdateSettings(patch, msg),
      onSetCustomBg: (dataUrl) => this.host.onSetCustomBg(dataUrl),
    });
    const appearanceCard = el(
      'section',
      { className: 'rb-card' },
      el('h3', { style: { margin: '0 0 14px', fontSize: '16px', display: 'inline-flex', alignItems: 'center', gap: '8px' } }, icon(ICONS.palette, 17), '背景与视觉氛围'),
      this.studio.root
    );

    // === 3. Chat Settings ===
    this.previewWm = el('div', { className: 'rb-chat-preview-wm', 'aria-hidden': 'true' });
    this.previewIn = el(
      'div',
      {
        style: {
          alignSelf: 'flex-start',
          maxWidth: '78%',
          background: 'var(--surface)',
          color: 'var(--text)',
          border: '1px solid var(--line)',
          padding: '8px 12px',
          position: 'relative',
          zIndex: '1',
        },
      },
      '这套樱粉蝴蝶结配色好温柔～ 🎀'
    );
    this.previewOut = el(
      'div',
      {
        style: {
          alignSelf: 'flex-end',
          maxWidth: '78%',
          background: 'linear-gradient(135deg, #16a34a, #059669)',
          color: '#fff',
          padding: '8px 12px',
          position: 'relative',
          zIndex: '1',
        },
      },
      '谢谢夸奖！1v1 私密消息默认端到端加密 🔒'
    );
    this.previewBox = el(
      'div',
      { className: 'rb-chat-preview' },
      this.previewWm,
      this.previewIn,
      this.previewOut
    );

    this.fontBtns.clear();
    const fontSeg = el('div', { className: 'rb-seg', style: { width: 'auto' } });
    ([[13, '小'], [14.5, '标准'], [16, '大']] as const).forEach(([val, lbl]) => {
      const b = el('button', {
        type: 'button',
        className: 'rb-seg-btn press',
        style: { padding: '0 12px' },
        onClick: () => this.host.onUpdateSettings({ fontSize: val }),
      }, lbl);
      this.fontBtns.set(val, b);
      fontSeg.appendChild(b);
    });

    this.radiusBtns.clear();
    const radiusSeg = el('div', { className: 'rb-seg', style: { width: 'auto' } });
    ([[12, '紧凑'], [18, '标准'], [22, '圆润']] as const).forEach(([val, lbl]) => {
      const b = el('button', {
        type: 'button',
        className: 'rb-seg-btn press',
        style: { padding: '0 12px' },
        onClick: () => this.host.onUpdateSettings({ bubbleRadius: val }),
      }, lbl);
      this.radiusBtns.set(val, b);
      radiusSeg.appendChild(b);
    });

    const s = st.settings;
    const chatCard = el(
      'section',
      { className: 'rb-card', style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      el('h3', { style: { margin: '0', fontSize: '16px' } }, '聊天设置'),
      this.previewBox,
      settingRow('消息字号', '调整聊天画布内的文字大小（13px / 14.5px / 16px）。', fontSeg),
      settingRow('气泡圆角', '切换 Telegram 风格非对称气泡圆角弧度。', radiusSeg),
      el('div', { style: { height: '1px', background: 'var(--line)' } }),
      settingRow('动态渐变壁纸', '收发消息时平滑推进 4 色流动渐变背景；关闭可进一步省电。',
        makeSwitch(s.animatedWallpaper, '动态渐变壁纸', (v) => this.host.onUpdateSettings({ animatedWallpaper: v }))),
      settingRow('按 Enter 发送消息', '开启后按 Enter 直接发送（Shift+Enter 换行）；关闭后按 Ctrl/⌘+Enter 发送。',
        makeSwitch(s.enterToSend, '按 Enter 发送消息', (v) => this.host.onUpdateSettings({ enterToSend: v }))),
      settingRow('双击气泡点赞 ♥', '在聊天画布上双击任意消息快速切换点赞反应。',
        makeSwitch(s.doubleTapReact, '双击气泡点赞', (v) => this.host.onUpdateSettings({ doubleTapReact: v }))),
      settingRow('紧凑消息间距', '适当收紧气泡内边距，单屏显示更多对话内容。',
        makeSwitch(s.compactSpacing, '紧凑消息间距', (v) => this.host.onUpdateSettings({ compactSpacing: v })))
    );

    // === 4. Screenshot Protection & Privacy ===
    this.shieldBadge = el('span', { className: 'rb-chip', style: { cursor: 'default' } });
    this.shieldSubWrap = el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '12px', paddingTop: '10px', borderTop: '1px solid var(--line)' } },
      settingRow('窗口失焦时自动遮罩聊天内容', '切换标签页或离开窗口时自动覆盖不透明遮罩，防旁人窥屏或任务切换缩略图泄露。',
        makeSwitch(s.blurOnUnfocus, '窗口失焦自动遮罩', (v) => this.host.onUpdateSettings({ blurOnUnfocus: v }))),
      settingRow('聊天背景显示仅本机微水印', '在 1v1 私密聊天画布背景叠加极淡的斜向当前账号 Handle 水印（仅本机绘制，不上传）。',
        makeSwitch(s.showWatermark, '聊天背景微水印', (v) => this.host.onUpdateSettings({ showWatermark: v })))
    );

    const shieldCard = el(
      'section',
      { className: 'rb-card', style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
        el('h3', { style: { margin: '0', fontSize: '16px', display: 'inline-flex', alignItems: 'center', gap: '8px' } }, el('span', { style: { color: 'var(--e2ee)', display: 'inline-flex' } }, icon(ICONS.shield, 18, 2.1)), '截屏保护与隐私'),
        this.shieldBadge
      ),
      settingRow(
        '是否允许对方截图',
        '默认关闭（防截屏保护开启）。修改后将作为全局默认策略，并通过内层 E2EE 控制消息同步至当前活跃的 1v1 私密聊天。',
        makeSwitch(s.allowScreenshots, '是否允许对方截图', (v) =>
          this.host.onUpdateSettings({ allowScreenshots: v }, v ? '已允许对方截图并同步至 1v1 聊天' : '已开启防截屏保护并同步至 1v1 聊天')
        )
      ),
      el(
        'div',
        { style: { fontSize: '12px', color: 'var(--text-2)', background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '12px', padding: '10px 12px', lineHeight: '1.55' } },
        '平台能力说明：Rust + Tauri 2 桌面端会直接启用操作系统级窗口防截屏（Windows WDA_EXCLUDEFROMCAPTURE / macOS NSWindowSharingNone）；Web 浏览器受限于沙盒权限，无法彻底拦截外部系统截屏工具或手机翻拍，但会自动启用右键/拖拽禁用、打印隐藏、截屏快捷键闪隐告警与下方防护选项。'
      ),
      this.shieldSubWrap,
      el('div', { style: { height: '1px', background: 'var(--line)' } }),
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
        el('button', { type: 'button', className: 'rb-btn-e2ee press', onClick: () => this.host.onOpenPrivacy('policy') }, '隐私政策'),
        el('button', { type: 'button', className: 'rb-btn-soft press', onClick: () => this.host.onOpenPrivacy('cookies') }, 'Cookie 与埋点审计'),
        el('button', { type: 'button', className: 'rb-btn-soft press', onClick: () => this.host.onOpenPrivacy('data') }, '数据最小化 / 导出 / 彻底抹除')
      )
    );

    // === 5. Version Footer ===
    const footer = el(
      'div',
      {
        style: { textAlign: 'center', fontSize: '12px', color: 'var(--text-3)', padding: '6px 0 12px', cursor: 'default' },
        onClick: () => {
          this.versionTaps++;
          clearTimeout(this.versionTapTimer);
          if (this.versionTaps >= 7) {
            this.versionTaps = 0;
            this.host.onVersionSecretTap();
            return;
          }
          this.versionTapTimer = window.setTimeout(() => {
            this.versionTaps = 0;
          }, 3000);
        },
      },
      'Ribbon v0.1.0 · MIT · 严格 SFW 社区'
    );

    wrap.append(profileCard, appearanceCard, chatCard, shieldCard, accountCard, footer);
    container.appendChild(wrap);
    this.sync(st);
  }

  sync(st: AppState): void {
    const s = st.settings;
    this.studio?.sync(st);
    for (const [k, b] of this.fontBtns) b.dataset.active = k === s.fontSize ? '1' : '0';
    for (const [k, b] of this.radiusBtns) b.dataset.active = k === s.bubbleRadius ? '1' : '0';

    if (this.previewBox && this.previewIn && this.previewOut && this.previewWm) {
      const pad = s.compactSpacing ? '6px 10px' : '9px 13px';
      const r = s.bubbleRadius;
      this.previewBox.style.gap = s.compactSpacing ? '5px' : '9px';
      this.previewIn.style.fontSize = `${s.fontSize}px`;
      this.previewIn.style.padding = pad;
      this.previewIn.style.borderRadius = `${r}px ${r}px ${r}px 5px`;
      this.previewOut.style.fontSize = `${s.fontSize}px`;
      this.previewOut.style.padding = pad;
      this.previewOut.style.borderRadius = `${r}px ${r}px 5px ${r}px`;
      const showWm = !s.allowScreenshots && s.showWatermark;
      this.previewWm.textContent = showWm ? `${st.profile.handle}   `.repeat(14) : '';
    }

    if (this.shieldBadge) {
      if (!s.allowScreenshots) {
        this.shieldBadge.textContent = '已开启防截屏保护';
        this.shieldBadge.style.background = 'var(--e2ee-soft)';
        this.shieldBadge.style.color = 'var(--e2ee)';
      } else {
        this.shieldBadge.textContent = '已允许截图';
        this.shieldBadge.style.background = 'var(--surface-2)';
        this.shieldBadge.style.color = 'var(--text-2)';
      }
    }

    if (this.shieldSubWrap) {
      this.shieldSubWrap.style.opacity = s.allowScreenshots ? '0.45' : '1';
      this.shieldSubWrap.style.pointerEvents = s.allowScreenshots ? 'none' : 'auto';
    }
  }
}
