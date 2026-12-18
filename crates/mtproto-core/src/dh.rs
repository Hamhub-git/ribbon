//! 2048-bit MODP Group 14 (RFC 3526) Diffie-Hellman key exchange, PQ factoring,
//! key fingerprint derivation, and Telegram-style visual identicon digest.

use crypto_bigint::modular::runtime_mod::{DynResidue, DynResidueParams};
use crypto_bigint::{Encoding, U2048, U256};
use sha1::Sha1;
use sha2::{Digest, Sha256};

use crate::{fill_random, ProtoError};

pub const DH_GENERATOR: u32 = 2;

/// RFC 3526 Section 3 — 2048-bit MODP Group 14 safe prime `p`.
const MODP_2048_HEX: &str = concat!(
    "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1",
    "29024E088A67CC74020BBEA63B139B22514A08798E3404DD",
    "EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245",
    "E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED",
    "EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D",
    "C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F",
    "83655D23DCA3AD961C62F356208552BB9ED529077096966D",
    "670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B",
    "E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9",
    "DE2BCBF6955817183995497CEA956AE515D2261898FA0510",
    "15728E5A8AACAA68FFFFFFFFFFFFFFFF"
);

pub fn dh_prime() -> U2048 {
    U2048::from_be_hex(MODP_2048_HEX)
}

pub fn dh_prime_bytes() -> [u8; 256] {
    dh_prime().to_be_bytes()
}

fn validate_peer_public(val: &U2048, prime: &U2048) -> bool {
    let one = U2048::ONE;
    let margin = one.shl_vartime(2048 - 64);
    let low = margin;
    let high = prime.wrapping_sub(&margin);
    val >= &low && val <= &high
}

#[derive(Clone)]
pub struct DhKeyPair {
    secret: U256,
    pub public_bytes: [u8; 256],
}

impl DhKeyPair {
    /// Generates a fresh 256-bit ephemeral exponent and 2048-bit public value `g^secret mod p`.
    /// 256-bit exponents give 128-bit Pollard-rho resistance (exceeding MODP-2048 strength)
    /// while executing in a few milliseconds inside WebAssembly.
    pub fn generate() -> Result<Self, ProtoError> {
        let mut raw = [0u8; 32];
        fill_random(&mut raw)?;
        raw[0] |= 0x80; // ensure full 256-bit exponent
        raw[31] |= 0x01;
        let secret = U256::from_be_slice(&raw);

        let p = dh_prime();
        let params = DynResidueParams::new(&p);
        let g = DynResidue::new(&U2048::from_u32(DH_GENERATOR), params);
        let pub_val = g.pow(&secret).retrieve();
        Ok(Self {
            secret,
            public_bytes: pub_val.to_be_bytes(),
        })
    }

    pub fn compute_shared(&self, peer_public: &[u8]) -> Result<[u8; 256], ProtoError> {
        if peer_public.is_empty() || peer_public.len() > 256 {
            return Err(ProtoError::InvalidDhValue);
        }
        let mut padded = [0u8; 256];
        let offset = 256 - peer_public.len();
        padded[offset..].copy_from_slice(peer_public);
        let peer = U2048::from_be_bytes(padded);
        let p = dh_prime();
        if !validate_peer_public(&peer, &p) {
            return Err(ProtoError::InvalidDhValue);
        }
        let params = DynResidueParams::new(&p);
        let peer_res = DynResidue::new(&peer, params);
        let shared = peer_res.pow(&self.secret).retrieve();
        Ok(shared.to_be_bytes())
    }
}

/// Lower 64 bits of `SHA-1(key)` (Telegram's exact `key_fingerprint` & `auth_key_id`).
pub fn key_fingerprint(key: &[u8; 256]) -> i64 {
    let digest = Sha1::digest(key);
    i64::from_le_bytes([
        digest[12], digest[13], digest[14], digest[15], digest[16], digest[17], digest[18],
        digest[19],
    ])
}

/// Telegram's E2EE visual fingerprint source bytes:
/// 20 bytes `SHA-1(key)` + 32 bytes `SHA-256(key || g_a_first)` = 52 bytes (416 bits).
/// The first 36 bytes (288 bits) drive a 12x12 4-color mosaic (2 bits per cell).
pub fn identicon_digest(key: &[u8; 256], g_a_first: &[u8]) -> [u8; 52] {
    let h1 = Sha1::digest(key);
    let mut h2 = Sha256::new();
    h2.update(key);
    h2.update(g_a_first);
    let d2 = h2.finalize();
    let mut out = [0u8; 52];
    out[0..20].copy_from_slice(&h1);
    out[20..52].copy_from_slice(&d2);
    out
}

/// Computes `new_nonce_hash1` to confirm both sides derived the identical `auth_key`.
pub fn handshake_confirm_hash(
    nonce: &[u8; 16],
    server_nonce: &[u8; 16],
    auth_key: &[u8; 256],
) -> [u8; 16] {
    let aux = Sha1::digest(auth_key);
    let mut h = Sha1::new();
    h.update(nonce);
    h.update(server_nonce);
    h.update([1u8]);
    h.update(&aux[0..8]);
    let digest = h.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest[4..20]);
    out
}

/// Factors a 64-bit semiprime `pq` into `(p, q)` with `p <= q` using Pollard's rho.
pub fn factor_pq(pq: u64) -> Option<(u64, u64)> {
    if pq < 4 {
        return None;
    }
    if pq % 2 == 0 {
        return Some((2, pq / 2));
    }
    for d in [3u64, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37] {
        if pq % d == 0 {
            let other = pq / d;
            return Some((d.min(other), d.max(other)));
        }
    }
    let mul_mod = |a: u64, b: u64, m: u64| -> u64 { ((a as u128 * b as u128) % m as u128) as u64 };
    let gcd = |mut a: u64, mut b: u64| -> u64 {
        while b != 0 {
            let t = a % b;
            a = b;
            b = t;
        }
        a
    };
    let mut c = 1u64;
    while c < 128 {
        let mut x = 2u64;
        let mut y = 2u64;
        let mut d = 1u64;
        let f = |v: u64, c: u64| (mul_mod(v, v, pq) + c) % pq;
        let mut iters = 0;
        while d == 1 && iters < 200_000 {
            x = f(x, c);
            y = f(f(y, c), c);
            d = gcd(x.abs_diff(y), pq);
            iters += 1;
        }
        if d != 1 && d != pq {
            let other = pq / d;
            return Some((d.min(other), d.max(other)));
        }
        c += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modp2048_prime_fermat_check_and_dh_agreement() {
        let p = dh_prime();
        let params = DynResidueParams::new(&p);
        let g = DynResidue::new(&U2048::from_u32(DH_GENERATOR), params);
        let exp = p.wrapping_sub(&U2048::ONE);
        assert_eq!(g.pow(&exp).retrieve(), U2048::ONE);

        let alice = DhKeyPair::generate().unwrap();
        let bob = DhKeyPair::generate().unwrap();
        let ka = alice.compute_shared(&bob.public_bytes).unwrap();
        let kb = bob.compute_shared(&alice.public_bytes).unwrap();
        assert_eq!(ka, kb);
        assert_eq!(key_fingerprint(&ka), key_fingerprint(&kb));
    }

    #[test]
    fn pq_factorization_works() {
        let p = 1_000_000_007u64;
        let q = 1_000_000_009u64;
        assert_eq!(factor_pq(p * q), Some((p, q)));
    }
}
