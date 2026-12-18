//! Server-side Cloud Encryption at Rest for public channels, groups, and community posts.
//!
//! Unlike 1v1 Secret Chats (which are strictly end-to-end encrypted and stored only on
//! participant devices), Cloud data uses Encrypt-then-MAC (AES-256-IGE + HMAC-SHA256)
//! with a server-held master key so users get Telegram-style instant multi-device sync
//! while payloads remain encrypted on disk / in WAL snapshots.

use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

use crate::{ct_eq, fill_random, ige, ProtoError};

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
pub struct CloudVault {
    enc_key: [u8; 32],
    mac_key: [u8; 32],
}

impl CloudVault {
    pub fn from_master_secret(secret: &[u8]) -> Self {
        let mut h_enc = Sha256::new();
        h_enc.update(b"ribbon-cloud-enc-v1:");
        h_enc.update(secret);
        let mut enc_key = [0u8; 32];
        enc_key.copy_from_slice(&h_enc.finalize());

        let mut h_mac = Sha256::new();
        h_mac.update(b"ribbon-cloud-mac-v1:");
        h_mac.update(secret);
        let mut mac_key = [0u8; 32];
        mac_key.copy_from_slice(&h_mac.finalize());

        Self { enc_key, mac_key }
    }

    /// Format: `iv (32) || ciphertext (16*k) || hmac_sha256 (32)`.
    pub fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, ProtoError> {
        let mut iv = [0u8; 32];
        fill_random(&mut iv)?;
        let pad_len = 16 - (plaintext.len() % 16);
        let mut padded = Vec::with_capacity(plaintext.len() + pad_len);
        padded.extend_from_slice(plaintext);
        padded.resize(plaintext.len() + pad_len, pad_len as u8);

        let ct = ige::encrypt_ige(&self.enc_key, &iv, &padded)?;
        let mut mac = <HmacSha256 as Mac>::new_from_slice(&self.mac_key).unwrap();
        mac.update(&iv);
        mac.update(&ct);
        let tag = mac.finalize().into_bytes();

        let mut out = Vec::with_capacity(32 + ct.len() + 32);
        out.extend_from_slice(&iv);
        out.extend_from_slice(&ct);
        out.extend_from_slice(&tag);
        Ok(out)
    }

    pub fn open(&self, record: &[u8]) -> Result<Vec<u8>, ProtoError> {
        if record.len() < 32 + 16 + 32 {
            return Err(ProtoError::InvalidLength);
        }
        let iv: [u8; 32] = record[0..32].try_into().unwrap();
        let tag_start = record.len() - 32;
        let ct = &record[32..tag_start];
        let tag = &record[tag_start..];

        let mut mac = <HmacSha256 as Mac>::new_from_slice(&self.mac_key).unwrap();
        mac.update(&iv);
        mac.update(ct);
        let expected = mac.finalize().into_bytes();
        if !ct_eq(tag, &expected) {
            return Err(ProtoError::InvalidMac);
        }

        let mut padded = ige::decrypt_ige(&self.enc_key, &iv, ct)?;
        let pad_len = *padded.last().ok_or(ProtoError::InvalidPadding)? as usize;
        if pad_len == 0 || pad_len > 16 || pad_len > padded.len() {
            return Err(ProtoError::InvalidPadding);
        }
        for &b in &padded[padded.len() - pad_len..] {
            if b as usize != pad_len {
                return Err(ProtoError::InvalidPadding);
            }
        }
        padded.truncate(padded.len() - pad_len);
        Ok(padded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_vault_encrypt_decrypt() {
        let vault = CloudVault::from_master_secret(b"demo-server-key");
        let data = b"cloud channel post payload";
        let mut sealed = vault.seal(data).unwrap();
        assert_ne!(&sealed[32..32 + 16], &data[0..16]);
        assert_eq!(vault.open(&sealed).unwrap(), data);
        sealed[40] ^= 0xFF;
        assert_eq!(vault.open(&sealed).unwrap_err(), ProtoError::InvalidMac);
    }
}
