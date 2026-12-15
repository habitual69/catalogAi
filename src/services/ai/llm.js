import { CATEGORIES } from './taxonomy.js';

const MAX_CATEGORIES = 2;
const CANONICAL = new Set(CATEGORIES);

/**
 * Defensively parse an LLM reply into imdbId -> canonical categories.
 * Extracts the first JSON array from the text (tolerates prose and code
 * fences), drops entries with unknown ids or non-array categories, and keeps
 * at most 2 canonical, deduped categories per title.
 * @param {string} text - raw model output
 * @param {Set<string>} validIds - ids the model was allowed to answer for
 * @returns {Map<string, string[]>}
 */
export function parseLLMResponse(text, validIds) {
  const result = new Map();
  if (typeof text !== 'string') return result;

  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return result;

  let entries;
  try {
    entries = JSON.parse(match[0]);
  } catch {
    return result;
  }
  if (!Array.isArray(entries)) return result;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { imdbId, categories } = entry;
    if (!validIds.has(imdbId) || !Array.isArray(categories)) continue;
    const kept = [...new Set(categories.filter((c) => CANONICAL.has(c)))].slice(0, MAX_CATEGORIES);
    if (kept.length > 0) result.set(imdbId, kept);
  }
  return result;
}

/**
 * Classify titles via an OpenAI-compatible chat completions endpoint.
 * One POST to `${baseUrl}/chat/completions`; throws on HTTP error so the
 * caller can fall back to deterministic classification.
 * @param {Array<{ id: string, name: string, type: string, year?: number, genres?: string[] }>} titles
 * @param {{ apiKey: string, baseUrl: string, model: string, timeoutMs?: number }} options
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<Map<string, string[]>>}
 */
export async function classifyWithLLM(
  titles,
  { apiKey, baseUrl, model, timeoutMs = 30000 },
  fetchImpl = globalThis.fetch
) {
  const system = `You are a movie catalog curator. Assign each title to at most 2 of these categories: ${CATEGORIES.join(', ')}. Reply with strict JSON: [{"imdbId": "...", "categories": ["..."]}]`;
  const user = JSON.stringify(
    titles.map(({ id, name, type, year, genres }) => ({ imdbId: id, title: name, type, year, genres }))
  );

  const response = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) throw new Error(`LLM HTTP ${response.status}`);

  const json = await response.json();
  const content = json?.choices?.[0]?.message?.content ?? '';
  return parseLLMResponse(content, new Set(titles.map((t) => t.id)));
}
