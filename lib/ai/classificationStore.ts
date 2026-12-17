/**
 * Shared, persistent classification cache ("database") for both the request
 * path and the background AI worker. Stored in memory on globalThis (shared
 * across route bundles) and persisted to `cache/classifications.json`.
 *
 * Entries carry provenance (`llm` vs `classifier`), optional AI recommendation
 * score and retry metadata so the same titles are never sent to the model
 * repeatedly.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Classification } from './index';
import { cacheDir, loadCache, saveCache } from '../cache';
import {
  dbClearClassifications,
  dbClearRetryCooldowns,
  dbLoadClassifications,
  dbSaveClassifications,
  getSyncMtime,
} from '../db';
import { emitLiveEvent } from '../realtime';

const CACHE_NAME = 'classifications';
const STORE_KEY = Symbol.for('catalogai.classifications.v1');

interface Store {
  map: Map<string, Classification>;
  version: number;
  dir: string;
  mtimeMs: number;
}

type Holder = { [STORE_KEY]?: Store };

function stripLegacyTokenSaverSkips(map: Map<string, Classification>): boolean {
  const maxValidRetryAt = Date.now() + 24 * 60 * 60 * 1000;
  let changed = false;
  for (const [id, entry] of map) {
    if (entry.source !== 'llm' && entry.aiRetryAfter && entry.aiRetryAfter > maxValidRetryAt) {
      const { aiRetryAfter: _dropped, ...rest } = entry;
      void _dropped;
      map.set(id, rest);
      changed = true;
    }
  }
  return changed;
}

function loadClassifications(): Map<string, Classification> {
  // Ensures any pre-existing or externally written classifications.json is migrated into SQLite first.
  const raw = loadCache<Record<string, unknown>>(CACHE_NAME);
  const fromDb = dbLoadClassifications();
  if (fromDb.size > 0) {
    if (stripLegacyTokenSaverSkips(fromDb)) saveCache(CACHE_NAME, Object.fromEntries(fromDb));
    return fromDb;
  }

  const map = new Map<string, Classification>();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
  for (const [id, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Partial<Classification>;
    if (!Array.isArray(entry.categories)) continue;
    const normalized: Classification = {
      categories: entry.categories,
      source: entry.source === 'llm' ? 'llm' : 'classifier',
      ts: typeof entry.ts === 'number' ? entry.ts : 0,
    };
    if (typeof entry.score === 'number') normalized.score = entry.score;
    if (typeof entry.aiAttemptedAt === 'number') normalized.aiAttemptedAt = entry.aiAttemptedAt;
    if (typeof entry.aiRetryAfter === 'number') normalized.aiRetryAfter = entry.aiRetryAfter;
    map.set(id, normalized);
  }
  stripLegacyTokenSaverSkips(map);
  if (map.size > 0) dbSaveClassifications(map);
  return map;
}

function fileMtimeMs(): number {
  try {
    return fs.statSync(path.join(cacheDir(), `${CACHE_NAME}.json`)).mtimeMs;
  } catch {
    return getSyncMtime(CACHE_NAME) ?? 0;
  }
}

function getStore(): Store {
  const holder = globalThis as Holder;
  const dir = cacheDir();
  const mtimeMs = fileMtimeMs();
  const existing = holder[STORE_KEY];
  if (!existing || existing.dir !== dir) {
    holder[STORE_KEY] = { map: loadClassifications(), version: existing ? existing.version + 1 : 0, dir, mtimeMs };
  } else if (mtimeMs > 0 && mtimeMs > existing.mtimeMs) {
    existing.map = loadClassifications();
    existing.version += 1;
    existing.mtimeMs = mtimeMs;
  }
  return holder[STORE_KEY]!;
}

export function getClassificationMap(): Map<string, Classification> {
  return getStore().map;
}

export function getClassificationsVersion(): number {
  return getStore().version;
}

export function touchClassifications(): void {
  getStore().version += 1;
  emitLiveEvent('classifications');
  emitLiveEvent('overview');
}

export function saveClassifications(): void {
  const store = getStore();
  saveCache(CACHE_NAME, Object.fromEntries(store.map));
  store.mtimeMs = fileMtimeMs();
}

/** Clear retry cooldowns on unclassified/fallback titles without touching LLM classifications. */
export function clearRetryCooldowns(): void {
  const store = getStore();
  let changed = false;
  for (const [id, entry] of store.map) {
    if (entry.source === 'llm' || !entry.aiRetryAfter) continue;
    const { aiRetryAfter: _dropped, ...rest } = entry;
    void _dropped;
    store.map.set(id, rest);
    changed = true;
  }
  const dbChanges = dbClearRetryCooldowns();
  if (changed || dbChanges > 0) {
    store.version += 1;
    saveCache(CACHE_NAME, Object.fromEntries(store.map));
    store.mtimeMs = fileMtimeMs();
    emitLiveEvent('overview');
  }
}

/** Clear the in-memory cache, SQLite classifications table, and disk snapshot. */
export function resetClassifications(): void {
  const store = getStore();
  store.map.clear();
  store.version += 1;
  dbClearClassifications();
  saveCache(CACHE_NAME, {});
  store.mtimeMs = fileMtimeMs();
  emitLiveEvent('classifications');
  emitLiveEvent('overview');
}
