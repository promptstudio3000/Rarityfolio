// Route registry of the V2 API. Feature modules call register(); index.mjs dispatches.
export const routes = new Map();
/** table: 'METHOD path' → { auth: none|user|member|admin, fn(ctx) }. fn may write `res` itself. */
export function register(table) {
  for (const [key, route] of Object.entries(table)) {
    if (routes.has(key)) throw new Error('duplicate V2 route ' + key);
    if (!['none', 'user', 'member', 'admin'].includes(route.auth)) throw new Error('auth ' + key);
    routes.set(key, route);
  }
}
