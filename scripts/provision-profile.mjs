// Receive a salted scrypt verifier over stdin. Never replace an existing account or password.
import { readFileSync } from 'node:fs';
import { db, run, one, transaction } from '../server/db.mjs';
const [handle, external] = process.argv.slice(2);
if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(handle || '') || !/^\d{1,15}$/.test(external || ''))
  throw Error('Usage: provision-profile.mjs HANDLE TCGCOLLECTOR_USER_ID');
const verifier = readFileSync(0, 'utf8').trim();
if (!/^[0-9a-f]{32}:[0-9a-f]{128}$/.test(verifier))
  throw Error('Expected a scrypt verifier on stdin');
const url = 'https://www.tcgcollector.com/dashboard/intl?viewUser=' + external;
transaction(() => {
  const existing = one('SELECT id FROM users WHERE handle=?', handle);
  if (existing) {
    if (
      !one(
        'SELECT 1 FROM external_profiles WHERE user_id=? AND provider=? AND provider_id=?',
        existing.id,
        'TCG Collector',
        external,
      )
    )
      throw Error('Handle already belongs to another account');
    console.log('Existing linked account retained');
    return;
  }
  const id = Number(
    run('INSERT INTO users(handle,password) VALUES(?,?)', handle, verifier).lastInsertRowid,
  );
  run('INSERT INTO albums(user_id,name) VALUES(?,?)', id, 'Binder 01');
  run('INSERT INTO external_profiles VALUES(?,?,?,?)', id, 'TCG Collector', url, external);
  console.log('Private collector account provisioned');
});
db.close();
