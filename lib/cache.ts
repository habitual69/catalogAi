/**
 * Persistent SQLite-backed cache (`<CACHE_DIR>/catalogai.db`) with seamless
 * legacy JSON migration and JSON snapshot compatibility.
 *
 * Reading and writing never throw: corrupt files or transient errors fall back
 * safely and log a short diagnostic.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  cacheDir,
  clearSyncMeta,
  dbClearClassifications,
  dbClearPools,
  dbHasClassifications,
  dbHasPoolsData,
  dbLoadClassifications,
  dbLoadPoolsObject,
  dbSaveClassifications,
  dbSavePoolsObject,
  getSyncMtime,
  kvDelete,
  kvGet,
  kvSet,
  normalizeClassificationRecord,
  setSyncMtime,
} from './db';

export { cacheDir };

function cacheFile(name: string): string {
  return path.join(cacheDir(), `${name}.json`);
}

function fileMtimeMs(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

const corruptLogged = new Set<string>();

function persistToSqlite(name: string, data: unknown): void {
  if (name === 'pools') {
    dbSavePoolsObject(data);
    return;
  }
  if (name === 'classifications') {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      dbSaveClassifications(normalizeClassificationRecord(data as Record<string, unknown>));
    }
    return;
  }
  kvSet(name, data);
}

function readFromSqlite<T>(name: string): T | null {
  if (name === 'pools') {
    return dbHasPoolsData() ? (dbLoadPoolsObject() as T) : null;
  }
  if (name === 'classifications') {
    return dbHasClassifications() ? (Object.fromEntries(dbLoadClassifications()) as T) : null;
  }
  return kvGet<T>(name);
}

export function loadCache<T = unknown>(name: string): T | null {
  try {
    const filePath = cacheFile(name);
    const mtimeMs = fileMtimeMs(filePath);
    if (mtimeMs > 0) {
      const syncedAt = getSyncMtime(name);
      if (syncedAt === null || mtimeMs > syncedAt + 0.001) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
        persistToSqlite(name, parsed);
        setSyncMtime(name, mtimeMs);
        return parsed;
      }
    }
    return readFromSqlite<T>(name);
  } catch (e) {
    if (e instanceof SyntaxError && !corruptLogged.has(name)) {
      corruptLogged.add(name);
      console.error(`[cache] corrupt ${name}.json, ignoring`);
    }
    return null;
  }
}

export function saveCache(name: string, data: unknown): void {
  try {
    persistToSqlite(name, data);
    const filePath = cacheFile(name);
    fs.mkdirSync(cacheDir(), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data));
    const mtimeMs = fileMtimeMs(filePath);
    if (mtimeMs > 0) setSyncMtime(name, mtimeMs);
  } catch (e) {
    console.error(`[cache] failed to save ${name}:`, e instanceof Error ? e.message : e);
  }
}

export function clearCache(name?: string): void {
  try {
    if (name) {
      kvDelete(name);
      if (name === 'pools') dbClearPools();
      else if (name === 'classifications') dbClearClassifications();
      clearSyncMeta(name);
      fs.rmSync(cacheFile(name), { force: true });
      return;
    }

    kvDelete();
    dbClearPools();
    dbClearClassifications();
    clearSyncMeta();

    const dir = cacheDir();
    if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) return;
    for (const entry of fs.readdirSync(/*turbopackIgnore: true*/ dir)) {
      if (entry.endsWith('.json')) {
        fs.rmSync(path.join(/*turbopackIgnore: true*/ dir, entry), { force: true });
      }
    }
  } catch (e) {
    console.error(`[cache] failed to clear ${name ?? 'cache'}:`, e instanceof Error ? e.message : e);
  }
}
