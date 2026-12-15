/**
 * Per-config row assembly service: filters the country pool to the config's
 * providers, categorizes titles, builds the rows and memoizes the result by
 * config hash (`sha1(JSON.stringify(config))`) with a TTL.
 */

import { createHash } from 'node:crypto';
import { categorizeTitles, type Classification, type LlmAdapter } from './ai/index';
import type { AddonConfig } from './config';
import { buildRows } from './services/catalogBuilder';
import { getPoolItems } from './services/pool';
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
  ttlMs?: number;
  now?: () => number;
}

export function createRowsService(options: RowsServiceOptions = {}): RowsService {
  const {
    poolItems = getPoolItems,
    categorize = categorizeTitles,
    classifications = new Map<string, Classification>(),
    llm = null,
    ttlMs = DEFAULT_TTL_MS,
    now = Date.now,
  } = options;

  const memo = new Map<string, { ts: number; rows: Record<string, StremioMeta[]> }>();

  return {
    async getRows(config) {
      const key = createHash('sha1').update(JSON.stringify(config)).digest('hex');
      const cached = memo.get(key);
      if (cached && now() - cached.ts < ttlMs) return cached.rows;

      const items = (await poolItems(config.country, config.providers)).filter((item) =>
        item.providers.some((provider) => config.providers.includes(provider.id))
      );
      const result = await categorize(items, { cache: classifications, llm });
      const rows = buildRows(items, { categories: config.categories, classifications: result });

      memo.set(key, { ts: now(), rows });
      return rows;
    },
  };
}
