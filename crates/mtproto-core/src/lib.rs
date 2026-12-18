//! Clean-room Rust implementation of the MTProto 2.0 protocol stack for Ribbon.
//!
//! - **Outer transport (all chats & community)**: 2048-bit MODP Group 14 DH auth key,
//!   MTProto 2.0 SHA-256 KDF v2, AES-256-IGE encryption, monotonic 64-bit `msg_id`,
//!   `seq_no`, and Abridged/Intermediate framing.
//! - **Cloud encryption at rest**: Server-side AES-256-IGE + HMAC-SHA256 envelope
//!   encryption for channels, groups, and community posts.
//! - **1v1 Secret Chats (default E2EE)**: Independent inner MTProto 2.0 AES-256-IGE
//!   layer keyed by an ephemeral 2048-bit DH exchange, with PFS re-keying (every 100
//!   messages or manual trigger), TTL self-destruct timers, and Telegram-style 288-bit
//!   visual key fingerprint identicons.

pub mod cloud;
pub mod dh;
pub mod framing;
pub mod ige;
pub mod kdf;
pub mod secret_chat;
pub mod session;

use core::fmt;
use mtproto_tl::TlError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProtoError {
    InvalidLength,
    InvalidAlignment,
    UnknownAuthKey,
    MsgKeyMismatch,
    InvalidPadding,
    InvalidMac,
    InvalidDhValue,
    InvalidPqFactors,
    InvalidState(&'static str),
    UnknownSecretChat(i64),
    KeyFingerprintMismatch { expected: i64, got: i64 },
    RngFailed,
    Tl(TlError),
}

impl From<TlError> for ProtoError {
    fn from(e: TlError) -> Self {
        Self::Tl(e)
    }
}

impl fmt::Display for ProtoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidLength => write!(f, "invalid packet length"),
            Self::InvalidAlignment => write!(f, "buffer length must be a multiple of 16 bytes"),
            Self::UnknownAuthKey => write!(f, "unknown auth_key_id"),
            Self::MsgKeyMismatch => write!(f, "MTProto 2.0 msg_key verification failed"),
            Self::InvalidPadding => write!(f, "MTProto 2.0 padding length outside 12..=1024"),
            Self::InvalidMac => write!(f, "cloud envelope HMAC verification failed"),
            Self::InvalidDhValue => write!(f, "Diffie-Hellman public value failed safety checks"),
            Self::InvalidPqFactors => write!(f, "invalid PQ factorization"),
            Self::InvalidState(s) => write!(f, "invalid handshake/session state: {s}"),
            Self::UnknownSecretChat(id) => write!(f, "unknown 1v1 secret chat {id}"),
            Self::KeyFingerprintMismatch { expected, got } => {
                write!(f, "E2EE key fingerprint mismatch: expected {expected:016x}, got {got:016x}")
            }
            Self::RngFailed => write!(f, "CSPRNG failed"),
            Self::Tl(e) => write!(f, "TL error: {e}"),
        }
    }
}

impl std::error::Error for ProtoError {}

pub fn fill_random(buf: &mut [u8]) -> Result<(), ProtoError> {
    getrandom::getrandom(buf).map_err(|_| ProtoError::RngFailed)
}

pub fn random_i64() -> Result<i64, ProtoError> {
    let mut b = [0u8; 8];
    fill_random(&mut b)?;
    Ok(i64::from_le_bytes(b))
}

pub fn random_u128_bytes() -> Result<[u8; 16], ProtoError> {
    let mut b = [0u8; 16];
    fill_random(&mut b)?;
    Ok(b)
}

/// Constant-time equality for 16/32-byte digests & MACs.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0F) as usize] as char);
    }
    out
}
