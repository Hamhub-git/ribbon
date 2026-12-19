import { ChatCanvas } from '../render/chatCanvas';
import { FeedCanvas } from '../render/feedCanvas';
import { renderIdenticon } from '../render/identicon';
import { drawPostArtwork } from '../render/artwork';
import type { ShareFormat } from '../render/shareCard';
import {
  formatClock,
  totalUnread,
  type AppState,
  type ChatMessage,
  type Dialog,
  type NavTab,
  type Post,
  type Store,
} from '../store/fsm';
import { localDb } from '../store/idb';
import { coarseToday, saveConsent } from '../store/privacy';
import { seedMessages, TAGS } from '../store/seed';
import { applyTheme, ART_PALETTES, getPalette } from '../theme';
import type { PhysicsBridge } from '../wasm/physics';
import type { WireEvent, WorkerIn } from '../worker/protocol';
import { clear, el, icon, ICONS, randomIdStr } from './dom';
import type { PrivacyTab } from './privacy';
import { haptic, invokeTauri, isTauri, runtimeLabel, syncTgHeader } from './tma';

let shareModPromise: Promise<typeof import('../render/shareCard')> | null = null;
function loadShareCard() {
  if (!shareModPromise) shareModPromise = import('../render/shareCard');
  return shareModPromise;
}

function makeShareUrl(params: { post?: string; invite?: string }): string {
  const u = new URL(window.location.href.split('#')[0]);
  u.search = '';
  if (params.post) u.searchParams.set('post', params.post);
  if (params.invite) u.searchParams.set('invite', params.invite);
  return u.toString();
}

const SPRING_NAV = 0;
const SPRING_MODAL = 1;
const QUICK_EMOJIS = ['🎀', '✨', '🌸', '🖤', '🍓', '💌', '🫶', '🔒', '好可爱！', '求链接～', '指纹一致！'];

export class RibbonApp {
  private root: HTMLElement;
  private store: Store;
  private sendWorker: (msg: WorkerIn) => void;
  private bridge: PhysicsBridge | null = null;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  private rafId = 0;
  private lastFrameT = 0;
  private frameCount = 0;
  private fpsT0 = performance.now();

  private navInd!: HTMLElement;
  private navBtns = new Map<NavTab, HTMLButtonElement>();
  private unreadBadge!: HTMLElement;
  private themeBtn!: HTMLButtonElement;
  private sidebar!: HTMLElement;
  private dialogList!: HTMLElement;
  private main!: HTMLElement;
  private topbar!: HTMLElement;
  private mobileTags!: HTMLElement;
  private stage!: HTMLElement;
  private composerWrap!: HTMLElement;
  private composerInput!: HTMLTextAreaElement;
  private emojiRow!: HTMLElement;
  private jumpBtn!: HTMLButtonElement;
  private profileView!: HTMLElement;

  private feedWrap!: HTMLElement;
  private feedCanvas!: FeedCanvas;
  private chatWrap!: HTMLElement;
  private chatCanvas!: ChatCanvas;

  private backdrop!: HTMLElement;
  private modalBox!: HTMLElement;
  private modalOpen = false;
  private drawerWrap!: HTMLElement;
  private wireList!: HTMLElement;
  private inspectorStats!: HTMLElement;
  private inspectorFsm!: HTMLElement;
  private btnLoopback!: HTMLButtonElement;
  private btnWs!: HTMLButtonElement;
  private consentBar!: HTMLElement;
  private toastEl!: HTMLElement;
  private toastTimer = 0;

  private lastRenderedTab: NavTab | null = null;
  private lastRenderedPeer = 0;
  private lastWallpaperKey = '';
  private lastWireHead: WireEvent | null = null;
  private paintSampleSum = 0;
  private paintSampleCnt = 0;
  private initializedSecrets = new Set<number>();

  constructor(root: HTMLElement, store: Store, sendWorker: (msg: WorkerIn) => void) {
    this.root = root;
    this.store = store;
    this.sendWorker = sendWorker;

    this.buildShell();
    this.bindResize();
    this.store.subscribe((st, changed) => this.onStateChange(st, changed));
    this.onStateChange(this.store.get(), new Set(['tab', 'theme', 'dialogs', 'posts', 'activePeerId', 'conn', 'consent']));

    // Periodic TTL self-destruct sweep & countdown refresh
    window.setInterval(() => this.sweepExpiredMessages(), 1000);
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
      this.reducedMotion = e.matches;
    });
  }

  attachPhysics(bridge: PhysicsBridge): void {
    this.bridge = bridge;
    bridge.e.spring_config(SPRING_NAV, 0, 0); // MICRO
    bridge.e.spring_config(SPRING_MODAL, 0, 1); // SHEET
    this.syncWallpaperPalette(true);
    this.feedCanvas.attach(bridge);
    this.chatCanvas.attach(bridge);
    this.refreshFeed(true);
    this.refreshChat(true, true, false);
    this.syncNavIndicator(true);
    this.wake();
  }

  wake(): void {
    if (this.rafId !== 0) return;
    this.lastFrameT = performance.now();
    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  advanceWallpaper(): void {
    this.bridge?.e.wallpaper_advance();
    this.wake();
  }

  private tick(now: number): void {
    this.rafId = 0;
    const elapsed = Math.min(0.128, Math.max(0.001, (now - this.lastFrameT) / 1000));
    this.lastFrameT = now;

    this.frameCount++;
    if (now - this.fpsT0 >= 1000) {
      const fps = Math.round((this.frameCount * 1000) / (now - this.fpsT0));
      this.frameCount = 0;
      this.fpsT0 = now;
      if (this.store.get().consent.localPerf && this.store.get().inspectorOpen) {
        const avgPaint = this.paintSampleCnt > 0 ? +(this.paintSampleSum / this.paintSampleCnt).toFixed(2) : this.store.get().metrics.paintMs;
        this.paintSampleSum = 0;
        this.paintSampleCnt = 0;
        const curM = this.store.get().metrics;
        if (curM.fps !== fps || curM.paintMs !== avgPaint) {
          this.store.patch({ metrics: { ...curM, fps, paintMs: avgPaint } });
        }
      }
    }

    let activeMask = 0;
    if (this.bridge) {
      // Sub-step at <= 16ms per RK4 integration (<= 32ms skill cap) so springs keep true wall-clock timing
      let rem = elapsed;
      const rm = this.reducedMotion ? 1 : 0;
      while (rem > 0.0001) {
        const step = Math.min(0.016, rem);
        activeMask = this.bridge.e.phys_step(step, rm);
        rem -= step;
        if (activeMask === 0) break;
      }

      // Apply Wasm RK4 spring to rail tab indicator (GPU transform only)
      const ny = this.bridge.e.spring_get(SPRING_NAV);
      this.navInd.style.transform = `translate3d(0, ${ny.toFixed(2)}px, 0)`;

      // Apply Wasm RK4 spring to modal sheet
      const mp = this.bridge.e.spring_get(SPRING_MODAL);
      if (this.modalOpen || mp > 0.008) {
        const sc = 0.94 + mp * 0.06;
        const ty = (1 - mp) * 18;
        this.modalBox.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
        this.modalBox.style.opacity = String(Math.max(0, Math.min(1, mp)));
        this.backdrop.style.opacity = String(Math.max(0, Math.min(1, mp)));
      } else if (!this.backdrop.hidden) {
        this.backdrop.hidden = true;
        this.backdrop.style.opacity = '0';
        clear(this.modalBox);
      }
    }

    const st = this.store.get();
    const palette = getPalette(st.theme);
    const measurePaint = st.consent.localPerf;
    const pt0 = measurePaint ? performance.now() : 0;
    if (st.tab === 'discover') {
      this.feedCanvas.render(palette);
    } else if (st.tab === 'chats') {
      this.chatCanvas.render(palette);
    }
    if (measurePaint && (st.tab === 'discover' || st.tab === 'chats')) {
      this.paintSampleSum += performance.now() - pt0;
      this.paintSampleCnt++;
    }

    if (activeMask !== 0) {
      this.wake();
    } else {
      this.navInd.style.willChange = 'auto';
      this.modalBox.style.willChange = 'auto';
    }
  }

  private buildShell(): void {
    clear(this.root);

    // 1. Slim left rail (becomes bottom tab bar on mobile)
    const brand = el('button', {
      className: 'rb-brand press',
      title: 'Ribbon · 丝带社区',
      'aria-label': '返回发现广场',
      onClick: () => this.switchTab('discover'),
    }, icon(ICONS.bow, 24, 2.2));

    this.navInd = el('div', { className: 'rb-nav-ind', 'aria-hidden': 'true' });
    this.unreadBadge = el('span', { className: 'rb-badge', hidden: true }, '0');

    const mkNav = (tab: NavTab, label: string, paths: string[], badge?: HTMLElement) => {
      const btn = el(
        'button',
        {
          className: 'rb-nav-btn press',
          'aria-label': label,
          onClick: () => this.switchTab(tab),
        },
        icon(paths, 20),
        el('span', null, label),
        badge
      );
      this.navBtns.set(tab, btn);
      return btn;
    };

    const composeBtn = el(
      'button',
      {
        className: 'rb-nav-btn press',
        'aria-label': '发布灵感',
        onClick: () => this.openComposeModal(),
      },
      icon(ICONS.plus, 21),
      el('span', null, '发布')
    );

    const nav = el(
      'nav',
      { className: 'rb-nav', 'aria-label': '主导航' },
      this.navInd,
      mkNav('discover', '发现', ICONS.compass),
      mkNav('chats', '消息', ICONS.chat, this.unreadBadge),
      composeBtn,
      mkNav('profile', '我的', ICONS.user)
    );

    this.themeBtn = el('button', {
      className: 'rb-icon-btn rb-rail-extra press',
      title: '切换日间/暗夜主题',
      'aria-label': '切换主题',
      onClick: () => this.toggleTheme(),
    });

    const privacyBtn = el(
      'button',
      {
        className: 'rb-icon-btn rb-rail-extra press',
        title: '隐私政策与数据最小化',
        'aria-label': '隐私与数据安全',
        onClick: () => void this.openPrivacy('policy'),
      },
      icon(ICONS.shield, 18)
    );

    const protoBtn = el(
      'button',
      {
        className: 'rb-icon-btn rb-rail-extra press',
        title: 'MTProto 2.0 协议监视器',
        'aria-label': '打开协议监视器',
        onClick: () => this.store.patch({ inspectorOpen: !this.store.get().inspectorOpen }),
      },
      icon(ICONS.activity, 19)
    );

    const rail = el('aside', { className: 'rb-rail' }, brand, nav, el('div', { className: 'rb-rail-spacer' }), privacyBtn, this.themeBtn, protoBtn);

    // 2. Chat sidebar
    const search = el('input', {
      className: 'rb-search',
      type: 'search',
      placeholder: '搜索私密聊天或云端频道…',
      onInput: (e: Event) => {
        this.store.patch({ dialogQuery: (e.target as HTMLInputElement).value });
      },
    });

    const filterRow = el('div', { className: 'rb-chips' });
    const filters: Array<{ id: AppState['dialogFilter']; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'secret', label: '1v1 E2EE' },
      { id: 'cloud', label: '云端频道' },
    ];
    for (const f of filters) {
      filterRow.appendChild(
        el(
          'button',
          {
            className: 'rb-chip press',
            'data-filter': f.id,
            onClick: () => this.store.patch({ dialogFilter: f.id }),
          },
          f.label
        )
      );
    }

    this.dialogList = el('div', { className: 'rb-dialogs', role: 'list' });
    this.sidebar = el(
      'aside',
      { className: 'rb-sidebar', hidden: true },
      el(
        'div',
        { className: 'rb-sb-head' },
        el(
          'div',
          { className: 'rb-sb-title-row' },
          el('span', { className: 'rb-sb-title' }, '消息'),
          el(
            'button',
            {
              className: 'rb-chip press',
              title: '切换主题',
              onClick: () => this.toggleTheme(),
            },
            '主题'
          )
        ),
        search,
        filterRow
      ),
      this.dialogList
    );

    // 3. Main stage
    this.topbar = el('header', { className: 'rb-topbar' });

    const fCanvas = el('canvas', { className: 'rb-canvas', 'aria-label': '发现广场瀑布流画布' });
    this.feedCanvas = new FeedCanvas(fCanvas, {
      onOpenPost: (p) => this.openPostModal(p, false),
      onToggleLike: (p, x, y) => this.toggleLike(p, x, y),
      onSharePost: (p) => this.openPostModal(p, true),
      onWake: () => this.wake(),
    });
    this.feedWrap = el('div', { className: 'rb-canvas-wrap' }, fCanvas);

    const cCanvas = el('canvas', { className: 'rb-canvas', 'aria-label': '聊天消息画布' });
    this.chatCanvas = new ChatCanvas(cCanvas, {
      onToggleReaction: (m, x, y) => this.toggleReaction(m, x, y),
      onScrollAway: (away) => {
        this.jumpBtn.dataset.show = away ? '1' : '0';
      },
      onWake: () => this.wake(),
    });
    this.jumpBtn = el(
      'button',
      {
        className: 'rb-jump-btn fade press',
        title: '回到底部',
        'aria-label': '回到底部',
        'data-show': '0',
        onClick: () => this.chatCanvas.scrollToBottom(false),
      },
      icon(ICONS.down, 20)
    );
    this.chatWrap = el('div', { className: 'rb-canvas-wrap', hidden: true }, cCanvas, this.jumpBtn);

    // Chat composer
    this.emojiRow = el('div', {
      className: 'rb-chips',
      hidden: true,
      style: { padding: '0 0 8px', maxWidth: '780px', width: '100%' },
    });
    for (const q of QUICK_EMOJIS) {
      this.emojiRow.appendChild(
        el(
          'button',
          {
            className: 'rb-chip press',
            onClick: () => {
              this.composerInput.value += q;
              this.composerInput.focus();
              this.autoSizeComposer();
            },
          },
          q
        )
      );
    }

    this.composerInput = el('textarea', {
      rows: 1,
      placeholder: '输入消息…（Enter 发送，Shift+Enter 换行）',
      onInput: () => this.autoSizeComposer(),
      onKeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          this.handleSendMessage();
        }
      },
    });

    const composer = el(
      'div',
      { className: 'rb-composer' },
      el(
        'button',
        {
          className: 'rb-icon-btn press',
          style: { width: '32px', height: '32px' },
          title: '快捷表情与短语',
          onClick: () => {
            this.emojiRow.hidden = !this.emojiRow.hidden;
            this.measureCanvases();
          },
        },
        icon(ICONS.smile, 19)
      ),
      this.composerInput,
      el(
        'button',
        {
          className: 'rb-send-btn press',
          title: '发送',
          'aria-label': '发送消息',
          onClick: () => this.handleSendMessage(),
        },
        icon(ICONS.send, 17, 2)
      )
    );

    this.composerWrap = el(
      'div',
      {
        className: 'rb-composer-wrap',
        hidden: true,
        style: { flexDirection: 'column', alignItems: 'center' },
      },
      this.emojiRow,
      composer
    );

    this.profileView = el('div', { className: 'rb-scroll-view', hidden: true });
    this.mobileTags = el('div', { className: 'rb-mobile-tags', 'aria-label': '分类标签' });
    this.stage = el('div', { style: { flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', position: 'relative' } }, this.feedWrap, this.chatWrap, this.composerWrap, this.profileView);
    this.main = el('main', { className: 'rb-main' }, this.topbar, this.mobileTags, this.stage);

    // 4. Spring modal backdrop
    this.modalBox = el('div', { className: 'rb-modal', role: 'dialog', 'aria-modal': 'true' });
    this.backdrop = el(
      'div',
      {
        className: 'rb-backdrop',
        hidden: true,
        'data-open': '0',
        onClick: (e: MouseEvent) => {
          if (e.target === this.backdrop) this.closeModal();
        },
      },
      this.modalBox
    );

    // 5. MTProto 2.0 Inspector Drawer (action buttons mounted once so clicks are never dropped on updates)
    this.inspectorStats = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' } });
    this.inspectorFsm = el('div', { style: { fontFamily: 'var(--mono)', fontSize: '11px', color: 'var(--text-2)', background: 'var(--surface-2)', padding: '8px 10px', borderRadius: '10px', userSelect: 'text', lineHeight: '1.55' } });
    this.btnLoopback = el('button', {
      className: 'rb-chip press',
      onClick: () => {
        if (this.store.get().transport !== 'loopback') {
          this.sendWorker({ type: 'switch_transport', mode: 'loopback' });
        } else {
          this.showToast('当前已处于本地 Wasm 环回模式');
        }
      },
    }, '本地 Wasm 环回');
    this.btnWs = el('button', {
      className: 'rb-chip press',
      onClick: () => {
        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        this.sendWorker({ type: 'switch_transport', mode: 'websocket', wsUrl: `${proto}//${location.host}/mtproto` });
      },
    }, 'Live WebSocket');
    const btnPing = el('button', {
      className: 'rb-chip press',
      onClick: () => this.sendWorker({ type: 'ping', pingId: Date.now() & 0x7fff_ffff }),
    }, '发送 Ping');

    const inspectorMeta = el(
      'div',
      { style: { padding: '12px 14px', borderBottom: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: '10px' } },
      this.inspectorStats,
      this.inspectorFsm,
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, this.btnLoopback, this.btnWs, btnPing)
    );
    this.wireList = el('div', { className: 'rb-wire-list' });
    const drawer = el(
      'aside',
      { className: 'rb-drawer', 'aria-label': 'MTProto 2.0 协议监视器', style: { zIndex: '2' } },
      el(
        'div',
        { className: 'rb-topbar', style: { justifyContent: 'space-between' } },
        el('strong', { style: { fontSize: '15px' } }, 'MTProto 2.0 协议监视器'),
        el(
          'button',
          {
            className: 'rb-icon-btn press',
            'aria-label': '关闭监视器',
            onClick: () => this.store.patch({ inspectorOpen: false }),
          },
          icon(ICONS.close, 19)
        )
      ),
      inspectorMeta,
      this.wireList
    );
    this.drawerWrap = el(
      'div',
      { className: 'rb-drawer-wrap', 'data-open': '0' },
      el('div', {
        className: 'rb-drawer-scrim',
        onClick: () => this.store.patch({ inspectorOpen: false }),
      }),
      drawer
    );

    this.consentBar = el(
      'div',
      { className: 'rb-consent-bar', role: 'region', 'aria-label': 'Cookie 与埋点告知', 'data-show': '0', hidden: true },
      el(
        'div',
        { style: { flex: '1', minWidth: '220px', fontSize: '12.5px', color: 'var(--text-2)', lineHeight: '1.5' } },
        el('strong', { style: { color: 'var(--text)' } }, '0 追踪 Cookie · 0 第三方埋点：'),
        'Ribbon 仅使用严格必要的本地存储（主题、离线缓存与仅存本机的 1v1 E2EE 记录）。',
        el('button', {
          style: { color: 'var(--accent)', fontWeight: '600', display: 'inline', textDecoration: 'underline', marginLeft: '4px' },
          onClick: () => void this.openPrivacy('policy'),
        }, '阅读隐私政策')
      ),
      el(
        'div',
        { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        el('button', {
          className: 'rb-btn-soft press',
          onClick: () => void this.openPrivacy('cookies'),
        }, '自定义 / 审计'),
        el('button', {
          className: 'rb-btn-primary press',
          onClick: () => {
            const next = { v: 1 as const, necessary: true as const, localPerf: false, updatedAt: coarseToday() };
            saveConsent(next);
            this.store.patch({ consent: next });
            this.showToast('已确认：仅保留严格必要存储');
          },
        }, '仅保留必要')
      )
    );

    this.toastEl = el('div', { className: 'rb-toast fade', role: 'status', 'aria-live': 'polite' });

    this.root.append(rail, this.sidebar, this.main, this.backdrop, this.drawerWrap, this.consentBar, this.toastEl);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.modalOpen) this.closeModal();
        else if (this.store.get().inspectorOpen) this.store.patch({ inspectorOpen: false });
      }
    });
  }

  private bindResize(): void {
    const ro = new ResizeObserver(() => this.measureCanvases());
    ro.observe(this.stage);
    window.addEventListener('resize', () => this.measureCanvases());
  }

  private measureCanvases(): void {
    const palette = getPalette(this.store.get().theme);
    const fr = this.feedWrap.getBoundingClientRect();
    if (fr.width > 0 && fr.height > 0) this.feedCanvas.resize(fr.width, fr.height, palette);
    const cr = this.chatWrap.getBoundingClientRect();
    if (cr.width > 0 && cr.height > 0) this.chatCanvas.resize(cr.width, cr.height, palette);
  }

  private switchTab(tab: NavTab): void {
    haptic('light');
    this.store.patch({ tab });
    if (tab === 'discover') this.feedCanvas.scrollTop();
  }

  private syncNavIndicator(snap: boolean): void {
    const tab = this.store.get().tab;
    const btn = this.navBtns.get(tab);
    if (!btn) return;
    const y = btn.offsetTop;
    if (this.bridge) {
      if (snap || this.reducedMotion) this.bridge.e.spring_snap(SPRING_NAV, y);
      else {
        this.navInd.style.willChange = 'transform';
        this.bridge.e.spring_set(SPRING_NAV, y);
      }
      this.wake();
    } else {
      this.navInd.style.transform = `translate3d(0, ${y}px, 0)`;
    }
  }

  private toggleTheme(): void {
    haptic('light');
    const next = this.store.get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    syncTgHeader(next);
    this.store.patch({ theme: next });
  }

  private syncWallpaperPalette(force = false): void {
    if (!this.bridge) return;
    const st = this.store.get();
    const dlg = st.dialogs.find((d) => d.id === st.activePeerId);
    const isE2ee = dlg?.kind === 'secret';
    const key = `${st.theme}:${isE2ee ? 'e2ee' : 'cloud'}`;
    if (!force && key === this.lastWallpaperKey) return;
    this.lastWallpaperKey = key;
    const p = getPalette(st.theme);
    const c = isE2ee ? p.wallpaperE2ee : p.wallpaper;
    this.bridge.e.wallpaper_palette(
      c[0], c[1], c[2],
      c[3], c[4], c[5],
      c[6], c[7], c[8],
      c[9], c[10], c[11]
    );
    this.wake();
  }

  showToast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.dataset.show = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.dataset.show = '0';
    }, 2400);
  }

  private onStateChange(st: AppState, changed: Set<keyof AppState>): void {
    this.root.dataset.tab = st.tab;
    this.root.dataset.mobileChat = st.mobileChatOpen ? '1' : '0';

    if (changed.has('theme')) {
      clear(this.themeBtn);
      this.themeBtn.appendChild(icon(st.theme === 'dark' ? ICONS.sun : ICONS.moon, 19));
      this.syncWallpaperPalette(true);
      this.wake();
    }

    if (changed.has('tab')) {
      for (const [k, btn] of this.navBtns) btn.dataset.active = k === st.tab ? '1' : '0';
      this.sidebar.hidden = st.tab !== 'chats';
      this.feedWrap.hidden = st.tab !== 'discover';
      this.mobileTags.hidden = st.tab !== 'discover';
      this.chatWrap.hidden = st.tab !== 'chats';
      this.composerWrap.hidden = st.tab !== 'chats';
      this.profileView.hidden = st.tab !== 'profile';
      this.syncNavIndicator(this.lastRenderedTab === null);
      this.lastRenderedTab = st.tab;
      this.measureCanvases();
      requestAnimationFrame(() => this.measureCanvases());
      if (st.tab === 'chats') this.ensureSecretForActive();
      if (st.tab === 'profile') this.renderProfileView();
    }

    if (changed.has('dialogs')) {
      const u = totalUnread(st);
      this.unreadBadge.hidden = u <= 0;
      this.unreadBadge.textContent = u > 99 ? '99+' : String(u);
    }

    if (changed.has('dialogs') || changed.has('dialogFilter') || changed.has('dialogQuery') || changed.has('activePeerId') || changed.has('privacy')) {
      this.renderDialogs();
    }

    if (changed.has('tab') || changed.has('theme') || changed.has('activeTag') || changed.has('activePeerId') || changed.has('conn') || changed.has('secrets') || changed.has('transport') || changed.has('privacy')) {
      this.renderTopbar();
      this.syncWallpaperPalette();
    }

    if (changed.has('posts') || changed.has('activeTag')) {
      this.refreshFeed(changed.has('activeTag'));
    }

    if (changed.has('messages') || changed.has('activePeerId')) {
      const switched = this.lastRenderedPeer !== st.activePeerId;
      this.lastRenderedPeer = st.activePeerId;
      this.refreshChat(!switched, switched, switched);
      if (st.tab === 'chats') this.ensureSecretForActive();
    }

    if (changed.has('inspectorOpen')) {
      this.drawerWrap.dataset.open = st.inspectorOpen ? '1' : '0';
      if (st.inspectorOpen) this.renderInspector(true);
    } else if (st.inspectorOpen && (changed.has('wire') || changed.has('conn') || changed.has('metrics') || changed.has('authKeyId') || changed.has('consent'))) {
      this.renderInspector(changed.has('wire'));
    }

    if (changed.has('consent')) {
      const show = st.consent.updatedAt === null;
      if (show) {
        this.consentBar.hidden = false;
        requestAnimationFrame(() => { this.consentBar.dataset.show = '1'; });
      } else {
        this.consentBar.dataset.show = '0';
        window.setTimeout(() => {
          if (this.store.get().consent.updatedAt !== null) this.consentBar.hidden = true;
        }, 260);
      }
    }

    if (st.tab === 'profile' && (changed.has('profile') || changed.has('metrics') || changed.has('posts') || changed.has('messages') || changed.has('privacy') || changed.has('consent'))) {
      this.renderProfileView();
    }

    if (changed.has('toast') && st.toast) {
      this.showToast(st.toast);
    }
  }

  private filteredPosts(): Post[] {
    const st = this.store.get();
    if (st.activeTag === '全部') return st.posts;
    return st.posts.filter((p) => p.tag === st.activeTag);
  }

  private refreshFeed(animate: boolean): void {
    this.feedCanvas.setPosts(this.filteredPosts(), animate);
    if (animate) this.feedCanvas.scrollTop();
  }

  private refreshChat(animateNew: boolean, stickBottom: boolean, immediate: boolean): void {
    const st = this.store.get();
    const dlg = st.dialogs.find((d) => d.id === st.activePeerId);
    const list = st.messages[st.activePeerId] ?? [];
    this.chatCanvas.setMessages(list, dlg?.kind ?? 'secret', animateNew, stickBottom, immediate);
  }

  private ensureSecretForActive(): void {
    const st = this.store.get();
    if (st.conn !== 'ready') return;
    const dlg = st.dialogs.find((d) => d.id === st.activePeerId);
    if (dlg?.kind === 'secret' && !this.initializedSecrets.has(dlg.id) && !st.secrets[dlg.id]) {
      this.initializedSecrets.add(dlg.id);
      this.sendWorker({ type: 'init_secret', chatId: dlg.id });
    }
  }

  resetSecretInitCache(): void {
    this.initializedSecrets.clear();
    if (this.store.get().tab === 'chats') this.ensureSecretForActive();
  }

  private renderTopbar(): void {
    const st = this.store.get();
    clear(this.topbar);

    if (st.tab === 'discover') {
      const chips = el('div', { className: 'rb-chips rb-desktop-only', style: { flex: '1', minWidth: '0' } });
      clear(this.mobileTags);
      for (const tag of TAGS) {
        const mkChip = () =>
          el(
            'button',
            {
              className: 'rb-chip press',
              'data-active': st.activeTag === tag ? '1' : '0',
              onClick: () => this.store.patch({ activeTag: tag }),
            },
            tag
          );
        chips.appendChild(mkChip());
        this.mobileTags.appendChild(mkChip());
      }

      const spacer = el('div', { className: 'rb-mobile-only', style: { flex: '1' } });
      const pill = this.buildProtoPill(st);
      const themeTopBtn = el(
        'button',
        {
          className: 'rb-icon-btn rb-mobile-only press',
          style: { flex: '0 0 auto' },
          title: '切换日间/暗夜主题',
          'aria-label': '切换主题',
          onClick: () => this.toggleTheme(),
        },
        icon(st.theme === 'dark' ? ICONS.sun : ICONS.moon, 17)
      );
      const promoBtn = el(
        'button',
        {
          className: 'rb-btn-soft press',
          style: { flex: '0 0 auto', padding: '0 10px' },
          title: '生成 X / Telegram 推广名片',
          'aria-label': '推广卡',
          onClick: () => this.openProfileShareModal(),
        },
        icon(ICONS.share, 15),
        el('span', { className: 'rb-desktop-only' }, '推广卡')
      );
      const pubBtn = el(
        'button',
        {
          className: 'rb-btn-primary rb-desktop-only press',
          style: { flex: '0 0 auto' },
          onClick: () => this.openComposeModal(),
        },
        icon(ICONS.plus, 16, 2.2),
        el('span', null, '发布')
      );

      this.topbar.append(el('span', { className: 'rb-wordmark' }, 'Ribbon'), chips, spacer, pill, themeTopBtn, promoBtn, pubBtn);
      return;
    }

    if (st.tab === 'chats') {
      const dlg = st.dialogs.find((d) => d.id === st.activePeerId);
      if (!dlg) return;
      const isE2ee = dlg.kind === 'secret';
      const meta = st.secrets[dlg.id];

      const back = el(
        'button',
        {
          className: 'rb-icon-btn rb-back-btn press',
          'aria-label': '返回会话列表',
          onClick: () => this.store.patch({ mobileChatOpen: false }),
        },
        icon(ICONS.back, 20)
      );

      const av = el(
        'div',
        { className: 'rb-avatar', style: { width: '38px', height: '38px', flex: '0 0 38px', background: dlg.avatarColor, fontSize: '14px' } },
        dlg.avatarChar
      );

      const subText = isE2ee
        ? meta
          ? `1v1 端到端加密 · 指纹 ${meta.fingerprintHex.slice(0, 8).toUpperCase()}${meta.ttlSeconds ? ` · ⏱${meta.ttlSeconds}s` : ''}`
          : '1v1 私密聊天 · 正在协商 2048-bit DH 密钥…'
        : dlg.membersText;

      const info = el(
        'button',
        {
          style: { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left' },
          title: isE2ee ? '点击查看 1v1 E2EE 安全指纹与阅后即焚' : '云端加密频道/群组信息',
          onClick: () => {
            if (isE2ee) this.openE2eeModal(dlg);
            else this.showToast('频道/群组采用 MTProto 2.0 传输加密 + 云端静态加密，支持多端同步');
          },
        },
        el(
          'div',
          { className: isE2ee ? 'rb-dlg-name e2ee' : 'rb-dlg-name', style: { fontSize: '15px' } },
          isE2ee ? icon(ICONS.lock, 14, 2.2) : null,
          dlg.name
        ),
        el('div', { style: { fontSize: '12px', color: isE2ee ? 'var(--e2ee)' : 'var(--text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' } }, subText)
      );

      let secBtn: HTMLButtonElement;
      if (isE2ee) {
        const mini = el('canvas', { style: { borderRadius: '4px' } });
        if (meta) renderIdenticon(mini, meta.identiconHex, 18, 'e2ee');
        secBtn = el(
          'button',
          {
            className: 'rb-btn-e2ee press',
            title: '查看 1v1 E2EE 指纹、密钥轮换与阅后即焚',
            onClick: () => this.openE2eeModal(dlg),
          },
          meta ? mini : icon(ICONS.lock, 15, 2.1),
          el('span', null, 'E2EE')
        );
      } else {
        secBtn = el(
          'button',
          {
            className: 'rb-btn-soft press',
            onClick: () => this.showToast('频道/群组采用 MTProto 2.0 传输加密 + 云端静态加密，支持多端同步'),
          },
          icon(ICONS.cloud, 15),
          el('span', null, '云端加密')
        );
      }

      const wireBtn = el(
        'button',
        {
          className: 'rb-icon-btn press',
          title: '查看实时 MTProto 2.0 加密帧',
          onClick: () => this.store.patch({ inspectorOpen: !st.inspectorOpen }),
        },
        icon(ICONS.activity, 18)
      );

      this.topbar.append(back, av, info, secBtn, wireBtn);
      return;
    }

    // Profile topbar
    this.topbar.append(
      el('span', { className: 'rb-wordmark' }, '我的 & 推广中心'),
      el('div', { style: { flex: '1' } }),
      this.buildProtoPill(st),
      el(
        'button',
        { className: 'rb-btn-soft press', onClick: () => this.toggleTheme() },
        icon(st.theme === 'dark' ? ICONS.sun : ICONS.moon, 15),
        st.theme === 'dark' ? '日间' : '暗夜'
      )
    );
  }

  private buildProtoPill(st: AppState): HTMLButtonElement {
    const base =
      st.conn === 'ready'
        ? st.transport === 'websocket'
          ? 'MTProto 2.0 · WS'
          : 'MTProto 2.0'
        : st.conn === 'handshaking'
        ? 'DH 握手中…'
        : '启动中…';
    const label = st.privacy.ephemeralMode ? `${base} · 无痕` : base;
    const dotColor = st.conn === 'ready' ? '#22c55e' : '#f59e0b';
    return el(
      'button',
      {
        className: 'rb-proto-pill press',
        title: '点击查看实时 MTProto 2.0 + TL 报文',
        onClick: () => this.store.patch({ inspectorOpen: !st.inspectorOpen }),
      },
      el('span', { className: 'rb-proto-dot', style: { background: dotColor } }),
      label
    );
  }

  private renderDialogs(): void {
    const st = this.store.get();
    const filterButtons = this.sidebar.querySelectorAll<HTMLButtonElement>('[data-filter]');
    filterButtons.forEach((b) => {
      b.dataset.active = b.dataset.filter === st.dialogFilter ? '1' : '0';
    });

    const q = st.dialogQuery.trim().toLowerCase();
    const items = st.dialogs
      .filter((d) => {
        if (st.dialogFilter === 'secret' && d.kind !== 'secret') return false;
        if (st.dialogFilter === 'cloud' && d.kind === 'secret') return false;
        if (q && !d.name.toLowerCase().includes(q) && !d.handle.toLowerCase().includes(q) && !d.lastText.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.lastDate - a.lastDate);

    clear(this.dialogList);
    for (const d of items) {
      const isE2ee = d.kind === 'secret';
      const row = el(
        'button',
        {
          className: 'rb-dialog press',
          role: 'listitem',
          'data-active': d.id === st.activePeerId ? '1' : '0',
          onClick: () => this.selectDialog(d.id),
        },
        el(
          'div',
          { className: 'rb-avatar', style: { background: d.avatarColor } },
          d.avatarChar,
          d.online ? el('span', { className: 'rb-dot-online' }) : null
        ),
        el(
          'div',
          { className: 'rb-dlg-body' },
          el(
            'div',
            { className: 'rb-dlg-top' },
            el(
              'span',
              { className: isE2ee ? 'rb-dlg-name e2ee' : 'rb-dlg-name' },
              isE2ee
                ? icon(ICONS.lock, 13, 2.2)
                : d.kind === 'channel'
                ? icon(ICONS.megaphone, 13, 2)
                : icon(ICONS.cloud, 13, 2),
              d.name
            ),
            el('span', { className: 'rb-dlg-time' }, formatClock(d.lastDate))
          ),
          el(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
            el('span', { className: 'rb-dlg-sub', style: { flex: '1' } }, isE2ee && st.privacy.hidePreviewInList ? '🔒 端到端加密消息' : d.lastText),
            d.unread > 0 ? el('span', { className: 'rb-dlg-unread' }, String(d.unread)) : null
          )
        )
      );
      this.dialogList.appendChild(row);
    }
  }

  selectDialog(peerId: number): void {
    haptic('light');
    const st = this.store.get();
    const dialogs = st.dialogs.map((d) => (d.id === peerId ? { ...d, unread: 0 } : d));
    this.store.patch({ activePeerId: peerId, mobileChatOpen: true, dialogs });
    this.composerInput.focus();
  }

  private autoSizeComposer(): void {
    this.composerInput.style.height = 'auto';
    this.composerInput.style.height = `${Math.min(112, Math.max(28, this.composerInput.scrollHeight))}px`;
  }

  private handleSendMessage(): void {
    const text = this.composerInput.value.trim();
    if (!text) return;
    haptic('light');
    this.composerInput.value = '';
    this.autoSizeComposer();

    const st = this.store.get();
    const dlg = st.dialogs.find((d) => d.id === st.activePeerId);
    if (!dlg) return;

    const rid = randomIdStr();
    const nowSec = Math.floor(Date.now() / 1000);
    const ttl = dlg.kind === 'secret' ? st.secrets[dlg.id]?.ttlSeconds ?? 0 : 0;
    const optimistic: ChatMessage = {
      id: `tmp-${rid}`,
      randomId: rid,
      peerId: dlg.id,
      sender: st.profile.displayName,
      isOut: true,
      text,
      date: nowSec,
      status: 'sending',
      ttl: ttl > 0 ? ttl : undefined,
      expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : undefined,
    };

    const prev = st.messages[dlg.id] ?? [];
    const dialogs = st.dialogs.map((d) =>
      d.id === dlg.id ? { ...d, lastText: text, lastDate: nowSec } : d
    );
    this.store.patch({
      messages: { ...st.messages, [dlg.id]: [...prev, optimistic] },
      dialogs,
    });

    // Advance Telegram-style animated gradient wallpaper smoothly on every sent message!
    this.bridge?.e.wallpaper_advance();
    this.wake();

    // Local-First persistence + optimistic outbox queue (skipped in RAM-only ephemeral mode)
    if (!st.privacy.ephemeralMode) {
      void localDb.saveMessage(optimistic);
      void localDb.enqueueOutbox({
        randomId: rid,
        peerId: dlg.id,
        kind: dlg.kind === 'secret' ? 'secret' : 'cloud',
        text,
        createdAt: Date.now(),
      });
    }

    if (dlg.kind === 'secret') {
      this.sendWorker({ type: 'send_secret', chatId: dlg.id, randomId: rid, text });
    } else {
      this.sendWorker({
        type: 'send_cloud',
        peerId: dlg.id,
        randomId: rid,
        sender: st.profile.displayName,
        text,
        replyTo: '0',
      });
    }
  }

  private toggleLike(post: Post, x: number, y: number): void {
    haptic('light');
    const liked = !post.liked;
    const updated: Post = { ...post, liked, likes: post.likes + (liked ? 1 : -1) };
    const st = this.store.get();
    const posts = st.posts.map((p) => (p.id === post.id ? updated : p));
    this.store.patch({ posts });
    if (!st.privacy.ephemeralMode) void localDb.savePost(updated);
    if (liked && this.bridge) {
      this.bridge.e.particles_burst(x, y, 14, 0);
      this.wake();
    }
  }

  private toggleReaction(msg: ChatMessage, x: number, y: number): void {
    haptic('light');
    const liked = !msg.liked;
    const updated = { ...msg, liked };
    const st = this.store.get();
    const list = (st.messages[msg.peerId] ?? []).map((m) => (m.id === msg.id ? updated : m));
    this.store.patch({ messages: { ...st.messages, [msg.peerId]: list } });
    if (!st.privacy.ephemeralMode) void localDb.saveMessage(updated);
    if (liked && this.bridge) {
      this.bridge.e.particles_burst(x, y, 12, 0);
      this.wake();
    }
  }

  private sweepExpiredMessages(): void {
    const st = this.store.get();
    const now = Date.now();
    let changed = false;
    let hasActiveTtl = false;
    const nextMessages: Record<number, ChatMessage[]> = { ...st.messages };
    for (const [pidStr, list] of Object.entries(st.messages)) {
      const pid = Number(pidStr);
      const kept: ChatMessage[] = [];
      for (const m of list) {
        if (m.expiresAt) {
          if (m.expiresAt <= now) {
            changed = true;
            void localDb.deleteMessage(m.id);
            continue;
          }
          hasActiveTtl = true;
        }
        kept.push(m);
      }
      if (kept.length !== list.length) nextMessages[pid] = kept;
    }
    if (changed) {
      this.store.patch({ messages: nextMessages });
      this.showToast('⏱ 阅后即焚消息已从本地销毁');
    } else if (hasActiveTtl && st.tab === 'chats') {
      this.wake();
    }
  }

  // --- Modals (driven by Wasm RK4 Spring::sheet) ---

  private openModal(content: Node[]): void {
    clear(this.modalBox);
    content.forEach((n) => this.modalBox.appendChild(n));
    this.modalOpen = true;
    this.consentBar.dataset.show = '0';
    this.backdrop.hidden = false;
    this.backdrop.dataset.open = '1';
    if (this.bridge && !this.reducedMotion) {
      this.modalBox.style.willChange = 'transform, opacity';
      this.bridge.e.spring_snap(SPRING_MODAL, 0.02);
      this.bridge.e.spring_set(SPRING_MODAL, 1);
      this.backdrop.style.opacity = '0.02';
      this.modalBox.style.opacity = '0.02';
      this.wake();
    } else {
      this.modalBox.style.transform = 'none';
      this.modalBox.style.opacity = '1';
      this.backdrop.style.opacity = '1';
    }
  }

  private closeModal(): void {
    this.modalOpen = false;
    if (this.store.get().consent.updatedAt === null) {
      this.consentBar.hidden = false;
      this.consentBar.dataset.show = '1';
    }
    this.backdrop.dataset.open = '0';
    if (this.bridge && !this.reducedMotion) {
      this.bridge.e.spring_set(SPRING_MODAL, 0);
      this.wake();
    } else {
      this.backdrop.style.opacity = '0';
      this.backdrop.hidden = true;
      clear(this.modalBox);
    }
  }

  async openPrivacy(tab: PrivacyTab = 'policy'): Promise<void> {
    const mod = await import('./privacy');
    mod.openPrivacyModal(
      {
        showModal: (nodes) => this.openModal(nodes),
        closeModal: () => this.closeModal(),
        toast: (text) => this.showToast(text),
        onClearedSecrets: () => {
          const st = this.store.get();
          const seeds = seedMessages();
          const nextMsgs: Record<number, ChatMessage[]> = { ...st.messages };
          for (const d of st.dialogs) {
            if (d.kind === 'secret') {
              nextMsgs[d.id] = (seeds[d.id] ?? []).filter((m) => m.isSystem);
            }
          }
          const nextDialogs = st.dialogs.map((d) =>
            d.kind === 'secret' ? { ...d, lastText: '本地私密记录已清空', unread: 0 } : d
          );
          this.store.patch({ messages: nextMsgs, dialogs: nextDialogs });
        },
      },
      this.store,
      tab
    );
  }

  openPostModal(post: Post, startInShare: boolean): void {
    const shareUrl = makeShareUrl({ post: post.id, invite: this.store.get().profile.inviteCode });
    const header = el(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' } },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
        el('div', { className: 'rb-avatar', style: { width: '36px', height: '36px', flex: '0 0 36px', background: post.avatarColor || 'var(--accent)', fontSize: '13px' } }, post.author.slice(0, 1)),
        el(
          'div',
          null,
          el('div', { style: { fontWeight: '700', fontSize: '14px' } }, post.author),
          el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, `${post.handle} · ${post.tag}`)
        )
      ),
      el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => this.closeModal() }, icon(ICONS.close, 19))
    );

    const body = el('div', { className: 'rb-grid-2' });
    const artCanvas = el('canvas', { style: { width: '100%', aspectRatio: '4 / 5', borderRadius: '16px', display: 'block' } });
    artCanvas.width = 560;
    artCanvas.height = 700;
    const actx = artCanvas.getContext('2d')!;
    const drawArt = () => drawPostArtwork(actx, post, 0, 0, 560, 700, drawArt);
    drawArt();

    const sharePreview = el('canvas', { style: { width: '100%', borderRadius: '14px', border: '1px solid var(--line)', display: 'block' } });
    let format: ShareFormat = 'landscape';
    const redrawShare = () => {
      void loadShareCard().then((sc) => sc.renderPostShareCard(sharePreview, post, shareUrl, format));
    };

    const detailPane = el(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      el('h2', { style: { margin: '0', fontSize: '19px', lineHeight: '1.3' } }, post.title),
      el('p', { style: { margin: '0', color: 'var(--text-2)', lineHeight: '1.6', userSelect: 'text' } }, post.caption),
      el(
        'div',
        { style: { fontSize: '11.5px', color: 'var(--text-3)', display: 'flex', alignItems: 'center', gap: '6px' } },
        icon(ICONS.shield, 14),
        'SFW 友好社区内容 · 云端 MTProto 2.0 同步'
      ),
      el('div', { style: { flex: '1' } }),
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
        el(
          'button',
          {
            className: 'rb-btn-e2ee press',
            onClick: () => {
              this.closeModal();
              this.store.patch({ tab: 'chats' });
              this.selectDialog(post.peerId);
            },
          },
          icon(ICONS.lock, 15),
          '私聊 TA (1v1 E2EE)'
        ),
        el(
          'button',
          {
            className: 'rb-btn-primary press',
            onClick: () => showShareMode(),
          },
          icon(ICONS.share, 15),
          '生成 X / TG 推广卡'
        ),
        el(
          'button',
          {
            className: 'rb-btn-soft press',
            onClick: () => {
              this.toggleLike(post, 300, 300);
              this.closeModal();
              this.showToast(post.liked ? '已取消喜欢' : '已点赞 ♥');
            },
          },
          icon(ICONS.heart, 15, 1.9, post.liked ? 'currentColor' : 'none'),
          String(post.likes)
        )
      )
    );

    const shareText = `${post.title} — 来 Ribbon 丝带社区看更多穿搭与妆教（MTProto 2.0 · 1v1 默认 E2EE）🎀`;
    const shareBox = el(
      'div',
      { hidden: true, style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' } },
        el('strong', null, '一键导出 X / Telegram 高清推广海报'),
        el(
          'div',
          { style: { display: 'flex', gap: '6px' } },
          el('button', {
            className: 'rb-chip press',
            'data-active': '1',
            onClick: (e: Event) => {
              format = 'landscape';
              (e.currentTarget as HTMLElement).dataset.active = '1';
              ((e.currentTarget as HTMLElement).nextElementSibling as HTMLElement).dataset.active = '0';
              redrawShare();
            },
          }, '1200×630 横版'),
          el('button', {
            className: 'rb-chip press',
            onClick: (e: Event) => {
              format = 'portrait';
              (e.currentTarget as HTMLElement).dataset.active = '1';
              ((e.currentTarget as HTMLElement).previousElementSibling as HTMLElement).dataset.active = '0';
              redrawShare();
            },
          }, '900×1125 竖版')
        )
      ),
      sharePreview,
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
        el('button', {
          className: 'rb-btn-primary press',
          onClick: () => {
            void loadShareCard().then((sc) => {
              sc.downloadCanvasPng(sharePreview, `ribbon-post-${post.id}-${format}.png`);
              this.showToast('已下载高清推广卡片 PNG');
            });
          },
        }, icon(ICONS.download, 15), '下载 PNG'),
        el('button', {
          className: 'rb-btn-soft press',
          onClick: () => void loadShareCard().then((sc) => sc.shareToX(shareText, shareUrl)),
        }, '发到 X (Twitter)'),
        el('button', {
          className: 'rb-btn-soft press',
          onClick: () => void loadShareCard().then((sc) => sc.shareToTelegram(shareText, shareUrl)),
        }, '发到 Telegram'),
        el('button', {
          className: 'rb-btn-soft press',
          onClick: async () => {
            await navigator.clipboard?.writeText(shareUrl).catch(() => {});
            this.showToast('已复制分享链接');
          },
        }, icon(ICONS.copy, 15), '复制链接')
      )
    );

    const showShareMode = () => {
      body.style.display = 'none';
      shareBox.hidden = false;
      redrawShare();
    };

    body.append(artCanvas, detailPane);
    if (startInShare) showShareMode();
    this.openModal([header, body, shareBox]);
  }

  private openProfileShareModal(): void {
    const p = this.store.get().profile;
    const url = makeShareUrl({ invite: p.inviteCode });
    const cv = el('canvas', { style: { width: '100%', aspectRatio: '1200 / 630', borderRadius: '14px', border: '1px solid var(--line)', display: 'block', marginBottom: '12px' } });
    void loadShareCard().then((sc) => sc.renderProfileShareCard(cv, p, url));
    const text = `来 Ribbon 丝带社区找 ${p.displayName} 玩吧！邀请码 ${p.inviteCode} · Rust/Wasm 极速秒开 + 1v1 默认 E2EE 🎀`;
    this.openModal([
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
        el('strong', { style: { fontSize: '16px' } }, '我的 X / Telegram 邀请推广卡'),
        el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => this.closeModal() }, icon(ICONS.close, 19))
      ),
      cv,
      el(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
        el('button', { className: 'rb-btn-primary press', onClick: () => void loadShareCard().then((sc) => { sc.downloadCanvasPng(cv, `ribbon-invite-${p.inviteCode}.png`); this.showToast('已下载邀请卡片 PNG'); }) }, icon(ICONS.download, 15), '下载 PNG'),
        el('button', { className: 'rb-btn-soft press', onClick: () => void loadShareCard().then((sc) => sc.shareToX(text, url)) }, '发到 X'),
        el('button', { className: 'rb-btn-soft press', onClick: () => void loadShareCard().then((sc) => sc.shareToTelegram(text, url)) }, '发到 Telegram'),
        el('button', { className: 'rb-btn-soft press', onClick: async () => { await navigator.clipboard?.writeText(url).catch(() => {}); this.showToast('已复制邀请链接'); } }, icon(ICONS.copy, 15), '复制链接')
      ),
    ]);
  }

  private openComposeModal(): void {
    let selectedPalette = 0;
    let uploadedDataUrl: string | undefined;

    const titleIn = el('input', { className: 'rb-input', placeholder: '例如：奶油樱粉双马尾 OOTD', maxLength: 48 });
    const tagSel = el('select', { className: 'rb-input' }, ...TAGS.slice(1).map((t) => el('option', { value: t }, t)));
    const capIn = el('textarea', { className: 'rb-input', rows: 3, placeholder: '分享穿搭思路、妆容细节或发饰配色（请保持 SFW 友好内容）…', maxLength: 320 });
    const statusNote = el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, '可选：上传本地图片，或直接选用下方编辑风配色海报');

    const fileIn = el('input', {
      type: 'file',
      accept: 'image/*',
      style: { fontSize: '12px' },
      onChange: () => {
        const file = fileIn.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
          this.showToast('图片超过 10 MB 限制，请选择更小的文件');
          fileIn.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const max = 720;
            const sc = Math.min(1, max / Math.max(img.width, img.height));
            const cv = document.createElement('canvas');
            cv.width = Math.round(img.width * sc);
            cv.height = Math.round(img.height * sc);
            cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
            uploadedDataUrl = cv.toDataURL('image/jpeg', 0.84);
            fileIn.value = '';
            const where = this.store.get().privacy.ephemeralMode ? '无痕模式仅存内存' : '仅存本地 IndexedDB';
            statusNote.textContent = `已压缩并剥离 EXIF/GPS（${cv.width}×${cv.height}）· ${where}`;
          };
          img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
      },
    });

    const swatchRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } });
    ART_PALETTES.forEach((ap, i) => {
      const btn = el('button', {
        className: 'press',
        title: ap.name,
        style: {
          width: '32px',
          height: '32px',
          borderRadius: '10px',
          background: `linear-gradient(135deg, ${ap.bgA}, ${ap.accent})`,
          border: i === 0 ? '2px solid var(--text)' : '1px solid var(--line)',
        },
        onClick: () => {
          selectedPalette = i;
          Array.from(swatchRow.children).forEach((c, idx) => {
            (c as HTMLElement).style.border = idx === i ? '2px solid var(--text)' : '1px solid var(--line)';
          });
        },
      });
      swatchRow.appendChild(btn);
    });

    const submit = () => {
      const title = titleIn.value.trim();
      if (!title) {
        this.showToast('请先填写标题');
        return;
      }
      const st = this.store.get();
      const rid = randomIdStr();
      const aspect = uploadedDataUrl ? 1.15 : [1.22, 1.0, 1.3][st.posts.length % 3];
      const post: Post = {
        id: `local-${rid}`,
        author: st.profile.displayName,
        handle: st.profile.handle,
        avatarColor: 'linear-gradient(135deg,#e84c88,#9333ea)',
        title,
        caption: capIn.value.trim() || '欢迎交流穿搭灵感与配色建议 🎀',
        tag: tagSel.value,
        palette: selectedPalette,
        aspect,
        likes: 1,
        liked: true,
        date: Math.floor(Date.now() / 1000),
        peerId: 2001,
        imageDataUrl: uploadedDataUrl,
        pending: true,
      };
      this.store.patch({ tab: 'discover', activeTag: '全部', posts: [post, ...st.posts] });
      if (!st.privacy.ephemeralMode) void localDb.savePost(post);
      this.sendWorker({
        type: 'create_post',
        randomId: rid,
        author: post.author,
        handle: post.handle,
        title: post.title,
        caption: post.caption,
        tag: post.tag,
        palette: post.palette,
        aspect: Math.round(post.aspect * 100),
      });
      this.closeModal();
      this.showToast('已乐观发布并经 MTProto 2.0 同步至云端 ✨');
    };

    this.openModal([
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
        el('strong', { style: { fontSize: '16px' } }, '发布新灵感'),
        el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => this.closeModal() }, icon(ICONS.close, 19))
      ),
      el('div', { className: 'rb-field' }, el('label', null, '标题'), titleIn),
      el('div', { className: 'rb-field' }, el('label', null, '分类标签'), tagSel),
      el('div', { className: 'rb-field' }, el('label', null, '灵感说明'), capIn),
      el('div', { className: 'rb-field' }, el('label', null, '封面风格 / 本地图片'), swatchRow, fileIn, statusNote),
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' } },
        el('button', { className: 'rb-btn-soft press', onClick: () => this.closeModal() }, '取消'),
        el('button', { className: 'rb-btn-primary press', onClick: submit }, '立即发布')
      ),
    ]);
    titleIn.focus();
  }

  private openE2eeModal(dlg: Dialog): void {
    const st = this.store.get();
    const meta = st.secrets[dlg.id];
    const msgs = st.messages[dlg.id] ?? [];
    const lastCt = [...msgs].reverse().find((m) => m.ciphertextHex)?.ciphertextHex;

    const ident = el('canvas', { style: { borderRadius: '20px', border: '1px solid var(--line)', display: 'block', margin: '0 auto' } });
    if (meta) renderIdenticon(ident, meta.identiconHex, 168, 'e2ee');

    const fpFormatted = meta
      ? meta.identiconHex.slice(0, 64).toUpperCase().match(/.{1,4}/g)?.join(' ') ?? ''
      : '等待 2048-bit DH 握手完成…';

    const ttlOptions = [
      { v: 0, l: '关闭' },
      { v: 10, l: '10 秒' },
      { v: 30, l: '30 秒' },
      { v: 300, l: '5 分钟' },
    ];
    const ttlRow = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } });
    for (const o of ttlOptions) {
      ttlRow.appendChild(
        el(
          'button',
          {
            className: 'rb-chip press',
            'data-active': (meta?.ttlSeconds ?? 0) === o.v ? '1' : '0',
            onClick: () => {
              this.sendWorker({ type: 'set_ttl', chatId: dlg.id, ttlSeconds: o.v });
              if (meta) {
                this.store.patch({
                  secrets: { ...this.store.get().secrets, [dlg.id]: { ...meta, ttlSeconds: o.v } },
                });
              }
              this.closeModal();
              this.showToast(o.v === 0 ? '已关闭阅后即焚' : `已设置阅后即焚：${o.l}`);
            },
          },
          o.l
        )
      );
    }

    this.openModal([
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--e2ee)', fontWeight: '700', fontSize: '16px' } },
          icon(ICONS.lock, 18, 2.2),
          `1v1 端到端加密 · ${dlg.name}`
        ),
        el('button', { className: 'rb-icon-btn press', 'aria-label': '关闭', onClick: () => this.closeModal() }, icon(ICONS.close, 19))
      ),
      el(
        'div',
        { className: 'rb-grid-2', style: { alignItems: 'center' } },
        el(
          'div',
          { style: { textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '10px' } },
          ident,
          el('div', { style: { fontSize: '11.5px', color: 'var(--text-2)' } }, '若此 12×12 视觉指纹与对方设备一致，即确保无中间人窃听。'),
          el('code', { style: { fontFamily: 'var(--mono)', fontSize: '10.5px', color: 'var(--text-2)', wordBreak: 'break-all', userSelect: 'text', background: 'var(--surface-2)', padding: '8px', borderRadius: '10px' } }, fpFormatted)
        ),
        el(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
          el(
            'div',
            { className: 'rb-card', style: { padding: '12px', background: 'var(--surface-2)' } },
            el('div', { style: { fontSize: '12px', color: 'var(--text-2)' } }, '加密协议栈'),
            el('div', { style: { fontWeight: '700', fontSize: '13px', marginTop: '2px' } }, 'MODP-2048 DH + 双层 AES-256-IGE'),
            el('div', { style: { fontSize: '12px', color: 'var(--text-2)', marginTop: '8px' } }, `PFS 前向保密计数：${meta?.messagesSinceRekey ?? 0} / 100 条（已轮换 ${meta?.rekeyCount ?? 0} 次）`),
            el('div', { style: { fontSize: '12px', color: 'var(--e2ee)', marginTop: '4px' } }, '服务器仅盲中继密文 · 明文绝不落云端')
          ),
          el(
            'div',
            null,
            el('div', { style: { fontSize: '12px', fontWeight: '600', color: 'var(--text-2)', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '5px' } }, icon(ICONS.timer, 14), '阅后即焚定时（TTL）'),
            ttlRow
          ),
          lastCt
            ? el(
                'div',
                null,
                el('div', { style: { fontSize: '11.5px', color: 'var(--text-2)', marginBottom: '4px' } }, '最近一条消息内层密文（服务器所见）：'),
                el('code', { style: { display: 'block', fontFamily: 'var(--mono)', fontSize: '10.5px', padding: '7px 9px', borderRadius: '8px', background: 'var(--surface-2)', color: 'var(--text-2)', wordBreak: 'break-all', userSelect: 'text' } }, lastCt)
              )
            : null,
          el(
            'button',
            {
              className: 'rb-btn-e2ee press',
              onClick: () => {
                this.sendWorker({ type: 'rekey_secret', chatId: dlg.id });
                this.bridge?.e.particles_burst(240, 200, 18, 1);
                this.wake();
                this.closeModal();
                this.showToast('已发起 2048-bit DH 前向保密密钥轮换 🔐');
              },
            },
            icon(ICONS.refresh, 15),
            '立即轮换 E2EE 密钥 (PFS)'
          )
        )
      ),
    ]);
  }

  private renderProfileView(): void {
    const st = this.store.get();
    const p = st.profile;
    const url = makeShareUrl({ invite: p.inviteCode });
    clear(this.profileView);

    const wrap = el('div', { style: { maxWidth: '820px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' } });

    const preview = el('canvas', { style: { width: '100%', aspectRatio: '1200 / 630', borderRadius: '16px', border: '1px solid var(--line)', display: 'block', background: 'var(--surface-2)' } });
    void loadShareCard().then((sc) => sc.renderProfileShareCard(preview, p, url));

    const nameIn = el('input', { className: 'rb-input', value: p.displayName, maxLength: 24 });
    const handleIn = el('input', { className: 'rb-input', value: p.handle, maxLength: 28 });
    const bioIn = el('input', { className: 'rb-input', value: p.bio, maxLength: 90 });
    const codeIn = el('input', { className: 'rb-input', value: p.inviteCode, maxLength: 18 });

    const saveProfile = () => {
      const next = {
        displayName: nameIn.value.trim() || p.displayName,
        handle: handleIn.value.trim() || p.handle,
        bio: bioIn.value.trim() || p.bio,
        inviteCode: codeIn.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || p.inviteCode,
      };
      this.store.patch({ profile: next });
      if (!this.store.get().privacy.ephemeralMode) {
        void localDb.saveProfile(next);
        this.showToast('资料已保存并更新本地 IndexedDB');
      } else {
        this.showToast('无痕模式：资料仅在本次会话内存中更新');
      }
    };

    const shareText = `来 Ribbon 丝带社区找 ${p.displayName} 玩吧！邀请码 ${p.inviteCode} · MTProto 2.0 + 1v1 默认 E2EE 🎀`;

    const benchOut = el('span', { style: { fontFamily: 'var(--mono)', fontSize: '12px', color: 'var(--text-2)' } });
    let totalMsgs = 0;
    let e2eeMsgs = 0;
    for (const d of st.dialogs) {
      const n = (st.messages[d.id] ?? []).filter((m) => !m.isSystem).length;
      totalMsgs += n;
      if (d.kind === 'secret') e2eeMsgs += n;
    }

    wrap.append(
      el(
        'div',
        { className: 'rb-card' },
        el('h3', { style: { margin: '0 0 12px', fontSize: '16px' } }, 'X / Telegram 社交裂变推广卡'),
        preview,
        el(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' } },
          el('button', { className: 'rb-btn-primary press', onClick: () => void loadShareCard().then((sc) => { sc.downloadCanvasPng(preview, `ribbon-card-${p.inviteCode}.png`); this.showToast('已下载推广名片 PNG'); }) }, icon(ICONS.download, 15), '下载 PNG'),
          el('button', { className: 'rb-btn-soft press', onClick: () => void loadShareCard().then((sc) => sc.shareToX(shareText, url)) }, '分享到 X'),
          el('button', { className: 'rb-btn-soft press', onClick: () => void loadShareCard().then((sc) => sc.shareToTelegram(shareText, url)) }, '分享到 Telegram'),
          el('button', { className: 'rb-btn-soft press', onClick: async () => { await navigator.clipboard?.writeText(url).catch(() => {}); this.showToast('已复制邀请链接'); } }, icon(ICONS.copy, 15), '复制邀请链接')
        )
      ),
      el(
        'div',
        { className: 'rb-card' },
        el('h3', { style: { margin: '0 0 12px', fontSize: '16px' } }, '个人名片设置'),
        el(
          'div',
          { className: 'rb-grid-2' },
          el('div', { className: 'rb-field' }, el('label', null, '昵称'), nameIn),
          el('div', { className: 'rb-field' }, el('label', null, 'X / TG 账号 Handle'), handleIn)
        ),
        el('div', { className: 'rb-field' }, el('label', null, '简介'), bioIn),
        el(
          'div',
          { style: { display: 'flex', alignItems: 'flex-end', gap: '10px' } },
          el('div', { className: 'rb-field', style: { flex: '1', marginBottom: '0' } }, el('label', null, '专属邀请码'), codeIn),
          el('button', { className: 'rb-btn-primary press', onClick: saveProfile }, '保存并刷新卡片')
        )
      ),
      el(
        'div',
        { className: 'rb-card' },
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' } },
          el('span', { style: { color: 'var(--e2ee)', display: 'inline-flex' } }, icon(ICONS.shield, 18, 2.1)),
          el('h3', { style: { margin: '0', fontSize: '16px' } }, '隐私与数据最小化（Telegram 级）')
        ),
        el('p', { style: { margin: '0 0 12px', fontSize: '12.5px', color: 'var(--text-2)' } },
          `0 追踪 Cookie · 0 第三方埋点 · ${st.privacy.ephemeralMode ? '无痕模式已开启（仅内存）' : `本地保留期：${st.privacy.retentionDays === 0 ? '手动清理' : `${st.privacy.retentionDays} 天`}`} · ${st.consent.localPerf ? '本地性能诊断已开启（仅内存）' : '本地性能诊断已关闭'}`
        ),
        el(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
          el('button', { className: 'rb-btn-e2ee press', onClick: () => void this.openPrivacy('policy') }, '隐私政策'),
          el('button', { className: 'rb-btn-soft press', onClick: () => void this.openPrivacy('cookies') }, 'Cookie 与埋点审计'),
          el('button', { className: 'rb-btn-soft press', onClick: () => void this.openPrivacy('data') }, '数据最小化 / 导出 / 彻底抹除')
        )
      ),
      el(
        'div',
        { className: 'rb-card' },
        el('h3', { style: { margin: '0 0 10px', fontSize: '16px' } }, '原生引擎与响应时间诊断'),
        el(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px', fontSize: '13px' } },
          this.statTile('运行环境', runtimeLabel()),
          this.statTile('physics.wasm', `${st.metrics.physicsWasmMs} ms`),
          this.statTile('mtproto.wasm', st.metrics.mtprotoWasmMs ? `${st.metrics.mtprotoWasmMs} ms` : '后台加载中'),
          this.statTile('DH 握手', `${st.metrics.handshakeMs} ms`),
          this.statTile('IndexedDB 恢复', `${st.metrics.idbMs} ms`),
          this.statTile('FCP / INP', st.consent.localPerf ? `${st.metrics.fcpMs || '—'} / ${st.metrics.inpMs >= 0 ? st.metrics.inpMs : '—'} ms` : '未开启（点击上方）'),
          this.statTile('本地 1v1 E2EE 消息', `${e2eeMsgs} 条`),
          this.statTile('云端 / 全部消息', `${totalMsgs - e2eeMsgs} / ${totalMsgs} 条`)
        ),
        isTauri()
          ? el(
              'div',
              { style: { marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
              el('button', {
                className: 'rb-btn-soft press',
                onClick: async () => {
                  const res = await invokeTauri<string>('native_tl_benchmark', { iterations: 20000 });
                  benchOut.textContent = res ?? 'unavailable';
                },
              }, '运行原生 Rust TL 编解码基准 (20,000 次)'),
              benchOut
            )
          : null
      )
    );

    this.profileView.appendChild(wrap);
  }

  private statTile(label: string, value: string): HTMLElement {
    return el(
      'div',
      { style: { background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: '12px', padding: '10px 12px' } },
      el('div', { style: { fontSize: '11px', color: 'var(--text-3)' } }, label),
      el('div', { style: { fontWeight: '700', marginTop: '2px', fontSize: '13px' } }, value)
    );
  }

  private renderInspector(syncWire: boolean): void {
    const st = this.store.get();
    const m = st.metrics;
    const isWs = st.transport === 'websocket';

    clear(this.inspectorStats);
    this.inspectorStats.append(
      this.statTile('physics.wasm', `${m.physicsWasmMs}ms`),
      this.statTile('mtproto.wasm', m.mtprotoWasmMs ? `${m.mtprotoWasmMs}ms` : '…'),
      this.statTile('DH 握手', `${m.handshakeMs}ms`),
      this.statTile('Ping RTT', m.rttMs >= 0 ? `${m.rttMs}ms` : '—'),
      this.statTile('INP 交互', st.consent.localPerf && m.inpMs >= 0 ? `${m.inpMs}ms` : '—'),
      this.statTile('Canvas 绘制', st.consent.localPerf && m.paintMs > 0 ? `${m.paintMs}ms` : '—')
    );

    clear(this.inspectorFsm);
    this.inspectorFsm.append(
      `FSM: ${st.conn.toUpperCase()}  |  MODE: ${st.transport.toUpperCase()}`,
      el('br'),
      `auth_key_id: ${st.authKeyId || 'pending…'}`,
      el('br'),
      `cipher: AES-256-IGE + SHA-256 KDF v2 (MODP-2048)`
    );

    this.btnLoopback.dataset.active = !isWs ? '1' : '0';
    this.btnWs.dataset.active = isWs ? '1' : '0';

    if (!syncWire) return;
    const head = st.wire[0] ?? null;
    if (head && head === this.lastWireHead) return;
    // Incremental prepend of only new wire frames (avoids rebuilding all 60 rows per packet)
    const idx = this.lastWireHead ? st.wire.indexOf(this.lastWireHead) : -1;
    if (idx > 0 && idx < st.wire.length && this.wireList.childElementCount > 0) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < idx; i++) frag.appendChild(this.makeWireRow(st.wire[i]));
      this.wireList.prepend(frag);
      while (this.wireList.childElementCount > 60) this.wireList.lastElementChild?.remove();
    } else {
      clear(this.wireList);
      const frag = document.createDocumentFragment();
      for (const w of st.wire) frag.appendChild(this.makeWireRow(w));
      this.wireList.appendChild(frag);
    }
    this.lastWireHead = head;
  }

  private makeWireRow(w: WireEvent): HTMLElement {
    const layerBg =
      w.layer === 'E2EE'
        ? 'var(--e2ee-soft)'
        : w.layer === 'CLOUD'
        ? 'var(--accent-soft)'
        : 'var(--surface-3)';
    const layerFg =
      w.layer === 'E2EE'
        ? 'var(--e2ee)'
        : w.layer === 'CLOUD'
        ? 'var(--accent)'
        : 'var(--text-2)';
    return el(
      'div',
      { className: 'rb-wire-row' },
      el(
        'div',
        { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' } },
        el(
          'span',
          null,
          el('span', { className: 'rb-tag-pill', style: { background: layerBg, color: layerFg } }, `${w.dir} ${w.layer}`),
          el('strong', null, w.name)
        ),
        el('span', { style: { color: 'var(--text-3)' } }, `${w.bytes}B · seq ${w.seq_no}`)
      ),
      el('div', { style: { color: 'var(--text-3)', wordBreak: 'break-all' } }, `${w.constructor} · ${w.hex_preview}`)
    );
  }
}
