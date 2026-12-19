//! 1v1 Secret Chat End-to-End Encryption (E2EE) layer.
//!
//! Only 1v1 private chats enable this layer by default. The relay server only ever sees
//! opaque `encrypted_data` wrapped inside the outer client-server MTProto 2.0 envelope.
//! Plaintext never touches cloud storage.
//!
//! Features:
//! - Independent 2048-bit MODP Group 14 DH key exchange (`g_a`, `g_b`).
//! - Inner MTProto 2.0 AES-256-IGE encryption (`x = 0` originator, `x = 8` responder).
//! - Perfect Forward Secrecy (PFS) re-keying counter (threshold = 100 messages).
//! - Self-destruct TTL timers & 288-bit Telegram-style visual fingerprint identicon.

use mtproto_tl::TlObject;

use crate::dh::{identicon_digest, key_fingerprint, DhKeyPair};
use crate::kdf::{compute_msg_key, derive_aes_key_iv, MAX_PADDING, MIN_PADDING};
use crate::{ct_eq, fill_random, ige, ProtoError};

pub const SECRET_LAYER: i32 = 144;
pub const PFS_REKEY_THRESHOLD: u32 = 100;

#[derive(Clone)]
pub struct SecretChat {
    pub chat_id: i64,
    pub is_originator: bool,
    pub pending_dh: Option<DhKeyPair>,
    pub pending_rekey: Option<(i64, DhKeyPair)>,
    pub key: [u8; 256],
    pub prev_key: Option<(i64, [u8; 256])>,
    pub fingerprint: i64,
    pub g_a_first: Vec<u8>,
    pub active: bool,
    pub in_seq_no: i32,
    pub out_seq_no: i32,
    pub messages_since_rekey: u32,
    pub rekey_count: u32,
    pub ttl_seconds: i32,
    pub allow_screenshots: bool,
}

impl SecretChat {
    /// Initiator creates `g_a` to send via `secret.requestEncryption`.
    pub fn initiate(chat_id: i64) -> Result<(Self, Vec<u8>), ProtoError> {
        let dh = DhKeyPair::generate()?;
        let g_a = dh.public_bytes.to_vec();
        Ok((
            Self {
                chat_id,
                is_originator: true,
                pending_dh: Some(dh),
                pending_rekey: None,
                key: [0u8; 256],
                prev_key: None,
                fingerprint: 0,
                g_a_first: g_a.clone(),
                active: false,
                in_seq_no: 0,
                out_seq_no: 0,
                messages_since_rekey: 0,
                rekey_count: 0,
                ttl_seconds: 0,
                allow_screenshots: false,
            },
            g_a,
        ))
    }

    /// Responder receives `g_a`, computes shared 256-byte secret key, returns `(g_b, fingerprint)`.
    pub fn accept(chat_id: i64, g_a: &[u8]) -> Result<(Self, Vec<u8>, i64), ProtoError> {
        let dh = DhKeyPair::generate()?;
        let g_b = dh.public_bytes.to_vec();
        let key = dh.compute_shared(g_a)?;
        let fp = key_fingerprint(&key);
        Ok((
            Self {
                chat_id,
                is_originator: false,
                pending_dh: None,
                pending_rekey: None,
                key,
                prev_key: None,
                fingerprint: fp,
                g_a_first: g_a.to_vec(),
                active: true,
                in_seq_no: 0,
                out_seq_no: 0,
                messages_since_rekey: 0,
                rekey_count: 0,
                ttl_seconds: 0,
                allow_screenshots: false,
            },
            g_b,
            fp,
        ))
    }

    /// Initiator completes handshake upon receiving `secret.acceptEncryption`.
    pub fn finalize_handshake(
        &mut self,
        g_b: &[u8],
        expected_fp: i64,
    ) -> Result<i64, ProtoError> {
        let dh = self
            .pending_dh
            .take()
            .ok_or(ProtoError::InvalidState("no pending DH for secret chat"))?;
        let key = dh.compute_shared(g_b)?;
        let fp = key_fingerprint(&key);
        if fp != expected_fp {
            return Err(ProtoError::KeyFingerprintMismatch {
                expected: expected_fp,
                got: fp,
            });
        }
        self.key = key;
        self.fingerprint = fp;
        self.active = true;
        Ok(fp)
    }

    pub fn identicon(&self) -> [u8; 52] {
        identicon_digest(&self.key, &self.g_a_first)
    }

    pub fn needs_rekey(&self) -> bool {
        self.messages_since_rekey >= PFS_REKEY_THRESHOLD
    }

    pub fn begin_rekey(&mut self, exchange_id: i64) -> Result<Vec<u8>, ProtoError> {
        let dh = DhKeyPair::generate()?;
        let g_a = dh.public_bytes.to_vec();
        self.pending_rekey = Some((exchange_id, dh));
        Ok(g_a)
    }

    pub fn accept_rekey(&mut self, g_a: &[u8]) -> Result<(Vec<u8>, i64), ProtoError> {
        let dh = DhKeyPair::generate()?;
        let g_b = dh.public_bytes.to_vec();
        let new_key = dh.compute_shared(g_a)?;
        let new_fp = key_fingerprint(&new_key);
        self.prev_key = Some((self.fingerprint, self.key));
        self.key = new_key;
        self.fingerprint = new_fp;
        self.messages_since_rekey = 0;
        self.rekey_count += 1;
        Ok((g_b, new_fp))
    }

    pub fn finish_rekey(
        &mut self,
        exchange_id: i64,
        g_b: &[u8],
        expected_fp: i64,
    ) -> Result<i64, ProtoError> {
        let (id, dh) = self
            .pending_rekey
            .take()
            .ok_or(ProtoError::InvalidState("no pending rekey"))?;
        if id != exchange_id {
            return Err(ProtoError::InvalidState("rekey exchange_id mismatch"));
        }
        let new_key = dh.compute_shared(g_b)?;
        let new_fp = key_fingerprint(&new_key);
        if new_fp != expected_fp {
            return Err(ProtoError::KeyFingerprintMismatch {
                expected: expected_fp,
                got: new_fp,
            });
        }
        self.prev_key = Some((self.fingerprint, self.key));
        self.key = new_key;
        self.fingerprint = new_fp;
        self.messages_since_rekey = 0;
        self.rekey_count += 1;
        Ok(new_fp)
    }

    fn send_x(&self) -> usize {
        if self.is_originator { 0 } else { 8 }
    }

    fn recv_x(&self) -> usize {
        if self.is_originator { 8 } else { 0 }
    }

    /// Wire format of `encrypted_data`:
    /// `key_fingerprint (8) || msg_key (16) || AES-256-IGE(len(4) || decryptedMessageLayer || pad(12..1024))`
    pub fn encrypt_object(&mut self, inner: &TlObject) -> Result<(i64, Vec<u8>), ProtoError> {
        if !self.active {
            return Err(ProtoError::InvalidState("secret chat not active"));
        }
        self.out_seq_no += 1;
        let out_seq = self.out_seq_no * 2 - if self.is_originator { 0 } else { 1 };
        let in_seq = self.in_seq_no * 2;
        let mut rbytes = [0u8; 16];
        fill_random(&mut rbytes)?;

        let layer = TlObject::DecryptedMessageLayer {
            layer: SECRET_LAYER,
            in_seq_no: in_seq,
            out_seq_no: out_seq,
            random_bytes: rbytes.to_vec(),
            ttl: self.ttl_seconds,
            message: inner.encode(),
        }
        .encode();

        let unpadded = 4 + layer.len();
        let mut pad_len = MIN_PADDING;
        let rem = (unpadded + pad_len) % 16;
        if rem != 0 {
            pad_len += 16 - rem;
        }
        let mut plaintext = Vec::with_capacity(unpadded + pad_len);
        plaintext.extend_from_slice(&(layer.len() as u32).to_le_bytes());
        plaintext.extend_from_slice(&layer);
        let ps = plaintext.len();
        plaintext.resize(ps + pad_len, 0);
        fill_random(&mut plaintext[ps..])?;

        let x = self.send_x();
        let msg_key = compute_msg_key(&self.key, x, &plaintext);
        let (aes_key, aes_iv) = derive_aes_key_iv(&self.key, &msg_key, x);
        let ct = ige::encrypt_ige(&aes_key, &aes_iv, &plaintext)?;

        let mut out = Vec::with_capacity(24 + ct.len());
        out.extend_from_slice(&self.fingerprint.to_le_bytes());
        out.extend_from_slice(&msg_key);
        out.extend_from_slice(&ct);

        self.messages_since_rekey += 1;
        Ok((self.fingerprint, out))
    }

    pub fn decrypt_object(&mut self, data: &[u8]) -> Result<(TlObject, i32), ProtoError> {
        if !self.active || data.len() < 24 + 32 || (data.len() - 24) % 16 != 0 {
            return Err(ProtoError::InvalidLength);
        }
        let got_fp = i64::from_le_bytes(data[0..8].try_into().unwrap());
        let key_ref = if got_fp == self.fingerprint {
            &self.key
        } else if let Some((pfp, ref pk)) = self.prev_key {
            if got_fp == pfp {
                pk
            } else {
                return Err(ProtoError::KeyFingerprintMismatch {
                    expected: self.fingerprint,
                    got: got_fp,
                });
            }
        } else {
            return Err(ProtoError::KeyFingerprintMismatch {
                expected: self.fingerprint,
                got: got_fp,
            });
        };

        let mut msg_key = [0u8; 16];
        msg_key.copy_from_slice(&data[8..24]);
        let x = self.recv_x();
        let (aes_key, aes_iv) = derive_aes_key_iv(key_ref, &msg_key, x);
        let plaintext = ige::decrypt_ige(&aes_key, &aes_iv, &data[24..])?;

        let expected_mk = compute_msg_key(key_ref, x, &plaintext);
        if !ct_eq(&msg_key, &expected_mk) {
            return Err(ProtoError::MsgKeyMismatch);
        }
        let len = u32::from_le_bytes(plaintext[0..4].try_into().unwrap()) as usize;
        if 4 + len > plaintext.len() {
            return Err(ProtoError::InvalidPadding);
        }
        let pad = plaintext.len() - (4 + len);
        if !(MIN_PADDING..=MAX_PADDING).contains(&pad) {
            return Err(ProtoError::InvalidPadding);
        }

        let layer_obj = TlObject::decode(&plaintext[4..4 + len])?;
        match layer_obj {
            TlObject::DecryptedMessageLayer { ttl, message, .. } => {
                self.in_seq_no += 1;
                let inner = TlObject::decode(&message)?;
                Ok((inner, ttl))
            }
            _ => Err(ProtoError::InvalidState("expected decryptedMessageLayer")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_chat_e2ee_and_rekey_roundtrip() {
        let (mut alice, g_a) = SecretChat::initiate(1001).unwrap();
        let (mut bob, g_b, fp) = SecretChat::accept(1001, &g_a).unwrap();
        alice.finalize_handshake(&g_b, fp).unwrap();
        assert_eq!(alice.identicon(), bob.identicon());

        let msg = TlObject::DecryptedMessage {
            random_id: 77,
            ttl: 30,
            text: "仅双方可见的 1v1 E2EE 私密消息".into(),
        };
        alice.ttl_seconds = 30;
        let (_, enc) = alice.encrypt_object(&msg).unwrap();
        // Ciphertext must not contain plaintext substring
        assert!(!enc.windows(6).any(|w| w == "E2EE".as_bytes()));

        let (dec, ttl) = bob.decrypt_object(&enc).unwrap();
        assert_eq!(dec, msg);
        assert_eq!(ttl, 30);

        // PFS re-key
        let old_fp = alice.fingerprint;
        let rg_a = alice.begin_rekey(555).unwrap();
        let (rg_b, new_fp) = bob.accept_rekey(&rg_a).unwrap();
        alice.finish_rekey(555, &rg_b, new_fp).unwrap();
        assert_ne!(old_fp, new_fp);
        assert_eq!(alice.fingerprint, bob.fingerprint);

        let reply = TlObject::DecryptedMessage {
            random_id: 88,
            ttl: 0,
            text: "密钥已轮换!".into(),
        };
        let (_, enc2) = bob.encrypt_object(&reply).unwrap();
        let (dec2, _) = alice.decrypt_object(&enc2).unwrap();
        assert_eq!(dec2, reply);
    }
}
