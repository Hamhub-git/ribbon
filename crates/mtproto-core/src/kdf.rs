//! MTProto 2.0 Key Derivation Function (KDF v2) & encrypted message envelope.
//!
//! Specification (`x = 0` for client->server / originator->responder, `x = 8` reverse):
//! - `msg_key_large = SHA256(substr(auth_key, 88 + x, 32) + plaintext)`
//! - `msg_key = substr(msg_key_large, 8, 16)`
//! - `sha256_a = SHA256(msg_key + substr(auth_key, x, 36))`
//! - `sha256_b = SHA256(substr(auth_key, 40 + x, 36) + msg_key)`
//! - `aes_key = sha256_a[0..8] + sha256_b[8..24] + sha256_a[24..32]`
//! - `aes_iv  = sha256_b[0..8] + sha256_a[8..24] + sha256_b[24..32]`

use sha1::Sha1;
use sha2::{Digest, Sha256};

use crate::{ct_eq, fill_random, ige, ProtoError};

pub const MIN_PADDING: usize = 12;
pub const MAX_PADDING: usize = 1024;

pub fn auth_key_id(auth_key: &[u8; 256]) -> i64 {
    let digest = Sha1::digest(auth_key);
    i64::from_le_bytes([
        digest[12], digest[13], digest[14], digest[15], digest[16], digest[17], digest[18],
        digest[19],
    ])
}

pub fn compute_msg_key(auth_key: &[u8; 256], x: usize, padded_plaintext: &[u8]) -> [u8; 16] {
    let mut hasher = Sha256::new();
    hasher.update(&auth_key[88 + x..88 + x + 32]);
    hasher.update(padded_plaintext);
    let large = hasher.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&large[8..24]);
    out
}

pub fn derive_aes_key_iv(
    auth_key: &[u8; 256],
    msg_key: &[u8; 16],
    x: usize,
) -> ([u8; 32], [u8; 32]) {
    let mut ha = Sha256::new();
    ha.update(msg_key);
    ha.update(&auth_key[x..x + 36]);
    let sha_a = ha.finalize();

    let mut hb = Sha256::new();
    hb.update(&auth_key[40 + x..40 + x + 36]);
    hb.update(msg_key);
    let sha_b = hb.finalize();

    let mut aes_key = [0u8; 32];
    aes_key[0..8].copy_from_slice(&sha_a[0..8]);
    aes_key[8..24].copy_from_slice(&sha_b[8..24]);
    aes_key[24..32].copy_from_slice(&sha_a[24..32]);

    let mut aes_iv = [0u8; 32];
    aes_iv[0..8].copy_from_slice(&sha_b[0..8]);
    aes_iv[8..24].copy_from_slice(&sha_a[8..24]);
    aes_iv[24..32].copy_from_slice(&sha_b[24..32]);

    (aes_key, aes_iv)
}

#[derive(Debug, Clone)]
pub struct DecryptedEnvelope {
    pub salt: i64,
    pub session_id: i64,
    pub msg_id: i64,
    pub seq_no: i32,
    pub body: Vec<u8>,
    pub msg_key: [u8; 16],
}

pub fn pack_unencrypted(msg_id: i64, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(20 + body.len());
    out.extend_from_slice(&0i64.to_le_bytes()); // auth_key_id = 0
    out.extend_from_slice(&msg_id.to_le_bytes());
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(body);
    out
}

pub fn unpack_unencrypted(packet: &[u8]) -> Result<(i64, Vec<u8>), ProtoError> {
    if packet.len() < 20 {
        return Err(ProtoError::InvalidLength);
    }
    let key_id = i64::from_le_bytes(packet[0..8].try_into().unwrap());
    if key_id != 0 {
        return Err(ProtoError::UnknownAuthKey);
    }
    let msg_id = i64::from_le_bytes(packet[8..16].try_into().unwrap());
    let len = u32::from_le_bytes(packet[16..20].try_into().unwrap()) as usize;
    if 20 + len != packet.len() {
        return Err(ProtoError::InvalidLength);
    }
    Ok((msg_id, packet[20..].to_vec()))
}

pub fn pack_encrypted(
    auth_key: &[u8; 256],
    x: usize,
    salt: i64,
    session_id: i64,
    msg_id: i64,
    seq_no: i32,
    body: &[u8],
) -> Result<(Vec<u8>, [u8; 16]), ProtoError> {
    let unpadded_len = 32 + body.len();
    let mut pad_len = MIN_PADDING;
    let rem = (unpadded_len + pad_len) % 16;
    if rem != 0 {
        pad_len += 16 - rem;
    }
    let mut extra_rand = [0u8; 1];
    fill_random(&mut extra_rand)?;
    // Add 0..=3 extra 16-byte blocks for lightweight traffic-analysis padding while staying compact.
    pad_len += ((extra_rand[0] & 0x03) as usize) * 16;

    let mut plaintext = Vec::with_capacity(unpadded_len + pad_len);
    plaintext.extend_from_slice(&salt.to_le_bytes());
    plaintext.extend_from_slice(&session_id.to_le_bytes());
    plaintext.extend_from_slice(&msg_id.to_le_bytes());
    plaintext.extend_from_slice(&seq_no.to_le_bytes());
    plaintext.extend_from_slice(&(body.len() as u32).to_le_bytes());
    plaintext.extend_from_slice(body);
    let pad_start = plaintext.len();
    plaintext.resize(pad_start + pad_len, 0);
    fill_random(&mut plaintext[pad_start..])?;

    let msg_key = compute_msg_key(auth_key, x, &plaintext);
    let (aes_key, aes_iv) = derive_aes_key_iv(auth_key, &msg_key, x);
    let ciphertext = ige::encrypt_ige(&aes_key, &aes_iv, &plaintext)?;

    let mut packet = Vec::with_capacity(24 + ciphertext.len());
    packet.extend_from_slice(&auth_key_id(auth_key).to_le_bytes());
    packet.extend_from_slice(&msg_key);
    packet.extend_from_slice(&ciphertext);
    Ok((packet, msg_key))
}

pub fn unpack_encrypted(
    auth_key: &[u8; 256],
    x: usize,
    packet: &[u8],
) -> Result<DecryptedEnvelope, ProtoError> {
    if packet.len() < 24 + 48 || (packet.len() - 24) % 16 != 0 {
        return Err(ProtoError::InvalidLength);
    }
    let got_key_id = i64::from_le_bytes(packet[0..8].try_into().unwrap());
    if got_key_id != auth_key_id(auth_key) {
        return Err(ProtoError::UnknownAuthKey);
    }
    let mut msg_key = [0u8; 16];
    msg_key.copy_from_slice(&packet[8..24]);

    let (aes_key, aes_iv) = derive_aes_key_iv(auth_key, &msg_key, x);
    let plaintext = ige::decrypt_ige(&aes_key, &aes_iv, &packet[24..])?;

    let expected_msg_key = compute_msg_key(auth_key, x, &plaintext);
    if !ct_eq(&msg_key, &expected_msg_key) {
        return Err(ProtoError::MsgKeyMismatch);
    }

    let salt = i64::from_le_bytes(plaintext[0..8].try_into().unwrap());
    let session_id = i64::from_le_bytes(plaintext[8..16].try_into().unwrap());
    let msg_id = i64::from_le_bytes(plaintext[16..24].try_into().unwrap());
    let seq_no = i32::from_le_bytes(plaintext[24..28].try_into().unwrap());
    let body_len = u32::from_le_bytes(plaintext[28..32].try_into().unwrap()) as usize;

    if 32 + body_len > plaintext.len() {
        return Err(ProtoError::InvalidPadding);
    }
    let pad_len = plaintext.len() - (32 + body_len);
    if !(MIN_PADDING..=MAX_PADDING).contains(&pad_len) {
        return Err(ProtoError::InvalidPadding);
    }

    Ok(DecryptedEnvelope {
        salt,
        session_id,
        msg_id,
        seq_no,
        body: plaintext[32..32 + body_len].to_vec(),
        msg_key,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mtproto2_envelope_roundtrip_and_tamper_check() {
        let mut key = [0u8; 256];
        fill_random(&mut key).unwrap();
        let body = b"hello ribbon mtproto 2.0";
        let (mut pkt, mk) = pack_encrypted(&key, 0, 123, 456, 788, 1, body).unwrap();
        let dec = unpack_encrypted(&key, 0, &pkt).unwrap();
        assert_eq!(dec.salt, 123);
        assert_eq!(dec.session_id, 456);
        assert_eq!(dec.msg_id, 788);
        assert_eq!(dec.seq_no, 1);
        assert_eq!(dec.body, body);
        assert_eq!(dec.msg_key, mk);

        // Wrong direction x = 8 fails verification
        assert_eq!(unpack_encrypted(&key, 8, &pkt).unwrap_err(), ProtoError::MsgKeyMismatch);

        // Tampered ciphertext fails verification
        let last = pkt.len() - 1;
        pkt[last] ^= 0x80;
        assert_eq!(unpack_encrypted(&key, 0, &pkt).unwrap_err(), ProtoError::MsgKeyMismatch);
    }
}
