/**
 * SQLite index & state database stored at `<CACHE_DIR>/catalogai.db`.
 *
 * Uses Node.js built-in `node:sqlite` (`DatabaseSync`) with WAL journaling so
 * catalog pools, AI classifications, profiles, settings, and observability
 * survive restarts with atomic multi-row transactions and indexed lookups.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Classification } from './ai/index';

const DB_POOL_KEY = Symbol.for('catalogai.sqlitePool.v1');

interface DbEntry {
  db: DatabaseSync;
  dbPath: string;
}

type PoolHolder = {
  [DB_POOL_KEY]?: Map<string, DbEntry>;
};

export interface CachedPoolTitleRecord {
  imdbId: string;
  type: 'movie' | 'series';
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

export interface StoredPoolEntry {
  timestamp: number;
  items: CachedPoolTitleRecord[];
}

export type PoolsObject = Record<string, Record<string, StoredPoolEntry>>;

export function cacheDir(): string {
  return process.env.CACHE_DIR || path.join(process.cwd(), 'cache');
}

export function dbFilePath(): string {
  return path.join(cacheDir(), 'catalogai.db');
}

function getPool(): Map<string, DbEntry> {
  const holder = globalThis as PoolHolder;
  if (!holder[DB_POOL_KEY]) holder[DB_POOL_KEY] = new Map();
  return holder[DB_POOL_KEY]!;
}

function initSchema(db: DatabaseSync, transient: boolean): void {
  db.exec(`
    PRAGMA journal_mode = ${transient ? 'DELETE' : 'WAL'};
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS kv_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_meta (
      name TEXT PRIMARY KEY,
      mtime_ms REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS classifications (
      imdb_id TEXT PRIMARY KEY,
      categories TEXT NOT NULL,
      source TEXT NOT NULL,
      score INTEGER,
      ts INTEGER NOT NULL,
      ai_attempted_at INTEGER,
      ai_retry_after INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_classifications_source ON classifications(source);
    CREATE INDEX IF NOT EXISTS idx_classifications_retry ON classifications(ai_retry_after);

    CREATE TABLE IF NOT EXISTS pool_fetches (
      country TEXT NOT NULL,
      provider TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (country, provider)
    );

    CREATE TABLE IF NOT EXISTS pool_titles (
      country TEXT NOT NULL,
      provider TEXT NOT NULL,
      media_type TEXT NOT NULL,
      imdb_id TEXT NOT NULL,
      title TEXT NOT NULL,
      name TEXT NOT NULL,
      genres TEXT NOT NULL,
      poster_url TEXT,
      poster TEXT,
      year INTEGER,
      imdb_rating REAL,
      description TEXT,
      meta_country TEXT,
      runtime TEXT,
      rank INTEGER NOT NULL,
      PRIMARY KEY (country, provider, media_type, imdb_id)
    );
    CREATE INDEX IF NOT EXISTS idx_pool_country_provider ON pool_titles(country, provider);
    CREATE INDEX IF NOT EXISTS idx_pool_imdb ON pool_titles(imdb_id);
  `);
}

function openFreshDb(dir: string, filePath: string, transient: boolean): DatabaseSync {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(filePath);
  initSchema(db, transient);
  return db;
}

/**
 * Execute against `<CACHE_DIR>/catalogai.db`. Production servers keep a pooled
 * WAL connection open; Vitest closes handles immediately after each operation so
 * Windows temporary directory cleanups never fail with EPERM.
 */
function withDb<T>(fn: (db: DatabaseSync) => T): T {
  const dir = path.resolve(/*turbopackIgnore: true*/ cacheDir());
  const filePath = path.join(/*turbopackIgnore: true*/ dir, 'catalogai.db');
  if (process.env.VITEST) {
    const db = openFreshDb(dir, filePath, true);
    try {
      return fn(db);
    } finally {
      db.close();
    }
  }

  const pool = getPool();
  const existing = pool.get(dir);
  if (existing) {
    if (fs.existsSync(existing.dbPath)) return fn(existing.db);
    try {
      existing.db.close();
    } catch {
      // Ignore close error if file was already unlinked externally.
    }
    pool.delete(dir);
  }

  const db = openFreshDb(dir, filePath, false);
  pool.set(dir, { db, dbPath: filePath });
  return fn(db);
}

function withTransaction(db: DatabaseSync, fn: () => void): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection is no longer in a transaction.
    }
    throw err;
  }
}

export function getSyncMtime(name: string): number | null {
  return withDb((db) => {
    const row = db
      .prepare('SELECT mtime_ms FROM sync_meta WHERE name = ?')
      .get(name) as { mtime_ms?: number } | undefined;
    return typeof row?.mtime_ms === 'number' ? row.mtime_ms : null;
  });
}

export function setSyncMtime(name: string, mtimeMs: number): void {
  withDb((db) => {
    db.prepare(
      'INSERT INTO sync_meta (name, mtime_ms) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET mtime_ms = excluded.mtime_ms'
    ).run(name, mtimeMs);
  });
}

export function clearSyncMeta(name?: string): void {
  withDb((db) => {
    if (name) db.prepare('DELETE FROM sync_meta WHERE name = ?').run(name);
    else db.exec('DELETE FROM sync_meta');
  });
}

export function kvGet<T = unknown>(key: string): T | null {
  return withDb((db) => {
    const row = db
      .prepare('SELECT value FROM kv_store WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    if (typeof row?.value !== 'string') return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  });
}

export function kvSet(key: string, value: unknown): void {
  withDb((db) => {
    db.prepare(
      'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run(key, JSON.stringify(value), Date.now());
  });
}

export function kvDelete(key?: string): void {
  withDb((db) => {
    if (key) db.prepare('DELETE FROM kv_store WHERE key = ?').run(key);
    else db.exec('DELETE FROM kv_store');
  });
}

export function dbHasClassifications(): boolean {
  return withDb((db) => {
    const row = db
      .prepare('SELECT COUNT(*) AS count FROM classifications')
      .get() as { count?: number } | undefined;
    return Number(row?.count ?? 0) > 0;
  });
}

export function normalizeClassificationRecord(
  raw: Record<string, unknown>
): Map<string, Classification> {
  const map = new Map<string, Classification>();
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
  return map;
}

export function dbLoadClassifications(): Map<string, Classification> {
  return withDb((db) => {
    const rows = db
      .prepare(
        'SELECT imdb_id, categories, source, score, ts, ai_attempted_at, ai_retry_after FROM classifications'
      )
      .all() as {
      imdb_id: string;
      categories: string;
      source: string;
      score: number | null;
      ts: number;
      ai_attempted_at: number | null;
      ai_retry_after: number | null;
    }[];

    const map = new Map<string, Classification>();
    for (const row of rows) {
      let categories: Classification['categories'];
      try {
        const parsed = JSON.parse(row.categories) as unknown;
        if (!Array.isArray(parsed)) continue;
        categories = parsed as Classification['categories'];
      } catch {
        continue;
      }
      const entry: Classification = {
        categories,
        source: row.source === 'llm' ? 'llm' : 'classifier',
        ts: typeof row.ts === 'number' ? row.ts : 0,
      };
      if (typeof row.score === 'number') entry.score = row.score;
      if (typeof row.ai_attempted_at === 'number') entry.aiAttemptedAt = row.ai_attempted_at;
      if (typeof row.ai_retry_after === 'number') entry.aiRetryAfter = row.ai_retry_after;
      map.set(row.imdb_id, entry);
    }
    return map;
  });
}

export function dbSaveClassifications(map: Map<string, Classification>): void {
  withDb((db) => {
    withTransaction(db, () => {
      db.exec('DELETE FROM classifications');
      const insert = db.prepare(
        'INSERT INTO classifications (imdb_id, categories, source, score, ts, ai_attempted_at, ai_retry_after) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const [id, entry] of map) {
        insert.run(
          id,
          JSON.stringify(entry.categories),
          entry.source === 'llm' ? 'llm' : 'classifier',
          typeof entry.score === 'number' ? Math.round(entry.score) : null,
          typeof entry.ts === 'number' ? entry.ts : 0,
          typeof entry.aiAttemptedAt === 'number' ? entry.aiAttemptedAt : null,
          typeof entry.aiRetryAfter === 'number' ? entry.aiRetryAfter : null
        );
      }
    });
  });
}

export function dbClearRetryCooldowns(): number {
  return withDb((db) => {
    const info = db
      .prepare("UPDATE classifications SET ai_retry_after = NULL WHERE source != 'llm' AND ai_retry_after IS NOT NULL")
      .run();
    return Number(info.changes ?? 0);
  });
}

export function dbClearClassifications(): void {
  withDb((db) => {
    db.exec('DELETE FROM classifications');
  });
}

export function dbHasPoolsData(): boolean {
  return withDb((db) => {
    const row = db
      .prepare('SELECT COUNT(*) AS count FROM pool_fetches')
      .get() as { count?: number } | undefined;
    return Number(row?.count ?? 0) > 0;
  });
}

export function dbLoadPoolsObject(): PoolsObject {
  return withDb((db) => {
    const fetches = db
      .prepare('SELECT country, provider, fetched_at FROM pool_fetches')
      .all() as { country: string; provider: string; fetched_at: number }[];
    const out: PoolsObject = {};
    for (const row of fetches) {
      if (!out[row.country]) out[row.country] = {};
      out[row.country][row.provider] = { timestamp: row.fetched_at, items: [] };
    }

    const titles = db
      .prepare(
        'SELECT country, provider, media_type, imdb_id, title, name, genres, poster_url, poster, year, imdb_rating, description, meta_country, runtime, rank FROM pool_titles ORDER BY rank ASC'
      )
      .all() as {
      country: string;
      provider: string;
      media_type: string;
      imdb_id: string;
      title: string;
      name: string;
      genres: string;
      poster_url: string | null;
      poster: string | null;
      year: number | null;
      imdb_rating: number | null;
      description: string | null;
      meta_country: string | null;
      runtime: string | null;
      rank: number;
    }[];

    for (const row of titles) {
      if (!out[row.country]) out[row.country] = {};
      if (!out[row.country][row.provider]) {
        out[row.country][row.provider] = { timestamp: 0, items: [] };
      }
      let genres: string[] = [];
      try {
        const parsed = JSON.parse(row.genres) as unknown;
        if (Array.isArray(parsed)) genres = parsed.filter((g): g is string => typeof g === 'string');
      } catch {
        genres = [];
      }
      out[row.country][row.provider].items.push({
        imdbId: row.imdb_id,
        type: row.media_type === 'series' ? 'series' : 'movie',
        title: row.title,
        rank: row.rank,
        name: row.name,
        genres,
        ...(row.poster_url ? { posterUrl: row.poster_url } : {}),
        ...(row.poster ? { poster: row.poster } : {}),
        ...(typeof row.year === 'number' ? { year: row.year } : {}),
        ...(typeof row.imdb_rating === 'number' ? { imdbRating: row.imdb_rating } : {}),
        ...(row.description ? { description: row.description } : {}),
        ...(row.meta_country ? { country: row.meta_country } : {}),
        ...(row.runtime ? { runtime: row.runtime } : {}),
      });
    }
    return out;
  });
}

function rowInt(value: number): number {
  return Number.isFinite(value) ? Math.trunc(value) : 0;
}

export function dbSavePoolsObject(pools: unknown): void {
  if (!pools || typeof pools !== 'object' || Array.isArray(pools)) return;
  withDb((db) => {
    withTransaction(db, () => {
      db.exec('DELETE FROM pool_fetches; DELETE FROM pool_titles;');
      const insertFetch = db.prepare(
        'INSERT OR REPLACE INTO pool_fetches (country, provider, fetched_at) VALUES (?, ?, ?)'
      );
      const insertTitle = db.prepare(
        'INSERT OR REPLACE INTO pool_titles (country, provider, media_type, imdb_id, title, name, genres, poster_url, poster, year, imdb_rating, description, meta_country, runtime, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );

      for (const [country, providers] of Object.entries(pools as Record<string, unknown>)) {
        if (!providers || typeof providers !== 'object' || Array.isArray(providers)) continue;
        for (const [provider, entry] of Object.entries(providers as Record<string, unknown>)) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const record = entry as { timestamp?: unknown; items?: unknown };
          const ts = typeof record.timestamp === 'number' ? record.timestamp : 0;
          insertFetch.run(country, provider, ts);
          if (!Array.isArray(record.items)) continue;

          for (const rawItem of record.items) {
            if (!rawItem || typeof rawItem !== 'object') continue;
            const item = rawItem as Partial<CachedPoolTitleRecord>;
            const imdbId = typeof item.imdbId === 'string' ? item.imdbId.trim() : '';
            if (!imdbId) continue;
            const type = item.type === 'series' ? 'series' : 'movie';
            const title = typeof item.title === 'string' ? item.title : imdbId;
            const name = typeof item.name === 'string' && item.name.trim() ? item.name : title;
            const genres = Array.isArray(item.genres)
              ? item.genres.filter((g): g is string => typeof g === 'string')
              : [];
            const rank = typeof item.rank === 'number' ? item.rank : 0;
            insertTitle.run(
              country,
              provider,
              type,
              imdbId,
              title,
              name,
              JSON.stringify(genres),
              typeof item.posterUrl === 'string' ? item.posterUrl : null,
              typeof item.poster === 'string' ? item.poster : null,
              typeof item.year === 'number' ? rowInt(item.year) : null,
              typeof item.imdbRating === 'number' ? item.imdbRating : null,
              typeof item.description === 'string' ? item.description : null,
              typeof item.country === 'string' ? item.country : null,
              typeof item.runtime === 'string' ? item.runtime : null,
              rank
            );
          }
        }
      }
    });
  });
}

export function dbClearPools(): void {
  withDb((db) => {
    db.exec('DELETE FROM pool_fetches; DELETE FROM pool_titles;');
  });
}

export function dbListPoolScopes(): Array<{ country: string; providers: string[] }> {
  return withDb((db) => {
    const rows = db
      .prepare('SELECT country, provider FROM pool_fetches ORDER BY fetched_at DESC')
      .all() as { country: string; provider: string }[];
    const byCountry = new Map<string, string[]>();
    for (const row of rows) {
      const list = byCountry.get(row.country) ?? [];
      if (!list.includes(row.provider)) list.push(row.provider);
      byCountry.set(row.country, list);
    }
    return [...byCountry.entries()].map(([country, providers]) => ({ country, providers }));
  });
}

export function dbStats(): {
  classifications: number;
  llmClassifications: number;
  poolTitles: number;
  uniquePoolTitles: number;
  kvEntries: number;
} {
  return withDb((db) => {
    const cRow = db
      .prepare(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN source = 'llm' THEN 1 ELSE 0 END) AS llm FROM classifications"
      )
      .get() as { total?: number; llm?: number } | undefined;
    const pRow = db
      .prepare('SELECT COUNT(*) AS total, COUNT(DISTINCT imdb_id) AS unique_ids FROM pool_titles')
      .get() as { total?: number; unique_ids?: number } | undefined;
    const kRow = db.prepare('SELECT COUNT(*) AS total FROM kv_store').get() as
      | { total?: number }
      | undefined;
    return {
      classifications: Number(cRow?.total ?? 0),
      llmClassifications: Number(cRow?.llm ?? 0),
      poolTitles: Number(pRow?.total ?? 0),
      uniquePoolTitles: Number(pRow?.unique_ids ?? 0),
      kvEntries: Number(kRow?.total ?? 0),
    };
  });
}
