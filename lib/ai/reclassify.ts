/**
 * Seed and refresh the background AI worker from the SQLite provider pool
 * cache (`catalogai.db`). Supports both instant background classification of
 * cached sections and live catalog pool refreshes (`ttlMs: 0`) that pull newly
 * trending releases and queue them for AI organization.
 */

import { loadCache } from '../cache';
import { dbListPoolScopes } from '../db';
import { resetDefaultRows } from '../handle';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, type MediaType } from '../providers';
import { emitLiveEvent } from '../realtime';
import { getPoolItems, type PoolItem } from '../services/pool';
import { clearRetryCooldowns, resetClassifications } from './classificationStore';
import { isAiActive, loadAiSettings } from './settings';
import {
  enqueueAiClassification,
  getAiWorkerPolicy,
  getAiWorkerStatus,
  resumeAiWorker,
} from './worker';

interface CachedTitle {
  imdbId?: unknown;
  type?: unknown;
  title?: unknown;
  name?: unknown;
  genres?: unknown;
  poster?: unknown;
  year?: unknown;
  imdbRating?: unknown;
  rank?: unknown;
}

type PoolsCache = Record<string, Record<string, { items?: unknown }>>;

const REFRESH_KEY = Symbol.for('catalogai.poolRefreshInflight.v1');
const LAST_REFRESH_AT_KEY = Symbol.for('catalogai.poolRefreshAt.v1');
const DEFAULT_POOL_REFRESH_COOLDOWN_MS = 60_000;
const DEFAULT_SCOPE_GAP_MS = 1000;

type RefreshHolder = {
  [REFRESH_KEY]?: boolean;
  [LAST_REFRESH_AT_KEY]?: number;
};

export function isRefreshingPools(): boolean {
  return Boolean((globalThis as RefreshHolder)[REFRESH_KEY]);
}

export function enqueueCachedPoolTitles(options: { force?: boolean } = {}): number {
  const raw = loadCache<unknown>('pools');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;

  const unique = new Map<string, PoolItem>();
  for (const providers of Object.values(raw as PoolsCache)) {
    if (!providers || typeof providers !== 'object' || Array.isArray(providers)) continue;
    for (const [providerId, entry] of Object.entries(providers)) {
      const items = entry && typeof entry === 'object' ? entry.items : undefined;
      if (!Array.isArray(items)) continue;
      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = rawItem as CachedTitle;
        const id = typeof item.imdbId === 'string' ? item.imdbId.trim() : '';
        if (!id) continue;
        const rank = typeof item.rank === 'number' ? item.rank : 0;
        const existing = unique.get(id);
        if (existing) {
          existing.providers.push({ id: providerId, rank });
          if (!existing.imdbRating && typeof item.imdbRating === 'number') {
            existing.imdbRating = item.imdbRating;
          }
          continue;
        }
        const type: MediaType = item.type === 'series' ? 'series' : 'movie';
        const name =
          typeof item.name === 'string' && item.name.trim()
            ? item.name
            : typeof item.title === 'string' && item.title.trim()
              ? item.title
              : id;
        const genres = Array.isArray(item.genres)
          ? item.genres.filter((g): g is string => typeof g === 'string')
          : [];
        unique.set(id, {
          id,
          type,
          name,
          poster: typeof item.poster === 'string' ? item.poster : undefined,
          genres,
          year: typeof item.year === 'number' ? item.year : undefined,
          imdbRating: typeof item.imdbRating === 'number' ? item.imdbRating : undefined,
          providers: [{ id: providerId, rank }],
        });
      }
    }
  }

  const items = [...unique.values()];
  if (items.length > 0) enqueueAiClassification(items, { force: options.force ?? true });
  return items.length;
}

export interface RefreshInvokeOptions {
  refreshCatalogs?: boolean;
  forceReclassify?: boolean;
  poolFn?: typeof getPoolItems;
  waitForPools?: boolean;
  poolRefreshCooldownMs?: number;
}

export interface RefreshInvokeResult {
  aiActive: boolean;
  backgroundPaused: boolean;
  seededPoolCount: number;
  queued: number;
  running: boolean;
  pendingRetry: number;
  refreshingPools: boolean;
  throttledPools?: boolean;
  pausedForAiOverload?: boolean;
  nextPoolRefreshInSec?: number;
  fetchedTitles: number;
}

/**
 * Invoke background AI classification immediately on cached titles and
 * optionally fetch newly trending lists from streaming providers in the
 * background (with rate-limit cooldown + scope spacing, and automatic pause
 * when the AI provider is currently in overload/rate-limit backoff) so fresh
 * releases are added and organized gracefully without hammering APIs.
 */
export async function refreshPoolsAndInvokeAi(
  options: RefreshInvokeOptions = {}
): Promise<RefreshInvokeResult> {
  const {
    refreshCatalogs = true,
    forceReclassify = false,
    poolFn = getPoolItems,
    waitForPools = false,
    poolRefreshCooldownMs = process.env.VITEST ? 0 : DEFAULT_POOL_REFRESH_COOLDOWN_MS,
  } = options;

  const settings = loadAiSettings();
  const aiActive = isAiActive(settings);
  const policyBefore = getAiWorkerPolicy();
  const inAiCooldown = policyBefore.cooldownUntil > Date.now();
  const forceRetryNow = !refreshCatalogs;

  if (forceReclassify) {
    resetClassifications();
  } else if (forceRetryNow || !inAiCooldown) {
    clearRetryCooldowns();
  }

  const seededPoolCount = enqueueCachedPoolTitles({ force: forceReclassify });
  if (aiActive && !settings.backgroundPaused) {
    resumeAiWorker({ force: forceRetryNow });
  }

  let fetchedTitles = 0;
  let throttledPools = false;
  let pausedForAiOverload = false;
  let nextPoolRefreshInSec = 0;
  const holder = globalThis as RefreshHolder;

  const runPoolRefresh = async () => {
    if (holder[REFRESH_KEY]) return;
    holder[REFRESH_KEY] = true;
    holder[LAST_REFRESH_AT_KEY] = Date.now();
    emitLiveEvent('overview');
    try {
      const scopes = dbListPoolScopes();
      const targets =
        scopes.length > 0
          ? scopes
          : [{ country: DEFAULT_COUNTRY, providers: [...DEFAULT_PROVIDERS] }];
      const scopeGapMs = process.env.VITEST ? 0 : DEFAULT_SCOPE_GAP_MS;

      for (let i = 0; i < targets.length; i++) {
        const scope = targets[i];
        if (scope.providers.length === 0) continue;
        if (i > 0 && scopeGapMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, scopeGapMs));
        }
        try {
          const items = await poolFn(scope.country, scope.providers, { ttlMs: 0 });
          fetchedTitles += items.length;
        } catch (e) {
          console.error(
            `[refresh] failed to update pool ${scope.country}:`,
            e instanceof Error ? e.message : e
          );
        }
      }

      resetDefaultRows();
      enqueueCachedPoolTitles({ force: forceReclassify });
      if (aiActive && !loadAiSettings().backgroundPaused) {
        resumeAiWorker();
      }
      emitLiveEvent('classifications');
      emitLiveEvent('overview');
    } finally {
      holder[REFRESH_KEY] = false;
      emitLiveEvent('overview');
    }
  };

  if (refreshCatalogs) {
    const elapsed = Date.now() - (holder[LAST_REFRESH_AT_KEY] ?? 0);
    if (!waitForPools && inAiCooldown && seededPoolCount > 0) {
      // AI is backed off due to high demand / rate limit / auth: keep working through
      // already-cached titles with smaller batches instead of fetching more lists.
      pausedForAiOverload = true;
      nextPoolRefreshInSec = Math.max(1, Math.ceil((policyBefore.cooldownUntil - Date.now()) / 1000));
      emitLiveEvent('overview');
    } else if (!waitForPools && poolRefreshCooldownMs > 0 && elapsed < poolRefreshCooldownMs) {
      throttledPools = true;
      nextPoolRefreshInSec = Math.max(1, Math.ceil((poolRefreshCooldownMs - elapsed) / 1000));
      emitLiveEvent('overview');
    } else if (waitForPools) {
      await runPoolRefresh();
    } else if (!holder[REFRESH_KEY]) {
      void runPoolRefresh();
    }
  } else {
    emitLiveEvent('overview');
  }

  const status = getAiWorkerStatus();
  return {
    aiActive,
    backgroundPaused: settings.backgroundPaused,
    seededPoolCount,
    queued: status.queued,
    running: status.running,
    pendingRetry: status.pendingRetry,
    refreshingPools: Boolean(holder[REFRESH_KEY]),
    ...(throttledPools ? { throttledPools } : {}),
    ...(pausedForAiOverload ? { pausedForAiOverload } : {}),
    ...(nextPoolRefreshInSec > 0 ? { nextPoolRefreshInSec } : {}),
    fetchedTitles,
  };
}
