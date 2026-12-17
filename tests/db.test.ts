import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { GET as getHealth } from '@/app/api/health/route';
import {
  clearRetryCooldowns,
  getClassificationMap,
  resetClassifications,
} from '@/lib/ai/classificationStore';
import { loadAiSettings } from '@/lib/ai/settings';
import { clearCache, loadCache, saveCache } from '@/lib/cache';
import { dbFilePath, dbStats } from '@/lib/db';
import { getPoolItems } from '@/lib/services/pool';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-db-'));
const envBefore = { ...process.env };
process.env.CACHE_DIR = tmp;

afterAll(() => {
  process.env = envBefore;
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  clearCache();
  resetClassifications();
});

test('migrates existing JSON caches into catalogai.db and serves reads from SQLite alone', async () => {
  fs.writeFileSync(
    path.join(tmp, 'ai-settings.json'),
    JSON.stringify({
      enabled: true,
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:1.5b',
    })
  );
  fs.writeFileSync(
    path.join(tmp, 'classifications.json'),
    JSON.stringify({
      ttAi1: { categories: ['Sci-Fi', 'Thriller'], source: 'llm', score: 92, ts: 1000 },
      ttFallback2: {
        categories: ['Drama'],
        source: 'classifier',
        ts: 1000,
        aiRetryAfter: Date.now() + 60_000,
      },
    })
  );
  fs.writeFileSync(
    path.join(tmp, 'pools.json'),
    JSON.stringify({
      US: {
        nfx: {
          timestamp: Date.now(),
          items: [
            {
              imdbId: 'ttAi1',
              type: 'movie',
              title: 'Interstellar',
              name: 'Interstellar',
              genres: ['Sci-Fi'],
              rank: 0,
            },
          ],
        },
      },
    })
  );

  // Trigger automatic migration on load.
  const settings = loadAiSettings();
  expect(settings.provider).toBe('ollama');
  expect(settings.model).toBe('qwen2.5:1.5b');

  const classMap = getClassificationMap();
  expect(classMap.get('ttAi1')).toMatchObject({ source: 'llm', score: 92 });

  const pool = await getPoolItems('US', ['nfx']);
  expect(pool).toHaveLength(1);
  expect(pool[0]).toMatchObject({ id: 'ttAi1', name: 'Interstellar' });

  expect(fs.existsSync(dbFilePath())).toBe(true);
  expect(dbStats()).toMatchObject({
    classifications: 2,
    llmClassifications: 1,
    poolTitles: 1,
    uniquePoolTitles: 1,
  });

  // Delete the JSON files — SQLite must continue serving settings and pools intact.
  fs.rmSync(path.join(tmp, 'ai-settings.json'));
  fs.rmSync(path.join(tmp, 'pools.json'));
  expect(loadCache<Record<string, unknown>>('ai-settings')).toMatchObject({
    provider: 'ollama',
    model: 'qwen2.5:1.5b',
  });
  const poolFromDb = await getPoolItems('US', ['nfx']);
  expect(poolFromDb).toHaveLength(1);
  expect(poolFromDb[0].name).toBe('Interstellar');

  // clearRetryCooldowns updates only unclassified rows inside SQLite.
  clearRetryCooldowns();
  expect(getClassificationMap().get('ttAi1')).toMatchObject({ source: 'llm', score: 92 });
  expect(getClassificationMap().get('ttFallback2')?.aiRetryAfter).toBeUndefined();

  const healthRes = await getHealth();
  expect(healthRes.status).toBe(200);
  expect(await healthRes.json()).toMatchObject({
    ok: true,
    db: {
      engine: 'sqlite',
      classifications: 2,
      llmClassifications: 1,
      uniquePoolTitles: 1,
    },
  });

  // Explicit KV save + clear works via SQLite.
  saveCache('custom-profiles', [{ id: 'p1', name: 'Test' }]);
  expect(loadCache('custom-profiles')).toEqual([{ id: 'p1', name: 'Test' }]);
  clearCache();
  expect(dbStats()).toMatchObject({
    classifications: 0,
    llmClassifications: 0,
    poolTitles: 0,
    kvEntries: 0,
  });
});
