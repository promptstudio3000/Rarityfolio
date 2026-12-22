// P5 · notifications on the phone: Web Push subscriptions per device, topics, and an outgoing
// queue built from what V1 already records (wish_alerts), calendar reminders, trades and messages.
// wishlist.mjs stays unchanged; push_log guarantees each message reaches each device once.
import { one, all, run, str, fail } from '../db.mjs';
import { register } from './routes.mjs';
import { deliver, generateVapid, pushEndpoint, subscriptionKeys } from './webpush.mjs';
import { blockedEither, suspended } from './safety.mjs';
import { otherOf } from '../messages.mjs';
import { calendarEvents, pragueNow, addDays } from './calendar.mjs';

export const TOPICS = ['wish', 'trade', 'release', 'release-jp'];
const DEFAULT_TOPICS = ['wish', 'trade', 'release'];
const MAX_DEVICES = 10;
const L = (lang, cs, en) => (lang === 'cs' ? cs : en);
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const topicsOf = (s) => {
  try {
    return JSON.parse(s.topics).filter((x) => TOPICS.includes(x));
  } catch {
    return [];
  }
};
const cleanTopics = (list) => [...new Set((Array.isArray(list) ? list : DEFAULT_TOPICS).filter((x) => TOPICS.includes(x)))];

/** VAPID keys of this installation, created once and kept in `meta`. */
let keys = null;
export function vapid() {
  if (keys) return keys;
  if (!one("SELECT 1 FROM meta WHERE key='vapid'"))
    run("INSERT INTO meta(key,value) VALUES('vapid',?) ON CONFLICT(key) DO NOTHING", JSON.stringify(generateVapid()));
  keys = JSON.parse(one("SELECT value FROM meta WHERE key='vapid'").value);
  return keys;
}

/** Short, non-identifying device label for the settings list. */
export function deviceLabel(ua = '') {
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' · ') || null;
}

function subscribe(u, b, req) {
  const endpoint = pushEndpoint(str(b.endpoint, 1000));
  if (!endpoint) fail('push_endpoint');
  const p256dh = str(b.keys?.p256dh, 200),
    auth = str(b.keys?.auth, 100);
  try {
    subscriptionKeys({ p256dh, auth });
  } catch {
    fail('push_key');
  }
  // A rotated subscription (pushsubscriptionchange in the worker) keeps its topics and language.
  const prev = b.renew ? one('SELECT topics,lang FROM push_subscriptions WHERE user_id=? AND endpoint=?', u, str(b.renew, 1000)) : null;
  const topics = prev ? topicsOf(prev) : cleanTopics(b.topics);
  const lang = prev?.lang || (b.lang === 'cs' ? 'cs' : 'en');
  const host = String(req.headers.host || '').split(':')[0];
  // VAPID "sub" contact: the site itself (no personal address goes to push services).
  const subject = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? 'https://' + host : 'https://rarityfolio.invalid';
  run(
    `INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth,topics,lang,subject,agent) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET
       created=CASE WHEN user_id<>excluded.user_id THEN CURRENT_TIMESTAMP ELSE created END,
       user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,topics=excluded.topics,
       lang=excluded.lang,subject=excluded.subject,agent=excluded.agent,failures=0`,
    u,
    endpoint,
    p256dh,
    auth,
    JSON.stringify(topics),
    lang,
    subject,
    deviceLabel(String(req.headers['user-agent'] || '')),
  );
  if (prev && b.renew !== endpoint) run('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?', u, b.renew);
  // Keep the newest devices only.
  run(
    'DELETE FROM push_subscriptions WHERE user_id=? AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY created DESC,id DESC LIMIT ?)',
    u,
    u,
    MAX_DEVICES,
  );
  return status(u);
}

function status(u) {
  return {
    publicKey: vapid().publicKey,
    topics: TOPICS,
    devices: all('SELECT id,endpoint,topics,lang,agent,created,last_ok,failures FROM push_subscriptions WHERE user_id=? ORDER BY created DESC,id DESC', u).map(
      (s) => ({ ...s, topics: topicsOf(s) }),
    ),
  };
}

/* ---------- Sending ---------- */
/** One device: 'ok', 'gone' (subscription removed), 'retry' (temporary: network, 408, 429, 5xx) or 'failed'. */
async function sendTo(s, payload, send, now) {
  try {
    const r = await send(s, payload, vapid(), { topic: payload.tag, now: +now });
    if (r.ok) {
      run('UPDATE push_subscriptions SET last_ok=CURRENT_TIMESTAMP,failures=0 WHERE id=?', s.id);
      return 'ok';
    }
    if (r.gone) {
      run('DELETE FROM push_subscriptions WHERE id=?', s.id);
      return 'gone';
    }
    run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?', s.id);
    return !r.status || r.status === 408 || r.status === 429 || r.status >= 500 ? 'retry' : 'failed';
  } catch {
    run('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?', s.id);
    return 'retry';
  }
}
/** A device that keeps failing stops holding a message back after this many failures in a row. */
const MAX_RETRIES = 5;

const money = (amount, currency, lang) => {
  try {
    return new Intl.NumberFormat(lang === 'cs' ? 'cs-CZ' : 'en-US', { style: 'currency', currency, maximumFractionDigits: amount >= 100 ? 0 : 2 }).format(amount);
  } catch {
    return amount + ' ' + currency;
  }
};
/** Price-drop alerts V1 raised for watched printings (same visibility rules as the V1 list). */
function wishQueue(byUser, now) {
  const cutoff = sqlTime(new Date(+now - 2 * 86400000));
  const rows = all(
    `SELECT a.user_id,a.printing_id,a.source,a.details,a.updated,c.name,c.number,s.code,p.variant
     FROM wish_alerts a JOIN printings p ON p.id=a.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE a.active=1 AND a.seen=0 AND a.updated>=?
       AND a.user_id IN (SELECT user_id FROM push_subscriptions)
       AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.user_id=a.user_id AND h.printing_id=a.printing_id)
       AND EXISTS(SELECT 1 FROM seller_offers o WHERE o.source=a.source AND o.available=1 AND julianday(o.observed)>=julianday(?)-2)
       AND NOT EXISTS(SELECT 1 FROM push_log l WHERE l.user_id=a.user_id AND l.kind='wish' AND l.ref=a.printing_id||' '||a.source AND l.stamp=a.updated)
     ORDER BY a.updated LIMIT 500`,
    cutoff,
    now.toISOString(),
  );
  const perUser = new Map();
  for (const r of rows) {
    // Only alerts raised after the user turned notifications on.
    const first = (byUser.get(r.user_id) || []).filter((s) => topicsOf(s).includes('wish')).map((s) => s.created).sort()[0];
    if (!first || r.updated < first) continue;
    if (!perUser.has(r.user_id)) perUser.set(r.user_id, []);
    perUser.get(r.user_id).push(r);
  }
  const out = [];
  for (const [user, list] of perUser) {
    const log = list.map((r) => [r.printing_id + ' ' + r.source, r.updated]);
    if (list.length > 3) {
      out.push({
        user,
        kind: 'wish',
        log,
        topic: 'wish',
        payload: (lang) => ({
          title: L(lang, 'Hlídané karty zlevnily', 'Wishlist cards on sale'),
          body: L(lang, `${list.length} karet z hlídaných je teď pod tvým limitem.`, `${list.length} watched cards are below your limit now.`),
          url: '/#wishlist?tab=alerts',
          tag: 'wish-digest',
        }),
      });
      continue;
    }
    for (const [i, r] of list.entries()) {
      let d = {};
      try {
        d = JSON.parse(r.details);
      } catch {}
      const offer = d.offer || {};
      out.push({
        user,
        kind: 'wish',
        log: [log[i]],
        topic: 'wish',
        payload: (lang) => ({
          title: L(lang, 'Hlídaná karta zlevnila', 'Wishlist card on sale'),
          body:
            `${r.name} · ${r.code} ${r.number}` +
            (r.variant && r.variant !== 'Normal' ? ` · ${r.variant}` : '') +
            (offer.amount != null ? ` · ${money(offer.amount, offer.currency, lang)}` : '') +
            (d.percent ? ` (−${d.percent} %)` : ''),
          url: '/#wishlist?tab=alerts',
          tag: 'wish-' + Buffer.from(r.printing_id).toString('base64url').slice(0, 24),
        }),
      });
    }
  }
  return out;
}

const REMIND = ['set', 'special-set', 'prerelease'];
/** The day before a release or prerelease, from 9:00 Prague time. Unconfirmed dates are skipped. */
function releaseQueue(byUser, now) {
  const { date, hour } = pragueNow(now);
  if (hour < 9) return [];
  const tomorrow = addDays(date, 1);
  const events = calendarEvents({ from: tomorrow, to: tomorrow, kinds: REMIND, now }).filter(
    (ev) => ev.precision === 'day' && ev.date === tomorrow && ev.status !== 'rumor',
  );
  const out = [];
  for (const ev of events) {
    const topic = ev.region === 'jp' ? 'release-jp' : 'release';
    for (const [user, subs] of byUser) {
      if (!subs.some((s) => topicsOf(s).includes(topic))) continue;
      out.push({
        user,
        kind: 'release',
        log: [[ev.id, ev.date]],
        topic,
        payload: (lang) => ({
          title:
            ev.kind === 'prerelease'
              ? L(lang, 'Zítra začínají předpremiéry', 'Prereleases start tomorrow')
              : L(lang, ev.region === 'jp' ? 'Zítra vychází v Japonsku' : 'Zítra vychází', ev.region === 'jp' ? 'Out tomorrow in Japan' : 'Out tomorrow'),
          body: ev.title + (ev.code ? ` (${ev.code})` : ''),
          url: '/#v2-calendar',
          tag: 'release-' + ev.id.slice(0, 24),
        }),
      });
    }
  }
  return out;
}

/**
 * Trades and messages addressed to this collector: a new proposal or counter-offer, the answer to
 * mine, the other side's confirmed handover, and unread messages (who wrote, never the text).
 * Each step of a trade is sent once, a conversation once per run of unread messages.
 */
function tradeQueue(byUser, now) {
  const users = [...byUser].filter(([, subs]) => subs.some((s) => topicsOf(s).includes('trade'))).map(([u]) => u);
  if (!users.length) return [];
  const ids = JSON.stringify(users),
    cutoff = sqlTime(new Date(+now - 2 * 86400000));
  const listens = new Set(users);
  const fine = (user, other) => listens.has(user) && !suspended(user) && !suspended(other) && !blockedEither(user, other);
  const out = [];
  const trades = all(
    `SELECT t.*,a.handle a_handle,b.handle b_handle FROM trade2 t JOIN users a ON a.id=t.a_user JOIN users b ON b.id=t.b_user
     WHERE t.updated>=? AND t.state<>'countered' AND (t.a_user IN (SELECT value FROM json_each(?)) OR t.b_user IN (SELECT value FROM json_each(?)))
     ORDER BY t.updated LIMIT 500`,
    cutoff,
    ids,
    ids,
  );
  for (const t of trades) {
    const add = (side, stamp, cs, en) => {
      const [user, other, handle] = side === 'a' ? [t.a_user, t.b_user, t.b_handle] : [t.b_user, t.a_user, t.a_handle];
      if (!fine(user, other)) return;
      out.push({
        user,
        kind: 'trade',
        log: [[String(t.id), stamp]],
        topic: 'trade',
        payload: (lang) => ({ title: L(lang, cs[0], en[0]), body: L(lang, cs[1], en[1]).replace('@', '@' + handle), url: '/#v2-trade?id=' + t.id, tag: 'trade-' + t.id }),
      });
    };
    if (t.state === 'proposed')
      t.parent_id
        ? add('b', 'proposed', ['Protinávrh výměny', '@ navrhuje jiné podmínky.'], ['Counter-offer', '@ suggests different terms.'])
        : add('b', 'proposed', ['Nový návrh výměny', '@ ti nabízí výměnu.'], ['New trade proposal', '@ proposes a trade.']);
    if (t.state === 'declined') add('a', 'declined', ['Návrh odmítnut', '@ tvůj návrh nepřijímá.'], ['Proposal declined', '@ declined your proposal.']);
    if (t.state === 'cancelled' && t.accepted && t.closed_by)
      add(t.closed_by === t.a_user ? 'b' : 'a', 'cancelled', ['Výměna zrušena', '@ domluvenou výměnu ruší.'], ['Trade cancelled', '@ cancelled the agreed trade.']);
    // Closed by the app: a card went to somebody else in the meantime.
    if (t.state === 'cancelled' && !t.closed_by) add('a', 'gone', ['Návrh se zavřel', 'Karta z návrhu pro @ už není k dispozici.'], ['Proposal closed', 'A card in your proposal to @ is no longer available.']);
    if (t.state === 'accepted') {
      if (t.a_done && !t.b_done) add('b', 'done', ['Potvrď předání', '@ už předání karet potvrzuje.'], ['Confirm the handover', '@ already confirmed the handover.']);
      else if (t.b_done && !t.a_done) add('a', 'done', ['Potvrď předání', '@ už předání karet potvrzuje.'], ['Confirm the handover', '@ already confirmed the handover.']);
      else add('a', 'accepted', ['Návrh přijat', '@ výměnu přijímá. Domluvte si předání.'], ['Proposal accepted', '@ accepted your trade. Arrange the handover.']);
    }
    // Whoever confirmed first learns that the cards have moved; the other one has just done it.
    if (t.state === 'completed' && t.a_done && t.b_done && t.a_done !== t.b_done)
      add(t.a_done < t.b_done ? 'a' : 'b', 'completed', ['Výměna dokončena', 'Předání s @ je potvrzené, karty jsou převedené.'], ['Trade complete', 'The handover with @ is confirmed and the cards have moved.']);
  }
  const unread = all(
    `SELECT t.*,min(m.id) first_unread,max(m.created) newest FROM dm_threads t JOIN dm_messages m ON m.thread_id=t.id AND m.hidden IS NULL
       AND ((m.sender=t.visitor AND m.id>t.owner_read) OR (m.sender=t.owner AND m.id>t.visitor_read))
     GROUP BY t.id,m.sender HAVING newest>=? ORDER BY newest LIMIT 500`,
    cutoff,
  );
  for (const t of unread) {
    const sender = one('SELECT sender FROM dm_messages WHERE id=?', t.first_unread).sender;
    const user = sender === t.owner ? t.visitor : t.owner;
    if (!fine(user, sender)) continue;
    const from = otherOf(user, t);
    out.push({
      user,
      kind: 'message',
      log: [[String(t.id), String(t.first_unread)]],
      topic: 'trade',
      payload: (lang) => ({
        title: L(lang, 'Nová zpráva', 'New message'),
        body: from.external ? L(lang, 'Píše ti návštěvník tvé výlohy.', 'A visitor of your showcase wrote to you.') : L(lang, 'Píše ti ', 'From ') + from.label + '.',
        url: '/#message?id=' + t.id,
        tag: 'message-' + t.id,
      }),
    });
  }
  return out;
}

/** How messages leave the server; tests swap `send` for a fake push service. */
export const transport = { send: deliver };
let busy = false;
/** One pass of the outgoing queue. */
export async function runPush({ now = new Date(), send = transport.send } = {}) {
  if (busy) return null;
  busy = true;
  const stats = { messages: 0, sent: 0, failed: 0 };
  try {
    const subs = all('SELECT * FROM push_subscriptions');
    if (!subs.length) return stats;
    const byUser = new Map();
    for (const s of subs) {
      if (!byUser.has(s.user_id)) byUser.set(s.user_id, []);
      byUser.get(s.user_id).push(s);
    }
    for (const m of [...tradeQueue(byUser, now), ...wishQueue(byUser, now), ...releaseQueue(byUser, now)]) {
      const targets = (byUser.get(m.user) || []).filter((s) => topicsOf(s).includes(m.topic));
      if (!targets.length) continue;
      // Each device claims the message before sending, so a restart or a parallel run never repeats
      // it on that device. A temporary failure gives the claim back, and the next pass tries that
      // device again while devices that got it are skipped. The user's own row (kind without '@')
      // closes the message once no device is left waiting.
      const done = (ref, stamp) => one('SELECT 1 FROM push_log WHERE user_id=? AND kind=? AND ref=? AND stamp=?', m.user, m.kind, ref, stamp);
      if (m.log.every(([ref, stamp]) => done(ref, stamp))) continue;
      const device = (s) => m.kind + '@' + s.id;
      const claim = (s) => {
        let n = 0;
        for (const [ref, stamp] of m.log) n += Number(run('INSERT OR IGNORE INTO push_log(user_id,kind,ref,stamp) VALUES(?,?,?,?)', m.user, device(s), ref, stamp).changes);
        return n > 0;
      };
      const release = (s) => {
        for (const [ref, stamp] of m.log) run('DELETE FROM push_log WHERE user_id=? AND kind=? AND ref=? AND stamp=?', m.user, device(s), ref, stamp);
      };
      let tried = false,
        waiting = 0;
      for (const s of targets) {
        if (!one('SELECT 1 FROM push_subscriptions WHERE id=?', s.id) || !claim(s)) continue;
        if (!tried) stats.messages++;
        tried = true;
        const res = await sendTo(s, m.payload(s.lang), send, now);
        if (res === 'ok') {
          stats.sent++;
          for (const [ref, stamp] of m.log)
            run('UPDATE push_log SET delivered=1 WHERE user_id=? AND kind=? AND ref=? AND stamp=?', m.user, device(s), ref, stamp);
          continue;
        }
        stats.failed++;
        if (res === 'retry' && (one('SELECT failures FROM push_subscriptions WHERE id=?', s.id)?.failures || 0) < MAX_RETRIES) {
          release(s);
          waiting++;
        }
      }
      if (waiting) continue;
      for (const [ref, stamp] of m.log) {
        const delivered = one("SELECT count(*) n FROM push_log WHERE user_id=? AND kind LIKE ? AND delivered=1 AND ref=? AND stamp=?", m.user, m.kind + '@%', ref, stamp).n;
        run('INSERT OR IGNORE INTO push_log(user_id,kind,ref,stamp,delivered) VALUES(?,?,?,?,?)', m.user, m.kind, ref, stamp, delivered);
      }
    }
    run("DELETE FROM push_log WHERE sent<datetime('now','-120 days')");
    return stats;
  } finally {
    busy = false;
  }
}

const lastTest = new Map();
async function sendTest(u, send = transport.send) {
  const subs = all('SELECT * FROM push_subscriptions WHERE user_id=?', u);
  if (!subs.length) fail('push_none', 409);
  if (Date.now() - (lastTest.get(u) || 0) < 20000) fail('try_later', 429);
  lastTest.set(u, Date.now());
  let sent = 0;
  for (const s of subs)
    if (
      await sendTo(
        s,
        {
          title: 'Rarityfolio',
          body: L(s.lang, 'Upozornění fungují. Takhle se ozveme, když ti někdo navrhne výměnu, napíše nebo když hlídaná karta zlevní.', 'Notifications work. This is how we tell you about trade proposals, messages and price drops.'),
          url: '/#v2-calendar',
          tag: 'test',
        },
        send,
        new Date(),
      )
    )
      sent++;
  return { sent, devices: subs.length };
}

register({
  'GET push': { auth: 'user', fn: ({ u }) => status(u) },
  'POST push-subscribe': { auth: 'user', fn: ({ u, b, req }) => subscribe(u, b, req) },
  'POST push-topics': {
    auth: 'user',
    fn: ({ u, b }) => {
      const changed = run('UPDATE push_subscriptions SET topics=? WHERE user_id=? AND endpoint=?', JSON.stringify(cleanTopics(b.topics)), u, str(b.endpoint, 1000)).changes;
      if (!changed) fail('push_none', 404);
      return status(u);
    },
  },
  'POST push-unsubscribe': {
    auth: 'user',
    fn: ({ u, b }) => {
      if (b.id) run('DELETE FROM push_subscriptions WHERE user_id=? AND id=?', u, Number(b.id) || 0);
      else run('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?', u, str(b.endpoint, 1000));
      return status(u);
    },
  },
  'POST push-test': { auth: 'user', fn: ({ u }) => sendTest(u) },
});
