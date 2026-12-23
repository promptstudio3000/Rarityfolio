// Sets a password for existing accounts and lets each owner read it in the app until they change it
// (server/auth.mjs givePassword). The password comes on stdin, so it stays out of the process list.
//   printf %s "$PASSWORD" | RARITYFOLIO_DB=… node scripts/give-password.mjs handle [handle…]
// The temporary note for testers on the sign-in page, which everybody can read:
//   printf %s "$PASSWORD" | RARITYFOLIO_DB=… node scripts/give-password.mjs --login-note on
//   RARITYFOLIO_DB=… node scripts/give-password.mjs --login-note off
import { readFileSync } from 'node:fs';
import { db, one } from '../server/db.mjs';
import { givePassword, setLoginNote } from '../server/auth.mjs';

const handles = process.argv.slice(2);
const stdin = () => readFileSync(0, 'utf8').replace(/\r?\n$/, '');
if (handles[0] === '--login-note') {
  const on = handles[1] === 'on';
  const text = on ? stdin() : '';
  if ((!on && handles[1] !== 'off') || (on && !text)) {
    console.error('Use --login-note on (password on stdin) or --login-note off.');
    process.exit(1);
  }
  setLoginNote(text);
  console.log('sign-in note ' + handles[1]);
  db.close();
  process.exit(0);
}
const password = stdin();
const users = handles.map((h) => one('SELECT id,handle FROM users WHERE handle=? AND password IS NOT NULL', h) || h);
const missing = users.filter((u) => typeof u === 'string');
if (!handles.length || missing.length) {
  console.error(handles.length ? 'No such member: ' + missing.join(', ') : 'Name at least one account.');
  process.exit(1);
}
for (const u of users) {
  await givePassword(u.id, password);
  console.log('password set: ' + u.handle + ' (' + u.id + ')');
}
db.close();
