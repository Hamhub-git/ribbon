//! AES-256-IGE (Infinite Garble Extension) mode as specified by Telegram MTProto 2.0.
//!
//! Encryption: `y_i = E_K(x_i XOR y_{i-1}) XOR x_{i-1}`
//! Decryption: `x_i = D_K(y_i XOR x_{i-1}) XOR y_{i-1}`
//! where `y_0 = iv[0..16]` and `x_0 = iv[16..32]`.

use aes::cipher::{generic_array::GenericArray, BlockDecrypt, BlockEncrypt, KeyInit};
use aes::Aes256;

use crate::ProtoError;

pub fn encrypt_ige(key: &[u8; 32], iv: &[u8; 32], plaintext: &[u8]) -> Result<Vec<u8>, ProtoError> {
    if plaintext.len() % 16 != 0 {
        return Err(ProtoError::InvalidAlignment);
    }
    let cipher = Aes256::new(GenericArray::from_slice(key));
    let mut out = Vec::with_capacity(plaintext.len());
    let mut prev_cipher = [0u8; 16];
    let mut prev_plain = [0u8; 16];
    prev_cipher.copy_from_slice(&iv[0..16]);
    prev_plain.copy_from_slice(&iv[16..32]);

    let mut block = GenericArray::default();
    for chunk in plaintext.chunks_exact(16) {
        for i in 0..16 {
            block[i] = chunk[i] ^ prev_cipher[i];
        }
        cipher.encrypt_block(&mut block);
        let mut c = [0u8; 16];
        for i in 0..16 {
            c[i] = block[i] ^ prev_plain[i];
        }
        out.extend_from_slice(&c);
        prev_cipher = c;
        prev_plain.copy_from_slice(chunk);
    }
    Ok(out)
}

pub fn decrypt_ige(key: &[u8; 32], iv: &[u8; 32], ciphertext: &[u8]) -> Result<Vec<u8>, ProtoError> {
    if ciphertext.len() % 16 != 0 {
        return Err(ProtoError::InvalidAlignment);
    }
    let cipher = Aes256::new(GenericArray::from_slice(key));
    let mut out = Vec::with_capacity(ciphertext.len());
    let mut prev_cipher = [0u8; 16];
    let mut prev_plain = [0u8; 16];
    prev_cipher.copy_from_slice(&iv[0..16]);
    prev_plain.copy_from_slice(&iv[16..32]);

    let mut block = GenericArray::default();
    for chunk in ciphertext.chunks_exact(16) {
        for i in 0..16 {
            block[i] = chunk[i] ^ prev_plain[i];
        }
        cipher.decrypt_block(&mut block);
        let mut p = [0u8; 16];
        for i in 0..16 {
            p[i] = block[i] ^ prev_cipher[i];
        }
        out.extend_from_slice(&p);
        prev_cipher.copy_from_slice(chunk);
        prev_plain = p;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ige_roundtrip_and_avalanche() {
        let key = [0x42u8; 32];
        let mut iv = [0u8; 32];
        for (i, b) in iv.iter_mut().enumerate() {
            *b = i as u8;
        }
        let plain = [0x11u8; 64];
        let mut ct = encrypt_ige(&key, &iv, &plain).unwrap();
        assert_eq!(ct.len(), 64);
        assert_eq!(decrypt_ige(&key, &iv, &ct).unwrap(), plain);

        // Flip 1 bit in block 0 -> propagates error infinitely across subsequent blocks.
        ct[0] ^= 0x01;
        let bad = decrypt_ige(&key, &iv, &ct).unwrap();
        assert_ne!(&bad[0..16], &plain[0..16]);
        assert_ne!(&bad[16..32], &plain[16..32]);
        assert_ne!(&bad[32..48], &plain[32..48]);
        assert_ne!(&bad[48..64], &plain[48..64]);
    }
}
