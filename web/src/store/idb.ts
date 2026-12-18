import type { ChatMessage, Post, UserProfile } from './fsm';

const DB_NAME = 'ribbon_local_v1';
const DB_VER = 1;

export interface OutboxItem {
  randomId: string;
  peerId: number;
  kind: 'cloud' | 'secret';
  text: string;
  createdAt: number;
}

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

  async enqueueOutbox(item: OutboxItem): Promise<void> {
    await this.tx('outbox', 'readwrite', (s) => s.put(item));
  }

  async removeOutbox(randomId: string): Promise<void> {
    await this.tx('outbox', 'readwrite', (s) => s.delete(randomId));
  }

  async getOutbox(): Promise<OutboxItem[]> {
    return (await this.tx<OutboxItem[]>('outbox', 'readonly', (s) => s.getAll())) ?? [];
  }
}

export const localDb = new LocalDb();
