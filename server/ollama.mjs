// Shared Ollama Cloud client used by scan-ai, grade-ai and import-ai.
export const ollamaBase = () => (process.env.OLLAMA_BASE_URL || 'https://ollama.com').replace(/\/+$/, '');

/** Extracts the first JSON object from a model reply (plain, fenced or surrounded by prose). */
export function extractJson(text) {
  const s = String(text ?? '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0,
    quoted = false,
    escaped = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(body.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function ollamaChat(model, messages, { fetchImpl = fetch, timeout = 30000, usage = null } = {}) {
  const res = await fetchImpl(ollamaBase() + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OLLAMA_API_KEY },
    body: JSON.stringify({ model, stream: false, think: false, options: { temperature: 0 }, messages }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Object.assign(new Error('ollama_http_' + res.status), { status: res.status });
  const data = await res.json();
  // Tokens in and out, for a caller that keeps count of what a call cost.
  usage?.({ model, input: data.prompt_eval_count ?? null, output: data.eval_count ?? null });
  return data.message?.content || '';
}

/** Calls Ollama Cloud and parses JSON, retrying once if the model returned non-JSON prose. */
export async function ollamaJson(model, messages, opts = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const json = extractJson(await ollamaChat(model, messages, opts));
    if (json && typeof json === 'object') return json;
  }
  return null;
}
