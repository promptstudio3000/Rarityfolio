// Where the database and its media live, without opening anything. server/db.mjs opens and
// migrates the database on import; tools that only copy it (scripts/manage.mjs backup and
// restore) read the paths from here so a backup never changes the database it copies.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
// Without RARITYFOLIO_DB a local copy keeps using runtime/pokelandia.sqlite from before the rename.
const legacyFile = root + 'runtime/pokelandia.sqlite';
const defaultFile =
  !existsSync(root + 'runtime/rarityfolio.sqlite') && existsSync(legacyFile) ? legacyFile : root + 'runtime/rarityfolio.sqlite';
export const databaseFile = resolve(env('DB') || defaultFile);

/**
 * The folders with files a database refers to, for a database at `file`:
 * - media: item photos and Spacesnaiper captures (RARITYFOLIO_MEDIA, else <db folder>/media),
 * - lots: photos of shared lots, grade-videos: grading proof videos (always <db folder>/media/…).
 * `mediaEnv` overrides RARITYFOLIO_MEDIA ('' = not set) for a restore into another place.
 */
export function mediaDirs(file = databaseFile, mediaEnv = env('MEDIA')) {
  const own = join(dirname(file), 'media');
  return { media: mediaEnv || own, lots: join(own, 'lots'), 'grade-videos': join(own, 'grade-videos') };
}
