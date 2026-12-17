/**
 * Per-country provider pool: fetches JustWatch trending for each selected
 * provider (movie + series where supported) with bounded concurrency,
 * enriches titles via Cinemeta, persists per-provider state to
 * `cache/pools.json` with a TTL, and merges titles across providers.
 */

import { loadCache, saveCache } from '../cache';
import { enqueueAiClassification } from '../ai/worker';
import { PROVIDERS, type MediaType } from '../providers';
import { emitLiveEvent } from '../realtime';
import { fetchMeta, getBasicMeta, type CinemetaMeta } from './cinemeta';
import { getTrending, type TrendingTitle } from './justwatch';

const POOLS_CACHE = 'pools';
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_FETCH_CONCURRENCY = 2;
const DEFAULT_ENRICH_CONCURRENCY = 2;
const DEFAULT_TRENDING_GAP_MS = 180;
const DEFAULT_META_GAP_MS = 250;
const DEFAULT_INLINE_META_CAP = 24;
const DEFAULT_ENRICH_BUDGET_MS = 6000;
const DEFERRED_SAVE_BATCH = 20;

export interface PoolItem {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  genres: string[];
  year?: number;
  imdbRating?: number;
  description?: string;
  country?: string;
  runtime?: string;
  providers: { id: string; rank: number }[];
}

export interface PoolOptions {
  trendingFn?: typeof getTrending;
  metaFn?: typeof fetchMeta;
  ttlMs?: number;
  concurrency?: number;
  /** Minimum interval in ms between consecutive upstream JustWatch / Cinemeta calls. */
  requestGapMs?: number;
  /** Reuse existing enriched metadata from SQLite/cache instead of re-fetching Cinemeta. */
  reuseMeta?: boolean;
  /** Maximum uncached titles to enrich inline via Cinemeta before deferring the rest to background. */
  maxInlineMeta?: number;
  /** Soft time budget (ms) for inline Cinemeta enrichment so Stremio catalog requests never time out. */
  maxEnrichTimeMs?: number;
  /** Whether deferred titles continue enriching in the background (defaults to false under Vitest). */
  backgroundEnrich?: boolean;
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
  description?: string;
  country?: string;
  runtime?: string;
}

interface ProviderEntry {
  timestamp: number;
  items: CachedTitle[];
}

type PoolsCache = Record<string, Record<string, ProviderEntry>>;

/** Paced worker pool: bounds concurrency and spaces out task starts to respect rate limits. */
async function runWithConcurrency<T>(
  tasks: (() => Promise<T>)[],
  limit: number,
  gapMs = 0
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const results = new Array<T>(tasks.length);
  let next = 0;
  let nextSlotAt = Date.now();
  const reserveDelay = (): number => {
    if (gapMs <= 0) return 0;
    const now = Date.now();
    const wait = Math.max(0, nextSlotAt - now);
    nextSlotAt = Math.max(now, nextSlotAt) + gapMs;
    return wait;
  };
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next++;
      const wait = reserveDelay();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      results[index] = await tasks[index]();
    }
  };
  const workers = Math.min(Math.max(1, limit), tasks.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

function collectKnownMeta(cache: PoolsCache): Map<string, CachedTitle> {
  const known = new Map<string, CachedTitle>();
  for (const countryEntries of Object.values(cache)) {
    if (!countryEntries || typeof countryEntries !== 'object') continue;
    for (const entry of Object.values(countryEntries)) {
      if (!entry || !Array.isArray(entry.items)) continue;
      for (const item of entry.items) {
        if (!item?.imdbId) continue;
        const hasUsefulMeta =
          (Array.isArray(item.genres) && item.genres.length > 0) ||
          typeof item.imdbRating === 'number' ||
          typeof item.year === 'number' ||
          Boolean(item.description);
        if (!hasUsefulMeta) continue;
        const key = `${item.type}:${item.imdbId}`;
        if (!known.has(key)) known.set(key, item);
      }
    }
  }
  return known;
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

function buildCachedTitle(title: TrendingTitle, type: MediaType, info: CinemetaMeta): CachedTitle {
  return {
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
    ...(info.description ? { description: info.description } : {}),
    ...(info.country ? { country: info.country } : {}),
    ...(info.runtime ? { runtime: info.runtime } : {}),
  };
}

interface DeferredMetaJob {
  key: string;
  type: MediaType;
  title: TrendingTitle;
  metaFn: typeof fetchMeta;
  gapMs: number;
}

const DEFERRED_KEY = Symbol.for('catalogai.deferredMeta.v1');
type DeferredState = {
  queued: Map<string, DeferredMetaJob>;
  running: boolean;
};

function getDeferredState(): DeferredState {
  const holder = globalThis as { [DEFERRED_KEY]?: DeferredState };
  if (!holder[DEFERRED_KEY]) {
    holder[DEFERRED_KEY] = { queued: new Map(), running: false };
  }
  return holder[DEFERRED_KEY]!;
}

function applyMetaUpdateToCache(
  cache: PoolsCache,
  updates: Map<string, { type: MediaType; title: TrendingTitle; meta: CinemetaMeta }>
): boolean {
  let changed = false;
  for (const countryEntries of Object.values(cache)) {
    if (!countryEntries || typeof countryEntries !== 'object') continue;
    for (const entry of Object.values(countryEntries)) {
      if (!entry || !Array.isArray(entry.items)) continue;
      for (let i = 0; i < entry.items.length; i++) {
        const item = entry.items[i];
        const key = `${item.type}:${item.imdbId}`;
        const update = updates.get(key);
        if (!update) continue;
        entry.items[i] = {
          ...buildCachedTitle(
            { ...update.title, title: item.title, rank: item.rank, posterUrl: item.posterUrl },
            item.type,
            update.meta
          ),
        };
        changed = true;
      }
    }
  }
  return changed;
}

function enqueueDeferredMeta(
  jobs: Array<{ title: TrendingTitle; type: MediaType }>,
  metaFn: typeof fetchMeta,
  gapMs: number
): void {
  const state = getDeferredState();
  for (const { title, type } of jobs) {
    const key = `${type}:${title.imdbId}`;
    if (!state.queued.has(key)) {
      state.queued.set(key, { key, type, title, metaFn, gapMs });
    }
  }
  if (state.running || state.queued.size === 0) return;
  state.running = true;

  void (async () => {
    try {
      while (state.queued.size > 0) {
        const batch = [...state.queued.values()].slice(0, DEFERRED_SAVE_BATCH);
        for (const job of batch) state.queued.delete(job.key);

        const updates = new Map<string, { type: MediaType; title: TrendingTitle; meta: CinemetaMeta }>();
        const toAi: PoolItem[] = [];
        await runWithConcurrency(
          batch.map((job) => async () => {
            let meta: CinemetaMeta | null = null;
            try {
              meta = await job.metaFn(job.title.imdbId, job.type, job.title.title);
            } catch {
              meta = null;
            }
            if (!meta) return;
            updates.set(job.key, { type: job.type, title: job.title, meta });
            toAi.push({
              id: job.title.imdbId,
              type: job.type,
              name: meta.name,
              poster: meta.poster ?? job.title.posterUrl,
              genres: meta.genres,
              year: meta.year,
              imdbRating: meta.imdbRating,
              ...(meta.description ? { description: meta.description } : {}),
              ...(meta.country ? { country: meta.country } : {}),
              ...(meta.runtime ? { runtime: meta.runtime } : {}),
              providers: [],
            });
          }),
          DEFAULT_ENRICH_CONCURRENCY,
          batch[0]?.gapMs ?? DEFAULT_META_GAP_MS
        );

        if (updates.size > 0) {
          const cache = readPoolsCache();
          if (applyMetaUpdateToCache(cache, updates)) {
            saveCache(POOLS_CACHE, cache);
            if (toAi.length > 0) enqueueAiClassification(toAi);
            emitLiveEvent('overview');
          }
        }
      }
    } catch (err) {
      console.error('[pool] background meta enrichment failed:', err instanceof Error ? err.message : err);
    } finally {
      state.running = false;
      if (state.queued.size > 0) enqueueDeferredMeta([], metaFn, gapMs);
    }
  })();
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
    concurrency,
    requestGapMs,
    reuseMeta = true,
    maxInlineMeta,
    maxEnrichTimeMs,
    backgroundEnrich = !Boolean(process.env.VITEST),
    now = Date.now,
  } = options;

  const isMockedOrTest = Boolean(process.env.VITEST) || Boolean(options.metaFn);
  const defaultGapDisabled = Boolean(process.env.VITEST);
  const trendingGapMs = requestGapMs ?? (defaultGapDisabled ? 0 : DEFAULT_TRENDING_GAP_MS);
  const metaGapMs = requestGapMs ?? (defaultGapDisabled ? 0 : DEFAULT_META_GAP_MS);
  const fetchLimit = concurrency ?? DEFAULT_FETCH_CONCURRENCY;
  const enrichLimit = concurrency ?? DEFAULT_ENRICH_CONCURRENCY;
  const inlineCap = maxInlineMeta ?? (isMockedOrTest ? Infinity : DEFAULT_INLINE_META_CAP);
  const enrichBudgetMs =
    maxEnrichTimeMs ?? (isMockedOrTest ? Infinity : DEFAULT_ENRICH_BUDGET_MS);

  const cache = readPoolsCache();
  const knownMeta = reuseMeta ? collectKnownMeta(cache) : new Map<string, CachedTitle>();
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
    fetchLimit,
    trendingGapMs
  );

  // 2. Enrich each unique title once (reuse already-cached metadata first, then
  //    pace Cinemeta lookups to respect upstream rate limits).
  const unique = new Map<string, { title: TrendingTitle; type: MediaType }>();
  for (const result of fetched) {
    if (!result.titles) continue;
    for (const title of result.titles) {
      const key = `${result.type}:${title.imdbId}`;
      const prev = unique.get(key);
      if (!prev || title.rank < prev.title.rank) unique.set(key, { title, type: result.type });
    }
  }

  const enriched = new Map<string, CachedTitle>();
  const toFetch: Array<[string, { title: TrendingTitle; type: MediaType }]> = [];
  for (const entry of unique.entries()) {
    const [key, { title }] = entry;
    const cachedMeta = knownMeta.get(key);
    if (cachedMeta) {
      enriched.set(key, {
        ...cachedMeta,
        title: title.title,
        rank: title.rank,
        posterUrl: title.posterUrl ?? cachedMeta.posterUrl,
        poster: cachedMeta.poster ?? title.posterUrl,
      });
    } else {
      toFetch.push(entry);
    }
  }

  toFetch.sort((a, b) => a[1].title.rank - b[1].title.rank);
  const cappedInline = Number.isFinite(inlineCap) ? Math.max(0, inlineCap) : toFetch.length;
  const inlineToFetch = toFetch.slice(0, cappedInline);
  const deferredMetaJobs: Array<{ title: TrendingTitle; type: MediaType }> = toFetch
    .slice(cappedInline)
    .map(([, entry]) => entry);

  const enrichDeadline = Number.isFinite(enrichBudgetMs) ? Date.now() + enrichBudgetMs : Infinity;
  const fetchedMetaEntries = await runWithConcurrency(
    inlineToFetch.map(([key, { title, type }]) => async (): Promise<[string, CachedTitle]> => {
      if (Date.now() > enrichDeadline) {
        deferredMetaJobs.push({ title, type });
        return [key, buildCachedTitle(title, type, getBasicMeta(title.imdbId, title.title, type))];
      }
      let meta: CinemetaMeta | null = null;
      try {
        meta = await metaFn(title.imdbId, type, title.title);
      } catch {
        meta = null;
      }
      const info = meta ?? getBasicMeta(title.imdbId, title.title, type);
      return [key, buildCachedTitle(title, type, info)];
    }),
    enrichLimit,
    metaGapMs
  );
  for (const [key, item] of fetchedMetaEntries) enriched.set(key, item);
  for (const { title, type } of deferredMetaJobs) {
    const key = `${type}:${title.imdbId}`;
    if (!enriched.has(key)) {
      enriched.set(key, buildCachedTitle(title, type, getBasicMeta(title.imdbId, title.title, type)));
    }
  }

  // 3. Persist refreshed providers (failed fetches keep their old entry; on a
  //    partial failure, previously cached titles of the failed type survive).
  const refined = new Map<string, CachedTitle[]>();
  const succeededProviders = new Set(
    fetched.filter((result) => result.titles !== null).map((result) => result.providerId)
  );
  const failedTypes = new Map<string, Set<MediaType>>();
  for (const result of fetched) {
    if (result.titles !== null) continue;
    const set = failedTypes.get(result.providerId) ?? new Set<MediaType>();
    set.add(result.type);
    failedTypes.set(result.providerId, set);
  }
  for (const providerId of succeededProviders) {
    const failed = failedTypes.get(providerId);
    const preserved = failed
      ? (countryCache[providerId]?.items ?? []).filter((item) => failed.has(item.type))
      : [];
    refined.set(providerId, [...preserved]);
  }
  for (const result of fetched) {
    if (!result.titles) continue;
    const list = refined.get(result.providerId)!;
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
  }
  for (const [providerId, items] of refined) {
    countryCache[providerId] = { timestamp: ts, items };
  }
  if (refined.size > 0) saveCache(POOLS_CACHE, cache);
  if (deferredMetaJobs.length > 0 && backgroundEnrich) {
    enqueueDeferredMeta(deferredMetaJobs, metaFn, metaGapMs);
  }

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
          ...(cached.description ? { description: cached.description } : {}),
          ...(cached.country ? { country: cached.country } : {}),
          ...(cached.runtime ? { runtime: cached.runtime } : {}),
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
      if (!existing.description && cached.description) existing.description = cached.description;
      if (!existing.country && cached.country) existing.country = cached.country;
      if (!existing.runtime && cached.runtime) existing.runtime = cached.runtime;
    }
  }

  return [...merged.values()];
}
