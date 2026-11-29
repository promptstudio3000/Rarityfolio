// One-off: replay note()/best() copied verbatim from public/live-scan.js with uids restarting at 1 per run.
import fs from 'node:fs';
const text = fs.readFileSync('/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public/live-scan.js', 'utf8');
const a = text.indexOf('function note(tr) {');
const b = text.indexOf('function countCopies');
if (a < 0 || b < 0) throw new Error('note() not found');
const rank = /const RANK = \{[^}]+\};/.exec(text)[0];
const make = new Function('session', rank + '\n' + text.slice(a, b) + '\nreturn { note, best };');
const dump = (session) => JSON.stringify([...session.values()].map((r) => ({ id: r.id, status: r.status, uids: [...r.uids] })));

// --- (a) downgrade -----------------------------------------------------------
{
  const session = new Map();
  const { note } = make(session);
  // run 1: startLive() -> run.uid = 1; first track gets uid 1 and ends 'certain' on card A
  const t1 = { uid: 1, card: 'A', status: 'certain', noted: null, capSize: 0.3 };
  note(t1);
  console.log('(a) after run 1:', dump(session));
  // user opens the card, comes back -> startLive() again -> run.uid = 1; quick pass says 'likely' A
  const t2 = { uid: 1, card: 'A', status: 'likely', noted: null, capSize: 0.3 };
  note(t2);
  console.log('(a) run 2, uid 1 again, quick pass likely A:', dump(session), '<- row downgraded');
  // control: a non-colliding uid keeps the row certain
  const s2 = new Map();
  const m2 = make(s2);
  m2.note({ uid: 1, card: 'A', status: 'certain', noted: null });
  m2.note({ uid: 7, card: 'A', status: 'likely', noted: null });
  console.log('(a) control with unique uid 7:', dump(s2));
}
// --- (b) row deleted ---------------------------------------------------------
{
  const session = new Map();
  const { note } = make(session);
  note({ uid: 1, card: 'A', status: 'certain', noted: null }); // run 1 saw card A for sure
  // run 2: a (different or same) physical card, uid 1 again: quick pass 'likely' A, number pass says twin A2
  const t = { uid: 1, card: 'A', status: 'likely', noted: null };
  note(t);
  t.card = 'A2';
  t.status = 'certain';
  note(t);
  console.log('(b) run 2 changed identity A -> A2:', dump(session), '<- row A from run 1 is gone');
  const s2 = new Map();
  const m2 = make(s2);
  m2.note({ uid: 1, card: 'A', status: 'certain', noted: null });
  const u = { uid: 7, card: 'A', status: 'likely', noted: null };
  m2.note(u);
  u.card = 'A2';
  u.status = 'certain';
  m2.note(u);
  console.log('(b) control with unique uid 7:', dump(s2));
}
