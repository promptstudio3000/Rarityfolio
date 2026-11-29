// Browser side of Web Push for tests: a subscription key pair and aes128gcm decryption.
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, randomBytes } from 'node:crypto';
import { b64u, deriveKeys } from '../server/v2/webpush.mjs';

/** What the browser does: decrypt one aes128gcm record with its private key and auth secret. */
export function decrypt(body, uaPrivate, auth) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const sealed = body.subarray(21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const { cek, nonce } = deriveKeys({ ecdhSecret: ecdh.computeSecret(asPublic), auth, uaPublic: ecdh.getPublicKey(), asPublic, salt });
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  assert.equal(padded[end], 2, 'last record delimiter');
  return { text: padded.subarray(0, end).toString(), rs: body.readUInt32BE(16), asPublic };
}
export function browserKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { sub: { p256dh: b64u.enc(ecdh.getPublicKey()), auth: b64u.enc(auth) }, privateKey: ecdh.getPrivateKey(), auth };
}

