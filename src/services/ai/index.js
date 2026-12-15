import { classify } from './classifier.js';

/**
 * Classify catalog items into canonical categories using a provenance-aware
 * cache: missing entries are filled by the deterministic classifier, then -
 * when an LLM adapter is configured - the oldest non-LLM entries are upgraded
 * in batches. LLM failures are logged per batch and never lose classifier
 * results; entries already marked `source: 'llm'` are never re-classified.
 *
 * @param {Array<{ id: string, name?: string, type?: string, genres?: string[], year?: number }>} items
 * @param {{
 *   cache?: Map<string, { categories: string[], source: 'classifier' | 'llm', ts: number }>,
 *   llm?: { apiKey?: string, classify(titles: Array): Promise<Map<string, string[]>> } | null,
 *   maxTitles?: number,
 *   batchSize?: number,
 *   now?: () => number,
 * }} [options]
 * @returns {Promise<Map<string, { categories: string[], source: 'classifier' | 'llm', ts: number }>>}
 */
export async function categorizeTitles(items, options = {}) {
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
      const chunk = pending.slice(i, i + batchSize).map(([id]) => byId.get(id));
      try {
        const upgraded = await llm.classify(chunk);
        for (const [id, categories] of upgraded) {
          if (Array.isArray(categories) && categories.length > 0) {
            cache.set(id, { categories: categories.slice(0, 2), source: 'llm', ts: now() });
          }
        }
      } catch (e) {
        console.error('[ai] LLM batch failed:', e.message);
      }
    }
  }

  return cache;
}
