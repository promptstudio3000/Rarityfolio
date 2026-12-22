// Membership plans (free and Premium) kept on the server, ahead of any payment channel.
//
// A row in user_plans gives an account Premium until `until` (NULL = no end). Without a row, or
// after `until`, the account is on the free plan. Payments (App Store, web) will write these rows
// later; until then an admin grants Premium with `node scripts/manage.mjs grant-premium handle`.
// The plan affects storage capacity only. Photo quality is identical for all accounts.
import { one, run, fail } from './db.mjs';
import { env } from './env.mjs';
import { readFileSync } from 'node:fs';

let manifest;
try {
  manifest = JSON.parse(readFileSync(new URL('../RELEASE.json', import.meta.url), 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}

const MB = 1024 * 1024;
const PHOTO = Object.freeze({ max: 2048, detail: 2560, quality: 0.82 });
export const PLANS = {
  free: { quota: Number(env('MEDIA_QUOTA')) || 50 * MB, photo: PHOTO },
  premium: { quota: Number(env('MEDIA_QUOTA_PREMIUM')) || 5 * 1024 * MB, photo: PHOTO },
};

export const TRIAL_DAYS = 7;
export const betaEnabled = () => !manifest?.final && env('FINAL') !== '1' &&
  (env('PLUS_BETA') === undefined ? manifest?.beta === true : env('PLUS_BETA') === '1');

// A first week is never an entitlement. Even a server rollback sees the account as free.
const premiumWhere = `plan='premium' AND source IS NOT 'trial' AND (until IS NULL OR julianday(until)>julianday('now'))`;
export const planOf = (u) => u && one(`SELECT 1 FROM user_plans WHERE user_id=? AND ${premiumWhere}`, u) ? 'premium' : 'free';
export const quotaOf = (u) => planOf(u) === 'premium' ? PLANS.premium.quota : PLANS.free.quota;
export const photoSettings = () => PHOTO;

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

// Called by the session lifecycle, never by a public activation endpoint.
// No extra registration route or cookie can restart a trial on this account.
export function beginBeta(u) {
  if (!u || !betaEnabled()) return;
  run(`UPDATE users SET plus_trial_at=CURRENT_TIMESTAMP
    WHERE id=? AND password IS NOT NULL AND password<>'' AND plus_trial_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM user_plans WHERE user_id=? AND ${premiumWhere})`, u, u);
}

export function storagePlan(u) {
  const grant = planOf(u);
  const user = one(`SELECT password IS NOT NULL AND password<>'' AS member, premium_interest,plus_trial_at,
    datetime(plus_trial_at, '+' || ? || ' days') AS trial_until, CURRENT_TIMESTAMP AS now
    FROM users WHERE id=?`, TRIAL_DAYS,u);
  const beta = betaEnabled() && !!user?.member;
  const trial = beta && grant === 'free' && user.trial_until && user.trial_until > user.now;
  const plan = trial ? 'trial' : grant;
  return {
    plan, quota: plan === 'premium' ? PLANS.premium.quota : PLANS.free.quota,
    photo: PHOTO,
    plusQuota: PLANS.premium.quota, beta, trialDays: TRIAL_DAYS,
    trialUntil: trial ? user.trial_until.replace(' ', 'T') + 'Z' : null,
    trialEnded: beta && plan === 'free' && !!user?.plus_trial_at,
    interest: beta ? user.premium_interest : null,
  };
}

export function premiumInterest(u, choice) {
  if (!['monthly','yearly',null].includes(choice)) fail('invalid_interest');
  if (choice && (!betaEnabled() || planOf(u) === 'premium')) fail('interest_unavailable', 409);
  run(`UPDATE users SET premium_interest=?,premium_interest_at=CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END
    WHERE id=? AND premium_interest IS NOT ?`, choice, choice, u, choice);
  return { interest: choice };
}

export function interestSummary() {
  return one(`SELECT count(*) FILTER(WHERE plus_trial_at IS NOT NULL) AS trials,
    count(*) FILTER(WHERE premium_interest='monthly') AS monthly,
    count(*) FILTER(WHERE premium_interest='yearly') AS yearly
    FROM users WHERE password IS NOT NULL AND password<>''`);
}
