import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as fetchModels } from '@/app/api/ai-config/models/route';
import { POST as saveSettings } from '@/app/api/ai-config/route';
import { GET as getHealth } from '@/app/api/health/route';
import { GET as getPublicConfig } from '@/app/api/public-config/route';
import {
  getClassificationMap,
  resetClassifications,
  saveClassifications,
} from '@/lib/ai/classificationStore';
import { classifyWithLLMTrace } from '@/lib/ai/llm';
import { AI_PROVIDERS, DEFAULT_PROMPT_TEMPLATE, DEFAULT_RANKING_WEIGHTS } from '@/lib/ai/providers';
import { refreshPoolsAndInvokeAi } from '@/lib/ai/reclassify';
import { loadAiSettings, saveAiSettings } from '@/lib/ai/settings';
import {
  classifyAiError,
  drainAiQueue,
  enqueueAiClassification,
  getAiWorkerPolicy,
  getAiWorkerStatus,
  resetAiWorker,
} from '@/lib/ai/worker';
import { clearCache, saveCache } from '@/lib/cache';
import { getDailyTokensUsed, getObservabilityState, resetObservability } from '@/lib/observability';
import { resolvePublicOrigin } from '@/lib/public-url';
import type { PoolItem } from '@/lib/services/pool';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-prov-tok-'));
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
  delete process.env.PUBLIC_APP_URL;
  delete process.env.NEXT_PUBLIC_APP_URL;
});

afterEach(() => {
  resetAiWorker();
  vi.unstubAllGlobals();
});

test('AI providers include Google Gemini, DeepSeek, Mistral, Cerebras, SambaNova, LM Studio, and CPU-friendly Ollama defaults', () => {
  for (const id of ['google-gemini', 'deepseek', 'mistral', 'cerebras', 'sambanova', 'ollama', 'lm-studio'] as const) {
    expect(AI_PROVIDERS[id]).toBeDefined();
    expect(AI_PROVIDERS[id].baseUrl).toMatch(/^https?:\/\//);
  }
  expect(Object.hasOwn(AI_PROVIDERS, 'antigravity')).toBe(false);
  expect(AI_PROVIDERS.ollama.defaultModel).toBe('qwen2.5:1.5b');
  expect(AI_PROVIDERS.ollama.models).toContain('qwen2.5:0.5b');
});

test('switching providers preserves per-provider API keys/models and keeps existing AI classifications', async () => {
  const postAi = (payload: Record<string, unknown>) =>
    saveSettings(
      new Request('http://localhost:7800/api/ai-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    );

  // Seed an already-classified LLM title and a fallback title sitting in error cooldown.
  const classifications = getClassificationMap();
  classifications.set('ttCachedAi', {
    categories: ['Sci-Fi'],
    source: 'llm',
    score: 94,
    ts: Date.now() - 10_000,
  });
  classifications.set('ttPendingFallback', {
    categories: ['Drama'],
    source: 'classifier',
    ts: Date.now() - 10_000,
    aiRetryAfter: Date.now() + 600_000,
  });
  saveClassifications();

  saveCache('pools', {
    US: {
      nfx: {
        items: [
          { imdbId: 'ttCachedAi', type: 'movie', title: 'Cached Hit', genres: ['Sci-Fi'], imdbRating: 8.5, rank: 1 },
          { imdbId: 'ttPendingFallback', type: 'movie', title: 'Needs AI', genres: [], rank: 2 },
        ],
      },
    },
  });

  await postAi({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    apiKey: 'sk-openai-keep-1234',
  });

  // Switch to Ollama: Ollama must not receive OpenAI's key, yet OpenAI's key/model stay saved.
  const switchedToOllama = await postAi({
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:1.5b',
  });
  expect(switchedToOllama.status).toBe(200);
  const ollamaBody = await switchedToOllama.json();
  expect(ollamaBody.settings.hasApiKey).toBe(false);
  expect(ollamaBody.settings.savedProviders.openai).toMatchObject({
    hasApiKey: true,
    apiKeyHint: '••••1234',
    model: 'gpt-4o',
    baseUrl: 'https://api.openai.com/v1',
  });

  // Existing AI classifications were NOT wiped; only unclassified items are eligible for background AI.
  expect(getClassificationMap().get('ttCachedAi')).toMatchObject({ source: 'llm', score: 94 });
  expect(getClassificationMap().get('ttPendingFallback')?.aiRetryAfter).toBeUndefined();
  expect(getAiWorkerStatus().queued).toBe(1);

  // Saved OpenAI key works automatically when fetching OpenAI models while Ollama is active.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-openai-keep-1234');
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] }),
      };
    })
  );
  const modelsRes = await fetchModels(
    new Request('http://localhost:7800/api/ai-config/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' }),
    })
  );
  expect(modelsRes.status).toBe(200);

  // Switch back to OpenAI without re-entering the API key.
  const backToOpenAi = await postAi({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
  });
  expect(backToOpenAi.status).toBe(200);
  const openAiBody = await backToOpenAi.json();
  expect(openAiBody.settings).toMatchObject({
    provider: 'openai',
    hasApiKey: true,
    apiKeySource: 'saved',
    apiKeyHint: '••••1234',
    active: true,
  });
  expect(loadAiSettings().apiKey).toBe('sk-openai-keep-1234');
});

test('Token Saver uses compact pipe format, auto-caps max_tokens, disables Gemini thinking, and tracks usage', async () => {
  let sentBody: Record<string, unknown> | undefined;
  const fakeFetch = async (_url: string, init: RequestInit) => {
    sentBody = JSON.parse(String(init.body));
    return {
      ok: true,
      async json() {
        return {
          candidates: [{ content: { parts: [{ text: '[["tt1",[12],91]]' }] } }],
          usageMetadata: { promptTokenCount: 42, candidatesTokenCount: 11, totalTokenCount: 53 },
        };
      },
    };
  };

  const traced = await classifyWithLLMTrace(
    [{ id: 'tt1', name: 'Inception', type: 'movie', year: 2010, genres: ['Sci-Fi'], imdbRating: 8.8 }],
    {
      apiKey: 'AIza-test',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      tokenSaver: true,
    },
    fakeFetch
  );

  expect(traced.results.get('tt1')).toEqual({ categories: ['Sci-Fi'], score: 91 });
  expect(traced.usage).toEqual({ promptTokens: 42, completionTokens: 11, totalTokens: 53 });
  const genConfig = sentBody?.generationConfig as {
    maxOutputTokens: number;
    thinkingConfig?: { thinkingBudget: number };
  };
  expect(genConfig.maxOutputTokens).toBe(72);
  expect(genConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
});

test('Token Saver uses compact batches for all titles and enforces daily token budget', async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        choices: [
          {
            message: {
              content: '[["ttObvious",[0],88],["ttUnrated",[6],75]]',
            },
          },
        ],
        usage: { prompt_tokens: 60, completion_tokens: 15, total_tokens: 75 },
      };
    },
  }));
  vi.stubGlobal('fetch', fetchMock);

  saveAiSettings({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://llm.test/v1',
    model: 'gpt-4o-mini',
    maxTitles: 200,
    curationPrompt: 'Prefer good movies',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 1,
    maxOutputTokens: 0,
    batchSize: 20,
    timeoutMs: 30000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: true,
    dailyTokenBudget: 70,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: 'sk-test',
  });

  const ratedMovie: PoolItem = {
    id: 'ttObvious',
    type: 'movie',
    name: 'Clear Action Movie',
    genres: ['Action'],
    imdbRating: 8.1,
    year: 2024,
    providers: [{ id: 'nfx', rank: 1 }],
  };
  const ambiguous: PoolItem = {
    id: 'ttUnrated',
    type: 'movie',
    name: 'Mystery Indie',
    genres: [],
    year: 2024,
    providers: [{ id: 'nfx', rank: 2 }],
  };
  const secondAmbiguous: PoolItem = {
    id: 'ttSecond',
    type: 'movie',
    name: 'Another Indie',
    genres: [],
    year: 2024,
    providers: [{ id: 'nfx', rank: 3 }],
  };

  enqueueAiClassification([ratedMovie, ambiguous]);
  await drainAiQueue();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(getClassificationMap().get('ttObvious')).toMatchObject({ source: 'llm', score: 88 });
  expect(getClassificationMap().get('ttUnrated')?.source).toBe('llm');
  expect(getDailyTokensUsed()).toBe(75);
  expect(getObservabilityState().tokens.total).toBe(75);

  enqueueAiClassification([secondAmbiguous]);
  await drainAiQueue();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('Google Gemini Interactions API supports models/gemini-4-hydrogen with low thinking', async () => {
  let sentUrl = '';
  let sentBody: Record<string, unknown> | undefined;
  const fakeFetch = async (url: string, init: RequestInit) => {
    sentUrl = url;
    sentBody = JSON.parse(String(init.body));
    return {
      ok: true,
      async json() {
        return {
          id: 'int-1',
          status: 'completed',
          steps: [{ role: 'model', content: [{ type: 'text', text: '[["tt1",[12],93]]' }] }],
          usage: { total_input_tokens: 35, total_output_tokens: 10, total_tokens: 45 },
        };
      },
    };
  };

  const traced = await classifyWithLLMTrace(
    [{ id: 'tt1', name: 'Inception', type: 'movie', year: 2010, genres: ['Sci-Fi'], imdbRating: 8.8 }],
    {
      apiKey: 'AIza-test-key',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/interactions',
      model: 'models/gemini-4-hydrogen',
      tokenSaver: true,
    },
    fakeFetch
  );

  expect(sentUrl).toBe('https://generativelanguage.googleapis.com/v1beta/interactions?key=AIza-test-key');
  expect(sentBody?.model).toBe('models/gemini-4-hydrogen');
  expect((sentBody?.generation_config as { thinking_level?: string })?.thinking_level).toBe('low');
  expect(traced.results.get('tt1')).toEqual({ categories: ['Sci-Fi'], score: 93 });
  expect(traced.usage).toEqual({ promptTokens: 35, completionTokens: 10, totalTokens: 45 });
});

test('resolvePublicOrigin, /api/public-config, and /api/health support reverse proxies and Cloudflare Tunnel', async () => {
  const proxiedReq = new Request('http://127.0.0.1:7800/manifest.json', {
    headers: {
      'x-forwarded-host': 'catalog.example.com',
      'x-forwarded-proto': 'https',
    },
  });
  expect(resolvePublicOrigin(proxiedReq)).toBe('https://catalog.example.com');

  const cfReq = new Request('http://127.0.0.1:7800/manifest.json', {
    headers: {
      host: 'tunnel.example.com',
      'cf-visitor': '{"scheme":"https"}',
    },
  });
  expect(resolvePublicOrigin(cfReq)).toBe('https://tunnel.example.com');

  process.env.PUBLIC_APP_URL = 'https://pinned.example.com/';
  const cfgRes = await getPublicConfig(proxiedReq);
  expect(cfgRes.status).toBe(200);
  expect(await cfgRes.json()).toEqual({
    publicUrl: 'https://pinned.example.com',
    detectedOrigin: 'https://pinned.example.com',
    envConfigured: true,
  });

  const healthRes = await getHealth();
  expect(healthRes.status).toBe(200);
  expect(await healthRes.json()).toMatchObject({ ok: true, status: 'healthy' });
});

test('local Ollama worker caps CPU batch size to 8 even in Token Saver mode', async () => {
  const sentBatches: number[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as {
      response_format?: { type: string };
      messages: { content: string }[];
    };
    expect(body.response_format).toEqual({ type: 'json_object' });
    const lines = body.messages[1].content
      .split('\n')
      .filter((line) => line.startsWith('tt'));
    sentBatches.push(lines.length);
    const entries = lines.map((line) => [line.split('|')[0], [0], 85]);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [{ message: { content: JSON.stringify({ r: entries }) } }],
        };
      },
    };
  });
  vi.stubGlobal('fetch', fetchMock);

  saveAiSettings({
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:1.5b',
    maxTitles: 200,
    curationPrompt: 'Prefer popular titles',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 0.96,
    maxOutputTokens: 0,
    batchSize: 20,
    timeoutMs: 30000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: true,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: '',
  });

  const items: PoolItem[] = Array.from({ length: 12 }, (_, idx) => ({
    id: `ttLocal${idx}`,
    type: 'movie',
    name: `Local Movie ${idx}`,
    genres: [],
    year: 2024,
    providers: [{ id: 'nfx', rank: idx }],
  }));

  enqueueAiClassification(items);
  await drainAiQueue();

  expect(sentBatches).toEqual([8, 4]);
  expect(getClassificationMap().get('ttLocal0')).toMatchObject({ source: 'llm', score: 85 });
  expect(getClassificationMap().get('ttLocal11')).toMatchObject({ source: 'llm', score: 85 });
});

test('empty or unparseable AI replies are recorded as failed with rawOutput instead of silent Success', async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        choices: [{ message: { content: '{"unexpected":"empty"}' } }],
      };
    },
  }));
  vi.stubGlobal('fetch', fetchMock);

  saveAiSettings({
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:1.5b',
    maxTitles: 200,
    curationPrompt: 'Prefer good movies',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 0.96,
    maxOutputTokens: 0,
    batchSize: 8,
    timeoutMs: 90000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: true,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: '',
  });

  enqueueAiClassification([
    {
      id: 'ttEmpty1',
      type: 'movie',
      name: 'Empty Test',
      genres: ['Drama'],
      year: 2024,
      providers: [{ id: 'nfx', rank: 1 }],
    },
  ]);
  await drainAiQueue();

  const last = getObservabilityState().recentLlm[0];
  expect(last).toMatchObject({
    ok: false,
    updated: 0,
    rawOutput: '{"unexpected":"empty"}',
  });
  expect(last.error).toContain('0 valid items');
});

test('AI worker enforces inter-batch rate-limit gap and pauses immediately on HTTP 429', async () => {
  process.env.AI_BATCH_GAP_MS = '45';
  const callTimestamps: number[] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    callTimestamps.push(Date.now());
    if (callTimestamps.length === 2) {
      return {
        ok: false,
        status: 429,
        headers: { get: (k: string) => (k.toLowerCase() === 'retry-after' ? '3' : null) },
        text: async () => JSON.stringify({ error: { message: 'Rate limit reached' } }),
        json: async () => ({}),
      };
    }
    const body = JSON.parse(String(init.body)) as { messages: { content: string }[] };
    const sent = JSON.parse(body.messages[1].content) as { i: string }[];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify(sent.map((x) => [x.i, [0], 80])) } }],
      }),
    };
  });
  vi.stubGlobal('fetch', fetchMock);

  saveAiSettings({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://llm.test/v1',
    model: 'gpt-4o-mini',
    maxTitles: 200,
    curationPrompt: 'Prefer popular hits',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 1,
    maxOutputTokens: 0,
    batchSize: 2,
    timeoutMs: 30000,
    retryCooldownMs: 1000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: false,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: 'sk-test',
  });

  const items: PoolItem[] = Array.from({ length: 6 }, (_, idx) => ({
    id: `ttRate${idx}`,
    type: 'movie',
    name: `Rate Movie ${idx}`,
    genres: ['Action'],
    year: 2024,
    providers: [{ id: 'nfx', rank: idx }],
  }));

  enqueueAiClassification(items);
  await drainAiQueue();
  delete process.env.AI_BATCH_GAP_MS;

  // Call 1 succeeds, waits >= ~40ms, Call 2 hits 429 -> worker stops immediately (no 3rd call!).
  expect(callTimestamps).toHaveLength(2);
  expect(callTimestamps[1] - callTimestamps[0]).toBeGreaterThanOrEqual(35);
  expect(getClassificationMap().get('ttRate2')?.aiRetryAfter).toBeGreaterThan(Date.now() + 1500);
});

test('HTTP 503 high demand triggers immediate backoff, shrinks batch size, widens interval, and skips upstream pool fetch', async () => {
  expect(classifyAiError(new Error('LLM HTTP 503: experiencing high demand')).kind).toBe('overload');

  process.env.AI_BATCH_GAP_MS = '25';
  const fetchMock = vi.fn(async () => ({
    ok: false,
    status: 503,
    text: async () =>
      JSON.stringify({
        error: { message: 'gemini-flash-lite-latest is currently experiencing high demand' },
      }),
    json: async () => ({}),
  }));
  vi.stubGlobal('fetch', fetchMock);

  saveAiSettings({
    enabled: true,
    provider: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    model: 'models/gemini-flash-lite-latest',
    maxTitles: 200,
    curationPrompt: 'Prefer popular hits',
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 1,
    maxOutputTokens: 0,
    batchSize: 20,
    timeoutMs: 30000,
    retryCooldownMs: 60000,
    unmatchedRetryCooldownMs: 60000,
    backgroundPaused: false,
    tokenSaver: true,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: DEFAULT_RANKING_WEIGHTS,
    providerRowSort: 'rank',
    apiKey: 'AIza-test',
  });

  saveCache('pools', {
    US: {
      nfx: {
        timestamp: 1,
        items: Array.from({ length: 40 }, (_, i) => ({
          imdbId: `ttOverload${i}`,
          type: 'movie',
          title: `Overload ${i}`,
          name: `Overload ${i}`,
          genres: ['Action'],
          rank: i,
        })),
      },
    },
  });

  enqueueAiClassification(
    Array.from({ length: 40 }, (_, i) => ({
      id: `ttOverload${i}`,
      type: 'movie',
      name: `Overload ${i}`,
      genres: ['Action'],
      providers: [{ id: 'nfx', rank: i }],
    }))
  );
  await drainAiQueue();
  delete process.env.AI_BATCH_GAP_MS;

  // Must circuit-break immediately after 1 failing call instead of sending multiple doomed batches.
  expect(fetchMock).toHaveBeenCalledTimes(1);

  const policy = getAiWorkerPolicy();
  expect(policy.lastErrorKind).toBe('overload');
  expect(policy.overloadLevel).toBe(1);
  expect(policy.cooldownUntil).toBeGreaterThan(Date.now());
  // Cloud tokenSaver base batch size 30 shrinks to 15 and 25ms base gap widens to 50ms.
  expect(policy.effectiveBatchSize).toBe(15);

  // Refreshing while in overload cooldown skips upstream pool fetch rather than piling on new titles.
  let poolFetched = false;
  const refreshRes = await refreshPoolsAndInvokeAi({
    refreshCatalogs: true,
    poolFn: async () => {
      poolFetched = true;
      return [];
    },
  });
  expect(poolFetched).toBe(false);
  expect(refreshRes.pausedForAiOverload).toBe(true);
});
