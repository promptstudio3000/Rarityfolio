// P5 · Web Push without dependencies, all with node:crypto:
// - message encryption for Web Push (RFC 8291) in the aes128gcm content coding (RFC 8188);
// - VAPID application server identification (RFC 8292) with an ES256 JWT.
import { createECDH, createHmac, createCipheriv, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

export const b64u = {
  enc: (buf) => Buffer.from(buf).toString('base64url'),
  dec: (s) => Buffer.from(String(s ?? '').replace(/\s+/g, ''), 'base64url'),
};
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
/** HKDF-SHA-256 (RFC 5869) with one output block, enough for every length used here. */
export const hkdf = (salt, ikm, info, length) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

const KEY_INFO = Buffer.from('WebPush: info\0');
const CEK_INFO = Buffer.from('Content-Encoding: aes128gcm\0');
const NONCE_INFO = Buffer.from('Content-Encoding: nonce\0');
// Push services accept 4096 bytes of body; header 86 + delimiter 1 + tag 16.
export const MAX_PLAINTEXT = 4096 - 86 - 1 - 16;

/** Keys of one subscription as the browser reports them: { p256dh, auth } (base64url). */
export function subscriptionKeys(sub) {
  const uaPublic = b64u.dec(sub.keys?.p256dh ?? sub.p256dh);
  const auth = b64u.dec(sub.keys?.auth ?? sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('invalid_push_key');
  if (auth.length !== 16) throw new Error('invalid_push_key');
  return { uaPublic, auth };
}

/** Content encryption keys shared by both ends (RFC 8291 §3.4, RFC 8188 §2.2). */
export function deriveKeys({ ecdhSecret, auth, uaPublic, asPublic, salt }) {
  const ikm = hkdf(auth, ecdhSecret, Buffer.concat([KEY_INFO, uaPublic, asPublic]), 32);
  return { cek: hkdf(salt, ikm, CEK_INFO, 16), nonce: hkdf(salt, ikm, NONCE_INFO, 12) };
}

/**
 * Encrypts one push message into a single aes128gcm record.
 * `salt` and `serverPrivate` exist for the RFC test vector; normally both are fresh per message.
 */
export function encrypt(plaintext, sub, { salt = randomBytes(16), serverPrivate = null, rs = 4096 } = {}) {
  const data = Buffer.from(plaintext);
  if (data.length > MAX_PLAINTEXT) throw new Error('payload_too_large');
  const { uaPublic, auth } = subscriptionKeys(sub);
  const ecdh = createECDH('prime256v1');
  if (serverPrivate) ecdh.setPrivateKey(serverPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const { cek, nonce } = deriveKeys({ ecdhSecret: ecdh.computeSecret(uaPublic), auth, uaPublic, asPublic, salt });
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  Buffer.from(salt).copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, sealed]);
}

/* ---------- VAPID ---------- */
/** A new P-256 key pair: public key as the raw uncompressed point, private key as a JWK. */
export function generateVapid() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { kty, crv, x, y, d } = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u.enc(Buffer.concat([Buffer.from([4]), b64u.dec(x), b64u.dec(y)])), jwk: { kty, crv, x, y, d } };
}
const keyObjects = new WeakMap();
/** `Authorization` header value for one push service origin; valid for 12 hours. */
export function vapidAuthorization(endpoint, keys, subject, now = Date.now()) {
  if (!keyObjects.has(keys)) keyObjects.set(keys, createPrivateKey({ key: keys.jwk, format: 'jwk' }));
  const head = b64u.enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u.enc(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const signature = sign('sha256', Buffer.from(head + '.' + claims), { key: keyObjects.get(keys), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u.enc(signature)}, k=${keys.publicKey}`;
}

/* ---------- Delivery ---------- */
// Only real browser push services: the server never posts to an address a client made up.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/,
  /^(.+\.)?push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];
export function pushEndpoint(raw) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username || u.password) return null;
  return PUSH_HOSTS.some((r) => r.test(u.hostname)) ? u.href : null;
}

/**
 * Sends one notification. Resolves to { status, ok, gone }; `gone` means the browser
 * dropped the subscription (404/410) and it should be deleted.
 */
export async function deliver(sub, payload, keys, { ttl = 86400, urgency = 'normal', topic, fetchImpl = fetch, now } = {}) {
  const endpoint = pushEndpoint(sub.endpoint);
  if (!endpoint) return { status: 0, ok: false, gone: true };
  const headers = {
    TTL: String(ttl),
    Urgency: urgency,
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    Authorization: vapidAuthorization(endpoint, keys, sub.subject, now),
  };
  if (topic) headers.Topic = String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    body: encrypt(JSON.stringify(payload), sub),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  await res.arrayBuffer?.().catch(() => {});
  return { status: res.status, ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410 };
}
