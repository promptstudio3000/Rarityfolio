// Membership plans (free and Premium) kept on the server, ahead of any payment channel.
//
// A row in user_plans gives an account Premium until `until` (NULL = no end). Without a row, or
// after `until`, the account is on the free plan. Payments (App Store, web) will write these rows
// later; until then an admin grants Premium with `node scripts/manage.mjs grant-premium handle`.
// The plan decides the photo storage of own collections and how photos are encoded before upload.
import { one, run } from './db.mjs';
import { env } from './env.mjs';

const MB = 1024 * 1024;
export const PLANS = {
  free: {
    quota: Number(env('MEDIA_QUOTA')) || 100 * MB,
    // Slightly smaller and more compressed than Premium: about 40 % fewer bytes per photo.
    photo: { max: 1600, detail: 2048, quality: 0.75 },
  },
  premium: {
    quota: Number(env('MEDIA_QUOTA_PREMIUM')) || 5 * 1024 * MB,
    photo: { max: 2048, detail: 2560, quality: 0.82 },
  },
};

/** 'premium' while the account has an active row in user_plans, else 'free'. */
export function planOf(u) {
  if (!u) return 'free';
  // julianday() reads ISO times with 'T', 'Z' or an offset as well as SQLite's own format, so the
  // end is compared as a moment, not as text ('2026-12-01T00:00Z' > '2026-11-30 22:00' as text).
  const r = one("SELECT plan FROM user_plans WHERE user_id=? AND (until IS NULL OR julianday(until) > julianday('now'))", u);
  return r && PLANS[r.plan] ? r.plan : 'free';
}
export const quotaOf = (u) => PLANS[planOf(u)].quota;
export const photoSettings = (u) => PLANS[planOf(u)].photo;

/** Gives or ends Premium (admin command, later the payment channel). `until` is an ISO time or null. */
export function setPlan(u, plan, { until = null, source = 'admin' } = {}) {
  if (plan === 'free') return run('DELETE FROM user_plans WHERE user_id=?', u);
  if (!PLANS[plan]) throw new Error('unknown plan ' + plan);
  if (until != null) {
    // A time without a zone is UTC, like SQLite's own times.
    const text = String(until).trim().replace(' ', 'T');
    const at = new Date(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text) ? text + 'Z' : text);
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(until)) || isNaN(at)) throw new Error('invalid end time ' + until + ' (use e.g. 2027-01-31 or 2027-01-31T23:59:59Z)');
    until = at.toISOString().slice(0, 19).replace('T', ' ');
  }
  run(
    `INSERT INTO user_plans(user_id,plan,until,source) VALUES(?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,until=excluded.until,source=excluded.source,updated=CURRENT_TIMESTAMP`,
    u,
    plan,
    until,
    source,
  );
}
