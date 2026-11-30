// Multi-card Lot / Sale & Buyback Scanner (#scanner?mode=lot).
// Captures or uploads a table/ad photo with multiple cards, detects every card via on-device
// QuadDet ONNX (with /api/scan-frame fallback), identifies all crops in batches via /api/scan-match,
// enriches with liquidity/30d trends, lets the user adjust conditions & asking price, generates
// a public shareable URL (/lot/<slug>) and exports annotated table & price-sheet PNG images.
import {
  state,
  t,
  e,
  f,
  icon,
  api,
  href,
  toast,
  money,
  inShown,
  shownCurrency,
  approx,
  art,
  photo,
  liquidityChip,
} from './ui.js';
import { openCamera, closeCamera } from './camera.js';
import {
  ensureLocalDetector,
  detectOnDevice,
  portraitQuad,
  warpQuad,
  decodeImageFile,
} from './scan-detect.js';

const CONDITIONS = [
  ['NM', 1.0],
  ['EX', 0.85],
  ['LP', 0.7],
  ['PL', 0.5],
];
const COND_MULT = Object.fromEntries(CONDITIONS);
const BATCH_SIZE = 6;
// The photo is kept large: detection scales it down itself, but the card crops (and the printed
// number on them) need every pixel. 3200 px stays well under the canvas limits of phones.
const PHOTO_MAX_SIDE = 3200;
const T_MATCH = { timeout: 25000 };
const QUICK_PCTS = { sell: [80, 85, 90, 100], buyback: [65, 70, 75, 80, 85] };

/* ---------- Workbench state ---------- */
let L = null;

function czkOf(price) {
  if (!price?.amount || !price?.currency) return 0;
  const v = inShown(price.amount, price.currency);
  if (v != null && shownCurrency() === 'CZK') return Math.round(v * 100) / 100;
  const rates = state.opts?.fx?.rates || { USD: 23.5, EUR: 25.2 };
  if (price.currency === 'CZK') return Math.round(price.amount * 100) / 100;
  const r = rates[price.currency] || 23.5;
  return Math.round(price.amount * r * 100) / 100;
}

const fmtCzk = (v) => money(Math.round(v || 0), 'CZK', 10000);

function calcTotals(s) {
  let market = 0,
    adjusted = 0,
    count = 0;
  for (const it of s.items) {
    if (!it.active) continue;
    const qty = it.qty || 1;
    count += qty;
    market += (it.marketCzk || 0) * qty;
    adjusted += (it.unitCzk != null ? it.unitCzk : Math.round((it.marketCzk || 0) * (COND_MULT[it.condition] || 1))) * qty;
  }
  const pctTotal = Math.round((adjusted * s.pct) / 100);
  const asking = s.customAsking !== '' && Number.isFinite(Number(s.customAsking)) ? Math.max(0, Number(s.customAsking)) : pctTotal;
  return { count, market: Math.round(market), adjusted: Math.round(adjusted), pctTotal, asking: Math.round(asking) };
}

/* ---------- Annotated Table Photo Canvas & Premium Price-Sheet PNG Export ---------- */
function drawRounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function renderAnnotatedCanvas(canvas, photoCanvas, items, summary, opts = {}) {
  const pw = photoCanvas.width,
    ph = photoCanvas.height;
  const footerH = opts.footer ? Math.max(96, Math.round(pw * 0.085)) : 0;
  canvas.width = pw;
  canvas.height = ph + footerH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(photoCanvas, 0, 0, pw, ph);

  const scale = Math.max(0.75, pw / 1100);
  const active = items.filter((it) => it.active);
  active.forEach((it, idx) => {
    const num = idx + 1;
    if (it.corners?.length === 4) {
      ctx.save();
      ctx.beginPath();
      it.corners.forEach(([cx, cy], k) => (k ? ctx.lineTo(cx * pw, cy * ph) : ctx.moveTo(cx * pw, cy * ph)));
      ctx.closePath();
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.strokeStyle = 'rgba(196, 181, 253, 0.92)';
      ctx.fillStyle = 'rgba(124, 58, 237, 0.10)';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (it.x == null || it.y == null) return;
    const px = it.x * pw,
      py = it.y * ph;
    const unit = it.unitCzk != null ? it.unitCzk : Math.round((it.marketCzk || 0) * (COND_MULT[it.condition] || 1));
    const title = `#${num} ${it.name}`;
    const sub = `${unit > 0 ? fmtCzk(unit) : '—'}${it.condition && it.condition !== 'NM' ? ' · ' + it.condition : ''}`;
    const fs1 = Math.round(18 * scale),
      fs2 = Math.round(15 * scale);
    ctx.font = `700 ${fs1}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const w1 = ctx.measureText(title).width;
    ctx.font = `700 ${fs2}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const w2 = ctx.measureText(sub).width;
    const padX = Math.round(12 * scale),
      padY = Math.round(8 * scale);
    const bw = Math.min(pw - 16, Math.max(w1, w2) + padX * 2);
    const bh = fs1 + fs2 + padY * 2 + Math.round(4 * scale);
    const bx = Math.max(8, Math.min(pw - bw - 8, px - bw / 2));
    const by = Math.max(8, Math.min(ph - bh - 8, py - bh / 2));

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = Math.round(14 * scale);
    drawRounded(ctx, bx, by, bw, bh, Math.round(12 * scale));
    ctx.fillStyle = 'rgba(14, 9, 28, 0.88)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 1.8 * scale);
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.65)';
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${fs1}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(title, bx + padX, by + padY, bw - padX * 2);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = `700 ${fs2}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText(sub, bx + padX, by + padY + fs1 + Math.round(4 * scale), bw - padX * 2);
  });

  if (footerH) {
    const grad = ctx.createLinearGradient(0, ph, pw, ph + footerH);
    grad.addColorStop(0, '#130b29');
    grad.addColorStop(1, '#261047');
    ctx.fillStyle = grad;
    ctx.fillRect(0, ph, pw, footerH);
    ctx.fillStyle = 'rgba(196,181,253,0.28)';
    ctx.fillRect(0, ph, pw, 2);

    const pad = Math.round(22 * scale);
    const fsBig = Math.round(26 * scale);
    const fsSm = Math.round(16 * scale);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${fsBig}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const leftText = `${summary.title || summary.count + '× Pokémon karet'}`;
    ctx.fillText(leftText, pad, ph + footerH * 0.36, pw * 0.56);

    ctx.fillStyle = 'rgba(226, 214, 255, 0.82)';
    ctx.font = `600 ${fsSm}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const metaText = `${summary.count} karet · Tržní hodnota ≈ ${fmtCzk(summary.market)}${summary.shareUrl ? ' · ' + summary.shareUrl.replace(/^https?:\/\//, '') : ' · Rarityfolio'}`;
    ctx.fillText(metaText, pad, ph + footerH * 0.72, pw * 0.64);

    if (summary.asking > 0) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#6ee7b7';
      ctx.font = `900 ${Math.round(30 * scale)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillText(fmtCzk(summary.asking), pw - pad, ph + footerH * 0.42);
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.font = `600 ${Math.round(14 * scale)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillText(summary.mode === 'buyback' ? 'Výkupní nabídka' : 'Požadovaná cena', pw - pad, ph + footerH * 0.76);
      ctx.textAlign = 'left';
    }
  }
}

function loadImg(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function buildPriceSheetPng(items, summary) {
  const active = items.filter((it) => it.active);
  const cols = active.length <= 4 ? Math.max(2, active.length) : active.length <= 9 ? 3 : 4;
  const rows = Math.ceil(active.length / cols);
  const cardW = 240,
    cardH = 384,
    gap = 20,
    pad = 36,
    headH = 128,
    footH = 68;
  const W = pad * 2 + cols * cardW + (cols - 1) * gap;
  const H = headH + pad + rows * cardH + Math.max(0, rows - 1) * gap + pad + footH;

  const cvs = document.createElement('canvas');
  cvs.width = W;
  cvs.height = H;
  const ctx = cvs.getContext('2d');

  // Master Ball night background.
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0f0921');
  bg.addColorStop(0.5, '#190e33');
  bg.addColorStop(1, '#100822');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = '#c4b5fd';
  ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('RARITYFOLIO · OVĚŘENÝ PŘEHLED KARET', pad, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(summary.title || `${summary.count}× Pokémon karet`, pad, 82, W - 360);
  ctx.fillStyle = 'rgba(226, 214, 255, 0.78)';
  ctx.font = '600 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(`${summary.count} karet · Tržní hodnota ≈ ${fmtCzk(summary.market)}`, pad, 110);

  if (summary.asking > 0) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '900 38px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(fmtCzk(summary.asking), W - pad, 76);
    const diffPct = summary.market > 0 ? Math.round(((summary.asking - summary.market) / summary.market) * 100) : 0;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '600 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(
      (summary.mode === 'buyback' ? 'Výkupní nabídka' : 'Prodejní cena') + (diffPct ? ` (${diffPct > 0 ? '+' : ''}${diffPct} % vs. trh)` : ''),
      W - pad,
      106,
    );
    ctx.textAlign = 'left';
  }

  const imgs = await Promise.all(active.map((it) => loadImg(it.image ? art(it) : it.thumb)));

  active.forEach((it, idx) => {
    const col = idx % cols,
      row = Math.floor(idx / cols);
    const x = pad + col * (cardW + gap);
    const y = headH + row * (cardH + gap);

    drawRounded(ctx, x, y, cardW, cardH, 16);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.stroke();

    const img = imgs[idx];
    const iw = cardW - 24,
      ih = Math.round(iw * (88 / 63));
    if (img) {
      ctx.save();
      drawRounded(ctx, x + 12, y + 12, iw, ih, 10);
      ctx.clip();
      ctx.drawImage(img, x + 12, y + 12, iw, ih);
      ctx.restore();
    }
    // Index badge
    drawRounded(ctx, x + 18, y + 18, 34, 24, 12);
    ctx.fillStyle = 'rgba(14, 9, 28, 0.86)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('#' + (idx + 1), x + 35, y + 34);
    ctx.textAlign = 'left';

    const ty = y + 12 + ih + 22;
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(it.name, x + 14, ty, cardW - 28);
    ctx.fillStyle = 'rgba(226, 214, 255, 0.72)';
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText([it.code, it.number && '#' + it.number, it.condition || 'NM'].filter(Boolean).join(' · '), x + 14, ty + 20, cardW - 28);

    const unit = it.unitCzk != null ? it.unitCzk : Math.round((it.marketCzk || 0) * (COND_MULT[it.condition] || 1));
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '800 19px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(unit > 0 ? fmtCzk(unit) : '—', x + 14, ty + 45);
  });

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '600 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(summary.shareUrl ? `Ověřitelný seznam: ${summary.shareUrl}` : 'Vytvořeno v Rarityfoliu · rarityfolio.promptstudio3000.com', pad, H - 26);

  return cvs.toDataURL('image/png');
}

function downloadDataUrl(name, url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/* ---------- Recognition flow for one table/ad photo (with full multi-layer fallbacks) ---------- */
async function analyzeImageSource(s, srcCanvas) {
  const job = ++s.job;
  const alive = () => L === s && s.job === job && s.stage !== 'capture';
  s.stage = 'busy';
  s.photoCanvas = srcCanvas;
  s.shareUrl = '';
  s.shareSlug = '';
  renderWorkbench(s, t('Hledám všechny karty na fotce…', 'Finding all cards on the photo…'));

  try {
    // 1. A still photo of a table has many small cards: the server detector looks at 1280 px and
    //    finds far more of them than the on-device one at 640 px, and half a second does not matter
    //    here. On-device detection is the fallback (offline, service away).
    let quads = [];
    if (navigator.onLine) {
      try {
        const scaled = document.createElement('canvas');
        const k = Math.min(1, 1280 / Math.max(srcCanvas.width, srcCanvas.height));
        scaled.width = Math.round(srcCanvas.width * k);
        scaled.height = Math.round(srcCanvas.height * k);
        scaled.getContext('2d').drawImage(srcCanvas, 0, 0, scaled.width, scaled.height);
        const b64 = scaled.toDataURL('image/jpeg', 0.82).split(',')[1];
        scaled.width = scaled.height = 0;
        const res = await api('scan-frame', { image: b64 }, { timeout: 12000 });
        quads = (res.cards || []).map((c) => c.corners);
      } catch {
        quads = [];
      }
    }
    if (!alive()) return;
    if (!quads.length && (await ensureLocalDetector())) {
      const local = await detectOnDevice(srcCanvas, srcCanvas.width, srcCanvas.height, 0.26);
      if (local?.length) quads = local.map((x) => x.corners);
    }
    if (!alive()) return;

    // 2. Fallback when 0 multi-card quads found (e.g. tight single-card shot): try full-frame /api/scan-match.
    const items = [];
    let modelUnavailable = false;
    if (!quads.length && navigator.onLine) {
      renderWorkbench(s, t('Zkouším rozpoznat kartu na celé fotce…', 'Trying full-frame card recognition…'));
      try {
        const scaled = document.createElement('canvas');
        const k = Math.min(1, 1280 / Math.max(srcCanvas.width, srcCanvas.height));
        scaled.width = Math.round(srcCanvas.width * k);
        scaled.height = Math.round(srcCanvas.height * k);
        scaled.getContext('2d').drawImage(srcCanvas, 0, 0, scaled.width, scaled.height);
        const b64 = scaled.toDataURL('image/jpeg', 0.85).split(',')[1];
        const single = await api('scan-match', { image: b64 }, { timeout: 35000 });
        const top = (single.candidates || []).find((c) => c.id === single.card) || single.candidates?.[0];
        if (top) {
          items.push({
            uid: crypto.randomUUID(),
            card_id: top.id,
            name: top.name,
            number: top.number || '',
            code: top.code || '',
            set_name: top.set_name || '',
            image: top.image || '',
            thumb: '',
            variant: top.printings?.[0]?.variant || '',
            printings: top.printings || [],
            condition: 'NM',
            qty: 1,
            marketCzk: czkOf(top.price),
            unitCzk: null,
            active: true,
            status: single.status,
            alts: (single.candidates || []).slice(0, 5),
            x: 0.5,
            y: 0.5,
            corners: null,
            liquidity: null,
          });
        }
      } catch (err) {
        if (err?.message === 'scan_model_unavailable') modelUnavailable = true;
      }
    } else if (quads.length) {
      // Sort cards naturally in reading order (top-to-bottom rows, left-to-right).
      const boxes = quads
        .map((corners) => {
          const cx = corners.reduce((a, p) => a + p[0], 0) / 4;
          const cy = corners.reduce((a, p) => a + p[1], 0) / 4;
          return { corners, x: cx, y: cy };
        })
        .sort((a, b) => Math.round(a.y * 5) - Math.round(b.y * 5) || a.x - b.x)
        .slice(0, 36);

      renderWorkbench(s, t(`Nalezeno ${f(boxes.length)} karet — rozpoznávám…`, `Found ${f(boxes.length)} cards — identifying…`));

      const prepared = boxes.map((b) => {
        const pq = portraitQuad(b.corners, srcCanvas.width, srcCanvas.height);
        const fast = warpQuad(srcCanvas, pq, 256, 358);
        const hi = warpQuad(srcCanvas, pq, 640, 890);
        return {
          ...b,
          fastB64: fast ? fast.toDataURL('image/jpeg', 0.82).split(',')[1] : null,
          hiB64: hi ? hi.toDataURL('image/jpeg', 0.86).split(',')[1] : null,
          thumb: fast ? fast.toDataURL('image/jpeg', 0.72) : '',
        };
      });

      const valid = prepared.filter((p) => p.fastB64);
      const results = [];
      for (let i = 0; i < valid.length; i += BATCH_SIZE) {
        if (!alive()) return;
        const slice = valid.slice(i, i + BATCH_SIZE);
        renderWorkbench(
          s,
          t(
            `Rozpoznávám karty ${i + 1}–${Math.min(valid.length, i + slice.length)} z ${valid.length}…`,
            `Identifying cards ${i + 1}–${Math.min(valid.length, i + slice.length)} of ${valid.length}…`,
          ),
        );
        try {
          const res = await api('scan-match', { crops: slice.map((x) => x.fastB64) }, T_MATCH);
          for (let j = 0; j < slice.length; j++) results.push({ src: slice[j], match: res.results?.[j] || null });
        } catch (err) {
          if (err?.message === 'scan_model_unavailable') modelUnavailable = true;
          for (let j = 0; j < slice.length; j++) results.push({ src: slice[j], match: null });
          if (modelUnavailable) break;
        }
      }
      if (!alive()) return;

      // Refine uncertain/twin cards with CRNN-only number pass (never re-runs DINOv3).
      const needNum = results.filter(
        (r) => r.match && r.match.status !== 'certain' && r.match.need_number !== false && r.match.sims?.length && r.src.hiB64,
      );
      if (needNum.length && !modelUnavailable) {
        renderWorkbench(s, t(`Ověřuji čísla u ${f(needNum.length)} dotisků…`, `Checking numbers on ${f(needNum.length)} reprints…`));
        for (const r of needNum.slice(0, 24)) {
          if (!alive()) return;
          try {
            const refined = await api('scan-match', {
              image: r.src.hiB64,
              numberOnly: true,
              candidates: r.match.sims,
              flipped: !!r.match.flipped,
            }, T_MATCH);
            if (refined?.card) r.match = refined;
          } catch {}
        }
      }

      for (const r of results) {
        const cands = r.match?.candidates || [];
        const top = cands.find((c) => c.id === r.match?.card) || cands[0];
        if (!top) continue;
        items.push({
          uid: crypto.randomUUID(),
          card_id: top.id,
          name: top.name,
          number: top.number || '',
          code: top.code || '',
          set_name: top.set_name || '',
          image: top.image || '',
          thumb: r.src.thumb,
          variant: top.printings?.[0]?.variant || '',
          printings: top.printings || [],
          condition: 'NM',
          qty: 1,
          marketCzk: czkOf(top.price),
          unitCzk: null,
          active: true,
          status: r.match.status,
          alts: cands.slice(0, 5),
          x: r.src.x,
          y: r.src.y,
          corners: r.src.corners,
          liquidity: null,
        });
      }
    }

    if (!alive()) return;
    if (items.length) {
      try {
        const ids = [...new Set(items.map((x) => x.card_id))].join(',');
        const liq = await api('liquidity?ids=' + encodeURIComponent(ids));
        for (const it of items) it.liquidity = liq?.[it.card_id] || null;
      } catch {}
    }

    s.items = items;
    s.stage = 'ready';
    s.title = items.length ? t(`Nabídka ${items.length} Pokémon karet`, `Lot of ${items.length} Pokémon cards`) : '';
    renderWorkbench(s);
    if (!items.length) {
      toast(
        modelUnavailable
          ? t('Rozpoznávací služba je dočasně nedostupná — karty můžeš přidat ručně pod fotkou.', 'Recognition service temporarily unavailable — you can add cards manually below the photo.')
          : t('Na fotce se nepodařilo rozpoznat karty. Zkus lepší světlo nebo je přidej ručně níže.', 'Could not identify cards on the photo. Try better lighting or add them manually below.'),
        { tone: 'warn' },
      );
    }
  } catch (err) {
    console.error('lot analyze', err);
    if (!alive()) return;
    s.stage = 'ready';
    s.items = [];
    renderWorkbench(s);
    toast(t('Zpracování fotky se nepodařilo. Můžeš zkusit jinou fotku nebo karty přidat ručně.', 'Photo processing failed. Try another photo or add cards manually.'), { tone: 'error' });
  }
}

/* ---------- UI Rendering ---------- */
function renderWorkbench(s, busyText = '') {
  const host = s.root.querySelector('#lot-body');
  if (!host) return;
  if (s.stage === 'capture') {
    s.camWrap.hidden = false;
    host.innerHTML = renderSavedLots(s);
    return;
  }
  s.camWrap.hidden = true;
  closeCamera(true);
  if (s.stage === 'busy') {
    host.innerHTML =
      '<div class="panel lot-busy"><span class="spinner"></span><b>' +
      e(busyText || t('Zpracovávám fotku…', 'Processing photo…')) +
      '</b><p class="muted">' +
      t('Detekuji karty na stole, oceňuji je a ověřuji likviditu.', 'Detecting cards on the table, pricing them and checking liquidity.') +
      '</p><button type="button" class="btn btn-ghost btn-sm" data-lot-act="retake">' +
      t('Zrušit', 'Cancel') +
      '</button></div>';
    return;
  }

  const tot = calcTotals(s);
  const evalPrice = Number(s.evalAsking) || 0;
  const evalDiff = evalPrice > 0 ? tot.adjusted - evalPrice : 0;
  const evalPct = evalPrice > 0 ? Math.round((evalDiff / evalPrice) * 100) : 0;
  const evalTone = evalPct >= 20 ? 'ok' : evalPct >= -10 ? 'accent' : 'warn';
  const evalLabel =
    evalPct >= 20
      ? t('Výhodný lot', 'Great deal')
      : evalPct >= -10
        ? t('Férová cena', 'Fair price')
        : t('Nad tržní hodnotou', 'Above market');

  const modeSeg =
    '<div class="segmented full lot-mode-seg">' +
    [
      ['portfolio', t('Do portfolia', 'To portfolio')],
      ['sell', t('Prodej / Inzerát', 'Sell / Listing')],
      ['buyback', t('Výkup / Burza', 'Buyback / Show')],
      ['eval', t('Kontrola inzerátu', 'Check ad')],
    ]
      .map(([k, lbl]) => '<button type="button" data-lot-mode="' + k + '" class="' + (s.mode === k ? 'is-active' : '') + '">' + e(lbl) + '</button>')
      .join('') +
    '</div>';

  const albums = state.opts?.albums || [];
  const portfolioControls =
    '<div class="lot-portfolio-box">' +
    (albums.length
      ? '<label class="field"><span class="field-label">' +
        t('Cílové album v portfoliu', 'Target portfolio binder') +
        '</span><select class="input" data-lot-album>' +
        albums
          .map((a) => '<option value="' + e(String(a.id)) + '"' + (String(s.albumId) === String(a.id) ? ' selected' : '') + '>' + e(a.name) + '</option>')
          .join('') +
        '</select></label>'
      : '') +
    (s.savedCount > 0
      ? '<div class="notice lot-verdict is-ok">' +
        icon('check', 18) +
        '<span><b>' +
        e(t(`Přidáno ${f(s.savedCount)} karet do portfolia!`, `Added ${f(s.savedCount)} cards to your portfolio!`)) +
        '</b></span>' +
        '<div class="chip-row"><button type="button" class="btn btn-sm btn-primary" data-lot-act="retake">' +
        e(t('Vyfotit další hromadu', 'Scan another pile')) +
        '</button><a class="btn btn-sm btn-secondary" href="' +
        e(href('portfolio', {})) +
        '">' +
        e(t('Otevřít portfolio', 'Open portfolio')) +
        '</a></div></div>'
      : '<p class="fineprint">' +
        e(t('Zkontroluj rozpoznané karty níže (u případných dotisků vyber správnou edici) a jedním klikem je všechny přidej do portfolia.', 'Verify detected cards below (pick reprints if needed) and add them all to your portfolio in one tap.')) +
        '</p>') +
    '</div>';

  const pricingControls =
    s.mode === 'portfolio'
      ? portfolioControls
      : s.mode === 'eval'
      ? '<div class="lot-eval-box">' +
        '<label class="field"><span class="field-label">' +
        t('Požadovaná cena inzerátu (Kč)', 'Asking price in the ad (CZK)') +
        '</span><input class="input" type="number" min="0" step="50" data-lot-input="evalAsking" placeholder="např. 2500" value="' +
        e(s.evalAsking) +
        '"></label>' +
        (evalPrice > 0
          ? '<div class="notice lot-verdict is-' +
            evalTone +
            '"><b>' +
            e(evalLabel) +
            '</b><span>' +
            e(
              (evalDiff >= 0 ? '+' : '−') +
                fmtCzk(Math.abs(evalDiff)) +
                ' (' +
                (evalPct >= 0 ? '+' : '') +
                evalPct +
                ' %) ' +
                t('proti upravené hodnotě karet', 'vs. adjusted card value'),
            ) +
            '</span></div>'
          : '') +
        '</div>'
      : '<div class="lot-price-controls">' +
        '<div class="chip-row">' +
        (QUICK_PCTS[s.mode] || QUICK_PCTS.sell)
          .map(
            (p) =>
              '<button type="button" class="pill-link' +
              (s.customAsking === '' && s.pct === p ? ' is-active' : '') +
              '" data-lot-pct="' +
              p +
              '">' +
              p +
              ' %</button>',
          )
          .join('') +
        '</div>' +
        '<div class="v2-pair">' +
        '<label class="field"><span class="field-label">' +
        (s.mode === 'buyback' ? t('Vlastní výkupní cena (Kč)', 'Custom buyback offer (CZK)') : t('Vlastní cena za vše (Kč)', 'Custom asking price (CZK)')) +
        '</span><input class="input" type="number" min="0" step="10" data-lot-input="customAsking" placeholder="' +
        e(String(tot.pctTotal)) +
        '" value="' +
        e(s.customAsking) +
        '"></label>' +
        '<label class="field"><span class="field-label">' +
        t('Název nabídky', 'Listing title') +
        '</span><input class="input" type="text" maxlength="120" data-lot-input="title" value="' +
        e(s.title) +
        '"></label>' +
        '</div>' +
        '<label class="field"><span class="field-label">' +
        t('Poznámka k inzerátu (předání, kontakt…)', 'Listing note (shipping, contact…)') +
        '</span><input class="input" type="text" maxlength="400" data-lot-input="note" placeholder="' +
        e(t('např. Osobní předání Praha / Zásilkovna, karty v sleevu', 'e.g. Meetup Prague / shipping, sleeved')) +
        '" value="' +
        e(s.note) +
        '"></label></div>';

  const shareBox = s.shareUrl
    ? '<div class="lot-share-box">' +
      '<div class="lot-share-head">' +
      icon('check', 18) +
      '<b>' +
      t('Veřejná URL k inzerátu je připravená', 'Public listing URL is ready') +
      '</b></div>' +
      '<div class="lot-share-row"><input class="input" readonly value="' +
      e(s.shareUrl) +
      '"><button type="button" class="btn btn-primary btn-sm" data-lot-act="copy-url">' +
      t('Kopírovat URL', 'Copy URL') +
      '</button><a class="btn btn-secondary btn-sm" href="' +
      e(href('lot', { slug: s.shareSlug })) +
      '">' +
      t('Otevřít', 'Open') +
      '</a></div>' +
      '<div class="chip-row" style="margin-top:8px"><button type="button" class="btn btn-secondary btn-sm" data-lot-act="copy-text">' +
      icon('note', 15) +
      '<span>' +
      t('Zkopírovat text pro FB / Bazoš / Vinted', 'Copy listing text') +
      '</span></button></div></div>'
    : '';

  const rowsHtml = s.items
    .map((it, idx) => {
      const unit = it.unitCzk != null ? it.unitCzk : Math.round((it.marketCzk || 0) * (COND_MULT[it.condition] || 1));
      const numLabel = it.active ? '#' + (s.items.slice(0, idx).filter((x) => x.active).length + 1) : '—';
      const altSelect =
        it.alts?.length > 1
          ? '<select class="select sm lot-alt-sel" data-lot-alt="' +
            e(it.uid) +
            '" aria-label="' +
            e(t('Vybrat jiný dotisk', 'Pick reprint')) +
            '">' +
            it.alts
              .map(
                (a) =>
                  '<option value="' +
                  e(a.id) +
                  '"' +
                  (a.id === it.card_id ? ' selected' : '') +
                  '>' +
                  e([a.name, a.code, '#' + a.number].filter(Boolean).join(' · ')) +
                  '</option>',
              )
              .join('') +
            '</select>'
          : '';
      return (
        '<div class="lot-item' +
        (it.active ? '' : ' is-off') +
        '">' +
        '<span class="lot-num">' +
        numLabel +
        '</span>' +
        '<span class="row-thumb">' +
        (it.image ? photo(it) : it.thumb ? '<img src="' + it.thumb + '" alt="">' : '') +
        '</span>' +
        '<div class="lot-item-main">' +
        '<div class="lot-item-top"><a class="row-title" href="' +
        e(href('card', { id: it.card_id })) +
        '">' +
        e(it.name) +
        '</a>' +
        (it.status !== 'certain' ? '<span class="chip warn">' + t('ověř dotisk', 'verify') + '</span>' : '') +
        '</div>' +
        '<span class="row-sub">' +
        e([it.code, it.number && '#' + it.number, it.set_name].filter(Boolean).join(' · ')) +
        '</span>' +
        '<div class="lot-item-meta">' +
        liquidityChip(it.liquidity) +
        altSelect +
        '</div>' +
        '</div>' +
        '<div class="lot-item-ctrl">' +
        '<select class="select sm" data-lot-cond="' +
        e(it.uid) +
        '" aria-label="' +
        e(t('Stav karty', 'Condition')) +
        '">' +
        CONDITIONS.map(([c]) => '<option value="' + c + '"' + (it.condition === c ? ' selected' : '') + '>' + c + '</option>').join('') +
        '</select>' +
        '<input class="input sm lot-unit-in" type="number" min="0" step="10" data-lot-unit="' +
        e(it.uid) +
        '" value="' +
        e(String(Math.round(unit))) +
        '" aria-label="' +
        e(t('Cena v Kč', 'Price CZK')) +
        '">' +
        '<button type="button" class="icon-btn sm" data-lot-toggle="' +
        e(it.uid) +
        '" title="' +
        e(it.active ? t('Vyřadit z nabídky', 'Exclude') : t('Zahrnout zpět', 'Include')) +
        '">' +
        icon(it.active ? 'x' : 'plus', 16) +
        '</button>' +
        '</div></div>'
      );
    })
    .join('');

  host.innerHTML =
    '<div class="lot-workbench stack">' +
    '<div class="scan-head">' +
    '<button type="button" class="btn btn-secondary btn-sm" data-lot-act="retake">' +
    icon('camera', 16) +
    '<span>' +
    t('Nová fotka', 'New photo') +
    '</span></button>' +
    '<span class="muted" style="font-size:var(--fs-sm)">' +
    f(tot.count) +
    ' ' +
    t('karet na stole', 'cards on table') +
    '</span>' +
    '</div>' +
    (s.photoCanvas ? '<div class="lot-canvas-wrap"><canvas id="lot-canvas"></canvas></div>' : '') +
    '<section class="panel stack">' +
    modeSeg +
    '<div class="lot-summary">' +
    '<div><small>' +
    t('Tržní hodnota (NM)', 'Market value (NM)') +
    '</small><b>' +
    e(fmtCzk(tot.market)) +
    '</b></div>' +
    '<div><small>' +
    t('Po zohlednění stavu', 'Condition-adjusted') +
    '</small><b>' +
    e(fmtCzk(tot.adjusted)) +
    '</b></div>' +
    '<div class="lot-summary-ask"><small>' +
    (s.mode === 'portfolio' ? t('Karet k přidání', 'Cards to add') : s.mode === 'buyback' ? t('Výkupní nabídka', 'Buyback offer') : s.mode === 'eval' ? t('Rozdíl vs. inzerát', 'Difference vs. ad') : t('Cena nabídky', 'Asking price')) +
    '</small><b>' +
    e(s.mode === 'portfolio' ? f(tot.count) + ' ks' : s.mode === 'eval' ? (evalPrice > 0 ? (evalDiff >= 0 ? '+' : '−') + fmtCzk(Math.abs(evalDiff)) : '—') : fmtCzk(tot.asking)) +
    '</b></div></div>' +
    pricingControls +
    shareBox +
    '<div class="lot-export-bar">' +
    (s.mode === 'portfolio'
      ? '<button type="button" class="btn btn-primary" data-lot-act="add-all">' +
        icon('plus', 16) +
        '<span>' +
        e(t(`Přidat všech ${f(tot.count)} karet do portfolia`, `Add all ${f(tot.count)} cards to portfolio`)) +
        '</span></button>' +
        '<button type="button" class="btn btn-secondary" data-lot-act="retake">' +
        icon('camera', 16) +
        '<span>' +
        e(t('Další fotka hromady', 'Another pile photo')) +
        '</span></button>'
      : (s.mode !== 'eval'
          ? '<button type="button" class="btn btn-primary" data-lot-act="publish">' +
            icon('external', 16) +
            '<span>' +
            t('Vytvořit URL k inzerátu', 'Create listing URL') +
            '</span></button>'
          : '') +
        (s.photoCanvas
          ? '<button type="button" class="btn btn-secondary" data-lot-act="export-photo">' +
            icon('download', 16) +
            '<span>' +
            t('Fotka s cenami (PNG)', 'Annotated photo (PNG)') +
            '</span></button>'
          : '') +
        '<button type="button" class="btn btn-secondary" data-lot-act="export-sheet">' +
        icon('image', 16) +
        '<span>' +
        t('Přehled karet (PNG)', 'Price sheet (PNG)') +
        '</span></button>' +
        '<button type="button" class="btn btn-ghost" data-lot-act="add-all">' +
        icon('plus', 16) +
        '<span>' +
        t('Přidat vše do sbírky', 'Add all to collection') +
        '</span></button>') +
    '</div>' +
    '</section>' +
    '<section class="panel">' +
    '<div class="panel-head"><h2>' +
    t('Rozpoznané karty', 'Detected cards') +
    ' (' +
    f(tot.count) +
    ')</h2></div>' +
    '<div class="lot-add-manual">' +
    '<label class="searchbox"><input class="input sm" type="search" data-lot-manual-q placeholder="' +
    e(t('Přidat chybějící kartu ručně (název nebo číslo)…', 'Add a missing card by hand…')) +
    '"></label>' +
    '<div class="list" id="lot-manual-res"></div></div>' +
    '<div class="lot-list">' +
    (rowsHtml || '<p class="muted">' + t('Zatím žádné karty. Přidej je ručně výše nebo zkus jinou fotku.', 'No cards yet. Add them manually above or try another photo.') + '</p>') +
    '</div></section>' +
    renderSavedLots(s) +
    '</div>';

  if (s.photoCanvas) {
    const cvs = host.querySelector('#lot-canvas');
    if (cvs) {
      renderAnnotatedCanvas(cvs, s.photoCanvas, s.items, { ...tot, title: s.title, mode: s.mode, shareUrl: s.shareUrl }, { footer: false });
    }
  }
}

function renderSavedLots(s) {
  if (!s.savedLots?.length) return '';
  return (
    '<section class="panel lot-saved"><div class="panel-head"><h2>' +
    t('Moje sdílené nabídky', 'My shared listings') +
    '</h2></div><div class="list">' +
    s.savedLots
      .map(
        (x) =>
          '<div class="row"><span class="row-main"><a class="row-title" href="' +
          e(href('lot', { slug: x.slug })) +
          '">' +
          e(x.title) +
          '</a><span class="row-sub">' +
          f(x.count) +
          ' ' +
          t('karet', 'cards') +
          ' · ' +
          e(fmtCzk(x.asking)) +
          ' · ' +
          f(x.views) +
          ' ' +
          t('zobrazení', 'views') +
          '</span></span><span class="row-end">' +
          '<button type="button" class="btn btn-sm btn-secondary" data-lot-copy-saved="' +
          e(x.slug) +
          '">' +
          t('Kopírovat URL', 'Copy URL') +
          '</button>' +
          '<button type="button" class="icon-btn sm" data-lot-del="' +
          e(x.slug) +
          '" aria-label="' +
          e(t('Smazat', 'Delete')) +
          '">' +
          icon('x', 16) +
          '</button></span></div>',
      )
      .join('') +
    '</div></section>'
  );
}

function listingText(s) {
  const tot = calcTotals(s);
  const lines = [
    s.title || t(`Prodám ${tot.count} Pokémon karet`, `For sale: ${tot.count} Pokémon cards`),
    '',
    ...s.items
      .filter((x) => x.active)
      .map((x, i) => {
        const unit = x.unitCzk != null ? x.unitCzk : Math.round((x.marketCzk || 0) * (COND_MULT[x.condition] || 1));
        return `${i + 1}. ${x.name} (${[x.code, x.number && '#' + x.number].filter(Boolean).join(' ')}) [${x.condition}] — ${unit > 0 ? fmtCzk(unit) : '—'}`;
      }),
    '',
    t(`Tržní hodnota: ≈ ${fmtCzk(tot.market)}`, `Market value: ≈ ${fmtCzk(tot.market)}`),
    t(`Cena za vše: ${fmtCzk(tot.asking)}`, `Asking price: ${fmtCzk(tot.asking)}`),
  ];
  if (s.note) lines.push('', s.note);
  if (s.shareUrl) lines.push('', t('Ověřený seznam s fotkou a aktuálními cenami: ', 'Verified list with photo & live prices: ') + s.shareUrl);
  return lines.join('\n');
}

/* ---------- Mount / Unmount ---------- */
export function stopLot() {
  if (!L) return;
  L.abort?.abort();
  L = null;
}

export async function startLot(root, opts = {}) {
  stopLot();
  const camWrap = root.querySelector('.lot-cam-wrap');
  const stage = root.querySelector('#scan-stage');
  if (!camWrap || !stage) return;
  const ac = new AbortController();
  const initialMode = ['portfolio', 'sell', 'buyback', 'eval'].includes(opts?.mode) ? opts.mode : 'sell';
  const s = (L = {
    root,
    camWrap,
    stage: 'capture',
    job: 0,
    mode: initialMode,
    albumId: state.albumId?.() || state.opts?.albums?.[0]?.id || '',
    savedCount: 0,
    pct: 90,
    customAsking: '',
    evalAsking: '',
    title: '',
    note: '',
    items: [],
    photoCanvas: null,
    shareUrl: '',
    shareSlug: '',
    savedLots: [],
    abort: ac,
  });

  // Warm up on-device QuadDet & load saved lots in background.
  ensureLocalDetector().catch(() => {});
  api('lots')
    .then((list) => {
      if (L !== s) return;
      s.savedLots = list || [];
      if (s.stage === 'capture') renderWorkbench(s);
    })
    .catch(() => {});

  const startCam = () => openCamera(stage, { shutter: root.querySelector('[data-lot-act="snap"]') });
  startCam();

  const fileInput = root.querySelector('#lot-file-input');
  if (fileInput) {
    fileInput.addEventListener(
      'change',
      async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        let cvs;
        try {
          cvs = await decodeImageFile(file, PHOTO_MAX_SIDE);
        } catch {
          return toast(t('Fotku se nepodařilo načíst. Použij JPG, PNG nebo WebP.', 'Could not read image. Use JPG, PNG or WebP.'), { tone: 'error' });
        }
        await analyzeImageSource(s, cvs);
      },
      { signal: ac.signal },
    );
  }

  let searchTimer = 0;
  root.addEventListener(
    'input',
    (ev) => {
      const el = ev.target;
      if (el.dataset.lotInput) {
        s[el.dataset.lotInput] = el.value;
        if (el.dataset.lotInput === 'evalAsking' || el.dataset.lotInput === 'customAsking') {
          const tot = calcTotals(s);
          const askEl = root.querySelector('.lot-summary-ask b');
          if (askEl && s.mode !== 'eval') askEl.textContent = fmtCzk(tot.asking);
          if (s.mode === 'eval') renderWorkbench(s);
        }
        return;
      }
      if (el.dataset.lotUnit) {
        const it = s.items.find((x) => x.uid === el.dataset.lotUnit);
        if (it) {
          it.unitCzk = Math.max(0, Number(el.value) || 0);
          const tot = calcTotals(s);
          const cvs = root.querySelector('#lot-canvas');
          if (cvs && s.photoCanvas) renderAnnotatedCanvas(cvs, s.photoCanvas, s.items, { ...tot, title: s.title, mode: s.mode }, { footer: false });
          const vals = root.querySelectorAll('.lot-summary b');
          if (vals[1]) vals[1].textContent = fmtCzk(tot.adjusted);
          if (vals[2] && s.mode !== 'eval') vals[2].textContent = fmtCzk(tot.asking);
        }
        return;
      }
      if ('lotManualQ' in el.dataset) {
        clearTimeout(searchTimer);
        const q = el.value.trim();
        const box = root.querySelector('#lot-manual-res');
        if (!box) return;
        if (q.length < 2) return void (box.innerHTML = '');
        searchTimer = setTimeout(async () => {
          try {
            const res = await api('scan', { text: q });
            const list = (res.candidates || []).slice(0, 6);
            box.innerHTML = list
              .map(
                (c) =>
                  '<button type="button" class="row" data-lot-add-card="' +
                  e(c.id) +
                  '"><span class="row-thumb">' +
                  photo(c) +
                  '</span><span class="row-main"><span class="row-title">' +
                  e(c.name) +
                  '</span><span class="row-sub">' +
                  e([c.code, '#' + c.number, c.set_name].filter(Boolean).join(' · ')) +
                  '</span></span>' +
                  icon('plus', 18) +
                  '</button>',
              )
              .join('');
          } catch {}
        }, 220);
      }
    },
    { signal: ac.signal },
  );

  root.addEventListener(
    'change',
    (ev) => {
      const el = ev.target;
      if (el.dataset.lotAlbum !== undefined) {
        s.albumId = el.value;
      } else if (el.dataset.lotCond) {
        const it = s.items.find((x) => x.uid === el.dataset.lotCond);
        if (it) {
          it.condition = el.value;
          it.unitCzk = null;
          renderWorkbench(s);
        }
      } else if (el.dataset.lotAlt) {
        const it = s.items.find((x) => x.uid === el.dataset.lotAlt);
        const alt = it?.alts?.find((a) => a.id === el.value);
        if (it && alt) {
          it.card_id = alt.id;
          it.name = alt.name;
          it.number = alt.number || '';
          it.code = alt.code || '';
          it.set_name = alt.set_name || '';
          it.image = alt.image || '';
          it.marketCzk = czkOf(alt.price);
          it.unitCzk = null;
          it.status = 'certain';
          renderWorkbench(s);
        }
      }
    },
    { signal: ac.signal },
  );

  root.addEventListener(
    'click',
    async (ev) => {
      const btn = ev.target.closest('button, a');
      if (!btn) return;
      if (btn.dataset.lotMode) {
        s.mode = btn.dataset.lotMode;
        s.pct = s.mode === 'buyback' ? 75 : 90;
        s.customAsking = '';
        renderWorkbench(s);
        return;
      }
      if (btn.dataset.lotPct) {
        s.pct = Number(btn.dataset.lotPct);
        s.customAsking = '';
        renderWorkbench(s);
        return;
      }
      if (btn.dataset.lotToggle) {
        const it = s.items.find((x) => x.uid === btn.dataset.lotToggle);
        if (it) {
          it.active = !it.active;
          renderWorkbench(s);
        }
        return;
      }
      if (btn.dataset.lotAddCard) {
        const card = await api('card?id=' + encodeURIComponent(btn.dataset.lotAddCard)).catch(() => null);
        if (!card) return;
        const p = (card.quotes || []).flatMap((x) => [...(x.references || []), ...(x.offers || [])]).find((q) => q.amount > 0);
        const marketCzk = czkOf(p);
        s.items.push({
          uid: crypto.randomUUID(),
          card_id: card.id,
          name: card.name,
          number: card.number || '',
          code: card.code || '',
          set_name: card.set_name || '',
          image: card.image || '',
          thumb: '',
          variant: card.printings?.[0]?.variant || '',
          printings: card.printings || [],
          condition: 'NM',
          qty: 1,
          marketCzk,
          unitCzk: null,
          active: true,
          status: 'certain',
          alts: [],
          x: null,
          y: null,
          corners: null,
          liquidity: card.liquidity || null,
        });
        renderWorkbench(s);
        toast(t('Karta přidána', 'Card added'));
        return;
      }
      if (btn.dataset.lotCopySaved) {
        const url = location.origin + '/lot/' + btn.dataset.lotCopySaved;
        await navigator.clipboard?.writeText(url).catch(() => {});
        toast(t('URL zkopírována', 'URL copied'));
        return;
      }
      if (btn.dataset.lotDel) {
        await api('lot-delete', { slug: btn.dataset.lotDel });
        s.savedLots = s.savedLots.filter((x) => x.slug !== btn.dataset.lotDel);
        renderWorkbench(s);
        toast(t('Nabídka smazána', 'Listing deleted'));
        return;
      }
      const act = btn.dataset.lotAct;
      if (!act) return;
      if (act === 'snap') {
        const video = stage.querySelector('video');
        if (!video?.videoWidth) return;
        const maxSide = PHOTO_MAX_SIDE;
        const k = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
        const cvs = document.createElement('canvas');
        cvs.width = Math.round(video.videoWidth * k);
        cvs.height = Math.round(video.videoHeight * k);
        cvs.getContext('2d').drawImage(video, 0, 0, cvs.width, cvs.height);
        await analyzeImageSource(s, cvs);
      } else if (act === 'retake') {
        s.job++;
        s.stage = 'capture';
        s.photoCanvas = null;
        s.shareUrl = '';
        s.savedCount = 0;
        renderWorkbench(s);
        startCam();
      } else if (act === 'publish') {
        const active = s.items.filter((x) => x.active);
        if (!active.length) return toast(t('Vyber aspoň jednu kartu.', 'Select at least one card.'), { tone: 'warn' });
        btn.disabled = true;
        try {
          let photoB64 = null;
          if (s.photoCanvas) {
            const p = document.createElement('canvas');
            const k = Math.min(1, 1280 / Math.max(s.photoCanvas.width, s.photoCanvas.height));
            p.width = Math.round(s.photoCanvas.width * k);
            p.height = Math.round(s.photoCanvas.height * k);
            p.getContext('2d').drawImage(s.photoCanvas, 0, 0, p.width, p.height);
            photoB64 = p.toDataURL('image/jpeg', 0.8);
          }
          const tot = calcTotals(s);
          const created = await api('lot', {
            title: s.title || t(`Nabídka ${tot.count} Pokémon karet`, `Lot of ${tot.count} Pokémon cards`),
            mode: s.mode === 'buyback' ? 'buyback' : 'sell',
            currency: 'CZK',
            pct: s.pct,
            asking: s.customAsking !== '' ? Number(s.customAsking) : tot.asking,
            note: s.note,
            photo: photoB64,
            items: active.map((x) => ({
              card_id: x.card_id,
              variant: x.variant,
              condition: x.condition,
              qty: x.qty || 1,
              market_czk: x.marketCzk,
              unit_czk: x.unitCzk != null ? x.unitCzk : Math.round((x.marketCzk || 0) * (COND_MULT[x.condition] || 1)),
              x: x.x,
              y: x.y,
            })),
          });
          s.shareSlug = created.slug;
          s.shareUrl = location.origin + created.url;
          s.savedLots = await api('lots').catch(() => s.savedLots);
          renderWorkbench(s);
          await navigator.clipboard?.writeText(s.shareUrl).catch(() => {});
          toast(t('URL vytvořena a zkopírována!', 'URL created and copied!'));
        } catch {
          toast(t('Nepodařilo se uložit nabídku.', 'Could not save listing.'), { tone: 'error' });
        } finally {
          btn.disabled = false;
        }
      } else if (act === 'copy-url' && s.shareUrl) {
        await navigator.clipboard?.writeText(s.shareUrl).catch(() => {});
        toast(t('URL zkopírována', 'URL copied'));
      } else if (act === 'copy-text') {
        await navigator.clipboard?.writeText(listingText(s)).catch(() => {});
        toast(t('Text inzerátu zkopírován', 'Listing text copied'));
      } else if (act === 'export-photo' && s.photoCanvas) {
        const tot = calcTotals(s);
        const out = document.createElement('canvas');
        renderAnnotatedCanvas(out, s.photoCanvas, s.items, { ...tot, title: s.title, mode: s.mode, shareUrl: s.shareUrl }, { footer: true });
        downloadDataUrl('rarityfolio-stul-' + (s.shareSlug || 'nabidka') + '.png', out.toDataURL('image/png'));
        toast(t('Fotka s cenami stažena', 'Annotated photo downloaded'));
      } else if (act === 'export-sheet') {
        btn.disabled = true;
        try {
          const tot = calcTotals(s);
          const url = await buildPriceSheetPng(s.items, { ...tot, title: s.title, mode: s.mode, shareUrl: s.shareUrl });
          downloadDataUrl('rarityfolio-prehled-' + (s.shareSlug || 'nabidka') + '.png', url);
          toast(t('Přehled karet stažen', 'Price sheet downloaded'));
        } finally {
          btn.disabled = false;
        }
      } else if (act === 'add-all') {
        // Each row of the pile is added once (audit D07): a row keeps its own key per binder, so a
        // repeated press after a lost answer is recognised by the server, and rows already added are
        // skipped. A new pile photo makes new rows, which may add the same cards again.
        const targetAlbum = Number(s.albumId) || state.albumId?.();
        const active = s.items.filter((x) => x.active && x.addedTo !== targetAlbum);
        if (!active.length) {
          if (s.items.some((x) => x.active)) toast(t('Všechny karty z této hromady už jsou přidané.', 'All cards from this pile are already added.'));
          return;
        }
        btn.disabled = true;
        let added = 0,
          failed = 0,
          guessed = 0;
        for (const it of active) {
          try {
            let printings = it.printings;
            if (!printings?.length) {
              const full = await api('card?id=' + encodeURIComponent(it.card_id));
              printings = full.printings || [];
              it.printings = printings;
            }
            const exact = it.variant && printings.find((x) => x.variant === it.variant);
            const p = exact || printings.find((x) => /normal/i.test(x.variant)) || printings[0];
            if (!p) continue;
            it.addKeys ??= {};
            it.addKeys[targetAlbum] ??= crypto.randomUUID();
            await api('holding', { key: it.addKeys[targetAlbum], printing: p.id, album: targetAlbum, delta: it.qty || 1 });
            it.addedTo = targetAlbum;
            it.addedPrinting = p.id;
            if (!exact && printings.length > 1) guessed++;
            added += it.qty || 1;
          } catch {
            failed++;
          }
        }
        state.opts = await api('options').catch(() => state.opts);
        s.savedCount = s.items.filter((x) => x.addedTo === targetAlbum).reduce((n, x) => n + (x.qty || 1), 0);
        btn.disabled = false;
        renderWorkbench(s);
        toast(
          t(`Přidáno do portfolia: ${f(added)} karet`, `Added to portfolio: ${f(added)} cards`) +
            (guessed ? t(` · u ${f(guessed)} jsme tisk odhadli (běžný), zkontroluj je`, ` · ${f(guessed)} with a guessed (regular) printing, please check`) : '') +
            (failed ? t(` · nepodařilo se u ${f(failed)}, stiskni znovu pro zbývající`, ` · ${f(failed)} failed, press again for the rest`) : ''),
          failed || guessed ? { tone: 'warn' } : undefined,
        );
      }
    },
    { signal: ac.signal },
  );

  root.addEventListener(
    'change',
    (ev) => {
      const el = ev.target;
      if (el.dataset.lotAlbum !== undefined) {
        s.albumId = el.value;
      } else if (el.dataset.lotCond) {
        const it = s.items.find((x) => x.uid === el.dataset.lotCond);
        if (it) {
          it.condition = el.value;
          it.unitCzk = null;
          renderWorkbench(s);
        }
      } else if (el.dataset.lotAlt) {
        const it = s.items.find((x) => x.uid === el.dataset.lotAlt);
        const alt = it?.alts?.find((a) => a.id === el.value);
        if (it && alt) {
          it.card_id = alt.id;
          it.name = alt.name;
          it.number = alt.number || '';
          it.code = alt.code || '';
          it.set_name = alt.set_name || '';
          it.image = alt.image || '';
          it.marketCzk = czkOf(alt.price);
          it.unitCzk = null;
          it.status = 'certain';
          renderWorkbench(s);
        }
      }
    },
    { signal: ac.signal },
  );

  root.addEventListener(
    'click',
    async (ev) => {
      const btn = ev.target.closest('button, a');
      if (!btn) return;
      if (btn.dataset.lotMode) {
        s.mode = btn.dataset.lotMode;
        s.pct = s.mode === 'buyback' ? 75 : 90;
        s.customAsking = '';
        renderWorkbench(s);
        return;
      }
      if (btn.dataset.lotPct) {
        s.pct = Number(btn.dataset.lotPct);
        s.customAsking = '';
        renderWorkbench(s);
        return;
      }
      if (btn.dataset.lotToggle) {
        const it = s.items.find((x) => x.uid === btn.dataset.lotToggle);
        if (it) {
          it.active = !it.active;
          renderWorkbench(s);
        }
        return;
      }
      if (btn.dataset.lotAddCard) {
        const card = await api('card?id=' + encodeURIComponent(btn.dataset.lotAddCard)).catch(() => null);
        if (!card) return;
        const p = (card.quotes || []).flatMap((x) => [...(x.references || []), ...(x.offers || [])]).find((q) => q.amount > 0);
        const marketCzk = czkOf(p);
        s.items.push({
          uid: crypto.randomUUID(),
          card_id: card.id,
          name: card.name,
          number: card.number || '',
          code: card.code || '',
          set_name: card.set_name || '',
          image: card.image || '',
          thumb: '',
          variant: card.printings?.[0]?.variant || '',
          printings: card.printings || [],
          condition: 'NM',
          qty: 1,
          marketCzk,
          unitCzk: null,
          active: true,
          status: 'certain',
          alts: [],
          x: null,
          y: null,
          corners: null,
          liquidity: card.liquidity || null,
        });
        renderWorkbench(s);
        toast(t('Karta přidána', 'Card added'));
        return;
      }
      if (btn.dataset.lotCopySaved) {
        const url = location.origin + '/lot/' + btn.dataset.lotCopySaved;
        await navigator.clipboard?.writeText(url).catch(() => {});
        toast(t('URL zkopírována', 'URL copied'));
        return;
      }
      if (btn.dataset.lotDel) {
        await api('lot-delete', { slug: btn.dataset.lotDel });
        s.savedLots = s.savedLots.filter((x) => x.slug !== btn.dataset.lotDel);
        renderWorkbench(s);
        toast(t('Nabídka smazána', 'Listing deleted'));
        return;
      }
      const act = btn.dataset.lotAct;
      if (!act) return;
      if (act === 'snap') {
        const video = stage.querySelector('video');
        if (!video?.videoWidth) return;
        const maxSide = PHOTO_MAX_SIDE;
        const k = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
        const cvs = document.createElement('canvas');
        cvs.width = Math.round(video.videoWidth * k);
        cvs.height = Math.round(video.videoHeight * k);
        cvs.getContext('2d').drawImage(video, 0, 0, cvs.width, cvs.height);
        await analyzeImageSource(s, cvs);
      } else if (act === 'retake') {
        s.job++;
        s.stage = 'capture';
        s.photoCanvas = null;
        s.shareUrl = '';
        s.savedCount = 0;
        renderWorkbench(s);
        startCam();
      } else if (act === 'publish') {
        const active = s.items.filter((x) => x.active);
        if (!active.length) return toast(t('Vyber aspoň jednu kartu.', 'Select at least one card.'), { tone: 'warn' });
        btn.disabled = true;
        try {
          let photoB64 = null;
          if (s.photoCanvas) {
            const p = document.createElement('canvas');
            const k = Math.min(1, 1280 / Math.max(s.photoCanvas.width, s.photoCanvas.height));
            p.width = Math.round(s.photoCanvas.width * k);
            p.height = Math.round(s.photoCanvas.height * k);
            p.getContext('2d').drawImage(s.photoCanvas, 0, 0, p.width, p.height);
            photoB64 = p.toDataURL('image/jpeg', 0.8);
          }
          const tot = calcTotals(s);
          const created = await api('lot', {
            title: s.title || t(`Nabídka ${tot.count} Pokémon karet`, `Lot of ${tot.count} Pokémon cards`),
            mode: s.mode === 'buyback' ? 'buyback' : 'sell',
            currency: 'CZK',
            pct: s.pct,
            asking: s.customAsking !== '' ? Number(s.customAsking) : tot.asking,
            note: s.note,
            photo: photoB64,
            items: active.map((x) => ({
              card_id: x.card_id,
              variant: x.variant,
              condition: x.condition,
              qty: x.qty || 1,
              market_czk: x.marketCzk,
              unit_czk: x.unitCzk != null ? x.unitCzk : Math.round((x.marketCzk || 0) * (COND_MULT[x.condition] || 1)),
              x: x.x,
              y: x.y,
            })),
          });
          s.shareSlug = created.slug;
          s.shareUrl = location.origin + created.url;
          s.savedLots = await api('lots').catch(() => s.savedLots);
          renderWorkbench(s);
          await navigator.clipboard?.writeText(s.shareUrl).catch(() => {});
          toast(t('URL vytvořena a zkopírována!', 'URL created and copied!'));
        } catch {
          toast(t('Nepodařilo se uložit nabídku.', 'Could not save listing.'), { tone: 'error' });
        } finally {
          btn.disabled = false;
        }
      } else if (act === 'copy-url' && s.shareUrl) {
        await navigator.clipboard?.writeText(s.shareUrl).catch(() => {});
        toast(t('URL zkopírována', 'URL copied'));
      } else if (act === 'copy-text') {
        await navigator.clipboard?.writeText(listingText(s)).catch(() => {});
        toast(t('Text inzerátu zkopírován', 'Listing text copied'));
      } else if (act === 'export-photo' && s.photoCanvas) {
        const tot = calcTotals(s);
        const out = document.createElement('canvas');
        renderAnnotatedCanvas(out, s.photoCanvas, s.items, { ...tot, title: s.title, mode: s.mode, shareUrl: s.shareUrl }, { footer: true });
        downloadDataUrl('rarityfolio-stul-' + (s.shareSlug || 'nabidka') + '.png', out.toDataURL('image/png'));
        toast(t('Fotka s cenami stažena', 'Annotated photo downloaded'));
      } else if (act === 'export-sheet') {
        btn.disabled = true;
        try {
          const tot = calcTotals(s);
          const url = await buildPriceSheetPng(s.items, { ...tot, title: s.title, mode: s.mode, shareUrl: s.shareUrl });
          downloadDataUrl('rarityfolio-prehled-' + (s.shareSlug || 'nabidka') + '.png', url);
          toast(t('Přehled karet stažen', 'Price sheet downloaded'));
        } finally {
          btn.disabled = false;
        }
      } else if (act === 'add-all') {
        const active = s.items.filter((x) => x.active);
        if (!active.length) return;
        btn.disabled = true;
        let added = 0,
          failed = 0;
        const targetAlbum = Number(s.albumId) || state.albumId?.();
        for (const it of active) {
          try {
            let printings = it.printings;
            if (!printings?.length) {
              const full = await api('card?id=' + encodeURIComponent(it.card_id));
              printings = full.printings || [];
              it.printings = printings;
            }
            const p =
              (it.variant && printings.find((x) => x.variant === it.variant)) ||
              printings.find((x) => /normal/i.test(x.variant)) ||
              printings[0];
            if (!p) continue;
            await api('holding', { key: crypto.randomUUID(), printing: p.id, album: targetAlbum, delta: it.qty || 1 });
            added += it.qty || 1;
          } catch {
            failed++;
          }
        }
        state.opts = await api('options').catch(() => state.opts);
        s.savedCount = added;
        btn.disabled = false;
        renderWorkbench(s);
        toast(
          t(`Přidáno do portfolia: ${f(added)} karet`, `Added to portfolio: ${f(added)} cards`) +
            (failed ? t(` · nepodařilo se u ${f(failed)}, zkus je přidat znovu`, ` · ${f(failed)} failed, try adding them again`) : ''),
          failed ? { tone: 'warn' } : undefined,
        );
      }
    },
    { signal: ac.signal },
  );
}
