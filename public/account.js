// Full-screen sign-in / registration with a shared animated switch.
import { t, e, icon, action, state, art, langName } from './ui.js';
import { homeSpec, markSvg } from './rf-mark.js';

// Shortest password for a new account; server/auth.mjs MIN_PASSWORD holds the same number.
export const MIN_PASSWORD = 8;
const HANDLE = /^[\p{L}\p{N}_.-]{3,40}$/u;

/** The rule under the new-password field, with how many characters are typed so far. */
export function passwordRule(length) {
  const need = t('Alespoň {0} znaků', 'At least {0} characters', [MIN_PASSWORD]);
  if (!length) return need;
  return length >= MIN_PASSWORD
    ? need + ' · ' + t('splněno', 'done')
    : need + ' · ' + t('zatím {0}', '{0} so far', [length]);
}

function passwordField(register) {
  return (
    '<label class="field"><span class="field-label">' +
    t('Heslo', 'Password') +
    '</span><span class="input-wrap">' +
    icon('lock', 18) +
    '<input class="input" type="password" name="password" required minlength="' +
    (register ? MIN_PASSWORD : 1) +
    '" maxlength="256" autocomplete="' +
    (register ? 'new-password' : 'current-password') +
    '"' +
    (register ? ' aria-describedby="password-rule"' : '') +
    ' placeholder="' +
    (register ? t('Alespoň {0} znaků', 'At least {0} characters', [MIN_PASSWORD]) : '••••••••') +
    '">' +
    action('toggle-password', icon('eye', 18), 'icon-btn sm reveal', 'aria-label="' + t('Zobrazit heslo', 'Show password') + '" aria-pressed="false"') +
    '</span>' +
    (register ? '<small class="field-hint" id="password-rule" data-password-rule>' + e(passwordRule(0)) + '</small>' : '') +
    '</label>'
  );
}

/**
 * Checks the sign-in / registration form before it is sent, so a short password or a handle
 * with a space gets a message in the app's language (the form is novalidate: the browser's own
 * bubble would be in the browser's language and easy to miss on a phone).
 */
export function checkAuthForm(b, register) {
  const handle = String(b.handle || '').trim();
  if (!HANDLE.test(handle)) throw new Error(/\s/.test(handle) ? 'handle_space' : 'invalid_handle');
  const pass = String(b.password || '');
  if (!pass) throw new Error('password_required');
  if (register && pass.length < MIN_PASSWORD) throw new Error('invalid_password');
  if (register && !b.terms) throw new Error('terms_required');
  return register ? { ...b, handle, terms: true } : { handle, password: pass };
}

/** Temporary note for testers whose account got its password from us (server/auth.mjs loginNote). */
const testerNote = (password) =>
  '<div class="notice" data-login-note>' +
  icon('info', 16) +
  '<span>' +
  t('Pro testery: máš účet od nás? Heslo je {0}. Po přihlášení si ho prosím změň.', 'Testers: if we set up your account, the password is {0}. Please change it after signing in.', ['<b>' + e(password) + '</b>']) +
  '</span></div>';

export function authView(register) {
  const cards = (state.featured?.cards || []).slice(0, 3);
  const mode = register ? 'register' : 'login';
  return (
    '<div class="auth"><section class="auth-art night on-dark" aria-hidden="true"><a class="brand" href="#login" tabindex="-1">' + markSvg(homeSpec(), 40) + '<b>Rarity<span>folio</span></b></a><p class="auth-tagline">' +
    t('Karty, mince, knihy. <em>Všechny tvoje sbírky.</em>', 'Cards, coins, books. <em>All your collections.</em>') +
    '</p><div class="auth-cards">' +
    cards.map((c) => '<img src="' + e(art(c)) + '" alt="">').join('') +
    '</div></section><section class="auth-panel"><div><h1>' +
    (register ? t('Založ si sbírku', 'Start your collection') : t('Přihlášení', 'Sign in')) +
    '</h1><p style="margin-top:6px;color:var(--text-2)">' +
    (register
      ? t('Uložíme ji k účtu a otevřeš ji na každém zařízení.', 'It is saved to your account and opens on every device.')
      : t('Přihlas se ke své sbírce.', 'Sign in to your collection.')) +
    '</p></div><nav class="auth-switch" data-mode="' +
    mode +
    '" aria-label="' +
    t('Přístup k účtu', 'Account access') +
    '"><a href="#login"' +
    (register ? '' : ' aria-current="page"') +
    '>' +
    t('Přihlášení', 'Sign in') +
    '</a><a href="#register"' +
    (register ? ' aria-current="page"' : '') +
    '>' +
    t('Registrace', 'Register') +
    '</a></nav><form class="auth-form" novalidate data-form="' +
    mode +
    '">' +
    (!register && state.user?.loginNote ? testerNote(state.user.loginNote) : '') +
    '<label class="field"><span class="field-label">' +
    t('Jméno sběratele', 'Collector handle') +
    '</span><span class="input-wrap">' +
    icon('user', 18) +
    '<input class="input" name="handle" required minlength="3" maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="' +
    t('např. AshK', 'e.g. AshK') +
    '"></span>' +
    (register
      ? '<small class="field-hint">' + t('3–40 znaků bez mezer: písmena, číslice, tečka, pomlčka', '3–40 characters, no spaces: letters, digits, dot, dash') + '</small>'
      : '') +
    '</label>' +
    passwordField(register) +
    (register
      ? '<ul class="auth-perks"><li>' +
        icon('check', 16) +
        t('Při registraci si zachováš sbírky z tohoto zařízení', 'Keep the collections you started as a guest on this device') +
        '</li><li>' +
        icon('check', 16) +
        t('Sbírka je soukromá, výměny zapneš sám', 'Private by default, trading is opt-in') +
        '</li>' + (state.user?.beta ? '<li>' + icon('check',16) +
          t('Od začátku máš 50 MB. Po týdnu můžeš pokračovat zdarma. Kvalita fotek se nemění.', '50 MB from day one. Continue free after a week with the same photo quality.') + '</li>' : '') + '</ul>' +
        // App Store guideline 1.2: creating the account accepts the Terms (zero tolerance for objectionable
        // content). It is said right above the button, so there is no box to tick.
        '<input type="hidden" name="terms" value="1"><p class="field-hint">' +
        t(
          'Vytvořením účtu souhlasíš s <a href="/terms" target="_blank" rel="noopener">podmínkami použití</a> a bereš na vědomí <a href="/privacy" target="_blank" rel="noopener">zásady ochrany soukromí</a>. V Marketu platí nulová tolerance k podvodům a nevhodnému obsahu.',
          'By creating an account you agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Use</a> and have read the <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>. The Market has zero tolerance for scams and objectionable content.',
        ) +
        '</p>'
      : '') +
    '<p class="form-error" role="alert"></p><button class="btn btn-primary btn-lg btn-block">' +
    (register ? t('Vytvořit účet', 'Create account') : t('Přihlásit se', 'Sign in')) +
    '</button>' +
    (!register
      ? '<div style="text-align:center">' +
        action('recover-open', t('Zapomenuté heslo? Obnovit kódem', 'Forgot password? Use recovery code'), 'btn btn-ghost btn-sm') +
        '</div>'
      : '') +
    '</form><div class="auth-divider">' +
    t('nebo', 'or') +
    '</div>' +
    action('guest', label2(t('Pokračovat bez účtu', 'Continue without an account')), 'btn btn-ghost btn-block') +
    '<div style="display:flex;justify-content:center;gap:8px">' +
    action('language', icon('globe', 16) + '<span>' + e(langName(state.lang)) + '</span>' + icon('down', 16), 'btn btn-sm btn-ghost', 'aria-haspopup="dialog" aria-label="' + e(t('Změnit jazyk', 'Change language')) + '"') +
    '<a class="btn btn-sm btn-ghost" href="/support" target="_blank" rel="noopener">' + t('Podpora', 'Support') + '</a>' +
    '</div></section></div>'
  );
}
const label2 = (text) => '<span>' + text + '</span>' + icon('right', 18);
