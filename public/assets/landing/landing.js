// The landing page (server/landing.mjs): sends screens of the app on to the app, registers from the
// first screen and moves the scan frame over the sample binder. The page reads fine without it.
(() => {
  const APP_COOKIE = 'rf_app=1; path=/; max-age=31536000; samesite=lax';
  const store = (area, key, value) => {
    try {
      window[area].setItem(key, value);
    } catch {
      /* storage unavailable */
    }
  };
  // A link to a screen of the app (/#lot?slug=…) opened by a first-time visitor belongs to the app.
  const toApp = () => {
    if (location.hash.length < 2 || location.hash.startsWith('#lp-')) return false;
    document.cookie = APP_COOKIE;
    location.replace('/app' + location.hash);
    return true;
  };
  if (toApp()) return;
  addEventListener('hashchange', toApp);

  const $ = (s, root = document) => root.querySelector(s);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- Registration ---------------- */
  const form = $('form.join');
  if (form) {
    const say = JSON.parse(form.dataset.say);
    const note = $('.note', form);
    const button = $('.btn.wide', form);
    const label = button.textContent;
    const handle = form.elements.handle;
    const pass = form.elements.password;
    const post = async (path, body) => {
      const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'request_failed');
      return data;
    };
    const warn = (text, field, suggestion) => {
      note.textContent = text;
      for (const f of [handle, pass]) f.toggleAttribute('aria-invalid', f === field && !!text);
      if (suggestion) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = say.use.replace('{0}', suggestion);
        b.addEventListener('click', () => {
          handle.value = suggestion;
          warn('');
          pass.focus();
        });
        note.append(' ', b);
      }
    };
    const nameOk = (v) => /^[\p{L}\p{N}_.-]{3,40}$/u.test(v);
    const taken = (name, suggestion) => warn(say.taken.replace('{0}', name), handle, suggestion);
    // The name is checked as soon as it is left, so nobody finds out after choosing a password.
    handle.addEventListener('change', async () => {
      const name = handle.value.trim();
      if (!name) return warn('');
      if (!nameOk(name)) return warn(say.badName, handle);
      warn('');
      const r = await post('handle', { handle: name }).catch(() => null);
      if (r && !r.free && handle.value.trim() === name) taken(name, r.suggestion);
    });
    $('.eye', form).addEventListener('click', (ev) => {
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      ev.currentTarget.setAttribute('aria-pressed', String(show));
      ev.currentTarget.setAttribute('aria-label', show ? say.hide : say.show);
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (button.disabled) return;
      const name = handle.value.trim();
      const lang = form.dataset.lang;
      if (!nameOk(name)) return warn(say.badName, handle), handle.focus();
      if (pass.value.length < Number(form.dataset.min)) return warn(say.badPass, pass), pass.focus();
      warn('');
      button.disabled = true;
      button.textContent = say.busy;
      try {
        await post('start', { lang });
        const user = await post('register', { handle: name, password: pass.value, terms: true });
        document.cookie = APP_COOKIE;
        store('localStorage', 'pokelandia-lang', lang);
        store('localStorage', 'poke-onboarded:' + user.handle, '1');
        // Shown by the app after the first step (public/app.js offerRecoveryCode).
        if (user.recoveryCode) store('sessionStorage', 'rf-recovery', user.recoveryCode);
        const picks = [...form.querySelectorAll('[name=pick]:checked')].map((x) => x.value);
        const games = picks.filter((x) => x !== 'other');
        // Cards only: the choice is made, go straight to the first cards. Otherwise pick from the full list.
        const saved = picks.includes('other') || !games.length ? null : await post('v2/collections/interests', { picked: games, lang }).catch(() => null);
        location.href = saved ? '/app#v2-import?welcome=1' + (games[0] === 'mtg' ? '&sp=mtg' : '') : '/app#c-interests?welcome=1&more=1' + (games.length ? '&pick=' + games.join(',') : '');
      } catch (err) {
        button.disabled = false;
        button.textContent = label;
        if (err.message === 'guest_required') return void (location.href = '/app');
        if (err.message === 'handle_taken') {
          const r = await post('handle', { handle: name }).catch(() => null);
          return taken(name, r?.suggestion);
        }
        const known = { invalid_handle: [say.badName, handle], text_not_allowed: [say.badWord, handle], invalid_password: [say.badPass, pass], try_later: [say.later] }[err.message];
        warn(...(known || [say.failed]));
      }
    });
  }
  $('[data-guest]')?.addEventListener('click', () => store('localStorage', 'poke-guest', '1'));
  for (const a of document.querySelectorAll('a[href="#lp-join"]'))
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      $('#lp-join').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
      form?.elements.handle.focus({ preventScroll: true });
    });

  /* ---------------- Install ---------------- */
  const os = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';
  $('[data-os="' + os + '"]')?.classList.add('mine');
  const install = $('[data-install]');
  addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    install.hidden = false;
    install.onclick = async () => {
      await ev.prompt();
      install.hidden = true;
    };
  });

  /* ---------------- Motion ---------------- */
  if (calm) return;
  // Looping scenes run only while they are on screen.
  const seen = new IntersectionObserver((list) => list.forEach((x) => x.target.classList.toggle('on', x.isIntersecting)), { threshold: 0.25 });
  document.querySelectorAll('.steps article, .game, .stage').forEach((x) => seen.observe(x));

  const stage = $('.stage');
  const page = $('.page');
  const finder = $('.finder');
  const cards = [...document.querySelectorAll('.pocket')].filter((p) => p.dataset.name);
  let i = 1;
  const hop = () => {
    if (!stage.classList.contains('on') || document.hidden) return;
    const p = cards[(i = (i + 2) % cards.length)];
    finder.style.width = p.offsetWidth + 'px';
    finder.style.height = p.offsetHeight + 'px';
    finder.style.transform = 'translate(' + p.offsetLeft + 'px,' + p.offsetTop + 'px)';
    finder.classList.remove('hit');
    finder.style.opacity = 1;
    setTimeout(() => {
      $('span', finder).textContent = p.dataset.name;
      finder.classList.add('hit');
    }, 900);
  };
  setTimeout(() => {
    hop();
    setInterval(hop, 3000);
  }, 1700);
  if (matchMedia('(pointer: fine)').matches)
    addEventListener('pointermove', (ev) => {
      page.style.setProperty('--rx', ((0.5 - ev.clientY / innerHeight) * 7).toFixed(2) + 'deg');
      page.style.setProperty('--ry', ((ev.clientX / innerWidth - 0.5) * 9).toFixed(2) + 'deg');
    }, { passive: true });
})();
