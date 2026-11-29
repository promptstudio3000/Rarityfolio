import { url, fail } from './db.mjs';

export async function fetchImport(source, request = fetch) {
  const response = await request(url(source), {
    signal: AbortSignal.timeout(30000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) fail('upstream_http_' + response.status, 502);
  if (!/^application\/(?:[\w.+-]+\+)?json\b/i.test(response.headers.get('content-type') || '')) {
    fail('upstream_content_type', 502);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 100 * 1024 * 1024) fail('import_too_large', 413);
    chunks.push(chunk);
  }
  try {
    const rows = JSON.parse(Buffer.concat(chunks).toString());
    if (!Array.isArray(rows)) fail('invalid_import');
    return rows;
  } catch {
    fail('invalid_import');
  }
}
