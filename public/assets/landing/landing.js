// Progressive enhancement. The application owns all hashes other than the landing anchors.
(() => {
  const store = (area, key, value) => {
    try {
      if (value == null) window[area].removeItem(key);
      else window[area].setItem(key, value);
      return true;
    } catch { return false; }
  };
  const toApp = () => {
    if (location.hash.length < 2 || location.hash.startsWith('#lp-')) return false;
    location.replace('/app' + location.hash);
    return true;
  };
  if (toApp()) return;
  addEventListener('hashchange', toApp);
  const $ = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const lang = document.documentElement.lang;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  for (const link of all('a[href^="/app"]')) link.addEventListener('click', () => store('localStorage','pokelandia-lang',lang));

  const languages = $('header details');
  document.addEventListener('click', ev => {
    if (!languages.contains(ev.target)) languages.open = false;
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && languages.open) {
      languages.open = false;
      $('summary', languages).focus();
    }
  });

  for (const d of all('dialog')) {
    const dismiss = () => { if (!$('[aria-busy="true"]', d)) d.close(); };
    d.addEventListener('cancel', ev => { if ($('[aria-busy="true"]', d)) ev.preventDefault(); });
    $('.close', d).addEventListener('click', dismiss);
    let outside = false;
    d.addEventListener('pointerdown', ev => { outside = ev.target === d; });
    d.addEventListener('click', ev => {
      if (outside && ev.target === d) dismiss();
      outside = false;
    });
  }
  const zoom = $('#lp-zoom');
  for (const phone of all('.phone')) phone.addEventListener('click', () => {
    const source = $('img', phone);
    const image = $('img', zoom);
    image.src = source.src;
    image.alt = source.alt;
    zoom.showModal();
    zoom.scrollTop = 0;
  });

  /* Registration and sign-in use the same dialog, but never share a password. */
  const form = $('form.join');
  if (form) {
    const dialog = $('#lp-join');
    const say = JSON.parse(form.dataset.say);
    const handle = form.elements.handle;
    const pass = form.elements.password;
    const eye = $('.eye', form);
    const note = $('.note', form);
    const button = $('.wide', form);
    const tabs = all('.switch button', form);
    const picks = all('input[name=pick]', form);
    const post = async (path, body) => {
      const r = await fetch('/api/' + path, { method: 'POST', signal: AbortSignal.timeout?.(30000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'request_failed');
      return data;
    };
    let register, revision = 0;
    const warn = (text = '', field, suggestion) => {
      note.textContent = text;
      for (const f of [handle, pass]) {
        if (f === field && text) f.setAttribute('aria-invalid','true');
        else f.removeAttribute('aria-invalid');
      }
      if (!suggestion) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = say.use.replace('{0}', suggestion);
      b.addEventListener('click', () => {
        handle.value = suggestion;
        warn();
        pass.focus();
      });
      note.append(' ', b);
    };
    const reveal = on => {
      pass.type = on ? 'text' : 'password';
      eye.setAttribute('aria-pressed',String(on));
      eye.setAttribute('aria-label',on ? say.hide : say.show);
    };
    const mode = join => {
      if (button.disabled) return;
      revision++;
      if (register !== join) pass.value = '';
      register = join;
      dialog.dataset.auth = join ? 'register' : 'login';
      reveal(false);
      warn();
      $('#lp-join-h').textContent = register ? say.first : say.welcomeBack;
      button.textContent = register ? say.submit : say.signin;
      for (const el of all('[data-register]', form)) el.hidden = !register;
      for (const el of all('[data-login]', form)) el.hidden = register;
      for (const t of tabs) t.setAttribute('aria-pressed',String((t.dataset.mode === 'register') === register));
      pass.autocomplete = register ? 'new-password' : 'current-password';
      pass.minLength = register ? Number(form.dataset.min) : 1;
    };
    for (const t of tabs) t.addEventListener('click', () => mode(t.dataset.mode === 'register'));
    for (const a of all('[data-join],[data-signin]')) a.addEventListener('click', ev => {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || !dialog.showModal) return;
      ev.preventDefault();
      mode(a.hasAttribute('data-join'));
      // Reopening the dialog from the card shelf must not silently select a previous tile.
      if (a.closest('.tiles')) for (const p of picks) p.checked = p.value === a.dataset.join;
      dialog.showModal();
      dialog.scrollTop = 0;
      if (matchMedia('(pointer: fine)').matches) handle.focus({ preventScroll:true });
      else $('#lp-join-h').focus({ preventScroll:true });
    });
    dialog.addEventListener('close', () => {
      revision++;
      pass.value = '';
      reveal(false);
      warn();
    });
    eye.addEventListener('click', () => reveal(pass.type === 'password'));
    const nameOk = v => /^[\p{L}\p{N}_.-]{3,40}$/u.test(v);
    const taken = (name, suggestion) => warn(say.taken.replace('{0}', name), handle, suggestion);
    handle.addEventListener('input', () => { revision++; warn(); });
    pass.addEventListener('input', () => { if (!handle.hasAttribute('aria-invalid')) warn(); });
    handle.addEventListener('change', async () => {
      if (!register) return;
      const name = handle.value.trim();
      if (!name) return warn();
      if (!nameOk(name)) return warn(say.badName, handle);
      const check = ++revision;
      const r = await post('handle',{ handle:name }).catch(() => null);
      if (r && !r.free && check === revision && name === handle.value.trim()) taken(name,r.suggestion);
    });

    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (button.disabled) return;
      const name = handle.value.trim();
      const password = pass.value;
      if (!nameOk(name)) return warn(say.badName,handle), handle.focus();
      if (password.length < pass.minLength) return warn(register ? say.badPass : say.invalidLogin,pass), pass.focus();
      revision++;
      const selected = picks.filter(p => p.checked).map(p => p.value);
      warn();
      button.textContent = register ? say.busy : say.signing;
      const busy = on => {
        form.setAttribute('aria-busy',String(on));
        for (const el of [button,handle,pass,eye,...tabs,...picks,$('.close',form)]) el.disabled = on;
        for (const link of all('.guest,[data-login]',form)) link.inert = on;
      };
      busy(true);
      try {
        if (register) await post('start',{ lang });
        const user = await post(register ? 'register' : 'login', { handle:name, password, ...(register ? { terms:true } : {}) });
        if (!user.member) throw new Error('request_failed');
        store('localStorage','poke-guest',null);
        store('localStorage','pokelandia-lang',user.lang || lang);
        // The app displays this once, after onboarding. Do not retain a previous member's code.
        const kept = store('sessionStorage','rf-recovery', user.recoveryCode || null);
        // Private browsing can block storage. In that case show the code before leaving this page.
        if (!kept && user.recoveryCode) {
          const label = document.createElement('p');
          label.textContent = say.saveCode;
          const code = document.createElement('code');
          code.textContent = user.recoveryCode;
          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'btn wide';
          next.textContent = say.savedCode;
          const safe = document.createElement('dialog');
          safe.className = 'save-code';
          safe.setAttribute('aria-label', say.saveCode);
          safe.append(label, code, next);
          document.body.append(safe);
          dialog.close();
          safe.addEventListener('cancel', ev => ev.preventDefault());
          safe.showModal();
          await new Promise(resolve => next.addEventListener('click', resolve, { once:true }));
          code.textContent = '';
          safe.close();
          safe.remove();
        }
        if (!register) return void location.assign('/app');
        store('localStorage','poke-onboarded:' + user.handle,'1');
        const known = selected.filter(x => x !== 'other');
        const saved = selected.includes('other') || !known.length ? null : await post('v2/collections/interests', { picked:known,lang }).catch(() => null);
        if (!saved) location.assign('/app#c-interests?welcome=1&more=1' + (known.length ? '&pick=' + known.join(',') : ''));
        else if (known[0] === 'pokemon' || known[0] === 'mtg' || !saved.created?.length) location.assign('/app#dashboard' + (known[0] === 'mtg' ? '?sp=mtg' : ''));
        else location.assign('/app#c-add?sp=' + encodeURIComponent(saved.created[0]));
      } catch (err) {
        busy(false);
        button.textContent = register ? say.submit : say.signin;
        if (err.message === 'guest_required') return void location.assign('/app');
        if (err.message === 'handle_taken') {
          const check = ++revision;
          taken(name);
          const data = await post('handle',{ handle:name }).catch(() => null);
          if (revision === check) taken(name,data?.suggestion);
          return;
        }
        const known = { invalid_handle:[say.badName,handle], text_not_allowed:[say.badWord,handle], invalid_password:[say.badPass,pass], bad_credentials:[say.invalidLogin,pass], try_later:[say.later] };
        warn(...(known[err.message] || [say.failed]));
      }
    });
    // Restore the controls when navigating back from the app via the page cache.
    addEventListener('pageshow', ev => { if (ev.persisted && button.disabled) location.reload(); });
  }

  /* Only the requested scene loads. An object rotation is scrubbed on demand, even on a
     slow connection. Keep the last good frame until the replacement has decoded. */
  const snap = $('.snap');
  const tabs = all('[role=tab]',snap);
  const scenes = all('figure',snap);
  const descriptions = all('[role=tabpanel]',snap);
  const spin = $('[data-frames]',snap);
  const frames = spin.dataset.frames.split(' ');
  const range = $('input[type=range]',snap);
  const shutter = $('.shutter',snap);
  const picker = $('.mode-cap select',snap);
  const pickerLabel = $('.mode-cap span',snap);
  let at = 0, pending = 0, loaded = false;
  const turn = n => {
    range.value = (n % frames.length + frames.length) % frames.length;
    const src = frames[+range.value];
    const request = ++pending;
    const frame = new Image();
    frame.src = src;
    frame.decode().then(() => {
      if (pending === request) spin.src = src;
    }).catch(() => {});
  };
  range.addEventListener('input', () => turn(+range.value));
  let drag;
  spin.addEventListener('pointerdown', ev => {
    drag = { start:ev.clientX, angle:+range.value };
    spin.setPointerCapture(ev.pointerId);
  });
  spin.addEventListener('pointermove', ev => {
    if (!drag) return;
    const next = drag.angle + Math.trunc((ev.clientX - drag.start) / 12);
    if ((next % frames.length + frames.length) % frames.length !== +range.value) turn(next);
  });
  spin.addEventListener('lostpointercapture', () => { drag = null; });
  const shoot = () => {
    const scene = scenes[at];
    if (scene.dataset.mode === 'spin') return;
    scene.classList.remove('hit');
    scene.classList.add('scanning');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (scenes[at] === scene) scene.classList.replace('scanning','hit');
    }));
  };
  const show = i => {
    at = i;
    picker.selectedIndex = i;
    pickerLabel.textContent = picker.options[i].text;
    tabs.forEach((t,n) => {
      t.setAttribute('aria-selected',String(n === i));
      t.tabIndex = n === i ? 0 : -1;
      scenes[n].hidden = descriptions[n].hidden = n !== i;
      scenes[n].classList.remove('hit','scanning');
    });
    const wheel = $('.wheel',snap);
    if (wheel.scrollWidth > wheel.clientWidth) {
      const tab = tabs[i];
      wheel.scrollTo?.({ left:tab.offsetLeft + (tab.offsetWidth - wheel.clientWidth)/2, behavior:calm.matches ? 'instant' : 'smooth' });
    }
    const target = $('img',scenes[i]);
    shutter.hidden = target === spin;
    range.parentElement.hidden = target !== spin;
    if (!target.hasAttribute('src')) target.src = target.dataset.src;
    target.loading = 'eager';
    if (target === spin) return;
    if ($('.matches',scenes[i]) || ['card','grade'].includes(scenes[i].dataset.mode)) {
      $('.result',scenes[i]).style.setProperty('--photo',`url("${target.src}")`);
    }
    scenes[i].classList.add('scanning');
    if (target.complete) shoot();
    else target.onload = () => { if (at === i) shoot(); };
  };
  tabs.forEach((t,i) => {
    t.addEventListener('click', () => { loaded = true; show(i); });
    t.addEventListener('keydown', ev => {
      const step = { ArrowRight:1,ArrowLeft:-1,ArrowDown:3,ArrowUp:-3,Home:-i,End:tabs.length-1-i }[ev.key];
      if (step === undefined) return;
      ev.preventDefault();
      loaded = true;
      show((i + step + tabs.length) % tabs.length);
      tabs[at].focus({ preventScroll:true });
    });
  });
  picker.addEventListener('change',() => {
    loaded = true;
    show(picker.selectedIndex);
  });
  shutter.addEventListener('click',shoot);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      if (!loaded) show(0);
    }, { threshold:.24 });
    observer.observe($('.view',snap));
  } else show(0);

  // A swipe on the viewfinder selects the next example. Rotation keeps its own drag gesture.
  const view = $('.view',snap);
  let start;
  view.addEventListener('pointerdown', ev => {
    if (!ev.isPrimary || ev.pointerType === 'mouse' || scenes[at].contains(spin)) return;
    start = { x:ev.clientX, y:ev.clientY };
    view.setPointerCapture(ev.pointerId);
  });
  view.addEventListener('pointercancel', () => { start = null; });
  view.addEventListener('pointerup', ev => {
    if (!start) return;
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    start = null;
    if (Math.abs(dx) > Math.max(42, Math.abs(dy)*1.5)) {
      loaded = true;
      show((at + (dx > 0 ? -1 : 1) + tabs.length) % tabs.length);
    }
  });

  // One short shot per collection. A manual replay stays available with reduced motion.
  const films = all('.tiles li');
  const automatic = () => !calm.matches && !navigator.connection?.saveData;
  const queued = new Map();
  const play = tile => {
    clearTimeout(queued.get(tile));
    queued.delete(tile);
    const still = $('.still',tile);
    if (document.hidden || $('.film',still)) return;
    const film = new Image();
    film.className = 'film';
    film.alt = '';
    film.onload = () => {
      tile.classList.add('playing');
      setTimeout(() => {
        tile.classList.remove('playing');
        film.remove();
      }, 1620);
    };
    film.onerror = () => film.remove();
    film.src = $('[data-film]',tile).dataset.film;
    still.append(film);
  };
  const reveals = 'IntersectionObserver' in window && new IntersectionObserver(entries => {
    let order = 0;
    for (const {target,intersectionRatio} of entries) {
      clearTimeout(queued.get(target));
      queued.delete(target);
      if (intersectionRatio < .32 || !automatic()) continue;
      queued.set(target,setTimeout(() => {
        if (document.hidden || !automatic()) return;
        reveals.unobserve(target);
        play(target);
      }, 100 + 180 * order++));
    }
  }, { threshold:.32 });
  for (const tile of films) {
    const replay = $('.replay',tile);
    replay.hidden = false;
    const run = () => {
      if (reveals) reveals.unobserve(tile);
      play(tile);
    };
    replay.addEventListener('click',run);
    tile.addEventListener('pointerenter',ev => {
      if (ev.pointerType === 'mouse' && automatic()) run();
    });
    if (reveals && automatic()) reveals.observe(tile);
  }

  // The hero labels share the coordinate system of the rendered objects, including clipped ones.
  const plane = $('.table .plane');
  const finder = $('.finder',plane);
  const output = $('output',finder);
  const narrow = matchMedia('(max-width: 700px)');
  const wideItems = JSON.parse(plane.dataset.wide);
  const tallItems = JSON.parse(plane.dataset.tall);
  const items = () => narrow.matches ? tallItems : wideItems;
  let selected, hideTimer;
  const look = item => {
    clearTimeout(hideTimer);
    selected = item;
    finder.hidden = !item;
    plane.classList.toggle('hovering',!!item);
    if (!item) return;
    const [name,l,t,w,h] = item;
    output.textContent = name;
    const room = output.offsetWidth / 2 + 22;
    finder.style.left = 'clamp('+room+'px,'+(l+w/2)+'%,calc(100% - '+room+'px))';
    finder.style.top = (t+h/2)+'%';
  };
  const point = ev => {
    const p = plane.getBoundingClientRect();
    const x = (ev.clientX-p.left)*100/p.width, y = (ev.clientY-p.top)*100/p.height;
    const hits = items().filter(([,l,t,w,h]) => x>=l && x<=l+w && y>=t && y<=t+h);
    look(hits.sort((a,b) => a[3]*a[4] - b[3]*b[4])[0]);
  };
  plane.addEventListener('click',ev => {
    point(ev);
    hideTimer = setTimeout(() => look(),2300);
  });
  plane.addEventListener('pointermove',ev => { if (ev.pointerType === 'mouse') point(ev); });
  plane.addEventListener('pointerleave',ev => { if (ev.pointerType === 'mouse') look(); });
  plane.addEventListener('blur',() => look());
  narrow.addEventListener?.('change',() => look());
  plane.addEventListener('keydown',ev => {
    if (ev.key === 'Escape') look();
    if (!['ArrowLeft','ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    const list = items(), step = ev.key === 'ArrowRight' ? 1 : -1;
    const index = selected ? list.indexOf(selected) : step > 0 ? -1 : 0;
    look(list[(index + step + list.length) % list.length]);
  });
})();
