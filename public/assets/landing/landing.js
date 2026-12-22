// The landing page (server/landing.mjs): sends screens of the app on to the app, opens the
// registration, moves the scan frame over the first picture and runs the camera to play with.
// Without it the page still reads fine and its buttons lead to the app's own registration.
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
        const known = picks.filter((x) => x !== 'other');
        // The choice is made: go straight to the first piece. Otherwise pick from the full list.
        const saved = picks.includes('other') || !known.length ? null : await post('v2/collections/interests', { picked: known, lang }).catch(() => null);
        if (!saved) location.href = '/app#c-interests?welcome=1&more=1' + (known.length ? '&pick=' + known.join(',') : '');
        else if (known[0] === 'pokemon' || known[0] === 'mtg' || !saved.created?.length) location.href = '/app#dashboard' + (known[0] === 'mtg' ? '?sp=mtg' : '');
        else location.href = '/app#c-add?sp=' + saved.created[0];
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
  const dialog = $('#lp-join');
  if (dialog) {
    for (const a of document.querySelectorAll('[data-join]'))
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        dialog.showModal();
      });
    $('.close', dialog).addEventListener('click', () => dialog.close());
    // A click beside the form closes it, a text selection dragged out of it does not.
    let outside = false;
    dialog.addEventListener('pointerdown', (ev) => (outside = ev.target === dialog));
    dialog.addEventListener('click', (ev) => outside && ev.target === dialog && dialog.close());
  }

  /* ---------------- Install ---------------- */
  const os = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';
  $('[data-os="' + os + '"]').classList.add('mine');
  $('.install').classList.add('known');
  const install = $('[data-install]');
  addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    install.hidden = false;
    install.onclick = async () => {
      await ev.prompt();
      install.hidden = true;
    };
  });

  /* ---------------- The camera ---------------- */
  const snap = $('.snap');
  const tabs = [...snap.querySelectorAll('[role=tab]')];
  const scenes = [...snap.querySelectorAll('figure')];
  let at = 0;
  let touched = false;
  let timer;
  const spin = $('[data-frames]', snap);
  const frames = spin.dataset.frames.split(' ');
  let angle = 2;
  let turning;
  const turn = (by) => {
    angle = (angle + by + frames.length) % frames.length;
    spin.src = frames[angle];
  };
  let loaded = false;
  const spinning = (on) => {
    clearInterval(turning);
    if (!on) return;
    // All frames first, so the turn never waits for the network.
    if (!loaded) for (const src of frames) new Image().src = src;
    loaded = true;
    if (!calm) turning = setInterval(turn, 110, 1);
  };
  const shoot = () => {
    const scene = scenes[at];
    scene.classList.remove('hit');
    snap.classList.remove('flash');
    void snap.offsetWidth;
    if (scene.dataset.mode !== 'live' && scene.dataset.mode !== 'spin') snap.classList.add('flash');
    scene.classList.add('hit');
  };
  const show = (i) => {
    at = i;
    clearTimeout(timer);
    tabs.forEach((t, n) => {
      t.setAttribute('aria-selected', String(n === i));
      t.tabIndex = n === i ? 0 : -1;
      scenes[n].classList.toggle('on', n === i);
      scenes[n].classList.remove('hit');
    });
    const wheel = tabs[i].parentElement;
    if (wheel.scrollWidth > wheel.clientWidth) wheel.scrollTo({ left: tabs[i].offsetLeft - (wheel.clientWidth - tabs[i].offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' });
    spinning(scenes[i].dataset.mode === 'spin');
    timer = setTimeout(() => {
      shoot();
      if (!touched && !calm) timer = setTimeout(() => show((at + 1) % tabs.length), 3600);
    }, 1100);
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => {
      touched = true;
      show(i);
    });
    t.addEventListener('keydown', (ev) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
      if (!step) return;
      touched = true;
      show((i + step + tabs.length) % tabs.length);
      tabs[at].focus();
    });
  });
  $('.shutter', snap).addEventListener('click', () => {
    touched = true;
    clearTimeout(timer);
    shoot();
  });
  let from = null;
  spin.addEventListener('pointerdown', (ev) => {
    touched = true;
    clearTimeout(timer);
    spinning(false);
    from = ev.clientX;
    spin.setPointerCapture(ev.pointerId);
  });
  spin.addEventListener('pointermove', (ev) => {
    if (from == null) return;
    const steps = Math.trunc((ev.clientX - from) / 14);
    if (!steps) return;
    turn(steps % frames.length);
    from += steps * 14;
  });
  for (const end of ['pointerup', 'pointercancel']) spin.addEventListener(end, () => (from = null));
  // It runs only while it is on screen.
  new IntersectionObserver(([x]) => {
    if (x.isIntersecting) show(at);
    else clearTimeout(timer), spinning(false);
  }, { threshold: 0.35 }).observe(snap);

  /* ---------------- The first picture ---------------- */
  const plane = $('.table .plane');
  const finder = $('.finder');
  const sets = [JSON.parse(plane.dataset.wide), JSON.parse(plane.dataset.tall)];
  const wide = matchMedia('(min-aspect-ratio: 1/1)');
  const table = plane.parentElement;
  const visible = ([, l, t, w, h]) => {
    const p = plane.getBoundingClientRect();
    const box = table.getBoundingClientRect();
    const x = p.left + (p.width * l) / 100;
    const y = p.top + (p.height * t) / 100;
    return x > 6 && y > box.top + 74 && x + (p.width * w) / 100 < box.right - 6 && y + (p.height * h) / 100 < box.bottom - 26;
  };
  let last = null;
  let named;
  const look = (thing) => {
    if (thing === last) return;
    last = thing;
    const [name, l, t, w, h] = thing;
    Object.assign(finder.style, { left: l + '%', top: t + '%', width: w + '%', height: h + '%', opacity: 1 });
    finder.classList.remove('hit');
    clearTimeout(named);
    named = setTimeout(() => {
      $('span', finder).textContent = name;
      finder.classList.add('hit');
    }, 650);
  };
  // Pointing at a thing names it; otherwise the frame wanders by itself.
  let own = 0;
  const point = (ev) => {
    const p = plane.getBoundingClientRect();
    const x = ((ev.clientX - p.left) / p.width) * 100;
    const y = ((ev.clientY - p.top) / p.height) * 100;
    const hits = sets[wide.matches ? 0 : 1].filter(([, l, t, w, h]) => x > l && x < l + w && y > t && y < t + h).sort((a, b) => a[3] * a[4] - b[3] * b[4]);
    if (!hits.length) return;
    own = Date.now();
    look(hits[0]);
  };
  table.addEventListener('pointermove', point);
  table.addEventListener('pointerdown', point);
  if (calm) return;
  let i = 0;
  const hop = () => {
    if (document.hidden || Date.now() - own < 4000 || scrollY > innerHeight) return;
    const list = sets[wide.matches ? 0 : 1].filter(visible);
    if (list.length) look(list[(i += 5) % list.length]);
  };
  setTimeout(() => {
    hop();
    setInterval(hop, 2600);
  }, 1500);
  new IntersectionObserver(([x]) => x.target.classList.toggle('on', x.isIntersecting)).observe($('.swap .art'));
})();
