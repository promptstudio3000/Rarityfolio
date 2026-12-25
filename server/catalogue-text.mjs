// How the offline catalogues are searched by name (server/art-catalogue.mjs,
// server/film-catalogue.mjs): text folded to plain lower-case words, every wording of a name in
// one string, and a typed word found at the start of any word of it.
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
// Japanese has no spaces between words (only "・" between the parts of a foreign name), so what
// is typed in it is looked for anywhere in the text, not at the start of a word.
export const wordsOf = (s) => fold(s).split(/[^a-z0-9\u3040-\u30fa\u30fc-\u30ff\u4e00-\u9fff]+/).filter(Boolean);
// Every wording of a name, each between line breaks: "\n the night watch \n night watch \n nocni hlidka \n".
// A leading article is also left out once, so "night watch" is the whole title too.
const ARTICLE = /^(the|a|an|la|le|les|el|los|las|il|lo|der|die|das) /;
export function hay(main, others) {
  const seen = new Set();
  for (const text of [main, ...Object.values(others || {})]) {
    const words = wordsOf(text).join(' ');
    if (!words) continue;
    seen.add(words);
    seen.add(words.replace(ARTICLE, ''));
  }
  return '\n ' + [...seen].join(' \n ') + ' \n';
}
/** The words of what was typed, or null when there is too little to look for. */
export const termsOf = (q) => {
  const terms = wordsOf(q).slice(0, 8);
  return terms.length && terms.some((w) => w.length >= 2 || /[^a-z0-9]/.test(w)) ? terms : null;
};
/** Does the text hold the word, or a word that starts with it ("verm" finds Vermeer)? */
export const has = (text, term) => text.includes(/[^a-z0-9]/.test(term) ? term : ' ' + term);
/** A name or a title in the collector's language where the catalogue has one, else in English. */
export const nameIn = (x, lang, main = x.name) => (lang && lang !== 'en' && (x.names || x.titles)?.[lang]) || main;
