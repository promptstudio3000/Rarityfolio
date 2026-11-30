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
  const r = one("SELECT plan FROM user_plans WHERE user_id=? AND (until IS NULL OR until > datetime('now'))", u);
  return r && PLANS[r.plan] ? r.plan : 'free';
}
export const quotaOf = (u) => PLANS[planOf(u)].quota;
export const photoSettings = (u) => PLANS[planOf(u)].photo;

/** Gives or ends Premium (admin command, later the payment channel). `until` is an ISO time or null. */
export function setPlan(u, plan, { until = null, source = 'admin' } = {}) {
  if (plan === 'free') return run('DELETE FROM user_plans WHERE user_id=?', u);
  if (!PLANS[plan]) throw new Error('unknown plan ' + plan);
  run(
    `INSERT INTO user_plans(user_id,plan,until,source) VALUES(?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,until=excluded.until,source=excluded.source,updated=CURRENT_TIMESTAMP`,
    u,
    plan,
    until,
    source,
  );
}
