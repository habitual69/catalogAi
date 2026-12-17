import { classify } from './classifier';
import type { Category } from './taxonomy';
import type { LlmDetailedResult, LlmTitle } from './llm';

export interface Classification {
  categories: Category[];
  source: 'classifier' | 'llm';
  ts: number;
  /** AI recommendation score (0-100) when classified by the LLM. */
  score?: number;
  /** Last time this title was sent to the AI (success or failure). */
  aiAttemptedAt?: number;
  /** Do not resend this title before this timestamp. */
  aiRetryAfter?: number;
}

export interface LlmAdapter {
  apiKey: string;
  classify(titles: LlmTitle[]): Promise<Map<string, Category[]>>;
  /** Optional rich variant returning recommendation scores too. */
  classifyDetailed?(titles: LlmTitle[]): Promise<Map<string, LlmDetailedResult>>;
}

export interface CategorizeOptions {
  cache?: Map<string, Classification>;
  llm?: LlmAdapter | null;
  maxTitles?: number;
  batchSize?: number;
  now?: () => number;
}

/**
 * Classify catalog items into canonical categories using a provenance-aware
 * cache: missing entries are filled by the deterministic classifier, then -
 * when an LLM adapter is configured - the oldest non-LLM entries are upgraded
 * in batches. LLM failures are logged per batch and never lose classifier
 * results; entries already marked `source: 'llm'` are never re-classified.
 */
export async function categorizeTitles(
  items: LlmTitle[],
  options: CategorizeOptions = {}
): Promise<Map<string, Classification>> {
  const { cache = new Map(), llm = null, maxTitles = 200, batchSize = 40, now = Date.now } = options;

  for (const item of items) {
    if (!cache.has(item.id)) {
      cache.set(item.id, { categories: classify(item), source: 'classifier', ts: now() });
    }
  }

  if (llm?.apiKey) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const pending = [...cache.entries()]
      .filter(([id, entry]) => entry.source !== 'llm' && byId.has(id))
      .sort((a, b) => a[1].ts - b[1].ts)
      .slice(0, maxTitles);

    for (let i = 0; i < pending.length; i += batchSize) {
      const chunk = pending.slice(i, i + batchSize).map(([id]) => byId.get(id)!);
      try {
        const upgraded = llm.classifyDetailed
          ? await llm.classifyDetailed(chunk)
          : await llm.classify(chunk);
        for (const [id, value] of upgraded) {
          const categories = Array.isArray(value) ? value : value.categories;
          const score = Array.isArray(value) ? undefined : value.score;
          if (Array.isArray(categories) && categories.length > 0) {
            cache.set(id, {
              categories: categories.slice(0, 2),
              source: 'llm',
              ts: now(),
              ...(typeof score === 'number' ? { score } : {}),
            });
          }
        }
      } catch (e) {
        console.error('[ai] LLM batch failed:', e instanceof Error ? e.message : e);
      }
    }
  }

  return cache;
}
