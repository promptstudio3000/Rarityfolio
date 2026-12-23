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

  /* ---------------- Headlines ---------------- */
  // Both lines of a headline get the same width: the letters stretch, the size stays.
  const heads = [...document.querySelectorAll('.fit')];
  const fitting = !document.documentElement.lang.startsWith('ja');
  const fit = (h) => {
    const box = getComputedStyle(h);
    const room = h.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
    const lines = [...h.children];
    h.style.fontSize = '';
    lines.forEach((l) => (l.style.cssText = 'transition:none;max-width:none'));
    const at = (w) => lines.map((l) => ((l.style.fontStretch = w + '%'), l)).map((l) => l.getBoundingClientRect().width);
    const [narrow, middle, wide] = [at(50), at(100), at(150)];
    // Too long even when narrow: a smaller size. Never wider than the widest letters allow.
    const scale = Math.min(1, room / (Math.max(...narrow) * 1.06));
    if (scale < 1) h.style.fontSize = parseFloat(box.fontSize) * scale + 'px';
    const goal = Math.min(room, ...wide.map((w) => w * scale)) / scale;
    const target = Math.max(goal, ...narrow);
    lines.forEach((l, i) => {
      const w = target < middle[i] ? 50 + (50 * (target - narrow[i])) / (middle[i] - narrow[i]) : 100 + (50 * (target - middle[i])) / (wide[i] - middle[i]);
      l.style.cssText = '--w:' + (Math.max(50, Math.min(150, w)) - 0.3).toFixed(1) + '%';
    });
  };
  if (fitting)
    document.fonts.load('860 40px Anybody', 'Aě').then(() => {
      const all = () => heads.forEach(fit);
      if (!calm) heads.forEach((h) => h.classList.add('in'));
      all();
      // The letters open up when their headline comes on screen.
      const open = new IntersectionObserver((list) => list.forEach((x) => {
        if (!x.isIntersecting) return;
        open.unobserve(x.target);
        requestAnimationFrame(() => requestAnimationFrame(() => x.target.classList.remove('in')));
      }), { threshold: 0.4 });
      heads.forEach((h) => open.observe(h));
      let width = innerWidth;
      addEventListener('resize', () => {
        if (width === innerWidth) return;
        width = innerWidth;
        all();
      });
    }, () => {});

  /* ---------------- The shelf ---------------- */
  const tiles = [...document.querySelectorAll('.tile')];
  const openTile = (tile) => tiles.forEach((x) => x.setAttribute('aria-expanded', String(x === tile)));
  const hovers = matchMedia('(hover: hover)').matches;
  for (const x of tiles) {
    x.addEventListener('click', () => openTile(!hovers && x.getAttribute('aria-expanded') === 'true' ? null : x));
    if (hovers) x.addEventListener('pointerenter', () => openTile(x));
  }
  if (!calm)
    new IntersectionObserver(([x], io) => {
      if (!x.isIntersecting) return;
      io.disconnect();
      if (!tiles.some((t) => t.getAttribute('aria-expanded') === 'true')) openTile(tiles[1]);
    }, { threshold: 0.4 }).observe($('.tiles'));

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
  let loaded;
  let wanted = false;
  const spinning = async (on) => {
    wanted = on;
    clearInterval(turning);
    if (!on) return;
    // All frames first, so the turn never shows an empty picture.
    spin.loading = 'eager';
    spin.decoding = 'sync';
    loaded ||= Promise.all(frames.map((src) => {
      const x = new Image();
      x.src = src;
      return x.decode().catch(() => {}).then(() => x);
    }));
    await loaded;
    clearInterval(turning);
    if (wanted && !calm) turning = setInterval(turn, 110, 1);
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
  // At least a good part of the thing can be seen and tapped.
  const within = ([, l, t, w, h]) => {
    const p = plane.getBoundingClientRect();
    const box = table.getBoundingClientRect();
    const x = p.left + (p.width * (l + w / 2)) / 100;
    const y = p.top + (p.height * (t + h / 2)) / 100;
    return x > box.left && x < box.right && y < box.bottom - 10 && !!document.elementFromPoint(x, Math.max(y, 0))?.closest('.table');
  };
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
  const under = (ev) => {
    const p = plane.getBoundingClientRect();
    const x = ((ev.clientX - p.left) / p.width) * 100;
    const y = ((ev.clientY - p.top) / p.height) * 100;
    const hits = sets[wide.matches ? 0 : 1].filter(([, l, t, w, h]) => x > l && x < l + w && y > t && y < t + h).sort((a, b) => a[3] * a[4] - b[3] * b[4]);
    return hits[0];
  };
  table.addEventListener('pointermove', (ev) => {
    const thing = under(ev);
    if (!thing) return;
    own = Date.now();
    look(thing);
  });

  // A tap collects the thing: a cut-out of the picture goes to the tray. Same names count once.
  const tray = $('.tray');
  const got = new Set();
  const COLOURS = ['#6a2ee3', '#ff6f9f', '#ffffff', '#19b5c8', '#e8402f'];
  const burst = (x, y, n) => {
    if (calm) return;
    for (let i = 0; i < n; i++) {
      const bit = document.createElement('i');
      const angle = (i / n) * 6.283;
      const far = 50 + (i % 3) * 26;
      bit.className = 'bit';
      bit.style.cssText = `left:${x}%;top:${y}%;background:${COLOURS[i % 5]};--x:${Math.cos(angle) * far}px;--y:${Math.sin(angle) * far}px`;
      bit.addEventListener('animationend', () => bit.remove());
      plane.append(bit);
    }
  };
  const count = () => {
    const all = new Set(sets[wide.matches ? 0 : 1].filter(within).map((x) => x[0]));
    for (const name of got) all.add(name);
    const done = got.size >= all.size;
    tray.classList.toggle('done', done);
    if (got.size) $('b', tray).textContent = done ? tray.dataset.all : tray.dataset.n.replace('{0}', got.size).replace('{1}', all.size);
    return done;
  };
  table.addEventListener('click', (ev) => {
    const thing = under(ev);
    if (!thing) return;
    own = Date.now();
    look(thing);
    const [name, l, t, w, h] = thing;
    if (got.has(name)) return;
    got.add(name);
    const tick = document.createElement('i');
    tick.className = 'found';
    tick.style.cssText = `left:${Math.min(l + w * 0.84, 97)}%;top:${t + h * 0.8}%`;
    plane.append(tick);
    const p = plane.getBoundingClientRect();
    const zoom = 40 / Math.max((p.width * w) / 100, (p.height * h) / 100);
    const cut = document.createElement('i');
    cut.style.cssText = `background-image:url("${$('img', plane).currentSrc}");background-size:${p.width * zoom}px ${p.height * zoom}px;background-position:${20 - (p.width * zoom * (l + w / 2)) / 100}px ${20 - (p.height * zoom * (t + h / 2)) / 100}px`;
    const thumbs = $('.thumbs', tray);
    thumbs.append(cut);
    while (thumbs.children.length > (innerWidth < 600 ? 4 : 9)) thumbs.firstChild.remove();
    burst(l + w / 2, t + h / 2, count() ? 40 : 12);
  });
  setTimeout(() => (tray.hidden = false), 2600);
  wide.addEventListener('change', () => plane.querySelectorAll('.found').forEach((x) => x.remove()));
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
