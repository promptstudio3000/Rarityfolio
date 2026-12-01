// AI grading G3 · the AI part of a grade report (design/GRADING-AI.md, kap. 6.4–6.9).
// The phone sends what the model should look at: a contact sheet of the 8 corners, one of the 8
// edge strips (both cut from the full-resolution straightened card), the straightened front,
// back and angled shots, and the whitening it measured from pixels. A job waits in a queue
// (grade_ai_jobs, migration 13) and a small in-process worker asks the vision model (Ollama
// Cloud) two questions: corners and edges, and the surface. The model only reports defects with
// a severity and a confidence; public/v2-grade-score.js turns them into subgrades, the
// Rarityfolio score and per-company odds. Inputs are deleted when the job ends.
import { env } from '../env.mjs';
import { one, all, run, str, fail, transaction, gameOf } from '../db.mjs';
import { clientAddress } from '../auth.mjs';
import { ollamaJson } from '../ollama.mjs';
import { requireAiConsent, hasAiConsent } from '../account.mjs';
import { register } from './routes.mjs';
import { estimate, mergeFindings, wearFindings, CORNER_IDS, EDGE_IDS, PENALTY } from '../../public/v2-grade-score.js';
import { measureLines } from '../../public/v2-grade-standards.js';

export const AI_LIMITS = {
  memberHour: 30,
  memberDay: 100,
  guestDay: 3,
  adminDay: 300,
  siteDay: Number(env('GRADE_AI_DAILY')) || 1500,
  freeReruns: 2, // per report: a retake does not cost another card
  input: 1500000, // bytes per image
};
/** How requests leave the server; tests swap it for a fake model. */
export const aiTransport = { fetch: (url, init) => fetch(url, init) };
export const gradeModel = () => process.env.OLLAMA_GRADE_MODEL || process.env.OLLAMA_VISION_MODEL || 'kimi-k3';
export const gradeAiEnabled = () => !!process.env.OLLAMA_API_KEY && env('GRADE_AI') !== 'off';
const KINDS = ['corners', 'edges', 'front', 'back', 'front_tilt_h', 'front_tilt_v'];
const CORNER_TYPES = ['whitening', 'ding', 'soft_corner', 'bend', 'chip', 'rough_cut', 'silvering', 'other'];
const SURFACE_TYPES = ['scratch', 'holo_scratch', 'print_line', 'dent', 'crease', 'wave', 'stain', 'ink_defect', 'fingerprint', 'other'];

/* ---------- Prompts ---------- */
export const SYSTEM =
  'You are a strict trading-card condition inspector doing a grading pre-check. You describe only defects that are ' +
  'clearly visible in the images. Glare, blur, sleeve reflections or a cropped view are not defects: mark the place as ' +
  'not assessable instead of guessing. The holo or foil pattern, printed texture, the printed design and the dark table ' +
  'around the card are not defects. Reply with exactly one JSON object and nothing else.';

export const CORNERS_PROMPT = `Image 1 is a contact sheet of 8 close-ups of the corners of ONE Pokémon card. Each tile is labelled in its top-left corner:
F1 front top-left, F2 front top-right, F3 front bottom-right, F4 front bottom-left, B1 back top-left, B2 back top-right, B3 back bottom-right, B4 back bottom-left.
Each tile shows about 9 × 9 mm: the card corner and a little of the dark table outside the card.
Image 2 is a contact sheet of 8 edge strips of the same card, labelled FT front top, FR front right, FB front bottom, FL front left, BT back top, BR back right, BB back bottom, BL back left.
Each strip shows the middle part of that edge with the card's cut along the top of the strip and the table above it.

Return this JSON object, with all 16 ids:
{ "tiles": { "F1": { "assessable": true, "reason": null, "defects": [] }, "FT": { ... }, ... } }
where each tile is { "assessable": true|false, "reason": null|"glare"|"blur"|"sleeve"|"cropped",
  "defects": [ { "type": "whitening"|"ding"|"soft_corner"|"bend"|"chip"|"rough_cut"|"silvering"|"other",
                 "severity": 0|1|2|3, "confidence": 0..1, "note": "at most 8 words" } ] }
Severity: 0 = only under magnification, 1 = visible at a close look, 2 = visible at arm's length, 3 = structural (bend, torn or missing paper).
- whitening: white or light paper showing on the coloured edge or corner; on the blue back these are white specks, a white line along the edge, or a white patch at the corner tip.
- The table around the card is always dark. Any white or light area at a corner tip or along the cut belongs to the card and is a defect (whitening or chip), not the background.
- ding: a dent or crushed spot. soft_corner: a rounded, fuzzy or frayed tip. chip: a missing flake of ink or paper. rough_cut: an uneven, wavy factory cut. silvering: foil showing along the edge of a foil card.
A flawless corner or edge has "defects": []. Prefer an empty list to a guess; a confidence below 0.5 means you are unsure.`;

const GAME_LABEL = { pokemon: 'Pokémon', mtg: 'Magic: The Gathering', ygo: 'Yu-Gi-Oh!', op: 'One Piece' };
export function cornersPrompt(game = 'pokemon') {
  if (!game || game === 'pokemon') return CORNERS_PROMPT;
  const name = GAME_LABEL[game] || 'trading';
  return CORNERS_PROMPT
    .replace('ONE Pokémon card', `ONE ${name} card`)
    .replace('on the blue back these are', 'on the card back these are');
}

export function surfacePrompt(list, game = 'pokemon') {
  const name = GAME_LABEL[game] || 'Pokémon';
  const lines = list.map((k, i) => `Image ${i + 1}: ` + ({ front: 'front, straight on, diffuse light', front_tilt_h: 'front photographed at an angle, top edge further away (raking light), straightened', front_tilt_v: 'front photographed at an angle, left edge further away (raking light), straightened', back: 'back, straight on' })[k] + '.');
  return `These images show ONE ${name} card, each already straightened to the card outline:
${lines.join('\n')}
Find surface defects: scratch (a thin line that catches the light), holo_scratch (a scratch on the foil), print_line (a straight factory line in the print, often across the card), dent (a small pressed-in spot that changes the reflection), crease (a fold line, the paper is broken), wave (the card is not flat), stain, ink_defect (missing ink or an ink spot), fingerprint (a smudge).
A real scratch or dent stays at the same place of the card in every image; a reflection or the holo pattern moves or changes between the angled images. The artwork, the holo pattern, card texture and text are not defects.
Return: { "assessable": { "front": true|false, "back": true|false },
  "defects": [ { "side": "front"|"back", "type": "scratch"|"holo_scratch"|"print_line"|"dent"|"crease"|"wave"|"stain"|"ink_defect"|"fingerprint"|"other",
                 "severity": 0|1|2|3, "x": 0..1, "y": 0..1, "confidence": 0..1, "seen_on": [image numbers], "note": "at most 8 words" } ] }
x, y = position on the card (0,0 top-left corner, 1,1 bottom-right). Severity: 0 = only under magnification, 1 = visible at a close look, 2 = visible at arm's length, 3 = structural.
Return "defects": [] for a clean surface.`;
}

/* ---------- Model answers → findings ---------- */
const num01 = (v, d = 0.6) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : d);
const sev = (v) => Math.max(0, Math.min(3, Math.round(Number(v)) || 0));
const note = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined);

/** Corner and edge tiles of the model's reply → { corners, edges, unassessable }. */
export function cleanTiles(reply) {
  const tiles = reply?.tiles && typeof reply.tiles === 'object' ? reply.tiles : {};
  const out = { corners: {}, edges: {}, unassessable: [] };
  for (const id of [...CORNER_IDS, ...EDGE_IDS]) {
    const t = tiles[id];
    const group = CORNER_IDS.includes(id) ? 'corners' : 'edges';
    if (!t || typeof t !== 'object') {
      out.unassessable.push({ id, reason: 'missing' });
      continue;
    }
    if (t.assessable === false) {
      out.unassessable.push({ id, reason: ['glare', 'blur', 'sleeve', 'cropped'].includes(t.reason) ? t.reason : 'unclear' });
      continue;
    }
    const list = (Array.isArray(t.defects) ? t.defects : []).slice(0, 6).map((d) => ({
      type: CORNER_TYPES.includes(d?.type) ? d.type : 'other',
      severity: sev(d?.severity),
      confidence: num01(d?.confidence),
      source: 'ai',
      ...(note(d?.note) ? { note: note(d.note) } : {}),
    }));
    if (list.length) out[group][id] = list;
  }
  return out;
}
/** Surface reply → { surface: { front, back }, unassessable }. */
export function cleanSurface(reply, sides) {
  const out = { surface: { front: [], back: [] }, unassessable: [] };
  for (const s of ['front', 'back']) if (sides.includes(s) && reply?.assessable?.[s] === false) out.unassessable.push({ id: s === 'front' ? 'SF' : 'SB', reason: 'unclear' });
  for (const d of (Array.isArray(reply?.defects) ? reply.defects : []).slice(0, 20)) {
    const side = d?.side === 'back' ? 'back' : 'front';
    if (!sides.includes(side)) continue;
    out.surface[side].push({
      type: SURFACE_TYPES.includes(d?.type) ? d.type : 'other',
      severity: sev(d?.severity),
      confidence: num01(d?.confidence),
      x: num01(d?.x, 0.5),
      y: num01(d?.y, 0.5),
      source: 'ai',
      ...(Array.isArray(d?.seen_on) ? { seen: d.seen_on.filter((n) => Number.isInteger(n)).slice(0, 4) } : {}),
      ...(note(d?.note) ? { note: note(d.note) } : {}),
    });
  }
  return out;
}

/* ---------- Model calls ---------- */
/** JSON from the model, one retry when the reply is not JSON (shared server/ollama.mjs). */
const ask = (prompt, images) =>
  ollamaJson(
    gradeModel(),
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: prompt, images },
    ],
    { fetchImpl: aiTransport.fetch, timeout: 90000 },
  );

/* ---------- Quota ---------- */
const hourKey = () => new Date().toISOString().slice(0, 13);
const dayKey = () => new Date().toISOString().slice(0, 10);
const used = (day, scope) => one('SELECT used FROM api_quota WHERE day=? AND scope=?', day, scope)?.used || 0;
const bump = (day, scope, by = 1) => run('INSERT INTO api_quota(day,scope,used) VALUES(?,?,?) ON CONFLICT(day,scope) DO UPDATE SET used=max(0,used+?)', day, scope, Math.max(0, by), by);

/** What the user may still run now (guests are also capped by IP so fresh sessions cannot bypass limits). */
export function quota(user, ip = null) {
  const u = user.id;
  const member = !!user.password;
  const admin = member && !!one('SELECT 1 FROM admins WHERE user_id=?', u);
  const hour = used(hourKey(), 'grade:' + u),
    day = Math.max(used(dayKey(), 'grade:' + u), !member && ip ? used(dayKey(), 'grade:ip:' + ip) : 0),
    site = used(dayKey(), 'grade');
  const limits = admin ? { hour: AI_LIMITS.adminDay, day: AI_LIMITS.adminDay } : member ? { hour: AI_LIMITS.memberHour, day: AI_LIMITS.memberDay } : { hour: AI_LIMITS.guestDay, day: AI_LIMITS.guestDay };
  const left = Math.max(0, Math.min(limits.hour - hour, limits.day - day, AI_LIMITS.siteDay - site));
  return { enabled: gradeAiEnabled(), member, limits, used: { hour, day }, left, site: { used: site, limit: AI_LIMITS.siteDay } };
}
function charge(user, by, ip = null) {
  const keys = [
    [hourKey(), 'grade:' + user],
    [dayKey(), 'grade:' + user],
    [dayKey(), 'grade'],
  ];
  if (ip) keys.push([dayKey(), 'grade:ip:' + ip]);
  for (const [day, scope] of keys) bump(day, scope, by);
}

/* ---------- Jobs ---------- */
function imageOf(value) {
  if (value == null || value === '') return null;
  const buf = Buffer.from(str(value, Math.ceil((AI_LIMITS.input * 4) / 3) + 64).replace(/^data:image\/[a-z]+;base64,/, ''), 'base64');
  if (buf.length < 500 || buf.length > AI_LIMITS.input) fail('invalid_image', buf.length > AI_LIMITS.input ? 413 : 400);
  const jpg = buf[0] === 255 && buf[1] === 216 && buf[2] === 255,
    webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!jpg && !webp) fail('invalid_image');
  return { mime: jpg ? 'image/jpeg' : 'image/webp', buf };
}
/** Whitening numbers from the phone (v2-grade-wear.js), checked and shrunk. */
function cleanWear(w) {
  if (!w || typeof w !== 'object' || w.assessable === false) return w?.assessable === false ? { assessable: false } : null;
  const part = (obj, keys) =>
    Object.fromEntries(
      keys.filter((k) => obj?.[k]).map((k) => [k, { share: num01(obj[k].share, 0), severity: Math.max(-1, Math.min(3, Math.round(Number(obj[k].severity)) || -1)) }]),
    );
  return { assessable: true, edges: part(w.edges, ['left', 'right', 'top', 'bottom']), corners: part(w.corners, ['tl', 'tr', 'br', 'bl']) };
}

function enqueue(user, b, batch = null, ip = null) {
  requireAiConsent(user?.id);
  if (!gradeAiEnabled()) fail('ai_unavailable', 503);
  const r = one('SELECT * FROM grade_reports WHERE id=? AND user_id=?', Number(b.report) || 0, user.id) || fail('report_not_found', 404);
  const c = r.centering ? JSON.parse(r.centering) : {};
  if (!c.front && !c.back) fail('measure_first');
  const busy = one("SELECT id FROM grade_ai_jobs WHERE report_id=? AND status IN ('queued','running')", r.id);
  if (busy) return status(user, r.id, ip);
  const images = {};
  for (const k of KINDS) if (b.inputs?.[k]) images[k] = imageOf(b.inputs[k]);
  if (!images.corners || !images.edges || !(images.front || images.back)) fail('ai_inputs');
  // The first run of a report costs one card; retakes of the same report are free (up to 2).
  const runs = one('SELECT count(*) n FROM grade_ai_jobs WHERE report_id=?', r.id).n;
  const charged = runs === 0 || runs > AI_LIMITS.freeReruns ? 1 : 0;
  const guestIp = !user.password ? ip : null;
  // A card of a batch (G6) waits for the limit instead of failing; it is charged when it runs.
  const waiting = charged && quota(user, guestIp).left <= 0;
  if (waiting && !batch) fail('ai_quota', 429);
  const metrics = JSON.stringify({ wear: { front: cleanWear(b.metrics?.wear?.front), back: cleanWear(b.metrics?.wear?.back) } });
  transaction(() => {
    const job = Number(
      run('INSERT INTO grade_ai_jobs(user_id,report_id,batch_id,charged,metrics,error) VALUES(?,?,?,?,?,?)', user.id, r.id, batch, waiting ? 0 : charged, metrics, waiting ? 'waiting_quota' : null).lastInsertRowid,
    );
    for (const [k, img] of Object.entries(images)) if (img) run('INSERT INTO grade_ai_inputs(job_id,kind,mime,bytes) VALUES(?,?,?,?)', job, k, img.mime, img.buf);
    run("UPDATE grade_reports SET status='queued',batch_id=coalesce(?,batch_id),updated=CURRENT_TIMESTAMP WHERE id=?", batch, r.id);
    if (charged && !waiting) charge(user.id, 1, guestIp);
  });
  kick();
  return status(user, r.id, guestIp);
}

/** The centering shares of a stored report (for the score). */
export function centeringOf(report) {
  const c = report.centering ? JSON.parse(report.centering) : {};
  const out = {};
  for (const s of ['front', 'back'])
    if (c[s]) {
      const m = measureLines(c[s].lines, c[s].at);
      out[s] = { lr: m.lr, tb: m.tb, err: m.err };
    }
  return out;
}

/**
 * The two model questions for one card and the merged findings (no database): inputs are
 * base64 images by kind, metrics the pixel whitening. Used by the job worker and by the model
 * benchmark (research/grade-eval).
 */
export async function evaluate(inputs, metrics = {}, game = 'pokemon') {
  const surfaceKinds = ['front', 'front_tilt_h', 'front_tilt_v', 'back'].filter((k) => inputs[k]);
  const sides = ['front', 'back'].filter((s) => surfaceKinds.some((k) => k.startsWith(s)));
  const [edgeReply, surfaceReply] = await Promise.all([
    ask(cornersPrompt(game), [inputs.corners, inputs.edges]).catch(() => null),
    ask(surfacePrompt(surfaceKinds, game), surfaceKinds.map((k) => inputs[k])).catch(() => null),
  ]);
  if (!edgeReply && !surfaceReply) throw new Error('ai_failed');
  const tiles = edgeReply ? cleanTiles(edgeReply) : { corners: {}, edges: {}, unassessable: [...CORNER_IDS, ...EDGE_IDS].map((id) => ({ id, reason: 'ai_failed' })) };
  const surface = surfaceReply ? cleanSurface(surfaceReply, sides) : { surface: { front: [], back: [] }, unassessable: sides.map((s) => ({ id: s === 'front' ? 'SF' : 'SB', reason: 'ai_failed' })) };
  const findings = mergeFindings(wearFindings(metrics.wear?.front, 'front'), wearFindings(metrics.wear?.back, 'back'), tiles, surface);
  return { findings, partial: !edgeReply || !surfaceReply, replies: { edges: edgeReply, surface: surfaceReply } };
}

/** Runs one claimed job: two model questions, findings, score. */
export async function runJob(job) {
  // Consent is checked again right before the photos leave (audit N05): a job may have waited in
  // the queue while the collector withdrew it.
  if (!hasAiConsent(job.user_id)) {
    transaction(() => {
      run("UPDATE grade_ai_jobs SET status='failed',error='ai_consent_withdrawn',finished=CURRENT_TIMESTAMP WHERE id=?", job.id);
      run('DELETE FROM grade_ai_inputs WHERE job_id=?', job.id);
      run("UPDATE grade_reports SET status='failed',updated=CURRENT_TIMESTAMP WHERE id=?", job.report_id);
      if (job.charged) charge(job.user_id, -1);
    });
    return;
  }
  const started = Date.now();
  const report0 = one('SELECT printing_id, card_id FROM grade_reports WHERE id=?', job.report_id);
  const game = gameOf(report0?.printing_id || report0?.card_id || '');
  const inputs = Object.fromEntries(all('SELECT kind,bytes FROM grade_ai_inputs WHERE job_id=?', job.id).map((x) => [x.kind, Buffer.from(x.bytes).toString('base64')]));
  const metrics = job.metrics ? JSON.parse(job.metrics) : {};
  const { findings, partial } = await evaluate(inputs, metrics, game);
  const report = one('SELECT * FROM grade_reports WHERE id=?', job.report_id);
  if (!report) return;
  const score = estimate(findings, centeringOf(report));
  const ai = { model: gradeModel(), ms: Date.now() - started, partial, at: new Date().toISOString(), job: job.id };
  transaction(() => {
    run("UPDATE grade_reports SET ai=?,score=?,metrics=?,status='done',updated=CURRENT_TIMESTAMP WHERE id=?", JSON.stringify(ai), JSON.stringify({ ...score, findings }), job.metrics, report.id);
    run("UPDATE grade_ai_jobs SET status='done',finished=CURRENT_TIMESTAMP,error=NULL WHERE id=?", job.id);
    run('DELETE FROM grade_ai_inputs WHERE job_id=?', job.id);
  });
}
function failJob(job, err) {
  const retry = job.attempts < 2 && !/^ollama_http_4(00|01|03|04)/.test(err.message);
  transaction(() => {
    if (retry) run("UPDATE grade_ai_jobs SET status='queued',error=? WHERE id=?", err.message.slice(0, 200), job.id);
    else {
      run("UPDATE grade_ai_jobs SET status='failed',error=?,finished=CURRENT_TIMESTAMP WHERE id=?", err.message.slice(0, 200), job.id);
      run('DELETE FROM grade_ai_inputs WHERE job_id=?', job.id);
      run("UPDATE grade_reports SET status='failed',updated=CURRENT_TIMESTAMP WHERE id=?", job.report_id);
      // A card the model never looked at does not count against the limit.
      if (job.charged) charge(job.user_id, -1);
    }
  });
}
/** The oldest queued job that may run now: a waiting batch card needs its owner's limit back. */
function claim() {
  for (const j of all("SELECT id,user_id,error FROM grade_ai_jobs WHERE status='queued' ORDER BY id LIMIT 200")) {
    if (j.error === 'waiting_quota') {
      const owner = one('SELECT * FROM users WHERE id=?', j.user_id);
      if (!owner || quota(owner).left <= 0) continue;
      const took = transaction(() => {
        const got = run("UPDATE grade_ai_jobs SET error=NULL,charged=1 WHERE id=? AND status='queued' AND error='waiting_quota'", j.id).changes;
        if (got) charge(j.user_id, 1);
        return got;
      });
      if (!took) continue;
    }
    const job = one("UPDATE grade_ai_jobs SET status='running',started=CURRENT_TIMESTAMP,attempts=attempts+1 WHERE id=? AND status='queued' RETURNING *", j.id);
    if (job) return job;
  }
  return null;
}
async function worker() {
  for (let job = claim(); job; job = claim()) {
    try {
      run("UPDATE grade_reports SET status='ai_running' WHERE id=?", job.report_id);
      await runJob(job);
    } catch (err) {
      console.error('grade-ai job', job.id, err.message);
      failJob(job, err);
    }
  }
}
let active = null;
/** Starts the workers (2 at a time) unless they run; resolves when the queue is empty. */
export function kick() {
  if (!gradeAiEnabled()) return Promise.resolve();
  active ||= Promise.all([worker(), worker()]).finally(() => (active = null));
  return active;
}
// After a restart: jobs that were running start again (their inputs are still stored).
try {
  run("UPDATE grade_ai_jobs SET status='queued' WHERE status='running'");
  if (gradeAiEnabled()) {
    setTimeout(() => kick(), 5000).unref();
    // Batch cards waiting for the hourly limit start when it frees up.
    setInterval(() => {
      if (one("SELECT 1 FROM grade_ai_jobs WHERE status='queued' LIMIT 1")) kick();
    }, 5 * 60000).unref();
  }
} catch {
  /* table not there yet (older schema in a test) */
}

/* ---------- Status ---------- */
export function status(user, reportId, ip = null) {
  const r = one('SELECT id,status,ai,score FROM grade_reports WHERE id=? AND user_id=?', Number(reportId) || 0, user.id) || fail('report_not_found', 404);
  const job = one('SELECT id,status,error,attempts,created,started,finished FROM grade_ai_jobs WHERE report_id=? ORDER BY id DESC LIMIT 1', r.id);
  const ahead = job && job.status === 'queued' ? one("SELECT count(*) n FROM grade_ai_jobs WHERE status IN ('queued','running') AND id<?", job.id).n : 0;
  return { report: r.id, status: r.status, job: job || null, ahead, ai: r.ai ? JSON.parse(r.ai) : null, score: r.score ? JSON.parse(r.score) : null, quota: quota(user, ip) };
}

const ipOf = (req) => (req?.socket ? clientAddress(req) : null);
register({
  'POST grade-ai': { auth: 'user', fn: ({ req, user, b }) => enqueue(user, b, b.batch ? (one('SELECT id FROM grade_batches WHERE id=? AND user_id=?', Number(b.batch) || 0, user.id) || fail('batch_not_found', 404)).id : null, ipOf(req)) },
  'GET grade-ai': { auth: 'user', fn: ({ req, user, q }) => status(user, q.report, ipOf(req)) },
  'GET grade-ai-quota': { auth: 'user', fn: ({ req, user }) => quota(user, ipOf(req)) },
});

export { PENALTY };
