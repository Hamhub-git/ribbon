//! MTProto 2.0 Client/Server session state machines and shared embedded loopback relay.

use std::collections::HashMap;

use mtproto_tl::{id, TlObject};
use serde::Serialize;

use crate::cloud::CloudVault;
use crate::dh::{
    dh_prime_bytes, factor_pq, handshake_confirm_hash, DhKeyPair, DH_GENERATOR,
};
use crate::framing::{decode_frame, encode_frame, FramingMode};
use crate::kdf::{
    auth_key_id, pack_encrypted, pack_unencrypted, unpack_encrypted, unpack_unencrypted,
};
use crate::secret_chat::SecretChat;
use crate::{fill_random, random_i64, random_u128_bytes, to_hex, ProtoError};

#[derive(Debug, Clone, Serialize)]
pub struct WireEvent {
    pub dir: &'static str, // "OUT" | "IN"
    pub layer: &'static str, // "HANDSHAKE" | "CLOUD" | "E2EE" | "SERVICE"
    pub name: String,
    pub constructor: String,
    pub bytes: usize,
    pub msg_id: String,
    pub seq_no: i32,
    pub is_e2ee: bool,
    pub hex_preview: String,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type")]
pub enum ClientEvent {
    HandshakeReady {
        auth_key_id: String,
        fingerprint_hex: String,
    },
    Pong {
        ping_id: i64,
    },
    CloudMessageAck {
        random_id: String,
        server_msg_id: String,
        peer_id: i64,
        date: i32,
    },
    CloudNewMessage {
        server_msg_id: String,
        peer_id: i64,
        sender: String,
        text: String,
        date: i32,
        reply_to: String,
    },
    CloudPostAck {
        random_id: String,
        post_id: String,
        date: i32,
    },
    SecretReady {
        chat_id: i64,
        fingerprint_hex: String,
        identicon_hex: String,
        rekey_count: u32,
        messages_since_rekey: u32,
        ttl_seconds: i32,
        allow_screenshots: bool,
    },
    SecretMessageAck {
        random_id: String,
        chat_id: i64,
        date: i32,
        messages_since_rekey: u32,
    },
    SecretNewMessage {
        chat_id: i64,
        random_id: String,
        text: String,
        date: i32,
        ttl: i32,
        ciphertext_hex: String,
    },
    SecretTtlChanged {
        chat_id: i64,
        ttl_seconds: i32,
    },
    SecretScreenshotPolicy {
        chat_id: i64,
        allow_screenshots: bool,
    },
    SecretScreenshotTaken {
        chat_id: i64,
    },
    Wire(WireEvent),
}

fn format_hex_preview(data: &[u8]) -> String {
    let take = data.len().min(20);
    let mut s = String::with_capacity(take * 3);
    for (i, b) in data[..take].iter().enumerate() {
        if i > 0 {
            s.push(' ');
        }
        use core::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    if data.len() > take {
        s.push_str(" …");
    }
    s
}

fn next_msg_id(last: &mut i64, now_ms: u64, modulo: i64) -> i64 {
    let secs = (now_ms / 1000) as i64;
    let frac = (((now_ms % 1000) << 32) / 1000) as i64;
    let mut candidate = ((secs << 32) | (frac & !3)) | (modulo & 3);
    if candidate <= *last {
        candidate = ((*last + 4) & !3) | (modulo & 3);
    }
    *last = candidate;
    candidate
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HandshakeState {
    Idle,
    SentPq,
    SentDh,
    SentClientDh,
    Ready,
}

pub struct ClientSession {
    pub mode: FramingMode,
    pub state: HandshakeState,
    nonce: [u8; 16],
    server_nonce: [u8; 16],
    pq_p: Vec<u8>,
    pq_q: Vec<u8>,
    pub auth_key: [u8; 256],
    pub salt: i64,
    pub session_id: i64,
    last_msg_id: i64,
    content_seq: i32,
    pub secret_chats: HashMap<i64, SecretChat>,
}

impl ClientSession {
    pub fn new(mode: FramingMode) -> Result<Self, ProtoError> {
        Ok(Self {
            mode,
            state: HandshakeState::Idle,
            nonce: [0u8; 16],
            server_nonce: [0u8; 16],
            pq_p: Vec::new(),
            pq_q: Vec::new(),
            auth_key: [0u8; 256],
            salt: random_i64()?,
            session_id: random_i64()?,
            last_msg_id: 0,
            content_seq: 0,
            secret_chats: HashMap::new(),
        })
    }

    pub fn start_handshake(&mut self, now_ms: u64) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        self.nonce = random_u128_bytes()?;
        self.state = HandshakeState::SentPq;
        let obj = TlObject::ReqPqMulti { nonce: self.nonce };
        self.pack_unencrypted_frame(&obj, now_ms)
    }

    fn pack_unencrypted_frame(
        &mut self,
        obj: &TlObject,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let body = obj.encode();
        let msg_id = next_msg_id(&mut self.last_msg_id, now_ms, 0);
        let raw = pack_unencrypted(msg_id, &body);
        let frame = encode_frame(self.mode, &raw)?;
        let cid = obj.constructor_id();
        let wire = WireEvent {
            dir: "OUT",
            layer: "HANDSHAKE",
            name: id::name(cid).to_string(),
            constructor: format!("0x{cid:08x}"),
            bytes: frame.len(),
            msg_id: format!("0x{:016x}", msg_id as u64),
            seq_no: 0,
            is_e2ee: false,
            hex_preview: format_hex_preview(&raw),
            ts_ms: now_ms,
        };
        Ok((frame, wire))
    }

    pub fn pack_tl(
        &mut self,
        obj: &TlObject,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        if self.state != HandshakeState::Ready {
            return Err(ProtoError::InvalidState("session not ready"));
        }
        let body = obj.encode();
        let msg_id = next_msg_id(&mut self.last_msg_id, now_ms, 0);
        let seq_no = if obj.is_content_related() {
            let s = self.content_seq * 2 + 1;
            self.content_seq += 1;
            s
        } else {
            self.content_seq * 2
        };
        let (raw, _mk) =
            pack_encrypted(&self.auth_key, 0, self.salt, self.session_id, msg_id, seq_no, &body)?;
        let frame = encode_frame(self.mode, &raw)?;
        let cid = obj.constructor_id();
        let is_e2ee = matches!(
            obj,
            TlObject::SecretRequestEncryption { .. }
                | TlObject::SecretAcceptEncryption { .. }
                | TlObject::SecretSendEncrypted { .. }
        );
        let layer = if is_e2ee {
            "E2EE"
        } else if matches!(
            obj,
            TlObject::Ping { .. } | TlObject::Pong { .. } | TlObject::MsgsAck { .. }
        ) {
            "SERVICE"
        } else {
            "CLOUD"
        };
        let wire = WireEvent {
            dir: "OUT",
            layer,
            name: id::name(cid).to_string(),
            constructor: format!("0x{cid:08x}"),
            bytes: frame.len(),
            msg_id: format!("0x{:016x}", msg_id as u64),
            seq_no,
            is_e2ee,
            hex_preview: format_hex_preview(&raw[24..]),
            ts_ms: now_ms,
        };
        Ok((frame, wire))
    }

    pub fn initiate_secret_chat(
        &mut self,
        chat_id: i64,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let (sc, g_a) = SecretChat::initiate(chat_id)?;
        self.secret_chats.insert(chat_id, sc);
        let obj = TlObject::SecretRequestEncryption {
            chat_id,
            random_id: random_i64()?,
            g_a,
        };
        self.pack_tl(&obj, now_ms)
    }

    pub fn send_secret_text(
        &mut self,
        chat_id: i64,
        random_id: i64,
        text: String,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent, String), ProtoError> {
        let (fp, encrypted_data) = {
            let sc = self
                .secret_chats
                .get_mut(&chat_id)
                .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
            let ttl = sc.ttl_seconds;
            let inner = TlObject::DecryptedMessage {
                random_id,
                ttl,
                text,
            };
            sc.encrypt_object(&inner)?
        };
        let ct_hex = format_hex_preview(&encrypted_data[24..]);
        let obj = TlObject::SecretSendEncrypted {
            chat_id,
            random_id,
            key_fingerprint: fp,
            encrypted_data,
        };
        let (frame, wire) = self.pack_tl(&obj, now_ms)?;
        Ok((frame, wire, ct_hex))
    }

    pub fn trigger_rekey(
        &mut self,
        chat_id: i64,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let exchange_id = random_i64()?;
        let (fp, encrypted_data) = {
            let sc = self
                .secret_chats
                .get_mut(&chat_id)
                .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
            let g_a = sc.begin_rekey(exchange_id)?;
            let inner = TlObject::DecryptedActionRequestKey { exchange_id, g_a };
            sc.encrypt_object(&inner)?
        };
        let obj = TlObject::SecretSendEncrypted {
            chat_id,
            random_id: random_i64()?,
            key_fingerprint: fp,
            encrypted_data,
        };
        self.pack_tl(&obj, now_ms)
    }

    pub fn set_secret_ttl(
        &mut self,
        chat_id: i64,
        ttl_seconds: i32,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let (fp, encrypted_data) = {
            let sc = self
                .secret_chats
                .get_mut(&chat_id)
                .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
            sc.ttl_seconds = ttl_seconds;
            let inner = TlObject::DecryptedActionSetTtl { ttl_seconds };
            sc.encrypt_object(&inner)?
        };
        let obj = TlObject::SecretSendEncrypted {
            chat_id,
            random_id: random_i64()?,
            key_fingerprint: fp,
            encrypted_data,
        };
        self.pack_tl(&obj, now_ms)
    }

    pub fn set_screenshot_policy(
        &mut self,
        chat_id: i64,
        allow_screenshots: bool,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let (fp, encrypted_data) = {
            let sc = self
                .secret_chats
                .get_mut(&chat_id)
                .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
            sc.allow_screenshots = allow_screenshots;
            let inner = TlObject::DecryptedActionSetScreenshot { allow_screenshots };
            sc.encrypt_object(&inner)?
        };
        let obj = TlObject::SecretSendEncrypted {
            chat_id,
            random_id: random_i64()?,
            key_fingerprint: fp,
            encrypted_data,
        };
        self.pack_tl(&obj, now_ms)
    }

    pub fn notify_screenshot_taken(
        &mut self,
        chat_id: i64,
        now_ms: u64,
    ) -> Result<(Vec<u8>, WireEvent), ProtoError> {
        let (fp, encrypted_data) = {
            let sc = self
                .secret_chats
                .get_mut(&chat_id)
                .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
            sc.encrypt_object(&TlObject::DecryptedActionScreenshotTaken)?
        };
        let obj = TlObject::SecretSendEncrypted {
            chat_id,
            random_id: random_i64()?,
            key_fingerprint: fp,
            encrypted_data,
        };
        self.pack_tl(&obj, now_ms)
    }

    /// Processes an incoming framed MTProto 2.0 packet. Returns `(outbound_frames, events)`.
    pub fn on_frame(
        &mut self,
        frame: &[u8],
        now_ms: u64,
    ) -> Result<(Vec<Vec<u8>>, Vec<ClientEvent>), ProtoError> {
        let (raw, _) = decode_frame(self.mode, frame)?;
        let mut outbound = Vec::new();
        let mut events = Vec::new();

        if self.state != HandshakeState::Ready {
            let (msg_id, body) = unpack_unencrypted(raw)?;
            let obj = TlObject::decode(&body)?;
            let cid = obj.constructor_id();
            events.push(ClientEvent::Wire(WireEvent {
                dir: "IN",
                layer: "HANDSHAKE",
                name: id::name(cid).to_string(),
                constructor: format!("0x{cid:08x}"),
                bytes: frame.len(),
                msg_id: format!("0x{:016x}", msg_id as u64),
                seq_no: 0,
                is_e2ee: false,
                hex_preview: format_hex_preview(raw),
                ts_ms: now_ms,
            }));

            match obj {
                TlObject::ResPq {
                    nonce,
                    server_nonce,
                    pq,
                    fingerprints,
                } if self.state == HandshakeState::SentPq && nonce == self.nonce => {
                    self.server_nonce = server_nonce;
                    if pq.len() != 8 {
                        return Err(ProtoError::InvalidPqFactors);
                    }
                    let pq_val = u64::from_be_bytes(pq.try_into().unwrap());
                    let (p, q) = factor_pq(pq_val).ok_or(ProtoError::InvalidPqFactors)?;
                    self.pq_p = p.to_be_bytes().to_vec();
                    self.pq_q = q.to_be_bytes().to_vec();
                    self.state = HandshakeState::SentDh;
                    let req = TlObject::ReqDhParams {
                        nonce: self.nonce,
                        server_nonce: self.server_nonce,
                        p: self.pq_p.clone(),
                        q: self.pq_q.clone(),
                        fingerprint: fingerprints.first().copied().unwrap_or(0),
                    };
                    let (f, w) = self.pack_unencrypted_frame(&req, now_ms)?;
                    outbound.push(f);
                    events.push(ClientEvent::Wire(w));
                }
                TlObject::ServerDhParamsOk {
                    nonce,
                    server_nonce,
                    g_a,
                    ..
                } if self.state == HandshakeState::SentDh
                    && nonce == self.nonce
                    && server_nonce == self.server_nonce =>
                {
                    let kp = DhKeyPair::generate()?;
                    self.auth_key = kp.compute_shared(&g_a)?;
                    self.state = HandshakeState::SentClientDh;
                    let req = TlObject::SetClientDhParams {
                        nonce: self.nonce,
                        server_nonce: self.server_nonce,
                        g_b: kp.public_bytes.to_vec(),
                    };
                    let (f, w) = self.pack_unencrypted_frame(&req, now_ms)?;
                    outbound.push(f);
                    events.push(ClientEvent::Wire(w));
                }
                TlObject::DhGenOk {
                    nonce,
                    server_nonce,
                    new_nonce_hash1,
                } if self.state == HandshakeState::SentClientDh
                    && nonce == self.nonce
                    && server_nonce == self.server_nonce =>
                {
                    let expected =
                        handshake_confirm_hash(&self.nonce, &self.server_nonce, &self.auth_key);
                    if new_nonce_hash1 != expected {
                        return Err(ProtoError::MsgKeyMismatch);
                    }
                    self.state = HandshakeState::Ready;
                    let kid = auth_key_id(&self.auth_key);
                    events.push(ClientEvent::HandshakeReady {
                        auth_key_id: format!("0x{:016x}", kid as u64),
                        fingerprint_hex: to_hex(&expected[0..8]),
                    });
                }
                _ => return Err(ProtoError::InvalidState("unexpected handshake packet")),
            }
            return Ok((outbound, events));
        }

        let env = unpack_encrypted(&self.auth_key, 8, raw)?;
        let obj = TlObject::decode(&env.body)?;
        let cid = obj.constructor_id();
        let is_e2ee = matches!(
            obj,
            TlObject::SecretRequestEncryption { .. }
                | TlObject::SecretAcceptEncryption { .. }
                | TlObject::SecretMessageAck { .. }
                | TlObject::SecretNewEncrypted { .. }
        );
        let layer = if is_e2ee {
            "E2EE"
        } else if matches!(obj, TlObject::Pong { .. } | TlObject::MsgsAck { .. }) {
            "SERVICE"
        } else {
            "CLOUD"
        };
        events.push(ClientEvent::Wire(WireEvent {
            dir: "IN",
            layer,
            name: id::name(cid).to_string(),
            constructor: format!("0x{cid:08x}"),
            bytes: frame.len(),
            msg_id: format!("0x{:016x}", env.msg_id as u64),
            seq_no: env.seq_no,
            is_e2ee,
            hex_preview: format_hex_preview(&raw[24..]),
            ts_ms: now_ms,
        }));

        match obj {
            TlObject::Pong { ping_id, .. } => events.push(ClientEvent::Pong { ping_id }),
            TlObject::CloudMessageAck {
                random_id,
                server_msg_id,
                peer_id,
                date,
            } => events.push(ClientEvent::CloudMessageAck {
                random_id: random_id.to_string(),
                server_msg_id: server_msg_id.to_string(),
                peer_id,
                date,
            }),
            TlObject::CloudNewMessage {
                server_msg_id,
                peer_id,
                sender,
                text,
                date,
                reply_to,
            } => events.push(ClientEvent::CloudNewMessage {
                server_msg_id: server_msg_id.to_string(),
                peer_id,
                sender,
                text,
                date,
                reply_to: reply_to.to_string(),
            }),
            TlObject::CloudPostAck {
                random_id,
                post_id,
                date,
            } => events.push(ClientEvent::CloudPostAck {
                random_id: random_id.to_string(),
                post_id: post_id.to_string(),
                date,
            }),
            TlObject::SecretRequestEncryption { chat_id, g_a, .. } => {
                let (sc, g_b, fp) = SecretChat::accept(chat_id, &g_a)?;
                let ident = to_hex(&sc.identicon()[0..36]);
                self.secret_chats.insert(chat_id, sc);
                let accept = TlObject::SecretAcceptEncryption {
                    chat_id,
                    g_b,
                    key_fingerprint: fp,
                };
                let (f, w) = self.pack_tl(&accept, now_ms)?;
                outbound.push(f);
                events.push(ClientEvent::Wire(w));
                events.push(ClientEvent::SecretReady {
                    chat_id,
                    fingerprint_hex: format!("{:016x}", fp as u64),
                    identicon_hex: ident,
                    rekey_count: 0,
                    messages_since_rekey: 0,
                    ttl_seconds: 0,
                    allow_screenshots: false,
                });
            }
            TlObject::SecretAcceptEncryption {
                chat_id,
                g_b,
                key_fingerprint,
            } => {
                let sc = self
                    .secret_chats
                    .get_mut(&chat_id)
                    .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
                let fp = sc.finalize_handshake(&g_b, key_fingerprint)?;
                events.push(ClientEvent::SecretReady {
                    chat_id,
                    fingerprint_hex: format!("{:016x}", fp as u64),
                    identicon_hex: to_hex(&sc.identicon()[0..36]),
                    rekey_count: sc.rekey_count,
                    messages_since_rekey: sc.messages_since_rekey,
                    ttl_seconds: sc.ttl_seconds,
                    allow_screenshots: sc.allow_screenshots,
                });
            }
            TlObject::SecretMessageAck {
                random_id,
                chat_id,
                date,
            } => {
                let count = self
                    .secret_chats
                    .get(&chat_id)
                    .map(|s| s.messages_since_rekey)
                    .unwrap_or(0);
                events.push(ClientEvent::SecretMessageAck {
                    random_id: random_id.to_string(),
                    chat_id,
                    date,
                    messages_since_rekey: count,
                });
                if self
                    .secret_chats
                    .get(&chat_id)
                    .map(|s| s.needs_rekey() && s.pending_rekey.is_none())
                    .unwrap_or(false)
                {
                    let (f, w) = self.trigger_rekey(chat_id, now_ms)?;
                    outbound.push(f);
                    events.push(ClientEvent::Wire(w));
                }
            }
            TlObject::SecretNewEncrypted {
                chat_id,
                random_id,
                date,
                encrypted_data,
                ..
            } => {
                let ct_hex = format_hex_preview(&encrypted_data[24..]);
                let (inner, ttl) = {
                    let sc = self
                        .secret_chats
                        .get_mut(&chat_id)
                        .ok_or(ProtoError::UnknownSecretChat(chat_id))?;
                    sc.decrypt_object(&encrypted_data)?
                };
                match inner {
                    TlObject::DecryptedMessage { text, .. } => {
                        events.push(ClientEvent::SecretNewMessage {
                            chat_id,
                            random_id: random_id.to_string(),
                            text,
                            date,
                            ttl,
                            ciphertext_hex: ct_hex,
                        });
                    }
                    TlObject::DecryptedActionRequestKey { exchange_id, g_a } => {
                        let (fp, enc, ready_ev) = {
                            let sc = self.secret_chats.get_mut(&chat_id).unwrap();
                            let old_fp = sc.fingerprint;
                            let (g_b, new_fp) = sc.accept_rekey(&g_a)?;
                            let reply = TlObject::DecryptedActionAcceptKey {
                                exchange_id,
                                g_b,
                                key_fingerprint: new_fp,
                            };
                            // Encrypt reply under previous key or newly switched key?
                            // Both peers accept `prev_key` or active key, so encrypting with previous
                            // key allows the requester to decrypt before calling `finish_rekey`.
                            let saved_new = sc.key;
                            if let Some((pfp, pk)) = sc.prev_key {
                                sc.key = pk;
                                sc.fingerprint = pfp;
                            }
                            let (_, enc) = sc.encrypt_object(&reply)?;
                            sc.key = saved_new;
                            sc.fingerprint = new_fp;
                            let ev = ClientEvent::SecretReady {
                                chat_id,
                                fingerprint_hex: format!("{:016x}", new_fp as u64),
                                identicon_hex: to_hex(&sc.identicon()[0..36]),
                                rekey_count: sc.rekey_count,
                                messages_since_rekey: 0,
                                ttl_seconds: sc.ttl_seconds,
                                allow_screenshots: sc.allow_screenshots,
                            };
                            (old_fp, enc, ev)
                        };
                        let send = TlObject::SecretSendEncrypted {
                            chat_id,
                            random_id: random_i64()?,
                            key_fingerprint: fp,
                            encrypted_data: enc,
                        };
                        let (f, w) = self.pack_tl(&send, now_ms)?;
                        outbound.push(f);
                        events.push(ClientEvent::Wire(w));
                        events.push(ready_ev);
                    }
                    TlObject::DecryptedActionAcceptKey {
                        exchange_id,
                        g_b,
                        key_fingerprint,
                    } => {
                        let sc = self.secret_chats.get_mut(&chat_id).unwrap();
                        let new_fp = sc.finish_rekey(exchange_id, &g_b, key_fingerprint)?;
                        events.push(ClientEvent::SecretReady {
                            chat_id,
                            fingerprint_hex: format!("{:016x}", new_fp as u64),
                            identicon_hex: to_hex(&sc.identicon()[0..36]),
                            rekey_count: sc.rekey_count,
                            messages_since_rekey: 0,
                            ttl_seconds: sc.ttl_seconds,
                            allow_screenshots: sc.allow_screenshots,
                        });
                    }
                    TlObject::DecryptedActionSetTtl { ttl_seconds } => {
                        let sc = self.secret_chats.get_mut(&chat_id).unwrap();
                        sc.ttl_seconds = ttl_seconds;
                        events.push(ClientEvent::SecretTtlChanged {
                            chat_id,
                            ttl_seconds,
                        });
                    }
                    TlObject::DecryptedActionSetScreenshot { allow_screenshots } => {
                        let sc = self.secret_chats.get_mut(&chat_id).unwrap();
                        sc.allow_screenshots = allow_screenshots;
                        events.push(ClientEvent::SecretScreenshotPolicy {
                            chat_id,
                            allow_screenshots,
                        });
                    }
                    TlObject::DecryptedActionScreenshotTaken => {
                        events.push(ClientEvent::SecretScreenshotTaken { chat_id });
                    }
                    _ => {}
                }
            }
            _ => {}
        }

        Ok((outbound, events))
    }
}

/// Server-side MTProto 2.0 session (shared by native `ribbon-server` and offline Wasm loopback).
pub struct ServerSession {
    pub mode: FramingMode,
    pub ready: bool,
    nonce: [u8; 16],
    server_nonce: [u8; 16],
    pq: u64,
    dh: Option<DhKeyPair>,
    pub auth_key: [u8; 256],
    pub salt: i64,
    pub session_id: i64,
    last_msg_id: i64,
    content_seq: i32,
}

impl ServerSession {
    pub fn new(mode: FramingMode) -> Result<Self, ProtoError> {
        Ok(Self {
            mode,
            ready: false,
            nonce: [0u8; 16],
            server_nonce: [0u8; 16],
            pq: 0,
            dh: None,
            auth_key: [0u8; 256],
            salt: random_i64()?,
            session_id: 0,
            last_msg_id: 0,
            content_seq: 0,
        })
    }

    pub fn pack_unencrypted(&mut self, obj: &TlObject, now_ms: u64) -> Result<Vec<u8>, ProtoError> {
        let msg_id = next_msg_id(&mut self.last_msg_id, now_ms, 1);
        let raw = pack_unencrypted(msg_id, &obj.encode());
        encode_frame(self.mode, &raw)
    }

    pub fn pack_tl(
        &mut self,
        obj: &TlObject,
        is_response: bool,
        now_ms: u64,
    ) -> Result<Vec<u8>, ProtoError> {
        let msg_id = next_msg_id(&mut self.last_msg_id, now_ms, if is_response { 1 } else { 3 });
        let seq_no = if obj.is_content_related() {
            let s = self.content_seq * 2 + 1;
            self.content_seq += 1;
            s
        } else {
            self.content_seq * 2
        };
        let (raw, _) = pack_encrypted(
            &self.auth_key,
            8,
            self.salt,
            self.session_id,
            msg_id,
            seq_no,
            &obj.encode(),
        )?;
        encode_frame(self.mode, &raw)
    }

    /// Returns `Ok(Left(handshake_reply))` during handshake or `Ok(Right(decoded_tl))` when ready.
    pub fn decode_incoming(
        &mut self,
        frame: &[u8],
        now_ms: u64,
    ) -> Result<ServerIncoming, ProtoError> {
        let (raw, _) = decode_frame(self.mode, frame)?;
        if !self.ready {
            let (_mid, body) = unpack_unencrypted(raw)?;
            let obj = TlObject::decode(&body)?;
            match obj {
                TlObject::ReqPqMulti { nonce } => {
                    self.nonce = nonce;
                    self.server_nonce = random_u128_bytes()?;
                    // Pick two 31-bit primes so client PQ factoring is fast (< 1ms) yet real.
                    const PRIMES: [u64; 8] = [
                        1_000_000_007,
                        1_000_000_009,
                        1_000_000_021,
                        1_000_000_033,
                        1_000_000_087,
                        1_000_000_093,
                        1_000_000_097,
                        1_000_000_103,
                    ];
                    let mut r = [0u8; 2];
                    fill_random(&mut r)?;
                    let p = PRIMES[(r[0] as usize) % PRIMES.len()];
                    let q = PRIMES[(r[1] as usize) % PRIMES.len()];
                    self.pq = p * q;
                    let resp = TlObject::ResPq {
                        nonce,
                        server_nonce: self.server_nonce,
                        pq: self.pq.to_be_bytes().to_vec(),
                        fingerprints: vec![0x5249_4242_4f4e_0001u64 as i64],
                    };
                    return Ok(ServerIncoming::HandshakeReply(
                        self.pack_unencrypted(&resp, now_ms)?,
                    ));
                }
                TlObject::ReqDhParams {
                    nonce,
                    server_nonce,
                    p,
                    q,
                    ..
                } if nonce == self.nonce && server_nonce == self.server_nonce => {
                    if p.len() != 8 || q.len() != 8 {
                        return Err(ProtoError::InvalidPqFactors);
                    }
                    let pv = u64::from_be_bytes(p.try_into().unwrap());
                    let qv = u64::from_be_bytes(q.try_into().unwrap());
                    if pv <= 1 || qv <= 1 || pv.checked_mul(qv) != Some(self.pq) {
                        return Err(ProtoError::InvalidPqFactors);
                    }
                    let kp = DhKeyPair::generate()?;
                    let g_a = kp.public_bytes.to_vec();
                    self.dh = Some(kp);
                    let resp = TlObject::ServerDhParamsOk {
                        nonce,
                        server_nonce,
                        g: DH_GENERATOR as i32,
                        dh_prime: dh_prime_bytes().to_vec(),
                        g_a,
                        server_time: (now_ms / 1000) as i32,
                    };
                    return Ok(ServerIncoming::HandshakeReply(
                        self.pack_unencrypted(&resp, now_ms)?,
                    ));
                }
                TlObject::SetClientDhParams {
                    nonce,
                    server_nonce,
                    g_b,
                } if nonce == self.nonce && server_nonce == self.server_nonce => {
                    let kp = self
                        .dh
                        .take()
                        .ok_or(ProtoError::InvalidState("missing server DH"))?;
                    self.auth_key = kp.compute_shared(&g_b)?;
                    self.ready = true;
                    let hash1 = handshake_confirm_hash(&nonce, &server_nonce, &self.auth_key);
                    let resp = TlObject::DhGenOk {
                        nonce,
                        server_nonce,
                        new_nonce_hash1: hash1,
                    };
                    return Ok(ServerIncoming::HandshakeReply(
                        self.pack_unencrypted(&resp, now_ms)?,
                    ));
                }
                _ => return Err(ProtoError::InvalidState("invalid server handshake step")),
            }
        }

        let env = unpack_encrypted(&self.auth_key, 0, raw)?;
        self.session_id = env.session_id;
        let obj = TlObject::decode(&env.body)?;
        Ok(ServerIncoming::Message {
            msg_id: env.msg_id,
            obj,
        })
    }
}

pub enum ServerIncoming {
    HandshakeReply(Vec<u8>),
    Message { msg_id: i64, obj: TlObject },
}

/// Embedded loopback relay with genuine cloud-encryption-at-rest and real DH-paired
/// 1v1 E2EE peer simulators (so static web previews exercise 100% real cryptography).
pub struct LoopbackRelay {
    pub server: ServerSession,
    pub vault: CloudVault,
    pub cloud_records: Vec<Vec<u8>>,
    next_msg_id: i64,
    next_post_id: i64,
    peer_secrets: HashMap<i64, SecretChat>,
    reply_cursor: HashMap<i64, usize>,
}

impl LoopbackRelay {
    pub fn new(mode: FramingMode) -> Result<Self, ProtoError> {
        let mut master = [0u8; 32];
        fill_random(&mut master)?;
        Ok(Self {
            server: ServerSession::new(mode)?,
            vault: CloudVault::from_master_secret(&master),
            cloud_records: Vec::new(),
            next_msg_id: 5000,
            next_post_id: 900,
            peer_secrets: HashMap::new(),
            reply_cursor: HashMap::new(),
        })
    }

    pub fn handle_frame(
        &mut self,
        frame: &[u8],
        now_ms: u64,
    ) -> Result<(Vec<Vec<u8>>, Option<(u64, Vec<u8>)>), ProtoError> {
        let date = (now_ms / 1000) as i32;
        let mut immediate = Vec::new();
        let mut delayed: Option<(u64, Vec<u8>)> = None;

        match self.server.decode_incoming(frame, now_ms)? {
            ServerIncoming::HandshakeReply(f) => immediate.push(f),
            ServerIncoming::Message { msg_id, obj } => match obj {
                TlObject::Ping { ping_id } => {
                    immediate.push(
                        self.server
                            .pack_tl(&TlObject::Pong { msg_id, ping_id }, true, now_ms)?,
                    );
                }
                TlObject::CloudSendMessage {
                    peer_id,
                    random_id,
                    sender,
                    text,
                    reply_to,
                } => {
                    self.next_msg_id += 1;
                    let smid = self.next_msg_id;
                    let stored = TlObject::CloudNewMessage {
                        server_msg_id: smid,
                        peer_id,
                        sender,
                        text,
                        date,
                        reply_to,
                    }
                    .encode();
                    // Encrypt at rest in simulated cloud vault
                    self.cloud_records.push(self.vault.seal(&stored)?);
                    immediate.push(self.server.pack_tl(
                        &TlObject::CloudMessageAck {
                            random_id,
                            server_msg_id: smid,
                            peer_id,
                            date,
                        },
                        true,
                        now_ms,
                    )?);
                }
                TlObject::CloudCreatePost {
                    random_id,
                    author,
                    handle,
                    title,
                    caption,
                    tag,
                    palette,
                    aspect,
                } => {
                    self.next_post_id += 1;
                    let pid = self.next_post_id;
                    let record = TlObject::CloudCreatePost {
                        random_id: pid,
                        author,
                        handle,
                        title,
                        caption,
                        tag,
                        palette,
                        aspect,
                    }
                    .encode();
                    self.cloud_records.push(self.vault.seal(&record)?);
                    immediate.push(self.server.pack_tl(
                        &TlObject::CloudPostAck {
                            random_id,
                            post_id: pid,
                            date,
                        },
                        true,
                        now_ms,
                    )?);
                }
                TlObject::SecretRequestEncryption { chat_id, g_a, .. } => {
                    let (peer_sc, g_b, fp) = SecretChat::accept(chat_id, &g_a)?;
                    self.peer_secrets.insert(chat_id, peer_sc);
                    immediate.push(self.server.pack_tl(
                        &TlObject::SecretAcceptEncryption {
                            chat_id,
                            g_b,
                            key_fingerprint: fp,
                        },
                        true,
                        now_ms,
                    )?);
                }
                TlObject::SecretSendEncrypted {
                    chat_id,
                    random_id,
                    encrypted_data,
                    ..
                } => {
                    // Server acks blindly without inspecting encrypted_data
                    immediate.push(self.server.pack_tl(
                        &TlObject::SecretMessageAck {
                            random_id,
                            chat_id,
                            date,
                        },
                        true,
                        now_ms,
                    )?);

                    // Simulated remote peer device decrypts inside its own SecretChat state
                    if let Some(peer) = self.peer_secrets.get_mut(&chat_id) {
                        let (inner, _) = peer.decrypt_object(&encrypted_data)?;
                        match inner {
                            TlObject::DecryptedActionRequestKey { exchange_id, g_a } => {
                                let old_fp = peer.fingerprint;
                                let (g_b, new_fp) = peer.accept_rekey(&g_a)?;
                                let saved = peer.key;
                                if let Some((pfp, pk)) = peer.prev_key {
                                    peer.key = pk;
                                    peer.fingerprint = pfp;
                                }
                                let (_, reply_enc) = peer.encrypt_object(
                                    &TlObject::DecryptedActionAcceptKey {
                                        exchange_id,
                                        g_b,
                                        key_fingerprint: new_fp,
                                    },
                                )?;
                                peer.key = saved;
                                peer.fingerprint = new_fp;
                                immediate.push(self.server.pack_tl(
                                    &TlObject::SecretNewEncrypted {
                                        chat_id,
                                        random_id: random_i64()?,
                                        key_fingerprint: old_fp,
                                        date,
                                        encrypted_data: reply_enc,
                                    },
                                    false,
                                    now_ms,
                                )?);
                            }
                            TlObject::DecryptedActionSetTtl { ttl_seconds } => {
                                peer.ttl_seconds = ttl_seconds;
                            }
                            TlObject::DecryptedActionSetScreenshot { allow_screenshots } => {
                                peer.allow_screenshots = allow_screenshots;
                            }
                            TlObject::DecryptedActionScreenshotTaken => {}
                            TlObject::DecryptedMessage { text, ttl, .. } => {
                                peer.ttl_seconds = ttl;
                                let idx = self.reply_cursor.entry(chat_id).or_insert(0);
                                let reply_text = pick_peer_reply(chat_id, *idx, &text);
                                *idx += 1;
                                let rid = random_i64()?;
                                let (fp, reply_enc) = peer.encrypt_object(
                                    &TlObject::DecryptedMessage {
                                        random_id: rid,
                                        ttl,
                                        text: reply_text,
                                    },
                                )?;
                                let push = self.server.pack_tl(
                                    &TlObject::SecretNewEncrypted {
                                        chat_id,
                                        random_id: rid,
                                        key_fingerprint: fp,
                                        date: date + 1,
                                        encrypted_data: reply_enc,
                                    },
                                    false,
                                    now_ms + 650,
                                )?;
                                delayed = Some((650, push));
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            },
        }
        Ok((immediate, delayed))
    }
}

fn pick_peer_reply(chat_id: i64, idx: usize, user_text: &str) -> String {
    let replies: &[&str] = match chat_id {
        2001 => &[
            "收到啦！这条私密消息刚用我们的 2048-bit DH 密钥在本地解开，点顶部锁图标可以核对 12×12 指纹哦 🎀",
            "哇好喜欢这套思路～我等会儿也整理一份粉色系腮红和丝带发饰清单发你，完全不经过云端明文！",
            "顺便试试发一张 X 分享卡片呀，Ribbon 导出的海报自带渐变质感，在 TG 频道里也超吸睛 ✨",
        ],
        2002 => &[
            "嗯嗯看到了～这条消息走的是双重 AES-256-IGE，中继服务器只能看到一堆随机密文。",
            "刚试了新的地雷系蝴蝶结领结，周末出外景拍照前我们可以在这里核对一下路线 🖤",
            "你还可以点右上角开启「阅后即焚」或手动 PFS 密钥轮换，体验超丝滑～",
        ],
        _ => &[
            "嗨！1v1 私密聊天已默认启用端到端加密，只有我们两台设备能解密内容 💌",
            "刚刚同步确认过指纹一致，接下来可以放心聊穿搭和妆造细节啦！",
        ],
    };
    if user_text.contains("指纹") || user_text.contains("加密") || user_text.contains("key") {
        return "我这边看到的指纹完全一致！刚才那条消息的明文长度都被随机填充到 16 字节对齐，安全感满满 🔒".into();
    }
    replies[idx % replies.len()].into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pump(
        client: &mut ClientSession,
        relay: &mut LoopbackRelay,
        initial: Vec<u8>,
        now_ms: u64,
    ) -> (Vec<ClientEvent>, Option<Vec<u8>>) {
        let mut queue = vec![initial];
        let mut all_events = Vec::new();
        let mut delayed_out = None;
        while let Some(frame) = queue.pop() {
            let (back, delayed) = relay.handle_frame(&frame, now_ms).unwrap();
            if let Some((_, df)) = delayed {
                delayed_out = Some(df);
            }
            for bf in back {
                let (out, evs) = client.on_frame(&bf, now_ms).unwrap();
                all_events.extend(evs);
                queue.extend(out);
            }
        }
        (all_events, delayed_out)
    }

    #[test]
    fn full_handshake_cloud_and_e2ee_rekey_flow() {
        let mut client = ClientSession::new(FramingMode::Intermediate).unwrap();
        let mut relay = LoopbackRelay::new(FramingMode::Intermediate).unwrap();
        let t = 1_766_000_000_000u64;

        let (start_frame, _) = client.start_handshake(t).unwrap();
        let (evs, _) = pump(&mut client, &mut relay, start_frame, t);
        assert_eq!(client.state, HandshakeState::Ready);
        assert_eq!(client.auth_key, relay.server.auth_key);
        assert!(evs.iter().any(|e| matches!(e, ClientEvent::HandshakeReady { .. })));

        // Cloud send (encrypted in transit + sealed at rest)
        let (cf, _) = client
            .pack_tl(
                &TlObject::CloudSendMessage {
                    peer_id: -1001,
                    random_id: 111,
                    sender: "Yuki".into(),
                    text: "Hello cloud".into(),
                    reply_to: 0,
                },
                t + 10,
            )
            .unwrap();
        let (evs, _) = pump(&mut client, &mut relay, cf, t + 10);
        assert_eq!(relay.cloud_records.len(), 1);
        assert!(evs.iter().any(|e| matches!(e, ClientEvent::CloudMessageAck { .. })));

        // 1v1 Secret Chat DH handshake + double-encrypted message + reply + PFS rekey
        let (sf, _) = client.initiate_secret_chat(2001, t + 20).unwrap();
        let (evs, _) = pump(&mut client, &mut relay, sf, t + 20);
        assert!(evs.iter().any(|e| matches!(e, ClientEvent::SecretReady { chat_id: 2001, .. })));

        let (mf, _, ct_hex) = client
            .send_secret_text(2001, 222, "仅双方可见".into(), t + 30)
            .unwrap();
        assert!(!ct_hex.is_empty());
        let (evs, delayed) = pump(&mut client, &mut relay, mf, t + 30);
        assert!(evs.iter().any(|e| matches!(e, ClientEvent::SecretMessageAck { .. })));
        let delayed_frame = delayed.expect("expected loopback peer E2EE reply");
        let (_, reply_evs) = client.on_frame(&delayed_frame, t + 700).unwrap();
        assert!(reply_evs.iter().any(|e| matches!(e, ClientEvent::SecretNewMessage { chat_id: 2001, .. })));

        // PFS rekey
        let old_fp = client.secret_chats[&2001].fingerprint;
        let (rf, _) = client.trigger_rekey(2001, t + 800).unwrap();
        let _ = pump(&mut client, &mut relay, rf, t + 800);
        assert_ne!(client.secret_chats[&2001].fingerprint, old_fp);
        assert_eq!(client.secret_chats[&2001].rekey_count, 1);

        // Screenshot policy & notification
        assert!(!client.secret_chats[&2001].allow_screenshots);
        let (pf, _) = client.set_screenshot_policy(2001, true, t + 850).unwrap();
        let _ = pump(&mut client, &mut relay, pf, t + 850);
        assert!(client.secret_chats[&2001].allow_screenshots);
        assert!(relay.peer_secrets[&2001].allow_screenshots);
        let (nf, _) = client.notify_screenshot_taken(2001, t + 860).unwrap();
        let _ = pump(&mut client, &mut relay, nf, t + 860);
    }
}
