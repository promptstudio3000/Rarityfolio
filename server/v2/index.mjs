// API of the V2 collector edition, mounted at /api/v2/*. V1 endpoints stay unchanged;
// V2 keeps calling them for everything it does not extend.
import { env } from '../env.mjs';
import { readFileSync } from 'node:fs';
import { one, fail, root } from '../db.mjs';
import { betaEnabled } from '../plans.mjs';
import { profile } from '../auth.mjs';
import { routes, register } from './routes.mjs';
import './copies.mjs';
import './goals.mjs';
import './imports.mjs';
import './import-ai.mjs';
import './value.mjs';
import './dex.mjs';
import './calendar.mjs';
import './grading.mjs';
import './trades.mjs';
import './jp.mjs';
import './packstats.mjs';
import './products.mjs';
import './profile.mjs';
import './grade-reports.mjs';
import './grade-video.mjs';
import './market-geo.mjs';
import '../affiliate.mjs';
import '../takedown.mjs';
import './market-hub.mjs';
import './trade-escrow.mjs';
// NEAR Testnet routes exist only with escrow switched on (RARITYFOLIO_ESCROW=1).
if (env('ESCROW') === '1') await import('../near-testnet.mjs');
import './grade-ai.mjs';
import './grade-batch.mjs';
import './safety.mjs';
import '../collections.mjs';
import '../interests.mjs';
import '../forum.mjs';
import '../showcase.mjs';
import '../messages.mjs';
import '../coins-sets.mjs';
import '../art-sets.mjs';
import '../film-sets.mjs';
import '../coins-scan.mjs';
import '../numista.mjs';
import '../collections-media.mjs';
import '../isbn.mjs';
import '../music.mjs';
import '../products-lookup.mjs';
import '../lego.mjs';
import '../games-lookup.mjs';
import '../nature.mjs';
import '../find.mjs';
import '../item-scan.mjs';
import '../collections-captures.mjs';
import { runPush } from './notify.mjs';

let release = null;
try {
  release = JSON.parse(readFileSync(root + 'RELEASE.json', 'utf8'));
} catch {
  /* development checkout without a release manifest */
}

register({
  'GET health': {
    auth: 'none',
    fn: () => ({
      app: 'Rarityfolio',
      edition: 'v2',
      beta: betaEnabled(),
      release: release?.id || 'dev',
      schema: Number(one('PRAGMA user_version').user_version),
    }),
  },
});

// Outgoing notifications run next to V1's wishlist checks (every 5 minutes) in production.
if (process.env.NODE_ENV === 'production' && env('V2') !== 'off') {
  setTimeout(() => runPush().catch(console.error), 120000).unref();
  setInterval(() => runPush().catch(console.error), 300000).unref();
}

export async function v2(req, res, path, q, b, user) {
  const route = routes.get(req.method + ' ' + path);
  if (!route) fail('not_found', 404);
  if (route.auth !== 'none' && !user) fail('login_required', 401);
  if (route.auth === 'member' && !user.password) fail('member_required', 403);
  if (route.auth === 'admin' && !profile(user).admin) fail('forbidden', 403);
  return route.fn({ req, res, q, b, user, u: user?.id || 0 });
}
