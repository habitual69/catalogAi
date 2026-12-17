import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { getClassificationMap, resetClassifications, saveClassifications } from '@/lib/ai/classificationStore';
import { enqueueCachedPoolTitles, refreshPoolsAndInvokeAi } from '@/lib/ai/reclassify';
import { DEFAULT_PROMPT_TEMPLATE, DEFAULT_RANKING_WEIGHTS } from '@/lib/ai/providers';
import { saveAiSettings } from '@/lib/ai/settings';
import { getAiWorkerStatus, resetAiWorker } from '@/lib/ai/worker';
import { clearCache, saveCache } from '@/lib/cache';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-reclassify-'));
const envBefore = { ...process.env };
process.env.CACHE_DIR = tmp;

afterAll(() => {
  process.env = envBefore;
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  resetAiWorker();
  clearCache();
  resetClassifications();
});

test('queues every unique title from all cached country/provider pools', () => {
  saveCache('pools', {
    US: {
      nfx: {
        timestamp: 1,
        items: [
          { imdbId: 'tt1', type: 'movie', name: 'Title One', genres: ['Action'], imdbRating: 8.1 },
          { imdbId: 'tt2', type: 'series', name: 'Title Two', genres: ['Drama'] },
        ],
      },
      dnp: {
        timestamp: 1,
        items: [
          { imdbId: 'tt1', type: 'movie', title: 'Duplicate', genres: ['Action'] },
          { imdbId: 'tt3', type: 'movie', name: 'Title Three', genres: ['Comedy'] },
        ],
      },
    },
    GB: {
      nfx: {
        timestamp: 1,
        items: [{ imdbId: 'tt2', type: 'series', name: 'Title Two', genres: ['Drama'] }],
      },
    },
  });

  const count = enqueueCachedPoolTitles();
  expect(count).toBe(3);
  expect(getAiWorkerStatus().queued).toBe(3);
});

test('refreshPoolsAndInvokeAi preserves AI index, pulls new pool titles, and starts background AI', async () => {
  saveAiSettings({
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:1.5b',
    maxTitles: 200,
    curationPrompt: 'Prefer popular hits',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 1,
    maxOutputTokens: 0,
    batchSize: 8,
    timeoutMs: 90000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: false,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: '',
  });

  const classifications = getClassificationMap();
  classifications.set('ttExistingAi', {
    categories: ['Action'],
    source: 'llm',
    score: 90,
    ts: 1000,
  });
  classifications.set('ttOldRetry', {
    categories: ['Drama'],
    source: 'classifier',
    ts: 1000,
    aiRetryAfter: Date.now() + 600_000,
  });
  saveClassifications();

  saveCache('pools', {
    US: {
      nfx: {
        timestamp: 1,
        items: [
          { imdbId: 'ttExistingAi', type: 'movie', title: 'Old Hit', name: 'Old Hit', genres: ['Action'], rank: 0 },
          { imdbId: 'ttOldRetry', type: 'movie', title: 'Retry Me', name: 'Retry Me', genres: ['Drama'], rank: 1 },
        ],
      },
    },
  });

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              r: [
                ['ttOldRetry', [6], 82],
                ['ttBrandNew', [12], 95],
              ],
            }),
          },
        },
      ],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const res = await refreshPoolsAndInvokeAi({
    waitForPools: true,
    poolFn: async (country, providers) => {
      expect(country).toBe('US');
      expect(providers).toEqual(['nfx']);
      const refreshedPools = {
        US: {
          nfx: {
            timestamp: Date.now(),
            items: [
              { imdbId: 'ttExistingAi', type: 'movie', title: 'Old Hit', name: 'Old Hit', genres: ['Action'], rank: 0 },
              { imdbId: 'ttOldRetry', type: 'movie', title: 'Retry Me', name: 'Retry Me', genres: ['Drama'], rank: 1 },
              { imdbId: 'ttBrandNew', type: 'movie', title: 'Brand New Hit', name: 'Brand New Hit', genres: [], rank: 2 },
            ],
          },
        },
      };
      saveCache('pools', refreshedPools);
      return refreshedPools.US.nfx.items.map((item) => ({
        id: item.imdbId,
        type: 'movie',
        name: item.name,
        genres: item.genres,
        providers: [{ id: 'nfx', rank: item.rank }],
      }));
    },
  });

  expect(res.aiActive).toBe(true);
  expect(res.fetchedTitles).toBe(3);

  // Wait briefly for the triggered background drain to finish its mocked batch.
  await new Promise((r) => setTimeout(r, 120));
  vi.unstubAllGlobals();

  const updatedMap = getClassificationMap();
  expect(updatedMap.get('ttExistingAi')).toMatchObject({ source: 'llm', score: 90 });
  expect(updatedMap.get('ttOldRetry')).toMatchObject({ source: 'llm', score: 82 });
  expect(updatedMap.get('ttBrandNew')).toMatchObject({ source: 'llm', score: 95 });
});
