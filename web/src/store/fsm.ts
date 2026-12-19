import type { ThemeMode } from '../theme';
import type { TransportMode, WireEvent, SecretChatMeta } from '../worker/protocol';
import type { ConsentState, PrivacySettings } from './privacy';
import type { AnonAccount } from './auth';
import type { AppSettings } from './settings';

export type NavTab = 'discover' | 'chats' | 'profile' | 'settings';
export type ConnState = 'booting' | 'handshaking' | 'ready' | 'reconnecting';
export type DialogKind = 'secret' | 'group' | 'channel';
export type MsgStatus = 'sending' | 'sent' | 'read';

export interface Post {
  id: string;
  author: string;
  handle: string;
  avatarColor: string;
  title: string;
  caption: string;
  tag: string;
  palette: number;
  aspect: number; // height / width
  likes: number;
  liked: boolean;
  date: number; // unix sec
  peerId: number; // 1v1 E2EE chat id for author
  imageDataUrl?: string;
  pending?: boolean;
}

export interface Dialog {
  id: number;
  kind: DialogKind;
  name: string;
  handle: string;
  avatarColor: string;
  avatarChar: string;
  online: boolean;
  membersText: string;
  lastText: string;
  lastDate: number;
  unread: number;
}

export interface ChatMessage {
  id: string;
  randomId?: string;
  peerId: number;
  sender: string;
  isOut: boolean;
  isSystem?: boolean;
  text: string;
  date: number;
  status: MsgStatus;
  liked?: boolean;
  ttl?: number; // seconds
  expiresAt?: number; // unix ms
  ciphertextHex?: string;
}

export interface UserProfile {
  accountId?: string;
  displayName: string;
  handle: string;
  bio: string;
  inviteCode: string;
  avatarColor?: string;
  avatarDataUrl?: string;
}

export interface BootMetrics {
  domMs: number;
  idbMs: number;
  physicsWasmMs: number;
  mtprotoWasmMs: number;
  handshakeMs: number;
  rttMs: number;
  fcpMs: number;
  inpMs: number;
  paintMs: number;
  fps: number;
  cloudRecords: number;
}

export interface AppState {
  tab: NavTab;
  theme: ThemeMode;
  conn: ConnState;
  transport: TransportMode;
  authKeyId: string;
  handshakeFp: string;
  activeTag: string;
  dialogFilter: 'all' | 'secret' | 'cloud';
  dialogQuery: string;
  activePeerId: number;
  mobileChatOpen: boolean;
  inspectorOpen: boolean;
  consent: ConsentState;
  privacy: PrivacySettings;
  settings: AppSettings;
  customBgDataUrl: string | null;
  account: AnonAccount | null;
  authChecked: boolean;
  sessionOnly: boolean;
  creatorUnlocked: boolean;
  posts: Post[];
  dialogs: Dialog[];
  messages: Record<number, ChatMessage[]>;
  secrets: Record<number, SecretChatMeta>;
  wire: WireEvent[];
  profile: UserProfile;
  metrics: BootMetrics;
  toast: string;
  invitedBy: string | null;
}

type Listener = (state: AppState, changed: Set<keyof AppState>) => void;

/** Minimal deterministic hand-written FSM + pub-sub container (zero external state libs). */
export class Store {
  private state: AppState;
  private listeners = new Set<Listener>();

  constructor(initial: AppState) {
    this.state = initial;
  }

  get(): AppState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  patch(partial: Partial<AppState>): void {
    const changed = new Set<keyof AppState>();
    for (const k of Object.keys(partial) as Array<keyof AppState>) {
      if (this.state[k] !== partial[k]) {
        (this.state as unknown as Record<string, unknown>)[k] = partial[k];
        changed.add(k);
      }
    }
    if (changed.size > 0) {
      for (const fn of this.listeners) fn(this.state, changed);
    }
  }

  /** Strict FSM transitions for MTProto 2.0 connection lifecycle. */
  transitionConn(next: ConnState, extra?: Partial<AppState>): void {
    const cur = this.state.conn;
    const allowed: Record<ConnState, ConnState[]> = {
      booting: ['handshaking', 'reconnecting', 'ready'],
      handshaking: ['ready', 'reconnecting'],
      ready: ['reconnecting', 'handshaking'],
      reconnecting: ['handshaking', 'ready'],
    };
    if (cur !== next && !allowed[cur].includes(next)) return;
    this.patch({ conn: next, ...extra });
  }
}

export function totalUnread(state: AppState): number {
  let n = 0;
  for (const d of state.dialogs) n += d.unread;
  return n;
}

export function formatClock(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDayLabel(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return '今天';
  const yest = new Date(now.getTime() - 86400_000);
  if (d.toDateString() === yest.toDateString()) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
