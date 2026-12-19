//! Telegram-compatible TL (Type Language) binary serializer & deserializer.
//!
//! Wire format rules match MTProto 2.0:
//! - Little-endian 32-bit/64-bit/double primitives and constructor IDs.
//! - `bytes` / `string`: 1-byte length if `<= 253`, otherwise `0xFE` + 3-byte LE length,
//!   followed by UTF-8/raw bytes padded with zeroes to a 4-byte boundary.
//! - `Vector<T>`: constructor `0x1cb5c415` + `u32` count + bare elements.

use core::fmt;

/// Compile-time IEEE CRC32 used for TL constructor ID derivation.
pub const fn tl_crc32(input: &str) -> u32 {
    let bytes = input.as_bytes();
    let mut crc: u32 = 0xFFFF_FFFF;
    let mut i = 0;
    while i < bytes.len() {
        crc ^= bytes[i] as u32;
        let mut bit = 0;
        while bit < 8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
            bit += 1;
        }
        i += 1;
    }
    !crc
}

/// Official Telegram TL bare/boxed constructor IDs + Ribbon Layer-1 schema IDs.
pub mod id {
    use super::tl_crc32;

    pub const VECTOR: u32 = 0x1cb5_c415;
    pub const BOOL_TRUE: u32 = 0x9972_75b5;
    pub const BOOL_FALSE: u32 = 0xbc79_9737;

    // MTProto 2.0 handshake & service IDs (canonical Telegram IDs)
    pub const REQ_PQ_MULTI: u32 = 0xbe7e_8ef1;
    pub const RES_PQ: u32 = 0x0516_2463;
    pub const REQ_DH_PARAMS: u32 = 0xd712_e4be;
    pub const SERVER_DH_PARAMS_OK: u32 = 0xd0e8_075c;
    pub const SET_CLIENT_DH_PARAMS: u32 = 0xf504_5f1f;
    pub const DH_GEN_OK: u32 = 0x3bcb_f734;
    pub const PING: u32 = 0x7abe_77ec;
    pub const PONG: u32 = 0x3477_73c5;
    pub const MSGS_ACK: u32 = 0x62d6_b459;
    pub const BAD_MSG_NOTIFICATION: u32 = 0xa7ef_f811;
    pub const RPC_RESULT: u32 = 0xf35c_6d01;
    pub const MSG_CONTAINER: u32 = 0x73f1_f8dc;

    // Cloud chat & community (CRC32 of schema/ribbon.tl declarations)
    pub const CLOUD_SEND_MESSAGE: u32 =
        tl_crc32("cloud.sendMessage peer_id:long random_id:long sender:string text:string reply_to:long = CloudMessageAck");
    pub const CLOUD_MESSAGE_ACK: u32 =
        tl_crc32("cloud.messageAck random_id:long server_msg_id:long peer_id:long date:int = CloudMessageAck");
    pub const CLOUD_NEW_MESSAGE: u32 =
        tl_crc32("cloud.newMessage server_msg_id:long peer_id:long sender:string text:string date:int reply_to:long = Update");
    pub const CLOUD_GET_HISTORY: u32 =
        tl_crc32("cloud.getHistory peer_id:long limit:int offset_id:long = CloudHistory");
    pub const CLOUD_HISTORY: u32 =
        tl_crc32("cloud.history peer_id:long messages:Vector<bytes> = CloudHistory");
    pub const CLOUD_CREATE_POST: u32 =
        tl_crc32("cloud.createPost random_id:long author:string handle:string title:string caption:string tag:string palette:int aspect:int = CloudPostAck");
    pub const CLOUD_POST_ACK: u32 =
        tl_crc32("cloud.postAck random_id:long post_id:long date:int = CloudPostAck");

    // 1v1 Secret Chats (Default E2EE)
    pub const SECRET_REQUEST_ENCRYPTION: u32 =
        tl_crc32("secret.requestEncryption chat_id:long random_id:long g_a:bytes = SecretChatUpdate");
    pub const SECRET_ACCEPT_ENCRYPTION: u32 =
        tl_crc32("secret.acceptEncryption chat_id:long g_b:bytes key_fingerprint:long = SecretChatUpdate");
    pub const SECRET_SEND_ENCRYPTED: u32 =
        tl_crc32("secret.sendEncrypted chat_id:long random_id:long key_fingerprint:long encrypted_data:bytes = SecretMessageAck");
    pub const SECRET_MESSAGE_ACK: u32 =
        tl_crc32("secret.messageAck random_id:long chat_id:long date:int = SecretMessageAck");
    pub const SECRET_NEW_ENCRYPTED: u32 =
        tl_crc32("secret.newEncrypted chat_id:long random_id:long key_fingerprint:long date:int encrypted_data:bytes = Update");

    // Inner E2EE plaintext layer
    pub const DECRYPTED_MESSAGE_LAYER: u32 =
        tl_crc32("decryptedMessageLayer layer:int in_seq_no:int out_seq_no:int random_bytes:bytes ttl:int message:bytes = DecryptedMessageLayer");
    pub const DECRYPTED_MESSAGE: u32 =
        tl_crc32("decryptedMessage random_id:long ttl:int text:string = DecryptedMessage");
    pub const DECRYPTED_ACTION_REQUEST_KEY: u32 =
        tl_crc32("decryptedMessageActionRequestKey exchange_id:long g_a:bytes = DecryptedMessage");
    pub const DECRYPTED_ACTION_ACCEPT_KEY: u32 =
        tl_crc32("decryptedMessageActionAcceptKey exchange_id:long g_b:bytes key_fingerprint:long = DecryptedMessage");
    pub const DECRYPTED_ACTION_SET_TTL: u32 =
        tl_crc32("decryptedMessageActionSetTTL ttl_seconds:int = DecryptedMessage");
    pub const DECRYPTED_ACTION_SET_SCREENSHOT: u32 =
        tl_crc32("decryptedMessageActionSetScreenshot allow_screenshots:Bool = DecryptedMessage");
    pub const DECRYPTED_ACTION_SCREENSHOT_TAKEN: u32 =
        tl_crc32("decryptedMessageActionScreenshotTaken = DecryptedMessage");

    pub fn name(constructor: u32) -> &'static str {
        match constructor {
            REQ_PQ_MULTI => "req_pq_multi",
            RES_PQ => "resPQ",
            REQ_DH_PARAMS => "req_DH_params",
            SERVER_DH_PARAMS_OK => "server_DH_params_ok",
            SET_CLIENT_DH_PARAMS => "set_client_DH_params",
            DH_GEN_OK => "dh_gen_ok",
            PING => "ping",
            PONG => "pong",
            MSGS_ACK => "msgs_ack",
            BAD_MSG_NOTIFICATION => "bad_msg_notification",
            RPC_RESULT => "rpc_result",
            MSG_CONTAINER => "msg_container",
            CLOUD_SEND_MESSAGE => "cloud.sendMessage",
            CLOUD_MESSAGE_ACK => "cloud.messageAck",
            CLOUD_NEW_MESSAGE => "cloud.newMessage",
            CLOUD_GET_HISTORY => "cloud.getHistory",
            CLOUD_HISTORY => "cloud.history",
            CLOUD_CREATE_POST => "cloud.createPost",
            CLOUD_POST_ACK => "cloud.postAck",
            SECRET_REQUEST_ENCRYPTION => "secret.requestEncryption",
            SECRET_ACCEPT_ENCRYPTION => "secret.acceptEncryption",
            SECRET_SEND_ENCRYPTED => "secret.sendEncrypted",
            SECRET_MESSAGE_ACK => "secret.messageAck",
            SECRET_NEW_ENCRYPTED => "secret.newEncrypted",
            DECRYPTED_MESSAGE_LAYER => "decryptedMessageLayer",
            DECRYPTED_MESSAGE => "decryptedMessage",
            DECRYPTED_ACTION_REQUEST_KEY => "decryptedMessageActionRequestKey",
            DECRYPTED_ACTION_ACCEPT_KEY => "decryptedMessageActionAcceptKey",
            DECRYPTED_ACTION_SET_TTL => "decryptedMessageActionSetTTL",
            DECRYPTED_ACTION_SET_SCREENSHOT => "decryptedMessageActionSetScreenshot",
            DECRYPTED_ACTION_SCREENSHOT_TAKEN => "decryptedMessageActionScreenshotTaken",
            _ => "unknown",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TlError {
    UnexpectedEof,
    InvalidUtf8,
    InvalidBool(u32),
    InvalidVector(u32),
    UnknownConstructor(u32),
    LengthTooLarge(usize),
}

impl fmt::Display for TlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TlError::UnexpectedEof => write!(f, "unexpected end of TL buffer"),
            TlError::InvalidUtf8 => write!(f, "invalid UTF-8 in TL string"),
            TlError::InvalidBool(v) => write!(f, "invalid TL bool constructor 0x{v:08x}"),
            TlError::InvalidVector(v) => write!(f, "invalid TL vector constructor 0x{v:08x}"),
            TlError::UnknownConstructor(v) => write!(f, "unknown TL constructor 0x{v:08x}"),
            TlError::LengthTooLarge(n) => write!(f, "TL byte slice too large: {n}"),
        }
    }
}

impl std::error::Error for TlError {}

#[derive(Default, Debug, Clone)]
pub struct TlWriter {
    buf: Vec<u8>,
}

impl TlWriter {
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: Vec::with_capacity(cap),
        }
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.buf
    }

    pub fn as_slice(&self) -> &[u8] {
        &self.buf
    }

    pub fn write_u32(&mut self, v: u32) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_i32(&mut self, v: i32) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_u64(&mut self, v: u64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_i64(&mut self, v: i64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_f64(&mut self, v: f64) {
        self.buf.extend_from_slice(&v.to_le_bytes());
    }

    pub fn write_bool(&mut self, v: bool) {
        self.write_u32(if v { id::BOOL_TRUE } else { id::BOOL_FALSE });
    }

    pub fn write_int128(&mut self, v: &[u8; 16]) {
        self.buf.extend_from_slice(v);
    }

    pub fn write_int256(&mut self, v: &[u8; 32]) {
        self.buf.extend_from_slice(v);
    }

    pub fn write_raw(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    pub fn write_bytes(&mut self, data: &[u8]) {
        let len = data.len();
        let header_len = if len <= 253 {
            self.buf.push(len as u8);
            1
        } else {
            assert!(len < (1 << 24), "TL bytes length exceeds 16 MiB");
            self.buf.push(0xFE);
            self.buf.push((len & 0xFF) as u8);
            self.buf.push(((len >> 8) & 0xFF) as u8);
            self.buf.push(((len >> 16) & 0xFF) as u8);
            4
        };
        self.buf.extend_from_slice(data);
        let pad = (4 - ((header_len + len) % 4)) % 4;
        for _ in 0..pad {
            self.buf.push(0);
        }
    }

    pub fn write_string(&mut self, s: &str) {
        self.write_bytes(s.as_bytes());
    }

    pub fn write_vector<T, F: FnMut(&mut Self, &T)>(&mut self, items: &[T], mut f: F) {
        self.write_u32(id::VECTOR);
        self.write_u32(items.len() as u32);
        for item in items {
            f(self, item);
        }
    }
}

pub struct TlReader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> TlReader<'a> {
    pub fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    pub fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], TlError> {
        let end = self.pos.checked_add(n).ok_or(TlError::UnexpectedEof)?;
        if end > self.buf.len() {
            return Err(TlError::UnexpectedEof);
        }
        let slice = &self.buf[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    pub fn read_u32(&mut self) -> Result<u32, TlError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn read_i32(&mut self) -> Result<i32, TlError> {
        let b = self.take(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn read_u64(&mut self) -> Result<u64, TlError> {
        let b = self.take(8)?;
        Ok(u64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    pub fn read_i64(&mut self) -> Result<i64, TlError> {
        let b = self.take(8)?;
        Ok(i64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    pub fn read_bool(&mut self) -> Result<bool, TlError> {
        match self.read_u32()? {
            id::BOOL_TRUE => Ok(true),
            id::BOOL_FALSE => Ok(false),
            other => Err(TlError::InvalidBool(other)),
        }
    }

    pub fn read_int128(&mut self) -> Result<[u8; 16], TlError> {
        let b = self.take(16)?;
        let mut out = [0u8; 16];
        out.copy_from_slice(b);
        Ok(out)
    }

    pub fn read_bytes(&mut self) -> Result<Vec<u8>, TlError> {
        let first = self.take(1)?[0];
        let (header_len, len) = if first <= 253 {
            (1usize, first as usize)
        } else if first == 0xFE {
            let ext = self.take(3)?;
            let l = (ext[0] as usize) | ((ext[1] as usize) << 8) | ((ext[2] as usize) << 16);
            (4usize, l)
        } else {
            return Err(TlError::LengthTooLarge(first as usize));
        };
        if len > 8 * 1024 * 1024 {
            return Err(TlError::LengthTooLarge(len));
        }
        let data = self.take(len)?.to_vec();
        let pad = (4 - ((header_len + len) % 4)) % 4;
        if pad > 0 {
            let _ = self.take(pad)?;
        }
        Ok(data)
    }

    pub fn read_string(&mut self) -> Result<String, TlError> {
        let bytes = self.read_bytes()?;
        String::from_utf8(bytes).map_err(|_| TlError::InvalidUtf8)
    }

    pub fn read_vector<T, F: FnMut(&mut Self) -> Result<T, TlError>>(
        &mut self,
        mut f: F,
    ) -> Result<Vec<T>, TlError> {
        let cid = self.read_u32()?;
        if cid != id::VECTOR {
            return Err(TlError::InvalidVector(cid));
        }
        let count = self.read_u32()? as usize;
        if count > 65_536 {
            return Err(TlError::LengthTooLarge(count));
        }
        let mut out = Vec::with_capacity(count);
        for _ in 0..count {
            out.push(f(self)?);
        }
        Ok(out)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TlObject {
    // Handshake
    ReqPqMulti {
        nonce: [u8; 16],
    },
    ResPq {
        nonce: [u8; 16],
        server_nonce: [u8; 16],
        pq: Vec<u8>,
        fingerprints: Vec<i64>,
    },
    ReqDhParams {
        nonce: [u8; 16],
        server_nonce: [u8; 16],
        p: Vec<u8>,
        q: Vec<u8>,
        fingerprint: i64,
    },
    ServerDhParamsOk {
        nonce: [u8; 16],
        server_nonce: [u8; 16],
        g: i32,
        dh_prime: Vec<u8>,
        g_a: Vec<u8>,
        server_time: i32,
    },
    SetClientDhParams {
        nonce: [u8; 16],
        server_nonce: [u8; 16],
        g_b: Vec<u8>,
    },
    DhGenOk {
        nonce: [u8; 16],
        server_nonce: [u8; 16],
        new_nonce_hash1: [u8; 16],
    },

    // Service
    Ping {
        ping_id: i64,
    },
    Pong {
        msg_id: i64,
        ping_id: i64,
    },
    MsgsAck {
        msg_ids: Vec<i64>,
    },
    RpcResult {
        req_msg_id: i64,
        result: Vec<u8>,
    },

    // Cloud (MTProto transit + server-side cloud encryption at rest)
    CloudSendMessage {
        peer_id: i64,
        random_id: i64,
        sender: String,
        text: String,
        reply_to: i64,
    },
    CloudMessageAck {
        random_id: i64,
        server_msg_id: i64,
        peer_id: i64,
        date: i32,
    },
    CloudNewMessage {
        server_msg_id: i64,
        peer_id: i64,
        sender: String,
        text: String,
        date: i32,
        reply_to: i64,
    },
    CloudCreatePost {
        random_id: i64,
        author: String,
        handle: String,
        title: String,
        caption: String,
        tag: String,
        palette: i32,
        aspect: i32,
    },
    CloudPostAck {
        random_id: i64,
        post_id: i64,
        date: i32,
    },

    // 1v1 Secret Chat (Default E2EE — blind relay)
    SecretRequestEncryption {
        chat_id: i64,
        random_id: i64,
        g_a: Vec<u8>,
    },
    SecretAcceptEncryption {
        chat_id: i64,
        g_b: Vec<u8>,
        key_fingerprint: i64,
    },
    SecretSendEncrypted {
        chat_id: i64,
        random_id: i64,
        key_fingerprint: i64,
        encrypted_data: Vec<u8>,
    },
    SecretMessageAck {
        random_id: i64,
        chat_id: i64,
        date: i32,
    },
    SecretNewEncrypted {
        chat_id: i64,
        random_id: i64,
        key_fingerprint: i64,
        date: i32,
        encrypted_data: Vec<u8>,
    },

    // Inner E2EE plaintext layer
    DecryptedMessageLayer {
        layer: i32,
        in_seq_no: i32,
        out_seq_no: i32,
        random_bytes: Vec<u8>,
        ttl: i32,
        message: Vec<u8>,
    },
    DecryptedMessage {
        random_id: i64,
        ttl: i32,
        text: String,
    },
    DecryptedActionRequestKey {
        exchange_id: i64,
        g_a: Vec<u8>,
    },
    DecryptedActionAcceptKey {
        exchange_id: i64,
        g_b: Vec<u8>,
        key_fingerprint: i64,
    },
    DecryptedActionSetTtl {
        ttl_seconds: i32,
    },
    DecryptedActionSetScreenshot {
        allow_screenshots: bool,
    },
    DecryptedActionScreenshotTaken,
}

impl TlObject {
    pub fn constructor_id(&self) -> u32 {
        match self {
            Self::ReqPqMulti { .. } => id::REQ_PQ_MULTI,
            Self::ResPq { .. } => id::RES_PQ,
            Self::ReqDhParams { .. } => id::REQ_DH_PARAMS,
            Self::ServerDhParamsOk { .. } => id::SERVER_DH_PARAMS_OK,
            Self::SetClientDhParams { .. } => id::SET_CLIENT_DH_PARAMS,
            Self::DhGenOk { .. } => id::DH_GEN_OK,
            Self::Ping { .. } => id::PING,
            Self::Pong { .. } => id::PONG,
            Self::MsgsAck { .. } => id::MSGS_ACK,
            Self::RpcResult { .. } => id::RPC_RESULT,
            Self::CloudSendMessage { .. } => id::CLOUD_SEND_MESSAGE,
            Self::CloudMessageAck { .. } => id::CLOUD_MESSAGE_ACK,
            Self::CloudNewMessage { .. } => id::CLOUD_NEW_MESSAGE,
            Self::CloudCreatePost { .. } => id::CLOUD_CREATE_POST,
            Self::CloudPostAck { .. } => id::CLOUD_POST_ACK,
            Self::SecretRequestEncryption { .. } => id::SECRET_REQUEST_ENCRYPTION,
            Self::SecretAcceptEncryption { .. } => id::SECRET_ACCEPT_ENCRYPTION,
            Self::SecretSendEncrypted { .. } => id::SECRET_SEND_ENCRYPTED,
            Self::SecretMessageAck { .. } => id::SECRET_MESSAGE_ACK,
            Self::SecretNewEncrypted { .. } => id::SECRET_NEW_ENCRYPTED,
            Self::DecryptedMessageLayer { .. } => id::DECRYPTED_MESSAGE_LAYER,
            Self::DecryptedMessage { .. } => id::DECRYPTED_MESSAGE,
            Self::DecryptedActionRequestKey { .. } => id::DECRYPTED_ACTION_REQUEST_KEY,
            Self::DecryptedActionAcceptKey { .. } => id::DECRYPTED_ACTION_ACCEPT_KEY,
            Self::DecryptedActionSetTtl { .. } => id::DECRYPTED_ACTION_SET_TTL,
            Self::DecryptedActionSetScreenshot { .. } => id::DECRYPTED_ACTION_SET_SCREENSHOT,
            Self::DecryptedActionScreenshotTaken => id::DECRYPTED_ACTION_SCREENSHOT_TAKEN,
        }
    }

    pub fn is_content_related(&self) -> bool {
        !matches!(self, Self::MsgsAck { .. } | Self::Pong { .. })
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut w = TlWriter::with_capacity(64);
        w.write_u32(self.constructor_id());
        match self {
            Self::ReqPqMulti { nonce } => w.write_int128(nonce),
            Self::ResPq {
                nonce,
                server_nonce,
                pq,
                fingerprints,
            } => {
                w.write_int128(nonce);
                w.write_int128(server_nonce);
                w.write_bytes(pq);
                w.write_vector(fingerprints, |w, &fp| w.write_i64(fp));
            }
            Self::ReqDhParams {
                nonce,
                server_nonce,
                p,
                q,
                fingerprint,
            } => {
                w.write_int128(nonce);
                w.write_int128(server_nonce);
                w.write_bytes(p);
                w.write_bytes(q);
                w.write_i64(*fingerprint);
            }
            Self::ServerDhParamsOk {
                nonce,
                server_nonce,
                g,
                dh_prime,
                g_a,
                server_time,
            } => {
                w.write_int128(nonce);
                w.write_int128(server_nonce);
                w.write_i32(*g);
                w.write_bytes(dh_prime);
                w.write_bytes(g_a);
                w.write_i32(*server_time);
            }
            Self::SetClientDhParams {
                nonce,
                server_nonce,
                g_b,
            } => {
                w.write_int128(nonce);
                w.write_int128(server_nonce);
                w.write_bytes(g_b);
            }
            Self::DhGenOk {
                nonce,
                server_nonce,
                new_nonce_hash1,
            } => {
                w.write_int128(nonce);
                w.write_int128(server_nonce);
                w.write_int128(new_nonce_hash1);
            }
            Self::Ping { ping_id } => w.write_i64(*ping_id),
            Self::Pong { msg_id, ping_id } => {
                w.write_i64(*msg_id);
                w.write_i64(*ping_id);
            }
            Self::MsgsAck { msg_ids } => w.write_vector(msg_ids, |w, &m| w.write_i64(m)),
            Self::RpcResult { req_msg_id, result } => {
                w.write_i64(*req_msg_id);
                w.write_bytes(result);
            }
            Self::CloudSendMessage {
                peer_id,
                random_id,
                sender,
                text,
                reply_to,
            } => {
                w.write_i64(*peer_id);
                w.write_i64(*random_id);
                w.write_string(sender);
                w.write_string(text);
                w.write_i64(*reply_to);
            }
            Self::CloudMessageAck {
                random_id,
                server_msg_id,
                peer_id,
                date,
            } => {
                w.write_i64(*random_id);
                w.write_i64(*server_msg_id);
                w.write_i64(*peer_id);
                w.write_i32(*date);
            }
            Self::CloudNewMessage {
                server_msg_id,
                peer_id,
                sender,
                text,
                date,
                reply_to,
            } => {
                w.write_i64(*server_msg_id);
                w.write_i64(*peer_id);
                w.write_string(sender);
                w.write_string(text);
                w.write_i32(*date);
                w.write_i64(*reply_to);
            }
            Self::CloudCreatePost {
                random_id,
                author,
                handle,
                title,
                caption,
                tag,
                palette,
                aspect,
            } => {
                w.write_i64(*random_id);
                w.write_string(author);
                w.write_string(handle);
                w.write_string(title);
                w.write_string(caption);
                w.write_string(tag);
                w.write_i32(*palette);
                w.write_i32(*aspect);
            }
            Self::CloudPostAck {
                random_id,
                post_id,
                date,
            } => {
                w.write_i64(*random_id);
                w.write_i64(*post_id);
                w.write_i32(*date);
            }
            Self::SecretRequestEncryption {
                chat_id,
                random_id,
                g_a,
            } => {
                w.write_i64(*chat_id);
                w.write_i64(*random_id);
                w.write_bytes(g_a);
            }
            Self::SecretAcceptEncryption {
                chat_id,
                g_b,
                key_fingerprint,
            } => {
                w.write_i64(*chat_id);
                w.write_bytes(g_b);
                w.write_i64(*key_fingerprint);
            }
            Self::SecretSendEncrypted {
                chat_id,
                random_id,
                key_fingerprint,
                encrypted_data,
            } => {
                w.write_i64(*chat_id);
                w.write_i64(*random_id);
                w.write_i64(*key_fingerprint);
                w.write_bytes(encrypted_data);
            }
            Self::SecretMessageAck {
                random_id,
                chat_id,
                date,
            } => {
                w.write_i64(*random_id);
                w.write_i64(*chat_id);
                w.write_i32(*date);
            }
            Self::SecretNewEncrypted {
                chat_id,
                random_id,
                key_fingerprint,
                date,
                encrypted_data,
            } => {
                w.write_i64(*chat_id);
                w.write_i64(*random_id);
                w.write_i64(*key_fingerprint);
                w.write_i32(*date);
                w.write_bytes(encrypted_data);
            }
            Self::DecryptedMessageLayer {
                layer,
                in_seq_no,
                out_seq_no,
                random_bytes,
                ttl,
                message,
            } => {
                w.write_i32(*layer);
                w.write_i32(*in_seq_no);
                w.write_i32(*out_seq_no);
                w.write_bytes(random_bytes);
                w.write_i32(*ttl);
                w.write_bytes(message);
            }
            Self::DecryptedMessage {
                random_id,
                ttl,
                text,
            } => {
                w.write_i64(*random_id);
                w.write_i32(*ttl);
                w.write_string(text);
            }
            Self::DecryptedActionRequestKey { exchange_id, g_a } => {
                w.write_i64(*exchange_id);
                w.write_bytes(g_a);
            }
            Self::DecryptedActionAcceptKey {
                exchange_id,
                g_b,
                key_fingerprint,
            } => {
                w.write_i64(*exchange_id);
                w.write_bytes(g_b);
                w.write_i64(*key_fingerprint);
            }
            Self::DecryptedActionSetTtl { ttl_seconds } => w.write_i32(*ttl_seconds),
            Self::DecryptedActionSetScreenshot { allow_screenshots } => {
                w.write_bool(*allow_screenshots)
            }
            Self::DecryptedActionScreenshotTaken => {}
        }
        w.into_bytes()
    }

    pub fn decode(data: &[u8]) -> Result<Self, TlError> {
        let mut r = TlReader::new(data);
        let cid = r.read_u32()?;
        match cid {
            id::REQ_PQ_MULTI => Ok(Self::ReqPqMulti {
                nonce: r.read_int128()?,
            }),
            id::RES_PQ => Ok(Self::ResPq {
                nonce: r.read_int128()?,
                server_nonce: r.read_int128()?,
                pq: r.read_bytes()?,
                fingerprints: r.read_vector(|r| r.read_i64())?,
            }),
            id::REQ_DH_PARAMS => Ok(Self::ReqDhParams {
                nonce: r.read_int128()?,
                server_nonce: r.read_int128()?,
                p: r.read_bytes()?,
                q: r.read_bytes()?,
                fingerprint: r.read_i64()?,
            }),
            id::SERVER_DH_PARAMS_OK => Ok(Self::ServerDhParamsOk {
                nonce: r.read_int128()?,
                server_nonce: r.read_int128()?,
                g: r.read_i32()?,
                dh_prime: r.read_bytes()?,
                g_a: r.read_bytes()?,
                server_time: r.read_i32()?,
            }),
            id::SET_CLIENT_DH_PARAMS => Ok(Self::SetClientDhParams {
                nonce: r.read_int128()?,
                server_nonce: r.read_int128()?,
                g_b: r.read_bytes()?,
            }),
            id::DH_GEN_OK => Ok(Self::DhGenOk {
                nonce: r.read_int128()?,
                server_nonce: r.read_int128()?,
                new_nonce_hash1: r.read_int128()?,
            }),
            id::PING => Ok(Self::Ping {
                ping_id: r.read_i64()?,
            }),
            id::PONG => Ok(Self::Pong {
                msg_id: r.read_i64()?,
                ping_id: r.read_i64()?,
            }),
            id::MSGS_ACK => Ok(Self::MsgsAck {
                msg_ids: r.read_vector(|r| r.read_i64())?,
            }),
            id::RPC_RESULT => Ok(Self::RpcResult {
                req_msg_id: r.read_i64()?,
                result: r.read_bytes()?,
            }),
            id::CLOUD_SEND_MESSAGE => Ok(Self::CloudSendMessage {
                peer_id: r.read_i64()?,
                random_id: r.read_i64()?,
                sender: r.read_string()?,
                text: r.read_string()?,
                reply_to: r.read_i64()?,
            }),
            id::CLOUD_MESSAGE_ACK => Ok(Self::CloudMessageAck {
                random_id: r.read_i64()?,
                server_msg_id: r.read_i64()?,
                peer_id: r.read_i64()?,
                date: r.read_i32()?,
            }),
            id::CLOUD_NEW_MESSAGE => Ok(Self::CloudNewMessage {
                server_msg_id: r.read_i64()?,
                peer_id: r.read_i64()?,
                sender: r.read_string()?,
                text: r.read_string()?,
                date: r.read_i32()?,
                reply_to: r.read_i64()?,
            }),
            id::CLOUD_CREATE_POST => Ok(Self::CloudCreatePost {
                random_id: r.read_i64()?,
                author: r.read_string()?,
                handle: r.read_string()?,
                title: r.read_string()?,
                caption: r.read_string()?,
                tag: r.read_string()?,
                palette: r.read_i32()?,
                aspect: r.read_i32()?,
            }),
            id::CLOUD_POST_ACK => Ok(Self::CloudPostAck {
                random_id: r.read_i64()?,
                post_id: r.read_i64()?,
                date: r.read_i32()?,
            }),
            id::SECRET_REQUEST_ENCRYPTION => Ok(Self::SecretRequestEncryption {
                chat_id: r.read_i64()?,
                random_id: r.read_i64()?,
                g_a: r.read_bytes()?,
            }),
            id::SECRET_ACCEPT_ENCRYPTION => Ok(Self::SecretAcceptEncryption {
                chat_id: r.read_i64()?,
                g_b: r.read_bytes()?,
                key_fingerprint: r.read_i64()?,
            }),
            id::SECRET_SEND_ENCRYPTED => Ok(Self::SecretSendEncrypted {
                chat_id: r.read_i64()?,
                random_id: r.read_i64()?,
                key_fingerprint: r.read_i64()?,
                encrypted_data: r.read_bytes()?,
            }),
            id::SECRET_MESSAGE_ACK => Ok(Self::SecretMessageAck {
                random_id: r.read_i64()?,
                chat_id: r.read_i64()?,
                date: r.read_i32()?,
            }),
            id::SECRET_NEW_ENCRYPTED => Ok(Self::SecretNewEncrypted {
                chat_id: r.read_i64()?,
                random_id: r.read_i64()?,
                key_fingerprint: r.read_i64()?,
                date: r.read_i32()?,
                encrypted_data: r.read_bytes()?,
            }),
            id::DECRYPTED_MESSAGE_LAYER => Ok(Self::DecryptedMessageLayer {
                layer: r.read_i32()?,
                in_seq_no: r.read_i32()?,
                out_seq_no: r.read_i32()?,
                random_bytes: r.read_bytes()?,
                ttl: r.read_i32()?,
                message: r.read_bytes()?,
            }),
            id::DECRYPTED_MESSAGE => Ok(Self::DecryptedMessage {
                random_id: r.read_i64()?,
                ttl: r.read_i32()?,
                text: r.read_string()?,
            }),
            id::DECRYPTED_ACTION_REQUEST_KEY => Ok(Self::DecryptedActionRequestKey {
                exchange_id: r.read_i64()?,
                g_a: r.read_bytes()?,
            }),
            id::DECRYPTED_ACTION_ACCEPT_KEY => Ok(Self::DecryptedActionAcceptKey {
                exchange_id: r.read_i64()?,
                g_b: r.read_bytes()?,
                key_fingerprint: r.read_i64()?,
            }),
            id::DECRYPTED_ACTION_SET_TTL => Ok(Self::DecryptedActionSetTtl {
                ttl_seconds: r.read_i32()?,
            }),
            id::DECRYPTED_ACTION_SET_SCREENSHOT => Ok(Self::DecryptedActionSetScreenshot {
                allow_screenshots: r.read_bool()?,
            }),
            id::DECRYPTED_ACTION_SCREENSHOT_TAKEN => Ok(Self::DecryptedActionScreenshotTaken),
            other => Err(TlError::UnknownConstructor(other)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_crc32fast() {
        let sig = "req_pq_multi nonce:int128 = ResPQ";
        assert_eq!(tl_crc32(sig), crc32fast::hash(sig.as_bytes()));
        assert_eq!(tl_crc32(sig), id::REQ_PQ_MULTI);

        let sig2 = "ping ping_id:long = Pong";
        assert_eq!(tl_crc32(sig2), id::PING);
    }

    #[test]
    fn bytes_padding_short_and_long() {
        let mut w = TlWriter::default();
        w.write_bytes(b"hi"); // 1 + 2 = 3 -> pad 1 = 4
        assert_eq!(w.as_slice().len(), 4);
        w.write_bytes(&[0xAB; 300]); // 4 + 300 = 304 -> pad 0
        assert_eq!(w.as_slice().len(), 308);
        w.write_bytes(&[0xCD; 254]); // 4 + 254 = 258 -> pad 2 = 260
        assert_eq!(w.as_slice().len(), 568);

        let mut r = TlReader::new(w.as_slice());
        assert_eq!(r.read_bytes().unwrap(), b"hi");
        assert_eq!(r.read_bytes().unwrap(), vec![0xAB; 300]);
        assert_eq!(r.read_bytes().unwrap(), vec![0xCD; 254]);
        assert_eq!(r.remaining(), 0);
    }

    #[test]
    fn roundtrip_cloud_and_secret_objects() {
        let msg = TlObject::CloudSendMessage {
            peer_id: -1001,
            random_id: 42_000_099,
            sender: "Momo".into(),
            text: "今天的粉色蝴蝶结双马尾搭配来啦 🎀".into(),
            reply_to: 7,
        };
        let encoded = msg.encode();
        assert_eq!(encoded.len() % 4, 0);
        assert_eq!(TlObject::decode(&encoded).unwrap(), msg);

        let inner = TlObject::DecryptedMessageLayer {
            layer: 144,
            in_seq_no: 2,
            out_seq_no: 3,
            random_bytes: vec![1, 2, 3, 4, 5],
            ttl: 60,
            message: TlObject::DecryptedMessage {
                random_id: 999,
                ttl: 60,
                text: "悄悄话 E2EE".into(),
            }
            .encode(),
        };
        assert_eq!(TlObject::decode(&inner.encode()).unwrap(), inner);

        let ss_allow = TlObject::DecryptedActionSetScreenshot {
            allow_screenshots: true,
        };
        let ss_block = TlObject::DecryptedActionSetScreenshot {
            allow_screenshots: false,
        };
        let ss_taken = TlObject::DecryptedActionScreenshotTaken;
        assert_eq!(TlObject::decode(&ss_allow.encode()).unwrap(), ss_allow);
        assert_eq!(TlObject::decode(&ss_block.encode()).unwrap(), ss_block);
        assert_eq!(TlObject::decode(&ss_taken.encode()).unwrap(), ss_taken);
    }
}
