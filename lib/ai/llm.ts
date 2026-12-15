import { CATEGORIES, type Category } from './taxonomy';
import type { MediaType } from '../providers';

const MAX_CATEGORIES = 2;
const CANONICAL: Set<string> = new Set(CATEGORIES);

export interface LlmTitle {
  id: string;
  name: string;
  type: MediaType;
  year?: number;
  genres: string[];
}

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs?: number;
}

export interface FetchLikeResponse {
  ok: boolean;
  status?: number;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<FetchLikeResponse>;

/**
 * Defensively parse an LLM reply into imdbId -> canonical categories.
 * Extracts the first JSON array from the text (tolerates prose and code
 * fences), drops entries with unknown ids or non-array categories, and keeps
 * at most 2 canonical, deduped categories per title.
 * @param text - raw model output
 * @param validIds - ids the model was allowed to answer for
 */
export function parseLLMResponse(text: string, validIds: Set<string>): Map<string, Category[]> {
  const result = new Map<string, Category[]>();
  if (typeof text !== 'string') return result;

  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return result;

  let entries: unknown;
  try {
    entries = JSON.parse(match[0]);
  } catch {
    return result;
  }
  if (!Array.isArray(entries)) return result;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { imdbId, categories } = entry as { imdbId?: unknown; categories?: unknown };
    if (typeof imdbId !== 'string' || !validIds.has(imdbId) || !Array.isArray(categories)) continue;
    const kept = [...new Set(categories.filter((c): c is Category => CANONICAL.has(c)))].slice(0, MAX_CATEGORIES);
    if (kept.length > 0) result.set(imdbId, kept);
  }
  return result;
}

/**
 * Classify titles via an OpenAI-compatible chat completions endpoint.
 * One POST to `${baseUrl}/chat/completions`; throws on HTTP error so the
 * caller can fall back to deterministic classification.
 */
export async function classifyWithLLM(
  titles: LlmTitle[],
  { apiKey, baseUrl, model, timeoutMs = 30000 }: LlmConfig,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<Map<string, Category[]>> {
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

  const json = (await response.json()) as
    | { choices?: { message?: { content?: string } }[] }
    | null
    | undefined;
  const content = json?.choices?.[0]?.message?.content ?? '';
  return parseLLMResponse(content, new Set(titles.map((t) => t.id)));
}
