import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  getClassificationMap,
  getClassificationsVersion,
  resetClassifications,
} from '@/lib/ai/classificationStore';
import { DEFAULT_PROMPT_TEMPLATE, DEFAULT_RANKING_WEIGHTS } from '@/lib/ai/providers';
import { loadAiSettings, saveAiSettings } from '@/lib/ai/settings';
import {
  drainAiQueue,
  enqueueAiClassification,
  getAiWorkerStatus,
  resetAiWorker,
} from '@/lib/ai/worker';
import { clearCache } from '@/lib/cache';
import { getObservabilityState, resetObservability } from '@/lib/observability';
import type { PoolItem } from '@/lib/services/pool';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-worker-'));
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
  resetObservability();
  delete process.env.AI_RETRY_MS;
  delete process.env.AI_UNMATCHED_RETRY_MS;
  delete process.env.AI_BATCH_SIZE;
  delete process.env.OPENCODE_SESSION_ID;
  saveAiSettings({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://llm.test/v1',
    model: 'test-model',
    maxTitles: 200,
    curationPrompt: 'Focus on sci-fi and popular well-rated titles',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.35,
    topP: 0.85,
    maxOutputTokens: 512,
    batchSize: 20,
    timeoutMs: 30000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: 'test-key',
  });
});

afterEach(() => {
  resetAiWorker();
  vi.unstubAllGlobals();
});

const poolItem = (id: string, genres: string[], rating = 8): PoolItem => ({
  id,
  type: 'movie',
  name: `Title ${id}`,
  genres,
  imdbRating: rating,
  year: 2024,
  providers: [{ id: 'nfx', rank: 0 }],
});

test('drains queue in the background, caches scores, and never resends classified titles', async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body.temperature).toBe(0.35);
    expect(body.top_p).toBe(0.85);
    expect(body.max_tokens).toBe(512);
    expect(body.messages[0].content).toContain('Focus on sci-fi and popular well-rated titles');
    expect(body.messages[0].content).toContain('0=Action');
    const sent = JSON.parse(body.messages[1].content) as { i: string; g: number[]; r: number }[];
    // Category-grouped order: Action (0), Comedy (3), Drama (6).
    expect(sent.map((t) => t.i)).toEqual(['ttA', 'ttC', 'ttD']);
    expect(sent[0]).toMatchObject({ i: 'ttA', r: 8.5, g: [0] });
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [
            {
              message: {
                content: JSON.stringify([
                  ['ttA', [0], 91],
                  ['ttC', [3], 77],
                  ['ttD', [6], 85],
                ]),
              },
            },
          ],
        };
      },
    };
  });
  vi.stubGlobal('fetch', fetchMock);

  const beforeVersion = getClassificationsVersion();
  const items = [
    poolItem('ttD', ['Drama'], 7.1),
    poolItem('ttC', ['Comedy'], 7.8),
    poolItem('ttA', ['Action'], 8.5),
  ];
  enqueueAiClassification(items);
  await drainAiQueue();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://llm.test/v1/chat/completions');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');

  const map = getClassificationMap();
  expect(map.get('ttA')).toMatchObject({ source: 'llm', score: 91, categories: ['Action'] });
  expect(map.get('ttC')).toMatchObject({ source: 'llm', score: 77, categories: ['Comedy'] });
  expect(map.get('ttD')).toMatchObject({ source: 'llm', score: 85, categories: ['Drama'] });
  expect(getClassificationsVersion()).toBeGreaterThan(beforeVersion);
  expect(getAiWorkerStatus().queued).toBe(0);
  const event = getObservabilityState().recentLlm[0];
  expect(event).toMatchObject({
    ok: true,
    updated: 3,
    titles: 3,
    temperature: 0.35,
    topP: 0.85,
    maxOutputTokens: 512,
    batchSize: 3,
    criteria: 'Focus on sci-fi and popular well-rated titles',
  });
  expect(event.prompt).toContain('Focus on sci-fi and popular well-rated titles');
  expect(event.prompt).toContain('["imdbId",[categoryIndexes],recommendationScore]');
  expect(event.input).toHaveLength(3);
  expect(event.input?.[0]).toMatchObject({ id: 'ttA', name: 'Title ttA', rating: 8.5 });
  expect(event.output).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'ttA', categories: ['Action'], score: 91 }),
      expect.objectContaining({ id: 'ttD', categories: ['Drama'], score: 85 }),
    ])
  );
  const persisted = JSON.parse(fs.readFileSync(path.join(tmp, 'classifications.json'), 'utf8'));
  expect(persisted.ttA).toMatchObject({ source: 'llm', score: 91 });

  // Re-enqueueing the same titles is skipped because they are already LLM-classified.
  enqueueAiClassification(items);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('failed batches enter a retry cooldown and are not resent on every request', async () => {
  process.env.AI_RETRY_MS = '60000';
  const fetchMock = vi.fn(async () => ({
    ok: false,
    status: 503,
    async json() {
      return {};
    },
  }));
  vi.stubGlobal('fetch', fetchMock);

  const item = poolItem('tt1', ['Action'], 8.2);
  enqueueAiClassification([item]);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const map = getClassificationMap();
  const entry = map.get('tt1');
  expect(entry?.source).toBe('classifier');
  expect(entry?.aiRetryAfter).toBeGreaterThan(Date.now());
  expect(getAiWorkerStatus()).toMatchObject({ queued: 1, pendingRetry: 1 });
  expect(getObservabilityState().recentLlm[0]).toMatchObject({ ok: false, error: 'LLM HTTP 503' });

  // A new catalog request while cooldown is active must not resend.
  enqueueAiClassification([item]);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('paused background worker holds the queue without calling the AI', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  saveAiSettings({ ...loadAiSettings(), backgroundPaused: true });
  enqueueAiClassification([poolItem('ttP', ['Action'], 8)]);
  await drainAiQueue();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(getAiWorkerStatus()).toMatchObject({ queued: 1, running: false });
});

test('partial model replies are cached as attempted and not resent immediately', async () => {
  process.env.AI_UNMATCHED_RETRY_MS = '60000';
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        choices: [{ message: { content: JSON.stringify([['tt1', [0], 88]]) } }],
      };
    },
  }));
  vi.stubGlobal('fetch', fetchMock);

  const items = [poolItem('tt1', ['Action'], 8.4), poolItem('tt2', ['Comedy'], 7.2)];
  enqueueAiClassification(items);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  const map = getClassificationMap();
  expect(map.get('tt1')).toMatchObject({ source: 'llm', score: 88 });
  expect(map.get('tt2')?.source).toBe('classifier');
  expect(map.get('tt2')?.aiRetryAfter).toBeGreaterThan(Date.now());

  enqueueAiClassification(items);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
