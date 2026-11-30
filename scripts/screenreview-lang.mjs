// The app speaks the account's language (users.lang), so a capture in another language switches the
// demo account for the run and puts the old language back at the end.
const LOCALES = { en: 'en-US', cs: 'cs-CZ', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', pl: 'pl-PL', ja: 'ja-JP' };
export const localeOf = (lang) => LOCALES[lang] || 'cs-CZ';

async function call(base, path, { session, body } = {}) {
  const r = await fetch(base.replace(/\/+$/, '') + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Origin: base, 'Content-Type': 'application/json', ...(session ? { Cookie: 'poke_session=' + session } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const cookie = (r.headers.getSetCookie?.() || []).find((c) => c.startsWith('poke_session='));
  return { data: await r.json().catch(() => null), session: cookie ? cookie.split(';')[0].split('=')[1] : session };
}

/** Signs in (or uses a session token) and returns the session. */
export async function signIn(base, { handle, password }) {
  const start = await call(base, 'start', { body: {} });
  return (await call(base, 'login', { session: start.session, body: { handle, password } })).session;
}

/** Sets the account language; returns a function that restores the previous one. */
export async function useAccountLang(base, session, lang) {
  const before = (await call(base, 'profile', { session })).data;
  if (!before || before.lang === lang) return async () => {};
  await call(base, 'profile', { session, body: { lang, visible: before.visible } });
  console.log('Jazyk účtu', before.handle, before.lang, '→', lang);
  return async () => {
    await call(base, 'profile', { session, body: { lang: before.lang, visible: before.visible } });
    console.log('Jazyk účtu vrácen na', before.lang);
  };
}
