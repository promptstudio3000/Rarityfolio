import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { decrypt, browserKeys } from './push-helpers.mjs';
import { b64u, encrypt, deriveKeys, MAX_PLAINTEXT, generateVapid, vapidAuthorization, pushEndpoint, deliver } from '../server/v2/webpush.mjs';

// RFC 8291 Appendix A
const rfc = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  // Section 5, the complete message body
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
    'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
    'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

test('encryption reproduces the RFC 8291 example byte for byte', () => {
  const body = encrypt(b64u.dec(rfc.plaintext), { p256dh: rfc.uaPublic, auth: rfc.auth }, { salt: b64u.dec(rfc.salt), serverPrivate: b64u.dec(rfc.asPrivate) });
  assert.equal(b64u.enc(body), rfc.body);
  assert.equal(body.length, 86 + 41 + 1 + 16);
  const keys = deriveKeys({
    ecdhSecret: b64u.dec('kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs'),
    auth: b64u.dec(rfc.auth),
    uaPublic: b64u.dec(rfc.uaPublic),
    asPublic: b64u.dec(rfc.asPublic),
    salt: b64u.dec(rfc.salt),
  });
  assert.equal(b64u.enc(keys.cek), 'oIhVW04MRdy2XN9CiKLxTg');
  assert.equal(b64u.enc(keys.nonce), '4h_95klXJ5E_qnoN');
  // …and the user agent side of the same example decrypts it.
  const out = decrypt(body, b64u.dec(rfc.uaPrivate), b64u.dec(rfc.auth));
  assert.equal(out.text, 'When I grow up, I want to be a watermelon');
  assert.equal(out.rs, 4096);
});

test('fresh keys and salt every message; size and key checks', () => {
  const b = browserKeys();
  const one = encrypt('{"title":"Pikachu"}', b.sub);
  const two = encrypt('{"title":"Pikachu"}', b.sub);
  assert.notEqual(b64u.enc(one), b64u.enc(two));
  assert.equal(decrypt(one, b.privateKey, b.auth).text, '{"title":"Pikachu"}');
  assert.equal(decrypt(two, b.privateKey, b.auth).text, '{"title":"Pikachu"}');
  assert.doesNotThrow(() => encrypt('x'.repeat(MAX_PLAINTEXT), b.sub));
  assert.ok(encrypt('x'.repeat(MAX_PLAINTEXT), b.sub).length <= 4096);
  assert.throws(() => encrypt('x'.repeat(MAX_PLAINTEXT + 1), b.sub), /payload_too_large/);
  assert.throws(() => encrypt('x', { p256dh: b64u.enc(randomBytes(65)), auth: b.sub.auth }), /invalid_push_key|Public key/i);
  assert.throws(() => encrypt('x', { p256dh: b.sub.p256dh, auth: 'AAAA' }), /invalid_push_key/);
});

test('VAPID header carries a valid ES256 token for the push service origin', () => {
  const keys = generateVapid();
  assert.equal(b64u.dec(keys.publicKey).length, 65);
  const now = Date.UTC(2026, 10, 22, 12);
  const header = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://rarityfolio.test', now);
  const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, s] = token.split('.');
  assert.deepEqual(JSON.parse(b64u.dec(h)), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(b64u.dec(c));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'https://rarityfolio.test');
  assert.ok(claims.exp > now / 1000 && claims.exp <= now / 1000 + 24 * 3600);
  const { d, ...pub } = keys.jwk;
  assert.ok(d);
  assert.equal(b64u.dec(s).length, 64);
  assert.ok(verify('sha256', Buffer.from(h + '.' + c), { key: createPublicKey({ key: pub, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, b64u.dec(s)));
});

test('only real push services are accepted as endpoints', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
    'https://web.push.apple.com/QGx1',
    'https://wns2-db5p.notify.windows.com/w/?token=abc',
  ])
    assert.equal(pushEndpoint(ok), ok);
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com.evil.test/x',
    'https://evil.test/fcm.googleapis.com',
    'https://localhost/push',
    'https://127.0.0.1/push',
    'https://fcm.googleapis.com:8443/x',
    'https://user:pw@fcm.googleapis.com/x',
    'javascript:alert(1)',
    '',
  ])
    assert.equal(pushEndpoint(bad), null, bad);
});

test('delivery posts an encrypted body with Web Push headers and reports gone subscriptions', async () => {
  const keys = generateVapid();
  const b = browserKeys();
  const sub = { endpoint: 'https://web.push.apple.com/QGx1', subject: 'https://rarityfolio.test', ...b.sub };
  const calls = [];
  const fake = (status) => async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status });
  };
  const ok = await deliver(sub, { title: 'Hi', url: '/v2/' }, keys, { topic: 'wish-a/b+c', fetchImpl: fake(201) });
  assert.deepEqual(ok, { status: 201, ok: true, gone: false });
  const { url, init } = calls[0];
  assert.equal(url, sub.endpoint);
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(init.headers.TTL, '86400');
  assert.equal(init.headers.Topic, 'wish-abc');
  assert.match(init.headers.Authorization, /^vapid t=.+, k=/);
  assert.equal(init.redirect, 'error');
  assert.deepEqual(JSON.parse(decrypt(init.body, b.privateKey, b.auth).text), { title: 'Hi', url: '/v2/' });
  assert.equal((await deliver(sub, {}, keys, { fetchImpl: fake(410) })).gone, true);
  assert.equal((await deliver(sub, {}, keys, { fetchImpl: fake(429) })).gone, false);
  const before = calls.length;
  assert.equal((await deliver({ ...sub, endpoint: 'https://evil.test/x' }, {}, keys, { fetchImpl: fake(201) })).gone, true);
  assert.equal(calls.length, before, 'no request to a foreign host');
});

