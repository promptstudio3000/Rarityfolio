// Multi-provider Vision AI client for custom collection scanners (coins, nature, universal items).
// Pokémon card scanning (server/scan-ai.mjs) keeps using server/ollama.mjs directly so nothing in
// Pokémon changes. Here we support:
//   1. Ollama Cloud (OLLAMA_API_KEY, default model kimi-k3 / OLLAMA_VISION_MODEL)
//   2. Google Gemini API (GEMINI_API_KEY, default gemini-2.5-flash / GEMINI_VISION_MODEL; free tier available)
//   3. OpenRouter (OPENROUTER_API_KEY, default OPENROUTER_VISION_MODEL)
// Only Ollama is used unless RARITYFOLIO_VISION_PROVIDER names another one: the AI consent and the
// privacy policy name Ollama as the one recipient of photos, so switching to Gemini or OpenRouter
// needs both texts changed first (data/legal, public/features.js). OpenRouter also needs
// OPENROUTER_VISION_MODEL: its ":free" models may keep prompts for training, never a default here.
import { env } from './env.mjs';
import { extractJson, ollamaJson } from './ollama.mjs';

const ollamaModel = () => process.env.OLLAMA_ITEM_MODEL || process.env.OLLAMA_VISION_MODEL || 'kimi-k3';
const geminiModel = () => process.env.GEMINI_VISION_MODEL || 'gemini-2.5-flash';
const openrouterModel = () => process.env.OPENROUTER_VISION_MODEL || '';

export function activeVisionProvider() {
  if (env('SCAN_AI') === 'off') return null;
  const pref = String(env('VISION_PROVIDER') || 'ollama').toLowerCase();
  const has = {
    ollama: !!process.env.OLLAMA_API_KEY,
    gemini: !!process.env.GEMINI_API_KEY,
    openrouter: !!process.env.OPENROUTER_API_KEY && !!openrouterModel(),
  };
  return has[pref] ? pref : null;
}

export const visionEnabled = () => !!activeVisionProvider();

async function askGemini(system, prompt, images, { fetchImpl = fetch, timeout = 35000, model = geminiModel(), usage = null } = {}) {
  // The key goes in a header, never in the address, which proxies and error logs keep.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts = [
    { text: prompt },
    ...images.map((b64) => ({ inline_data: { mime_type: 'image/jpeg', data: b64 } })),
  ];
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Object.assign(new Error('gemini_http_' + res.status), { status: res.status });
  const data = await res.json();
  usage?.({ model, input: data.usageMetadata?.promptTokenCount ?? null, output: data.usageMetadata?.candidatesTokenCount ?? null });
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return extractJson(text);
}

async function askOpenRouter(system, prompt, images, { fetchImpl = fetch, timeout = 35000, model = openrouterModel(), usage = null } = {}) {
  const res = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY,
      'HTTP-Referer': 'https://rarityfolio.com',
      'X-Title': 'Rarityfolio',
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            ...images.map((b64) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b64 } })),
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Object.assign(new Error('openrouter_http_' + res.status), { status: res.status });
  const data = await res.json();
  usage?.({ model, input: data.usage?.prompt_tokens ?? null, output: data.usage?.completion_tokens ?? null });
  const text = data.choices?.[0]?.message?.content || '';
  return extractJson(text);
}

/**
 * Calls the active Vision AI provider with a system prompt, user prompt and base64 JPEG images,
 * returning the parsed JSON object or null. `usage({ model, input, output })` hears the tokens of
 * every call made (a reply that was no JSON is asked for once more).
 */
export async function visionJson(system, prompt, images, { fetchImpl = fetch, timeout = 35000, model = null, usage = null } = {}) {
  const provider = activeVisionProvider();
  if (!provider) return null;
  if (provider === 'ollama') {
    return ollamaJson(
      model || ollamaModel(),
      [
        { role: 'system', content: system },
        { role: 'user', content: prompt, images },
      ],
      { fetchImpl, timeout, usage },
    );
  }
  if (provider === 'gemini') return askGemini(system, prompt, images, { fetchImpl, timeout, model: model || geminiModel(), usage });
  return askOpenRouter(system, prompt, images, { fetchImpl, timeout, model: model || openrouterModel(), usage });
}
