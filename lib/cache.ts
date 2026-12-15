/**
 * JSON disk cache under `CACHE_DIR` (default `<cwd>/cache`).
 * Reading and writing never throw: a missing or corrupt file yields null.
 */

import fs from 'node:fs';
import path from 'node:path';

export function cacheDir(): string {
  return process.env.CACHE_DIR || path.join(process.cwd(), 'cache');
}

function cacheFile(name: string): string {
  return path.join(cacheDir(), `${name}.json`);
}

const corruptLogged = new Set<string>();

export function loadCache<T = unknown>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(cacheFile(name), 'utf8')) as T;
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
    fs.mkdirSync(cacheDir(), { recursive: true });
    fs.writeFileSync(cacheFile(name), JSON.stringify(data));
  } catch (e) {
    console.error(`[cache] failed to write ${name}.json:`, e instanceof Error ? e.message : e);
  }
}

export function clearCache(name?: string): void {
  try {
    if (name) {
      fs.rmSync(cacheFile(name), { force: true });
      return;
    }
    if (!fs.existsSync(cacheDir())) return;
    for (const entry of fs.readdirSync(cacheDir())) {
      if (entry.endsWith('.json')) fs.rmSync(path.join(cacheDir(), entry), { force: true });
    }
  } catch (e) {
    console.error(`[cache] failed to clear ${name ?? 'cache'}:`, e instanceof Error ? e.message : e);
  }
}
