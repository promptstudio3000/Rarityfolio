// Demo accounts for testing every collection layer (scripts/seed-demo-accounts.mjs).
// Their ids live in meta 'demo_accounts', so the marker survives without a schema version and the
// remove command finds exactly what the seed created. On a server with real collectors the demo
// accounts stay out of their Market: they are hidden (server/v2/safety.mjs hiddenFor) from every
// viewer who is neither a demo account nor an admin, unless RARITYFOLIO_DEMO_MARKET=public.
import { env } from './env.mjs';
import { one, run } from './db.mjs';

export const DEMO_META = 'demo_accounts';

/** Ids of the demo accounts (empty when no demo was seeded). */
export function demoIds() {
  const raw = one('SELECT value FROM meta WHERE key=?', DEMO_META)?.value;
  if (!raw) return new Set();
  try {
    return new Set(JSON.parse(raw).map(Number).filter(Boolean));
  } catch {
    return new Set();
  }
}
export function saveDemoIds(ids) {
  if (!ids.length) run('DELETE FROM meta WHERE key=?', DEMO_META);
  else
    run(
      'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      DEMO_META,
      JSON.stringify([...new Set(ids)]),
    );
}
/** True when demo offers may show to everyone (a test server); hidden from real collectors otherwise. */
export const demoPublic = () => env('DEMO_MARKET') === 'public';

/** Demo accounts a viewer must not see in the Market: none for demo accounts and admins. */
export function hiddenDemo(viewer = 0) {
  if (demoPublic()) return [];
  const ids = demoIds();
  if (!ids.size || ids.has(viewer)) return [];
  if (viewer && one('SELECT 1 FROM admins WHERE user_id=?', viewer)) return [];
  return [...ids];
}
