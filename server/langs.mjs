// Interface languages (public/ui.js LANGS). The server's own texts (notifications, link previews,
// coin titles) exist in Czech and English only: every other language gets the English ones.
export const LANGS = ['en', 'cs', 'de', 'es', 'fr', 'it', 'pl', 'ja'];
export const knownLang = (lang) => LANGS.includes(lang);
/** 'cs' for Czech, 'en' for every other language. */
export const csOrEn = (lang) => (lang === 'cs' ? 'cs' : 'en');
