import { clearSessionAccountId, loadSessionAccountId } from './store/session';
import { Store, type ChatMessage, type Post, type UserProfile } from './store/fsm';
import { localDb } from './store/idb';
import { loadConsent, loadPrivacySettings } from './store/privacy';
import { defaultProfile, seedDialogs, seedMessages, seedPosts } from './store/seed';
import { loadSettings } from './store/settings';
import { applyThemePreset, getPreset } from './theme';
import { RibbonApp } from './ui/app';
import { initTelegramMiniApp, setNativeContentProtected, syncTgHeader } from './ui/tma';
import { PhysicsBridge } from './wasm/physics';
import type { WorkerIn, WorkerOut } from './worker/protocol';

const t0 = (window as unknown as { __RB_T0?: number }).__RB_T0 ?? performance.now();

const tma = initTelegramMiniApp();
const initialConsent = loadConsent();
const initialPrivacy = loadPrivacySettings();
const initialSettings = loadSettings();
const savedSession = loadSessionAccountId();

const initialPreset =
  tma.theme && getPreset(initialSettings.themePreset).mode !== tma.theme
    ? tma.theme === 'dark'
      ? 'velvet'
      : 'ivory'
    : initialSettings.themePreset;
initialSettings.themePreset = initialPreset;
const initialTheme = applyThemePreset(initialPreset);
syncTgHeader(initialTheme);

const params = new URLSearchParams(location.search);
const inviteParam = params.get('invite') || tma.startParam || null;
const postParam = params.get('post');
const pageParam = params.get('page');

const profile = defaultProfile();
if (tma.tgUser?.name) profile.displayName = tma.tgUser.name;
if (tma.tgUser?.username) profile.handle = `@${tma.tgUser.username}`;

void setNativeContentProtected(!initialSettings.allowScreenshots);

const store = new Store({
  tab: 'discover',
  theme: initialTheme,
  conn: 'booting',
  transport: 'loopback',
  authKeyId: '',
  handshakeFp: '',
  activeTag: '全部',
  dialogFilter: 'all',
  dialogQuery: '',
  activePeerId: 2001,
  mobileChatOpen: false,
  inspectorOpen: false,
  consent: initialConsent,
  privacy: initialPrivacy,
  settings: initialSettings,
  customBgDataUrl: null,
  account: null,
  authChecked: savedSession.accountId === null,
  sessionOnly: savedSession.sessionOnly,
  creatorUnlocked: false,
  posts: seedPosts(),
  dialogs: seedDialogs(),
  messages: seedMessages(),
  secrets: {},
  wire: [],
  profile,
  metrics: {
    domMs: 0,
    idbMs: 0,
    physicsWasmMs: 0,
    mtprotoWasmMs: 0,
    handshakeMs: 0,
    rttMs: -1,
    fcpMs: 0,
    inpMs: -1,
    paintMs: 0,
    fps: 0,
    cloudRecords: 0,
  },
  toast: '',
  invitedBy: inviteParam,
});

// Content-hashed URLs for immutable caching & zero main-thread crypto competition.
const physV = typeof __RB_PHYS_V__ === 'string' ? __RB_PHYS_V__ : 'dev';
const mtV = typeof __RB_MT_V__ === 'string' ? __RB_MT_V__ : 'dev';
const workerV = typeof __RB_WORKER_V__ === 'string' ? __RB_WORKER_V__ : 'dev';

const physWasmUrl = new URL(`./physics_wasm.wasm?v=${physV}`, location.href).href;
const mtWasmUrl = new URL(`./engine_wasm.wasm?v=${mtV}`, location.href).href;
const workerUrl = new URL(`./mtproto.worker.js?v=${workerV}`, location.href);

// Dedicated Web Worker isolates all MTProto 2.0 crypto, DH & WebSocket I/O from the 120Hz UI thread.
const worker = new Worker(workerUrl, { type: 'module' });
const sendWorker = (msg: WorkerIn) => worker.postMessage(msg);

const root = document.getElementById('app')!;
const app = new RibbonApp(root, store, sendWorker);
store.patch({ metrics: { ...store.get().metrics, domMs: +(performance.now() - t0).toFixed(1) } });

if (inviteParam) {
  app.showToast(`欢迎通过邀请码 ${inviteParam} 加入 Ribbon 丝带社区 🎀`);
}
if (pageParam === 'privacy') {
  requestAnimationFrame(() => void app.openPrivacy('policy'));
} else if (postParam) {
  const found = store.get().posts.find((p) => p.id === postParam);
  if (found) requestAnimationFrame(() => app.openPostModal(found, false));
}

// Optional, strictly local RAM-only PerformanceObserver (INP + FCP). Never uploaded; off by default.
let perfObservers: PerformanceObserver[] = [];
function syncLocalPerfObservers(enabled: boolean): void {
  for (const o of perfObservers) o.disconnect();
  perfObservers = [];
  if (!enabled || typeof PerformanceObserver === 'undefined') return;
  try {
    const paintObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') {
          store.patch({ metrics: { ...store.get().metrics, fcpMs: +entry.startTime.toFixed(1) } });
        }
      }
    });
    paintObs.observe({ type: 'paint', buffered: true });
    perfObservers.push(paintObs);
  } catch {
    // unsupported
  }
  try {
    let worst = store.get().metrics.inpMs;
    const evObs = new PerformanceObserver((list) => {
      let changed = false;
      for (const entry of list.getEntries()) {
        const d = Math.round(entry.duration);
        if (d > worst) {
          worst = d;
          changed = true;
        }
      }
      if (changed) store.patch({ metrics: { ...store.get().metrics, inpMs: worst } });
    });
    evObs.observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
    perfObservers.push(evObs);
  } catch {
    // unsupported
  }
}
syncLocalPerfObservers(initialConsent.localPerf);
store.subscribe((st, changed) => {
  if (changed.has('consent')) syncLocalPerfObservers(st.consent.localPerf);
});

// Auto-purge 1v1 E2EE local records when closing tab if the user opted in.
window.addEventListener('pagehide', () => {
  if (store.get().privacy.autoPurgeOnClose) {
    void localDb.clearSecretMessages();
  }
});

// 1. Stream-instantiate tiny `physics_wasm.wasm` on the main thread (~10 KB gzip, zero crypto/serde)
PhysicsBridge.load(physWasmUrl)
  .then(({ bridge, ms }) => {
    store.patch({ metrics: { ...store.get().metrics, physicsWasmMs: ms } });
    app.attachPhysics(bridge);
  })
  .catch((err) => {
    console.error('Failed to load physics_wasm.wasm:', err);
    app.showToast('Wasm 物理引擎加载失败，请确认已运行 npm run build');
  });

// 2. Enforce retention policy & hydrate Local-First IndexedDB cache asynchronously
(async () => {
  const idbT0 = performance.now();
  const retDays = store.get().privacy.retentionDays;
  if (retDays > 0) await localDb.purgeOlderThan(retDays);

  const [savedAccount, savedProfile, savedCustomBg, savedPosts, savedMsgs] = await Promise.all([
    savedSession.accountId ? localDb.getAccount(savedSession.accountId) : Promise.resolve(undefined),
    localDb.getProfile(),
    localDb.getCustomBg(),
    localDb.getAllPosts(),
    localDb.getAllMessages(),
  ]);
  const st = store.get();
  let restoredAccount = st.account;
  let restoredProfile: UserProfile = savedProfile ?? st.profile;
  if (savedSession.accountId && !st.account) {
    if (savedAccount) {
      restoredAccount = savedAccount;
      restoredProfile = {
        accountId: savedAccount.accountId,
        displayName: savedAccount.displayName,
        handle: savedAccount.handle,
        bio: savedAccount.bio,
        inviteCode: savedAccount.inviteCode,
        avatarColor: savedAccount.avatarColor,
        avatarDataUrl: savedAccount.avatarDataUrl,
      };
    } else {
      // Session pointer exists in storage, but IDB record is gone (e.g. session-only reload or manual clear)
      clearSessionAccountId();
      restoredAccount = null;
    }
  } else if (st.account) {
    restoredProfile = st.profile;
  }
  const postMap = new Map<string, Post>();
  for (const p of st.posts) postMap.set(p.id, p);
  for (const p of savedPosts) postMap.set(p.id, p);
  const mergedPosts = [...postMap.values()].sort((a, b) => b.date - a.date);

  const mergedMsgs: Record<number, ChatMessage[]> = { ...st.messages };
  const now = Date.now();
  for (const m of savedMsgs) {
    if (m.expiresAt && m.expiresAt <= now) {
      void localDb.deleteMessage(m.id);
      continue;
    }
    const list = mergedMsgs[m.peerId] ? [...mergedMsgs[m.peerId]] : [];
    const idx = list.findIndex((x) => x.id === m.id);
    if (idx >= 0) list[idx] = m;
    else list.push(m);
    list.sort((a, b) => a.date - b.date);
    mergedMsgs[m.peerId] = list;
  }

  store.patch({
    account: restoredAccount,
    authChecked: true,
    profile: restoredProfile,
    customBgDataUrl: savedCustomBg ?? null,
    posts: mergedPosts,
    messages: mergedMsgs,
    metrics: { ...store.get().metrics, idbMs: +(performance.now() - idbT0).toFixed(1) },
  });
})();

// 3. Boot MTProto 2.0 Web Worker in parallel (auto-try live /mtproto on localhost; loopback on static hosts)
const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const customWs = params.get('ws') || undefined;
const wsUrl = customWs ?? (isLocal && location.port ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/mtproto` : undefined);
queueMicrotask(() => {
  sendWorker({ type: 'boot', wasmUrl: mtWasmUrl, wsUrl, preferLoopback: !wsUrl });
});

worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
  const msg = ev.data;
  const st = store.get();
  const persist = !st.privacy.ephemeralMode;
  switch (msg.type) {
    case 'wasm_ready':
      store.patch({ metrics: { ...st.metrics, mtprotoWasmMs: msg.ms } });
      break;
    case 'conn_state':
      store.transitionConn(msg.state, { transport: msg.transport });
      if (msg.state === 'handshaking') {
        store.patch({ secrets: {} });
        app.resetSecretInitCache();
      }
      break;
    case 'handshake_ready':
      store.transitionConn('ready', {
        transport: msg.transport,
        authKeyId: msg.authKeyId,
        handshakeFp: msg.fingerprintHex,
        metrics: { ...st.metrics, handshakeMs: msg.ms },
      });
      app.resetSecretInitCache();
      void localDb.getOutbox().then((items) => {
        for (const it of items) {
          if (it.kind === 'cloud') {
            sendWorker({ type: 'send_cloud', peerId: it.peerId, randomId: it.randomId, sender: st.profile.displayName, text: it.text, replyTo: '0' });
          } else {
            sendWorker({ type: 'send_secret', chatId: it.peerId, randomId: it.randomId, text: it.text });
          }
        }
      });
      break;
    case 'pong':
      store.patch({ metrics: { ...st.metrics, rttMs: msg.rttMs } });
      app.showToast(`MTProto 2.0 Pong · ${msg.rttMs} ms`);
      break;
    case 'wire':
      if (st.creatorUnlocked) {
        store.patch({ wire: [msg.event, ...st.wire].slice(0, 60) });
      }
      break;
    case 'cloud_ack': {
      void localDb.removeOutbox(msg.randomId);
      const list = (st.messages[msg.peerId] ?? []).map((m) =>
        m.randomId === msg.randomId ? { ...m, id: `srv-${msg.serverMsgId}`, status: 'read' as const, date: msg.date } : m
      );
      store.patch({
        messages: { ...st.messages, [msg.peerId]: list },
        metrics: { ...st.metrics, cloudRecords: msg.cloudRecords },
      });
      const done = list.find((m) => m.randomId === msg.randomId);
      if (done && persist) {
        void localDb.deleteMessage(`tmp-${msg.randomId}`);
        void localDb.saveMessage(done);
      }
      break;
    }
    case 'cloud_new': {
      const list = st.messages[msg.peerId] ?? [];
      if (list.some((m) => m.id === `srv-${msg.serverMsgId}`)) break;
      const incoming: ChatMessage = {
        id: `srv-${msg.serverMsgId}`,
        peerId: msg.peerId,
        sender: msg.sender,
        isOut: false,
        text: msg.text,
        date: msg.date,
        status: 'read',
      };
      const isActive = st.tab === 'chats' && st.activePeerId === msg.peerId;
      const dialogs = st.dialogs.map((d) =>
        d.id === msg.peerId
          ? { ...d, lastText: `${msg.sender}：${msg.text}`, lastDate: msg.date, unread: isActive ? 0 : d.unread + 1 }
          : d
      );
      store.patch({ messages: { ...st.messages, [msg.peerId]: [...list, incoming] }, dialogs });
      if (isActive) app.advanceWallpaper();
      if (persist) void localDb.saveMessage(incoming);
      break;
    }
    case 'post_ack': {
      const posts = st.posts.map((p) =>
        p.id === `local-${msg.randomId}` ? { ...p, pending: false, date: msg.date } : p
      );
      store.patch({ posts, metrics: { ...st.metrics, cloudRecords: msg.cloudRecords } });
      break;
    }
    case 'secret_ready': {
      const had = Boolean(st.secrets[msg.meta.chatId]);
      const defTtl = st.privacy.defaultSecretTtl;
      const defAllowSs = st.settings.allowScreenshots;
      const meta = {
        ...msg.meta,
        ttlSeconds: !had && defTtl > 0 && msg.meta.ttlSeconds === 0 ? defTtl : msg.meta.ttlSeconds,
        allowScreenshots: !had ? defAllowSs : msg.meta.allowScreenshots,
      };
      store.patch({ secrets: { ...st.secrets, [meta.chatId]: meta } });
      if (!had && defTtl > 0 && msg.meta.ttlSeconds === 0) {
        sendWorker({ type: 'set_ttl', chatId: meta.chatId, ttlSeconds: defTtl });
      }
      if (!had && defAllowSs !== msg.meta.allowScreenshots) {
        sendWorker({ type: 'set_screenshot_policy', chatId: meta.chatId, allowScreenshots: defAllowSs });
      }
      break;
    }
    case 'secret_sent_ct': {
      const list = (st.messages[msg.chatId] ?? []).map((m) =>
        m.randomId === msg.randomId ? { ...m, ciphertextHex: msg.ciphertextHex } : m
      );
      store.patch({ messages: { ...st.messages, [msg.chatId]: list } });
      break;
    }
    case 'secret_ack': {
      void localDb.removeOutbox(msg.randomId);
      const list = (st.messages[msg.chatId] ?? []).map((m) =>
        m.randomId === msg.randomId ? { ...m, status: 'sent' as const, date: msg.date } : m
      );
      const prevMeta = st.secrets[msg.chatId];
      store.patch({
        messages: { ...st.messages, [msg.chatId]: list },
        secrets: prevMeta
          ? { ...st.secrets, [msg.chatId]: { ...prevMeta, messagesSinceRekey: msg.messagesSinceRekey } }
          : st.secrets,
      });
      const done = list.find((m) => m.randomId === msg.randomId);
      if (done && persist) void localDb.saveMessage(done);
      break;
    }
    case 'secret_new': {
      const list = (st.messages[msg.chatId] ?? []).map((m) =>
        m.isOut && m.status === 'sent' ? { ...m, status: 'read' as const } : m
      );
      const dlg = st.dialogs.find((d) => d.id === msg.chatId);
      const incoming: ChatMessage = {
        id: `e2ee-${msg.randomId}`,
        randomId: msg.randomId,
        peerId: msg.chatId,
        sender: dlg?.name ?? '好友',
        isOut: false,
        text: msg.text,
        date: msg.date,
        status: 'read',
        ttl: msg.ttl > 0 ? msg.ttl : undefined,
        expiresAt: msg.ttl > 0 ? Date.now() + msg.ttl * 1000 : undefined,
        ciphertextHex: msg.ciphertextHex,
      };
      const isActive = st.tab === 'chats' && st.activePeerId === msg.chatId;
      const dialogs = st.dialogs.map((d) =>
        d.id === msg.chatId
          ? { ...d, lastText: msg.text, lastDate: msg.date, unread: isActive ? 0 : d.unread + 1 }
          : d
      );
      store.patch({ messages: { ...st.messages, [msg.chatId]: [...list, incoming] }, dialogs });
      if (isActive) app.advanceWallpaper();
      if (persist) void localDb.saveMessage(incoming);
      break;
    }
    case 'secret_ttl': {
      const prevMeta = st.secrets[msg.chatId];
      if (prevMeta) {
        store.patch({ secrets: { ...st.secrets, [msg.chatId]: { ...prevMeta, ttlSeconds: msg.ttlSeconds } } });
      }
      break;
    }
    case 'secret_screenshot_policy': {
      const prevMeta = st.secrets[msg.chatId];
      if (prevMeta) {
        store.patch({
          secrets: { ...st.secrets, [msg.chatId]: { ...prevMeta, allowScreenshots: msg.allowScreenshots } },
        });
      }
      app.appendSystemMessage(
        msg.chatId,
        msg.allowScreenshots ? '对方已允许本对话截图' : '对方已开启本对话防截屏保护'
      );
      break;
    }
    case 'secret_screenshot_taken': {
      app.appendSystemMessage(msg.chatId, '⚠️ 对方刚刚尝试了截屏');
      if (st.tab === 'chats' && st.activePeerId === msg.chatId) {
        app.showToast('⚠️ 对方刚刚尝试了截屏');
      }
      break;
    }
    case 'error':
      console.warn('[MTProto Worker]', msg.message);
      break;
  }
};

// 4. Register PWA Service Worker on deployed hosts for sub-10ms repeat visits;
// skip/unregister on localhost so local rebuilds never serve stale assets.
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !('__TAURI__' in window)) {
  if (isLocal) {
    navigator.serviceWorker
      .getRegistrations()
      .then((rs) => Promise.all(rs.map((r) => r.unregister())))
      .catch(() => {});
    if ('caches' in window) {
      caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {});
    }
  } else {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    });
  }
}
