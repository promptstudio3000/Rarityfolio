// A small blocklist for text other members see (handle, bio, trade note, review, lot note).
// App Store guideline 1.2 asks for a way to filter objectionable content; reports and blocks
// (market reporting thread) handle the rest. Words are matched on letters only, without
// diacritics and case, so "K.U.R.V.A" or "Kúrva" are caught as well. Kept short on purpose:
// a false positive blocks an honest member, so only unambiguous words are listed.
import { fail } from './db.mjs';

// A word matches the start of a word in the text ("shit" catches "shitty", not "Scunthorpe").
const WORDS = [
  // Czech / Slovak
  'kurva', 'kurvo', 'kurevsk', 'picus', 'kokot', 'curak', 'zmrd', 'mrdat', 'mrdka', 'jebat', 'jebnut', 'buzerant',
  // English
  'fuck', 'shit', 'cunt', 'bitch', 'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard',
];
// Only as whole words: they are also ordinary parts of names or card text.
const WHOLE = ['buzna', 'negr', 'cikan', 'rape', 'debil'];
// Anywhere inside a word ("motherfucker").
const INSIDE = ['fuck', 'kurv', 'nigg', 'fagg'];

const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

/** Words of the text; letters split by dots or spaces ("K.U.R.V.A") are joined back into one. */
function words(text) {
  const out = [];
  let run = '';
  for (const w of fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    if (w.length === 1) run += w;
    else {
      if (run) out.push(run), (run = '');
      out.push(w);
    }
  }
  if (run) out.push(run);
  return out;
}

/** True when the text contains a blocked word. */
export function isObjectionable(text) {
  return words(text).some(
    (w) => WORDS.some((x) => w.startsWith(x)) || WHOLE.includes(w) || INSIDE.some((x) => w.includes(x)),
  );
}

/** Refuses blocked text with 'text_not_allowed'; returns it unchanged otherwise. */
export function cleanText(text) {
  if (text && isObjectionable(text)) fail('text_not_allowed');
  return text;
}
