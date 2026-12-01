// Encryption on the phone (SPEC section 7). Web Crypto only; works in browsers and Node 22.
//   ECDH P-256 (ephemeral x advocate) -> HKDF-SHA256 (random 16-byte salt, info "constancia-v1")
//   -> AES-GCM-256 (random 12-byte IV, report id as additional data).

export const ALG = 'ECDH-P256+HKDF-SHA256+AES-GCM-256';
const subtle = globalThis.crypto.subtle;
const INFO = new TextEncoder().encode('constancia-v1');
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

export const toB64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

// --- advocate keys -------------------------------------------------------------

export async function createAdvocateKeys() {
  return subtle.generateKey(ECDH, true, ['deriveBits']); // extractable once, to save the key file
}

export async function exportPublicKey(publicKey) {
  const { x, y } = await subtle.exportKey('jwk', publicKey);
  return { alg: ALG, kty: 'EC', crv: 'P-256', x, y };
}

export async function exportPrivateKeyFile(privateKey) {
  const jwk = await subtle.exportKey('jwk', privateKey);
  return { type: 'constancia-advocate-private-key', alg: ALG, jwk };
}

export async function importPublicKey(json) {
  if (!json || json.kty !== 'EC' || json.crv !== 'P-256' || json.d) throw new Error('bad public key');
  return subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: json.x, y: json.y, ext: true }, ECDH, true, []);
}

// Import the private key from the saved file as a NON-extractable key (kept in IndexedDB).
export async function importPrivateKeyFile(file) {
  const jwk = file && file.type === 'constancia-advocate-private-key' ? file.jwk : null;
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d) throw new Error('not a Constancia key file');
  const privateKey = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    ECDH, false, ['deriveBits']);
  return { privateKey, publicJson: { alg: ALG, kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y } };
}

// Short fingerprint of a public key: SHA-256 of x||y, first 8 bytes, as hex groups.
export async function fingerprint(publicJson) {
  const bytes = new Uint8Array([...b64urlDecode(publicJson.x), ...b64urlDecode(publicJson.y)]);
  const hash = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
    .toUpperCase().match(/.{4}/g).join(' ');
}

function b64urlDecode(s) {
  return fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
}

// --- per report ----------------------------------------------------------------

async function deriveAesKey(privateKey, publicKey, salt) {
  const bits = await subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const hkdf = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, hkdf,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptReport(report, advocatePublicKey) {
  const eph = await subtle.generateKey(ECDH, false, ['deriveBits']); // private half never leaves memory
  const salt = random(16);
  const iv = random(12);
  const key = await deriveAesKey(eph.privateKey, advocatePublicKey, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(report));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(report.id) }, key, plaintext);
  const epk = await subtle.exportKey('raw', eph.publicKey);
  return { id: report.id, alg: ALG, epk: toB64(epk), salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ciphertext) };
}

export async function decryptEnvelope(env, advocatePrivateKey) {
  if (env.alg !== ALG) throw new Error('unsupported alg');
  const epk = await subtle.importKey('raw', fromB64(env.epk), ECDH, false, []);
  const key = await deriveAesKey(advocatePrivateKey, epk, fromB64(env.salt));
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(env.iv), additionalData: new TextEncoder().encode(env.id) },
    key, fromB64(env.ciphertext));
  const report = JSON.parse(new TextDecoder().decode(plain));
  if (report.id !== env.id) throw new Error('id mismatch');
  return report;
}
