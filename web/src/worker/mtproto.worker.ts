/// <reference lib="webworker" />
import type { TransportMode, WorkerIn, WorkerOut, WireEvent } from './protocol';

interface WasmExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  mt_dispatch(ptr: number, len: number): number;
}

interface MtReply {
  ok: boolean;
  error?: string;
  frames_b64: string[];
  delayed?: { delay_ms: number; frame_b64: string };
  events: Array<Record<string, unknown>>;
  ciphertext_hex?: string;
  cloud_records: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

let wasm: WasmExports | null = null;
let mode: TransportMode = 'loopback';
let manualMode = false;
let ws: WebSocket | null = null;
let wsUrl = '';
let handshakeT0 = 0;
let cloudRecords = 0;
let wireDebug = false;
const pingStarts = new Map<number, number>();
const pendingSecretTimers = new Map<number, number>();
const secretSendRetries = new Map<string, number>();
const activeSecrets = new Set<number>();

function emit(msg: WorkerOut): void {
  self.postMessage(msg);
}

function dispatch(cmd: Record<string, unknown>): MtReply {
  if (!wasm) throw new Error('Wasm MTProto engine not ready');
  const bytes = enc.encode(JSON.stringify(cmd));
  const ptr = wasm.alloc(bytes.length);
  new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
  const outLen = wasm.mt_dispatch(ptr, bytes.length);
  wasm.dealloc(ptr, bytes.length);
  const outPtr = wasm.out_ptr();
  const text = dec.decode(new Uint8Array(wasm.memory.buffer, outPtr, outLen));
  return JSON.parse(text) as MtReply;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function processEvents(events: Array<Record<string, unknown>>): void {
  for (const ev of events) {
    switch (ev.type) {
      case 'Wire':
        if (wireDebug) emit({ type: 'wire', event: ev as unknown as WireEvent });
        break;
      case 'HandshakeReady':
        emit({ type: 'conn_state', state: 'ready', transport: mode });
        emit({
          type: 'handshake_ready',
          authKeyId: String(ev.auth_key_id),
          fingerprintHex: String(ev.fingerprint_hex),
          ms: Math.max(0.1, +(performance.now() - handshakeT0).toFixed(1)),
          transport: mode,
        });
        break;
      case 'Pong': {
        const pid = Number(ev.ping_id);
        const start = pingStarts.get(pid) ?? performance.now();
        pingStarts.delete(pid);
        emit({ type: 'pong', pingId: pid, rttMs: +(performance.now() - start).toFixed(2) });
        break;
      }
      case 'CloudMessageAck':
        emit({
          type: 'cloud_ack',
          randomId: String(ev.random_id),
          serverMsgId: String(ev.server_msg_id),
          peerId: Number(ev.peer_id),
          date: Number(ev.date),
          cloudRecords,
        });
        break;
      case 'CloudNewMessage':
        emit({
          type: 'cloud_new',
          serverMsgId: String(ev.server_msg_id),
          peerId: Number(ev.peer_id),
          sender: String(ev.sender),
          text: String(ev.text),
          date: Number(ev.date),
        });
        break;
      case 'CloudPostAck':
        emit({
          type: 'post_ack',
          randomId: String(ev.random_id),
          postId: String(ev.post_id),
          date: Number(ev.date),
          cloudRecords,
        });
        break;
      case 'SecretReady': {
        const chatId = Number(ev.chat_id);
        activeSecrets.add(chatId);
        const t = pendingSecretTimers.get(chatId);
        if (t !== undefined) {
          clearTimeout(t);
          pendingSecretTimers.delete(chatId);
        }
        emit({
          type: 'secret_ready',
          meta: {
            chatId,
            fingerprintHex: String(ev.fingerprint_hex),
            identiconHex: String(ev.identicon_hex),
            rekeyCount: Number(ev.rekey_count),
            messagesSinceRekey: Number(ev.messages_since_rekey),
            ttlSeconds: Number(ev.ttl_seconds),
            allowScreenshots: Boolean(ev.allow_screenshots),
          },
        });
        break;
      }
      case 'SecretMessageAck':
        emit({
          type: 'secret_ack',
          randomId: String(ev.random_id),
          chatId: Number(ev.chat_id),
          date: Number(ev.date),
          messagesSinceRekey: Number(ev.messages_since_rekey),
        });
        break;
      case 'SecretNewMessage':
        emit({
          type: 'secret_new',
          chatId: Number(ev.chat_id),
          randomId: String(ev.random_id),
          text: String(ev.text),
          date: Number(ev.date),
          ttl: Number(ev.ttl),
          ciphertextHex: String(ev.ciphertext_hex),
        });
        break;
      case 'SecretTtlChanged':
        emit({
          type: 'secret_ttl',
          chatId: Number(ev.chat_id),
          ttlSeconds: Number(ev.ttl_seconds),
        });
        break;
      case 'SecretScreenshotPolicy':
        emit({
          type: 'secret_screenshot_policy',
          chatId: Number(ev.chat_id),
          allowScreenshots: Boolean(ev.allow_screenshots),
        });
        break;
      case 'SecretScreenshotTaken':
        emit({
          type: 'secret_screenshot_taken',
          chatId: Number(ev.chat_id),
        });
        break;
    }
  }
}

function feedClientFrame(frameB64: string): void {
  const rep = dispatch({ cmd: 'OnFrame', frame_b64: frameB64, now_ms: Date.now() });
  if (!rep.ok) {
    emit({ type: 'error', message: rep.error ?? 'frame decode error' });
    return;
  }
  processEvents(rep.events);
  for (const out of rep.frames_b64) sendFrame(out);
}

function sendFrame(frameB64: string): void {
  if (mode === 'websocket' && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(b64ToBytes(frameB64));
    return;
  }
  // Embedded Rust MTProto 2.0 loopback relay (real AES-256-IGE + DH + CloudVault + peer SecretChat)
  queueMicrotask(() => {
    const rep = dispatch({ cmd: 'LoopbackHandle', frame_b64: frameB64, now_ms: Date.now() });
    if (!rep.ok) {
      emit({ type: 'error', message: rep.error ?? 'loopback error' });
      return;
    }
    cloudRecords = rep.cloud_records;
    for (const back of rep.frames_b64) feedClientFrame(back);
    if (rep.delayed) {
      const df = rep.delayed.frame_b64;
      setTimeout(() => feedClientFrame(df), rep.delayed.delay_ms);
    }
  });
}

function startSession(targetMode: TransportMode): void {
  if (ws) {
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    ws.close();
    ws = null;
  }
  activeSecrets.clear();
  for (const t of pendingSecretTimers.values()) clearTimeout(t);
  pendingSecretTimers.clear();

  mode = targetMode;
  handshakeT0 = performance.now();
  emit({ type: 'conn_state', state: 'handshaking', transport: mode });

  if (mode === 'websocket' && wsUrl) {
    let settled = false;
    try {
      const sock = new WebSocket(wsUrl);
      sock.binaryType = 'arraybuffer';
      ws = sock;
      const fallbackTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          sock.close();
          startSession('loopback');
        }
      }, 900);
      sock.onopen = () => {
        settled = true;
        clearTimeout(fallbackTimer);
        dispatch({ cmd: 'Init', with_loopback: false });
        const rep = dispatch({ cmd: 'StartHandshake', now_ms: Date.now() });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
      };
      sock.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          feedClientFrame(bytesToB64(new Uint8Array(ev.data)));
        }
      };
      sock.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(fallbackTimer);
          startSession('loopback');
        }
      };
      sock.onclose = () => {
        if (mode === 'websocket' && ws === sock) {
          emit({ type: 'conn_state', state: 'reconnecting', transport: 'websocket' });
          setTimeout(() => {
            if (mode === 'websocket') startSession('loopback');
          }, 500);
        }
      };
      return;
    } catch {
      mode = 'loopback';
    }
  }

  dispatch({ cmd: 'Init', with_loopback: true });
  const rep = dispatch({ cmd: 'StartHandshake', now_ms: Date.now() });
  processEvents(rep.events);
  for (const f of rep.frames_b64) sendFrame(f);
}

async function boot(wasmUrl: string, url?: string, preferLoopback?: boolean): Promise<void> {
  const t0 = performance.now();
  let memoryRef: WebAssembly.Memory | null = null;
  const imports = {
    env: {
      js_get_random(ptr: number, len: number) {
        if (!memoryRef) return;
        const view = new Uint8Array(memoryRef.buffer, ptr, len);
        self.crypto.getRandomValues(view);
      },
    },
  };
  const resp = await fetch(wasmUrl);
  let inst: WebAssembly.WebAssemblyInstantiatedSource;
  if ('instantiateStreaming' in WebAssembly && resp.headers.get('content-type')?.includes('wasm')) {
    inst = await WebAssembly.instantiateStreaming(resp, imports);
  } else {
    inst = await WebAssembly.instantiate(await resp.arrayBuffer(), imports);
  }
  wasm = inst.instance.exports as unknown as WasmExports;
  memoryRef = wasm.memory;
  emit({ type: 'wasm_ready', ms: +(performance.now() - t0).toFixed(1) });

  wsUrl = url ?? '';
  if (!preferLoopback && wsUrl) {
    startSession('websocket');
  } else {
    startSession('loopback');
  }
}

self.onmessage = (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'boot':
        void boot(msg.wasmUrl, msg.wsUrl, msg.preferLoopback);
        break;
      case 'switch_transport':
        manualMode = true;
        if (msg.wsUrl) wsUrl = msg.wsUrl;
        startSession(msg.mode);
        break;
      case 'ping': {
        pingStarts.set(msg.pingId, performance.now());
        const rep = dispatch({ cmd: 'Ping', ping_id: msg.pingId, now_ms: Date.now() });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'send_cloud': {
        const rep = dispatch({
          cmd: 'SendCloud',
          peer_id: msg.peerId,
          random_id: msg.randomId,
          sender: msg.sender,
          text: msg.text,
          reply_to: msg.replyTo,
          now_ms: Date.now(),
        });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'create_post': {
        const rep = dispatch({
          cmd: 'CreatePost',
          random_id: msg.randomId,
          author: msg.author,
          handle: msg.handle,
          title: msg.title,
          caption: msg.caption,
          tag: msg.tag,
          palette: msg.palette,
          aspect: msg.aspect,
          now_ms: Date.now(),
        });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'init_secret': {
        const rep = dispatch({ cmd: 'InitSecret', chat_id: msg.chatId, now_ms: Date.now() });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        // If connected to a live single-tab blind relay and a demo persona has no remote peer online,
        // wait briefly and seamlessly stay ready if peer responds; otherwise inform or switch to loopback.
        if (!manualMode && mode === 'websocket' && !activeSecrets.has(msg.chatId) && msg.chatId >= 2001 && msg.chatId <= 2003) {
          const prev = pendingSecretTimers.get(msg.chatId);
          if (prev !== undefined) clearTimeout(prev);
          pendingSecretTimers.set(
            msg.chatId,
            setTimeout(() => {
              if (mode === 'websocket' && !activeSecrets.has(msg.chatId)) {
                startSession('loopback');
                setTimeout(() => {
                  const r2 = dispatch({ cmd: 'InitSecret', chat_id: msg.chatId, now_ms: Date.now() });
                  processEvents(r2.events);
                  for (const f of r2.frames_b64) sendFrame(f);
                }, 40);
              }
            }, 350) as unknown as number
          );
        }
        break;
      }
      case 'send_secret': {
        const rep = dispatch({
          cmd: 'SendSecret',
          chat_id: msg.chatId,
          random_id: msg.randomId,
          text: msg.text,
          now_ms: Date.now(),
        });
        if (!rep.ok && !activeSecrets.has(msg.chatId)) {
          const tries = secretSendRetries.get(msg.randomId) ?? 0;
          if (tries < 6) {
            secretSendRetries.set(msg.randomId, tries + 1);
            if (tries === 0) {
              const initRep = dispatch({ cmd: 'InitSecret', chat_id: msg.chatId, now_ms: Date.now() });
              processEvents(initRep.events);
              for (const f of initRep.frames_b64) sendFrame(f);
            }
            setTimeout(() => self.onmessage?.({ data: msg } as MessageEvent<WorkerIn>), 160);
          } else {
            secretSendRetries.delete(msg.randomId);
            emit({ type: 'error', message: rep.error ?? 'secret chat handshake timeout' });
          }
          return;
        }
        secretSendRetries.delete(msg.randomId);
        if (rep.ciphertext_hex) {
          emit({
            type: 'secret_sent_ct',
            randomId: msg.randomId,
            chatId: msg.chatId,
            ciphertextHex: rep.ciphertext_hex,
          });
        }
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'rekey_secret': {
        const rep = dispatch({ cmd: 'RekeySecret', chat_id: msg.chatId, now_ms: Date.now() });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'set_ttl': {
        const rep = dispatch({
          cmd: 'SetSecretTtl',
          chat_id: msg.chatId,
          ttl_seconds: msg.ttlSeconds,
          now_ms: Date.now(),
        });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'set_screenshot_policy': {
        if (!activeSecrets.has(msg.chatId)) break;
        const rep = dispatch({
          cmd: 'SetScreenshotPolicy',
          chat_id: msg.chatId,
          allow_screenshots: msg.allowScreenshots,
          now_ms: Date.now(),
        });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'notify_screenshot_taken': {
        if (!activeSecrets.has(msg.chatId)) break;
        const rep = dispatch({
          cmd: 'NotifyScreenshotTaken',
          chat_id: msg.chatId,
          now_ms: Date.now(),
        });
        processEvents(rep.events);
        for (const f of rep.frames_b64) sendFrame(f);
        break;
      }
      case 'set_wire_debug': {
        wireDebug = msg.enabled;
        break;
      }
    }
  } catch (err) {
    emit({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
