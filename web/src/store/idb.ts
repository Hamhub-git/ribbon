import type { ChatMessage, Post, UserProfile } from './fsm';
import type { AnonAccount } from './session';
import { SESSION_KEY } from './session';
import { POLICY_VERSION } from './privacy';

const DB_NAME = 'ribbon_local_v1';
const DB_VER = 1;

export interface OutboxItem {
  randomId: string;
  peerId: number;
  kind: 'cloud' | 'secret';
  text: string;
  createdAt: number;
}

export interface StorageAudit {
  cookieCount: number;
  localStorageKeys: Array<{ key: string; bytes: number; purpose: string }>;
  postsCount: number;
  cloudMsgCount: number;
  secretMsgCount: number;
  outboxCount: number;
  estimatedBytes: number;
}

const KEY_PURPOSES: Record<string, string> = {
  rb_theme: '视觉氛围主题偏好（防首屏闪烁）',
  rb_consent_v1: 'Cookie / 本地性能统计同意状态（仅含日期）',
  rb_privacy_v1: '数据最小化设置（无痕/保留期/默认 TTL）',
  rb_session_v1: '匿名会话标识（仅含不透明 accountId，不含密钥）',
  rb_settings_v1: '背景样式、聊天外观与截屏保护偏好设置',
};

class LocalDb {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('messages')) {
          const st = db.createObjectStore('messages', { keyPath: 'id' });
          st.createIndex('by_peer', 'peerId');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'randomId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  private async tx<T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T | undefined> {
    try {
      const db = await this.open();
      return await new Promise((resolve, reject) => {
        const t = db.transaction(storeName, mode);
        const r = fn(t.objectStore(storeName));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    } catch {
      return undefined;
    }
  }

  async getAllPosts(): Promise<Post[]> {
    return (await this.tx<Post[]>('posts', 'readonly', (s) => s.getAll())) ?? [];
  }

  async savePost(post: Post): Promise<void> {
    await this.tx('posts', 'readwrite', (s) => s.put(post));
  }

  async getAllMessages(): Promise<ChatMessage[]> {
    return (await this.tx<ChatMessage[]>('messages', 'readonly', (s) => s.getAll())) ?? [];
  }

  async saveMessage(msg: ChatMessage): Promise<void> {
    await this.tx('messages', 'readwrite', (s) => s.put(msg));
  }

  async deleteMessage(id: string): Promise<void> {
    await this.tx('messages', 'readwrite', (s) => s.delete(id));
  }

  async getProfile(): Promise<UserProfile | undefined> {
    return await this.tx<UserProfile>('kv', 'readonly', (s) => s.get('profile'));
  }

  async saveProfile(p: UserProfile): Promise<void> {
    await this.tx('kv', 'readwrite', (s) => s.put(p, 'profile'));
  }

  async getAccount(accountId: string): Promise<AnonAccount | undefined> {
    return await this.tx<AnonAccount>('kv', 'readonly', (s) => s.get(`account:${accountId}`));
  }

  async saveAccount(account: AnonAccount): Promise<void> {
    await this.tx('kv', 'readwrite', (s) => s.put(account, `account:${account.accountId}`));
  }

  async deleteAccount(accountId: string): Promise<void> {
    await this.tx('kv', 'readwrite', (s) => s.delete(`account:${accountId}`));
  }

  async getCustomBg(): Promise<string | undefined> {
    return await this.tx<string>('kv', 'readonly', (s) => s.get('custom_bg'));
  }

  async saveCustomBg(dataUrl: string): Promise<void> {
    await this.tx('kv', 'readwrite', (s) => s.put(dataUrl, 'custom_bg'));
  }

  async clearCustomBg(): Promise<void> {
    await this.tx('kv', 'readwrite', (s) => s.delete('custom_bg'));
  }

  /** Clears the signed-out account record, profile, posts, messages, and outbox while keeping theme/consent. */
  async clearAccountData(accountId: string): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction(['kv', 'posts', 'messages', 'outbox'], 'readwrite');
        const kv = t.objectStore('kv');
        kv.delete(`account:${accountId}`);
        kv.delete('profile');
        kv.delete('custom_bg');
        t.objectStore('posts').clear();
        t.objectStore('messages').clear();
        t.objectStore('outbox').clear();
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
    } catch {
      // ignore
    }
  }

  async enqueueOutbox(item: OutboxItem): Promise<void> {
    await this.tx('outbox', 'readwrite', (s) => s.put(item));
  }

  async removeOutbox(randomId: string): Promise<void> {
    await this.tx('outbox', 'readwrite', (s) => s.delete(randomId));
  }

  async getOutbox(): Promise<OutboxItem[]> {
    return (await this.tx<OutboxItem[]>('outbox', 'readonly', (s) => s.getAll())) ?? [];
  }

  /** Deletes persisted messages older than `days` (data minimization retention enforcement). */
  async purgeOlderThan(days: number): Promise<number> {
    if (days <= 0) return 0;
    const cutoffSec = Math.floor(Date.now() / 1000) - days * 86400;
    const all = await this.getAllMessages();
    const expired = all.filter((m) => !m.isSystem && m.date < cutoffSec);
    if (expired.length === 0) return 0;
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction('messages', 'readwrite');
        const st = t.objectStore('messages');
        for (const m of expired) st.delete(m.id);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
      return expired.length;
    } catch {
      return 0;
    }
  }

  /** Clears only 1v1 E2EE Secret Chat records (`peerId > 0`) stored on this device. */
  async clearSecretMessages(): Promise<number> {
    const all = await this.getAllMessages();
    const targets = all.filter((m) => m.peerId > 0);
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction(['messages', 'outbox'], 'readwrite');
        const mst = t.objectStore('messages');
        for (const m of targets) mst.delete(m.id);
        const ost = t.objectStore('outbox');
        const req = ost.getAll();
        req.onsuccess = () => {
          for (const it of (req.result as OutboxItem[]) ?? []) {
            if (it.kind === 'secret') ost.delete(it.randomId);
          }
        };
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
      return targets.length;
    } catch {
      return 0;
    }
  }

  /** Live storage audit shown inside the Cookie / Telemetry & Privacy modal. */
  async audit(): Promise<StorageAudit> {
    const [posts, msgs, outbox] = await Promise.all([
      this.getAllPosts(),
      this.getAllMessages(),
      this.getOutbox(),
    ]);
    const localStorageKeys: StorageAudit['localStorageKeys'] = [];
    let lsBytes = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('rb_')) continue;
        const v = localStorage.getItem(k) ?? '';
        const b = (k.length + v.length) * 2;
        lsBytes += b;
        localStorageKeys.push({
          key: k,
          bytes: b,
          purpose: KEY_PURPOSES[k] ?? 'Ribbon 本地配置',
        });
      }
    } catch {
      // ignore
    }

    let idbBytes = new Blob([JSON.stringify({ posts, msgs, outbox })]).size;
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate().catch(() => null);
      if (est && typeof est.usage === 'number' && est.usage > idbBytes) {
        idbBytes = est.usage;
      }
    }

    const secretMsgCount = msgs.filter((m) => m.peerId > 0).length;
    const rawCookie = document.cookie.trim();
    return {
      cookieCount: rawCookie ? rawCookie.split(';').filter((s) => s.trim()).length : 0,
      localStorageKeys: localStorageKeys.sort((a, b) => a.key.localeCompare(b.key)),
      postsCount: posts.length,
      cloudMsgCount: msgs.length - secretMsgCount,
      secretMsgCount,
      outboxCount: outbox.length,
      estimatedBytes: idbBytes + lsBytes,
    };
  }

  /** Data portability export (strictly excludes any cryptographic keys / auth_key / DH secrets). */
  async exportUserData(profile: UserProfile, includeSecret: boolean): Promise<string> {
    const [posts, msgs] = await Promise.all([this.getAllPosts(), this.getAllMessages()]);
    const filteredMsgs = msgs
      .filter((m) => includeSecret || m.peerId <= 0)
      .map(({ ciphertextHex: _omit, ...rest }) => rest);
    const safeProfile: UserProfile = {
      accountId: profile.accountId,
      displayName: profile.displayName,
      handle: profile.handle,
      bio: profile.bio,
      inviteCode: profile.inviteCode,
      avatarColor: profile.avatarColor,
      avatarDataUrl: profile.avatarDataUrl,
    };
    return JSON.stringify(
      {
        schema: 'ribbon-data-export-v1',
        policyVersion: POLICY_VERSION,
        exportedDate: new Date().toISOString().slice(0, 10),
        note: '仅包含本机用户数据；不含匿名恢复密钥、MTProto auth_key、1v1 DH 私钥或任何密码学密钥。',
        profile: safeProfile,
        posts,
        messages: filteredMsgs,
      },
      null,
      2
    );
  }

  /** Right to Erasure: completely wipes IndexedDB, `rb_*` localStorage, CacheStorage & SW. */
  async wipeAll(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise.catch(() => null);
      db?.close();
      this.dbPromise = null;
    }
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('rb_')) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    if ('caches' in window) {
      await caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {});
    }
    if ('serviceWorker' in navigator) {
      await navigator.serviceWorker
        .getRegistrations()
        .then((rs) => Promise.all(rs.map((r) => r.unregister())))
        .catch(() => {});
    }
  }
}

export const localDb = new LocalDb();
