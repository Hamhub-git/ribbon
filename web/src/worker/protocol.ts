export type TransportMode = 'loopback' | 'websocket';

export interface WireEvent {
  dir: 'OUT' | 'IN';
  layer: 'HANDSHAKE' | 'CLOUD' | 'E2EE' | 'SERVICE';
  name: string;
  constructor: string;
  bytes: number;
  msg_id: string;
  seq_no: number;
  is_e2ee: boolean;
  hex_preview: string;
  ts_ms: number;
}

export interface SecretChatMeta {
  chatId: number;
  fingerprintHex: string;
  identiconHex: string;
  rekeyCount: number;
  messagesSinceRekey: number;
  ttlSeconds: number;
  allowScreenshots: boolean;
}

export type WorkerIn =
  | { type: 'boot'; wasmUrl: string; wsUrl?: string; preferLoopback?: boolean }
  | { type: 'switch_transport'; mode: TransportMode; wsUrl?: string }
  | { type: 'ping'; pingId: number }
  | { type: 'send_cloud'; peerId: number; randomId: string; sender: string; text: string; replyTo: string }
  | { type: 'create_post'; randomId: string; author: string; handle: string; title: string; caption: string; tag: string; palette: number; aspect: number }
  | { type: 'init_secret'; chatId: number }
  | { type: 'send_secret'; chatId: number; randomId: string; text: string }
  | { type: 'rekey_secret'; chatId: number }
  | { type: 'set_ttl'; chatId: number; ttlSeconds: number }
  | { type: 'set_screenshot_policy'; chatId: number; allowScreenshots: boolean }
  | { type: 'notify_screenshot_taken'; chatId: number }
  | { type: 'set_wire_debug'; enabled: boolean };

export type WorkerOut =
  | { type: 'wasm_ready'; ms: number }
  | { type: 'conn_state'; state: 'handshaking' | 'ready' | 'reconnecting'; transport: TransportMode }
  | { type: 'handshake_ready'; authKeyId: string; fingerprintHex: string; ms: number; transport: TransportMode }
  | { type: 'pong'; pingId: number; rttMs: number }
  | { type: 'cloud_ack'; randomId: string; serverMsgId: string; peerId: number; date: number; cloudRecords: number }
  | { type: 'cloud_new'; serverMsgId: string; peerId: number; sender: string; text: string; date: number }
  | { type: 'post_ack'; randomId: string; postId: string; date: number; cloudRecords: number }
  | { type: 'secret_ready'; meta: SecretChatMeta }
  | { type: 'secret_sent_ct'; randomId: string; chatId: number; ciphertextHex: string }
  | { type: 'secret_ack'; randomId: string; chatId: number; date: number; messagesSinceRekey: number }
  | { type: 'secret_new'; chatId: number; randomId: string; text: string; date: number; ttl: number; ciphertextHex: string }
  | { type: 'secret_ttl'; chatId: number; ttlSeconds: number }
  | { type: 'secret_screenshot_policy'; chatId: number; allowScreenshots: boolean }
  | { type: 'secret_screenshot_taken'; chatId: number }
  | { type: 'wire'; event: WireEvent }
  | { type: 'error'; message: string };
