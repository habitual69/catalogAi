/**
 * Per-config row assembly service: filters the country pool to the config's
 * providers, categorizes titles, builds the rows and memoizes the result by
 * config hash (`sha1(JSON.stringify(config))`) with a TTL.
 *
 * Production runs AI classification in the background (`scheduleAi`) so the
 * catalog request only does the deterministic classifier pass and returns
 * immediately. When the background worker updates classifications it bumps
 * the classification version, which invalidates this memo on the next request.
 */

import { createHash } from 'node:crypto';
import { categorizeTitles, type Classification, type LlmAdapter } from './ai/index';
import type { RankingOptions } from './ai/providers';
import type { AddonConfig } from './config';
import { buildRows } from './services/catalogBuilder';
import { getPoolItems, type PoolItem } from './services/pool';
import type { StremioMeta } from './stremio';

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

export interface RowsService {
  getRows(config: AddonConfig): Promise<Record<string, StremioMeta[]>>;
}

export interface RowsServiceOptions {
  poolItems?: typeof getPoolItems;
  categorize?: typeof categorizeTitles;
  classifications?: Map<string, Classification>;
  llm?: LlmAdapter | null;
  maxTitles?: number | (() => number);
  batchSize?: number;
  ttlMs?: number;
  now?: () => number;
  /** Changes whenever the background worker saves new classifications. */
  getVersion?: () => number;
  /** Queue items for background AI classification (fire-and-forget). */
  scheduleAi?: (items: PoolItem[]) => void;
  /** Current ranking mode/weights/provider sort from AI settings. */
  ranking?: () => RankingOptions;
}

export function createRowsService(options: RowsServiceOptions = {}): RowsService {
  const {
    poolItems = getPoolItems,
    categorize = categorizeTitles,
    classifications = new Map<string, Classification>(),
    llm = null,
    maxTitles,
    batchSize,
    ttlMs = DEFAULT_TTL_MS,
    now = Date.now,
    getVersion,
    scheduleAi,
    ranking,
  } = options;

  const memo = new Map<string, { ts: number; version: number; rows: Record<string, StremioMeta[]> }>();

  return {
    async getRows(config) {
      const key = createHash('sha1').update(JSON.stringify(config)).digest('hex');
      const version = getVersion?.() ?? 0;
      const cached = memo.get(key);
      if (cached && cached.version === version && now() - cached.ts < ttlMs) {
        return cached.rows;
      }

      const items = (await poolItems(config.country, config.providers)).filter((item) =>
        item.providers.some((provider) => config.providers.includes(provider.id))
      );
      const resolvedMaxTitles = typeof maxTitles === 'function' ? maxTitles() : maxTitles;
      // With background classification the request path must not await the
      // LLM: it fills missing titles with the deterministic classifier and
      // queues the rest for the worker.
      const result = await categorize(items, {
        cache: classifications,
        llm: scheduleAi ? null : llm,
        maxTitles: resolvedMaxTitles,
        batchSize,
      });
      const rows = buildRows(items, {
        categories: config.categories,
        classifications: result,
        providers: config.providers,
        profiles: config.profiles,
        ranking: ranking?.(),
      });

      if (scheduleAi) {
        try {
          scheduleAi(items);
        } catch (e) {
          console.error('[rows] failed to queue background AI:', e instanceof Error ? e.message : e);
        }
      }

      memo.set(key, { ts: now(), version: getVersion?.() ?? 0, rows });
      return rows;
    },
  };
}
