/**
 * Strictly anonymous cryptographic identity store (zero phone, email, or real name).
 *
 * Recovery key format:
 *   19 random bytes (152-bit entropy) + 1 checksum byte = SHA-256("ribbon-key-chk-v1:" || seed)[0]
 *   -> 20 bytes (160 bits) -> 32 Crockford Base32 chars (no I/L/O/U):
 *   RB-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
 *
 * The server never receives the recovery key. `accountId`, default handle, and invite code
 * are deterministically derived via domain-separated SHA-256 hashes of the 19-byte seed.
 */

export {
  SESSION_KEY,
  loadSessionAccountId,
  saveSessionAccountId,
  clearSessionAccountId,
  type AnonAccount,
} from './session';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const enc = new TextEncoder();

export interface DerivedIdentity {
  accountId: string;
  defaultHandle: string;
  defaultInviteCode: string;
  keyFingerprint: string;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Fallback(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false); ov.setUint32(4, h1, false); ov.setUint32(8, h2, false); ov.setUint32(12, h3, false);
  ov.setUint32(16, h4, false); ov.setUint32(20, h5, false); ov.setUint32(24, h6, false); ov.setUint32(28, h7, false);
  return out;
}

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  if (globalThis.crypto?.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return new Uint8Array(digest);
  }
  return sha256Fallback(bytes);
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out;
}

function decodeBase32(clean: string): Uint8Array | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = CROCKFORD.indexOf(clean[i]);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function formatRecoveryKey(raw32: string): string {
  const groups: string[] = [];
  for (let i = 0; i < 32; i += 4) groups.push(raw32.slice(i, i + 4));
  return `RB-${groups.join('-')}`;
}

export function maskRecoveryKey(key: string): string {
  const parts = key.split('-');
  if (parts.length < 4) return 'RB-••••-••••-••••';
  return `${parts[0]}-${parts[1]}-••••-••••-••••-••••-••••-••••-${parts[parts.length - 1]}`;
}

export async function generateRecoveryKey(): Promise<string> {
  const seed = new Uint8Array(19);
  crypto.getRandomValues(seed);
  const chk = await sha256(concatBytes(enc.encode('ribbon-key-chk-v1:'), seed));
  const payload = new Uint8Array(20);
  payload.set(seed, 0);
  payload[19] = chk[0];
  return formatRecoveryKey(encodeBase32(payload));
}

export async function normalizeAndValidateKey(
  raw: string
): Promise<{ seed: Uint8Array; formatted: string } | null> {
  let clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('RB')) clean = clean.slice(2);
  // Crockford typo normalization
  clean = clean.replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 32) return null;
  const decoded = decodeBase32(clean);
  if (!decoded || decoded.length !== 20) return null;
  const seed = decoded.slice(0, 19);
  const expected = await sha256(concatBytes(enc.encode('ribbon-key-chk-v1:'), seed));
  if (decoded[19] !== expected[0]) return null;
  return { seed, formatted: formatRecoveryKey(clean) };
}

export async function deriveIdentity(seed: Uint8Array): Promise<DerivedIdentity> {
  const [idHash, invHash] = await Promise.all([
    sha256(concatBytes(enc.encode('ribbon-anon-id-v1:'), seed)),
    sha256(concatBytes(enc.encode('ribbon-invite-v1:'), seed)),
  ]);
  const idHex = bytesToHex(idHash.slice(0, 8));
  const accountId = `anon_${idHex}`;
  const defaultHandle = `@${accountId.slice(0, 11)}`;
  const defaultInviteCode = `RB${encodeBase32(invHash.slice(0, 4)).slice(0, 6)}`;
  const keyFingerprint = bytesToHex(idHash.slice(8, 12)).toUpperCase();
  return { accountId, defaultHandle, defaultInviteCode, keyFingerprint };
}

export function randomAnonNickname(): string {
  const prefixes = [
    '丝带旅人',
    '樱桃奶昔',
    '薄荷星辰',
    '草莓蝴蝶结',
    '云朵泡芙',
    '薰衣草汽水',
    '白桃慕斯',
    '月光蕾丝',
    '蜜糖铃铛',
    '雾蓝糖果',
    '星砂丝绒',
    '浅粉信笺',
  ];
  const r = new Uint16Array(2);
  crypto.getRandomValues(r);
  const name = prefixes[r[0] % prefixes.length];
  const num = 1000 + (r[1] % 9000);
  return `${name}·${num}`;
}

export function downloadRecoveryKeyFile(recoveryKey: string, accountId: string): void {
  const content = [
    'Ribbon · 丝带社区 — 匿名恢复密钥备份',
    '========================================',
    `匿名 ID: ${accountId}`,
    `备份日期: ${new Date().toISOString().slice(0, 10)}`,
    '',
    '恢复密钥（请离线妥善保存，切勿泄露给他人）:',
    recoveryKey,
    '',
    '重要提示：',
    '- Ribbon 采用纯匿名登录机制，不收集手机号、邮箱或实名信息。',
    '- 恢复密钥永不上传至服务器；若丢失，任何人都无法为你找回账号。',
  ].join('\r\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ribbon-key-${accountId.slice(5, 11)}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function hashCreatorPassphrase(passphrase: string): Promise<string> {
  const digest = await sha256(enc.encode(`ribbon-creator-v1:${passphrase}`));
  return bytesToHex(digest);
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyCreatorPassphrase(
  passphrase: string,
  expectedHash: string
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) return false;
  const got = await hashCreatorPassphrase(passphrase);
  return constantTimeEqualHex(got, expectedHash.toLowerCase());
}
