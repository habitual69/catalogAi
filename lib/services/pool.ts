/**
 * Per-country provider pool: fetches JustWatch trending for each selected
 * provider (movie + series where supported) with bounded concurrency,
 * enriches titles via Cinemeta, persists per-provider state to
 * `cache/pools.json` with a TTL, and merges titles across providers.
 */

import { loadCache, saveCache } from '../cache';
import { PROVIDERS, type MediaType } from '../providers';
import { fetchMeta, getBasicMeta, type CinemetaMeta } from './cinemeta';
import { getTrending, type TrendingTitle } from './justwatch';

const POOLS_CACHE = 'pools';
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_CONCURRENCY = 4;

export interface PoolItem {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  genres: string[];
  year?: number;
  imdbRating?: number;
  providers: { id: string; rank: number }[];
}

export interface PoolOptions {
  trendingFn?: typeof getTrending;
  metaFn?: typeof fetchMeta;
  ttlMs?: number;
  concurrency?: number;
  now?: () => number;
}

/** A JustWatch title with its Cinemeta enrichment already applied. */
interface CachedTitle {
  imdbId: string;
  type: MediaType;
  title: string;
  rank: number;
  posterUrl?: string;
  name: string;
  genres: string[];
  poster?: string;
  year?: number;
  imdbRating?: number;
}

interface ProviderEntry {
  timestamp: number;
  items: CachedTitle[];
}

type PoolsCache = Record<string, Record<string, ProviderEntry>>;

/** Simple worker pool: at most `limit` tasks run at once. */
async function runWithConcurrency<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  const workers = Math.min(Math.max(1, limit), tasks.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

function readPoolsCache(): PoolsCache {
  const raw = loadCache<unknown>(POOLS_CACHE);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as PoolsCache) : {};
}

function isFresh(entry: ProviderEntry | undefined, now: number, ttlMs: number): boolean {
  return (
    !!entry &&
    typeof entry.timestamp === 'number' &&
    Array.isArray(entry.items) &&
    now - entry.timestamp < ttlMs
  );
}

export async function getPoolItems(
  country: string,
  providerIds: string[],
  options: PoolOptions = {}
): Promise<PoolItem[]> {
  const {
    trendingFn = getTrending,
    metaFn = fetchMeta,
    ttlMs = DEFAULT_TTL_MS,
    concurrency = DEFAULT_CONCURRENCY,
    now = Date.now,
  } = options;

  const cache = readPoolsCache();
  const cachedCountry = cache[country];
  const countryCache =
    cachedCountry && typeof cachedCountry === 'object' && !Array.isArray(cachedCountry)
      ? cachedCountry
      : (cache[country] = {});
  const ts = now();

  const validProviders = providerIds.filter((id) => Object.hasOwn(PROVIDERS, id));
  const staleProviders = validProviders.filter((id) => !isFresh(countryCache[id], ts, ttlMs));

  // 1. Fetch trending for each stale provider/type with bounded concurrency.
  interface FetchTask {
    providerId: string;
    type: MediaType;
  }
  interface FetchResult extends FetchTask {
    titles: TrendingTitle[] | null; // null = the fetch failed
  }

  const tasks: FetchTask[] = staleProviders.flatMap((providerId) =>
    PROVIDERS[providerId].types.map((type) => ({ providerId, type }))
  );

  const fetched = await runWithConcurrency(
    tasks.map(({ providerId, type }) => async (): Promise<FetchResult> => {
      try {
        return { providerId, type, titles: await trendingFn({ provider: providerId, type, country }) };
      } catch (e) {
        console.error(
          `[pool] ${providerId}/${type} ${country} failed:`,
          e instanceof Error ? e.message : e
        );
        return { providerId, type, titles: null };
      }
    }),
    concurrency
  );

  // 2. Enrich each unique title once (Cinemeta, basic-meta fallback), bounded.
  const unique = new Map<string, { title: TrendingTitle; type: MediaType }>();
  for (const result of fetched) {
    if (!result.titles) continue;
    for (const title of result.titles) {
      const key = `${result.type}:${title.imdbId}`;
      const prev = unique.get(key);
      if (!prev || title.rank < prev.title.rank) unique.set(key, { title, type: result.type });
    }
  }

  const enriched = new Map(
    await runWithConcurrency(
      [...unique.entries()].map(([key, { title, type }]) => async (): Promise<[string, CachedTitle]> => {
        let meta: CinemetaMeta | null = null;
        try {
          meta = await metaFn(title.imdbId, type, title.title);
        } catch {
          meta = null;
        }
        const info = meta ?? getBasicMeta(title.imdbId, title.title, type);
        return [
          key,
          {
            imdbId: title.imdbId,
            type,
            title: title.title,
            rank: title.rank,
            posterUrl: title.posterUrl,
            name: info.name,
            genres: info.genres,
            poster: info.poster ?? title.posterUrl,
            year: info.year,
            imdbRating: info.imdbRating,
          },
        ];
      }),
      concurrency
    )
  );

  // 3. Persist refreshed providers (failed fetches keep their old entry).
  const refreshed = new Map<string, CachedTitle[]>();
  for (const result of fetched) {
    if (!result.titles) continue;
    const list = refreshed.get(result.providerId) ?? [];
    for (const title of result.titles) {
      const item = enriched.get(`${result.type}:${title.imdbId}`);
      if (!item) continue;
      const existing = list.find((i) => i.type === item.type && i.imdbId === item.imdbId);
      if (existing) {
        if (item.rank < existing.rank) existing.rank = item.rank;
      } else {
        list.push(item);
      }
    }
    refreshed.set(result.providerId, list);
  }
  for (const [providerId, items] of refreshed) {
    countryCache[providerId] = { timestamp: ts, items };
  }
  if (refreshed.size > 0) saveCache(POOLS_CACHE, cache);

  // 4. Merge every selected provider's titles, deduped by `${type}:${id}`.
  const merged = new Map<string, PoolItem>();
  for (const providerId of validProviders) {
    const entry = countryCache[providerId];
    if (!entry || !Array.isArray(entry.items)) continue;
    for (const cached of entry.items) {
      const key = `${cached.type}:${cached.imdbId}`;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, {
          id: cached.imdbId,
          type: cached.type,
          name: cached.name,
          poster: cached.poster,
          genres: [...cached.genres],
          year: cached.year,
          imdbRating: cached.imdbRating,
          providers: [{ id: providerId, rank: cached.rank }],
        });
        continue;
      }
      const evidence = existing.providers.find((p) => p.id === providerId);
      if (evidence) evidence.rank = Math.min(evidence.rank, cached.rank);
      else existing.providers.push({ id: providerId, rank: cached.rank });
      if (!existing.name && cached.name) existing.name = cached.name;
      if (!existing.poster && cached.poster) existing.poster = cached.poster;
      if (existing.genres.length === 0 && cached.genres.length > 0) existing.genres = [...cached.genres];
      if (existing.year === undefined && cached.year !== undefined) existing.year = cached.year;
      if (existing.imdbRating === undefined && cached.imdbRating !== undefined) {
        existing.imdbRating = cached.imdbRating;
      }
    }
  }

  return [...merged.values()];
}
