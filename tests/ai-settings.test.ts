import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GET, POST } from '@/app/api/ai-config/route';
import { POST as testConnection } from '@/app/api/ai-config/test/route';
import { DEFAULT_CURATION_PROMPT, DEFAULT_PROMPT_TEMPLATE } from '@/lib/ai/providers';
import { loadAiSettings } from '@/lib/ai/settings';
import { clearCache } from '@/lib/cache';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-ai-'));
const envBefore = { ...process.env };
process.env.CACHE_DIR = tmp;

afterAll(() => {
  process.env = envBefore;
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  clearCache();
  delete process.env.AI_API_KEY;
  delete process.env.AI_BASE_URL;
  delete process.env.AI_MODEL;
  delete process.env.AI_MAX_TITLES;
  delete process.env.AI_ENABLED;
  delete process.env.AI_CURATION_PROMPT;
  delete process.env.AI_PROMPT_TEMPLATE;
  delete process.env.AI_TEMPERATURE;
  delete process.env.AI_TOP_P;
  delete process.env.AI_MAX_OUTPUT_TOKENS;
  delete process.env.AI_BATCH_SIZE;
  delete process.env.AI_TIMEOUT_MS;
  delete process.env.AI_RETRY_MS;
  delete process.env.AI_UNMATCHED_RETRY_MS;
  delete process.env.AI_BACKGROUND_PAUSED;
  delete process.env.AI_TOKEN_SAVER;
  delete process.env.AI_DAILY_TOKEN_BUDGET;
  delete process.env.AI_RANKING_MODE;
  delete process.env.AI_RANKING_WEIGHTS;
  delete process.env.AI_PROVIDER_ROW_SORT;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const post = (body: unknown) =>
  POST(
    new Request('http://localhost:7800/api/ai-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  );

test('GET returns env defaults without exposing a key', async () => {
  const res = await GET();
  const data = await res.json();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(data.settings).toEqual({
    enabled: true,
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    maxTitles: 200,
    curationPrompt: DEFAULT_CURATION_PROMPT,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    temperature: 0.2,
    topP: 1,
    maxOutputTokens: 0,
    batchSize: 20,
    timeoutMs: 30000,
    retryCooldownMs: 300000,
    unmatchedRetryCooldownMs: 21600000,
    backgroundPaused: false,
    tokenSaver: true,
    dailyTokenBudget: 100000,
    rankingMode: 'ai',
    rankingWeights: { ai: 60, rating: 25, popularity: 10, recency: 5 },
    providerRowSort: 'rank',
    hasApiKey: false,
    apiKeySource: 'none',
    apiKeyHint: '',
    active: false,
  });
  expect(JSON.stringify(data)).not.toContain('apiKey"');
});

test('saves and validates recommendation controls (prompt, temperature, batch, timeout)', async () => {
  const base = {
    enabled: true,
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.1',
  };
  const saved = await post({
    ...base,
    curationPrompt: 'Prioritize popular new sci-fi movies and avoid horror.',
    promptTemplate: 'Custom {{categories}} instructions: {{criteria}}',
    temperature: 0.65,
    topP: 0.85,
    maxOutputTokens: 512,
    batchSize: 12,
    timeoutMs: 45000,
    retryCooldownMs: 123000,
    unmatchedRetryCooldownMs: 456000,
    backgroundPaused: true,
    rankingMode: 'blended',
    providerRowSort: 'rating',
    rankingWeights: { ai: 70, rating: 20, popularity: 5, recency: 5 },
  });
  expect(saved.status).toBe(200);
  expect((await saved.json()).settings).toMatchObject({
    curationPrompt: 'Prioritize popular new sci-fi movies and avoid horror.',
    promptTemplate: 'Custom {{categories}} instructions: {{criteria}}',
    temperature: 0.65,
    topP: 0.85,
    maxOutputTokens: 512,
    batchSize: 12,
    timeoutMs: 45000,
    retryCooldownMs: 123000,
    unmatchedRetryCooldownMs: 456000,
    backgroundPaused: true,
    rankingMode: 'blended',
    providerRowSort: 'rating',
    rankingWeights: { ai: 70, rating: 20, popularity: 5, recency: 5 },
  });
  expect(loadAiSettings()).toMatchObject({
    curationPrompt: 'Prioritize popular new sci-fi movies and avoid horror.',
    temperature: 0.65,
    topP: 0.85,
    batchSize: 12,
    timeoutMs: 45000,
    backgroundPaused: true,
    rankingMode: 'blended',
  });

  expect((await post({ ...base, temperature: 2.5 })).status).toBe(400);
  expect((await post({ ...base, temperature: -0.1 })).status).toBe(400);
  expect((await post({ ...base, batchSize: 0 })).status).toBe(400);
  expect((await post({ ...base, batchSize: 51 })).status).toBe(400);
  expect((await post({ ...base, batchSize: 2.5 })).status).toBe(400);
  expect((await post({ ...base, timeoutMs: 4999 })).status).toBe(400);
  expect((await post({ ...base, timeoutMs: 120001 })).status).toBe(400);
  expect((await post({ ...base, curationPrompt: 'x'.repeat(4001) })).status).toBe(400);
  expect((await post({ ...base, promptTemplate: 'x'.repeat(8001) })).status).toBe(400);
  expect((await post({ ...base, topP: 0 })).status).toBe(400);
  expect((await post({ ...base, topP: 1.5 })).status).toBe(400);
  expect((await post({ ...base, maxOutputTokens: -1 })).status).toBe(400);
  expect((await post({ ...base, maxOutputTokens: 8193 })).status).toBe(400);
  expect((await post({ ...base, retryCooldownMs: -1 })).status).toBe(400);
  expect((await post({ ...base, unmatchedRetryCooldownMs: 86400001 })).status).toBe(400);
  expect((await post({ ...base, backgroundPaused: 'yes' })).status).toBe(400);
  expect((await post({ ...base, rankingMode: 'bogus' })).status).toBe(400);
  expect((await post({ ...base, providerRowSort: 'bogus' })).status).toBe(400);
  expect((await post({ ...base, rankingWeights: { ai: -1 } })).status).toBe(400);
  expect((await post({ ...base, rankingWeights: { ai: 0, rating: 0, popularity: 0, recency: 0 } })).status).toBe(400);

  const reset = await post({ ...base, curationPrompt: '   ', promptTemplate: '   ' });
  expect(reset.status).toBe(200);
  const resetSettings = (await reset.json()).settings;
  expect(resetSettings.curationPrompt).toBe(DEFAULT_CURATION_PROMPT);
  expect(resetSettings.promptTemplate).toBe(DEFAULT_PROMPT_TEMPLATE);

  process.env.AI_CURATION_PROMPT = 'Env prompt criteria';
  process.env.AI_TEMPERATURE = '0.9';
  process.env.AI_TOP_P = '0.6';
  process.env.AI_MAX_OUTPUT_TOKENS = '256';
  process.env.AI_BATCH_SIZE = '7';
  process.env.AI_TIMEOUT_MS = '15000';
  process.env.AI_RETRY_MS = '60000';
  process.env.AI_BACKGROUND_PAUSED = 'true';
  process.env.AI_RANKING_MODE = 'popularity';
  process.env.AI_RANKING_WEIGHTS = '50,30,15,5';
  process.env.AI_PROVIDER_ROW_SORT = 'blended';
  clearCache();
  expect(loadAiSettings()).toMatchObject({
    curationPrompt: 'Env prompt criteria',
    temperature: 0.9,
    topP: 0.6,
    maxOutputTokens: 256,
    batchSize: 7,
    timeoutMs: 15000,
    retryCooldownMs: 60000,
    backgroundPaused: true,
    rankingMode: 'popularity',
    rankingWeights: { ai: 50, rating: 30, popularity: 15, recency: 5 },
    providerRowSort: 'blended',
  });
});

test('POST saves provider, key, model and never echoes the key back', async () => {
  const secret = 'gsk_super_secret_1234';
  const res = await post({
    enabled: true,
    provider: 'groq',
    apiKey: secret,
    model: 'llama-3.3-70b-versatile',
    baseUrl: 'https://api.groq.com/openai/v1/',
    maxTitles: 120,
  });
  const text = await res.text();
  expect(res.status).toBe(200);
  expect(text).not.toContain(secret);
  const data = JSON.parse(text);
  expect(data.settings).toMatchObject({
    enabled: true,
    provider: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    maxTitles: 120,
    hasApiKey: true,
    apiKeySource: 'saved',
    apiKeyHint: '••••1234',
    active: true,
  });
  expect(loadAiSettings().apiKey).toBe(secret);

  const savedFile = fs.readFileSync(path.join(tmp, 'ai-settings.json'), 'utf8');
  expect(savedFile).toContain(secret);
});

test('blank apiKey keeps the saved key; clearApiKey removes it', async () => {
  await post({ enabled: true, provider: 'groq', apiKey: 'gsk_keep_me_9999' });
  const keep = await (await post({ model: 'llama-3.1-8b-instant', apiKey: '' })).json();
  expect(keep.settings).toMatchObject({ hasApiKey: true, apiKeyHint: '••••9999', model: 'llama-3.1-8b-instant' });

  // With no server key left, OpenAI cannot be saved as enabled without a key.
  const cleared = await post({ clearApiKey: true, provider: 'openai', enabled: true, model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' });
  expect(cleared.status).toBe(400);
  const clearOff = await post({ clearApiKey: true, provider: 'openai', enabled: false, model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' });
  expect(clearOff.status).toBe(200);
  const data = await clearOff.json();
  expect(data.settings).toMatchObject({ enabled: false, hasApiKey: false, apiKeySource: 'none', active: false });
});

test('keyless provider (Ollama) can be enabled and becomes active', async () => {
  const res = await post({
    enabled: true,
    provider: 'ollama',
    model: 'llama3.1',
    baseUrl: 'http://localhost:11434/v1',
  });
  const data = await res.json();
  expect(res.status).toBe(200);
  expect(data.settings).toMatchObject({ provider: 'ollama', hasApiKey: false, active: true });
});

test('env key is reported as env source and never copied into the settings file', async () => {
  process.env.AI_API_KEY = 'sk-env-only-7777';
  const initial = await (await GET()).json();
  expect(initial.settings).toMatchObject({ hasApiKey: true, apiKeySource: 'env', apiKeyHint: '••••7777', active: true });

  const saved = await post({ model: 'gpt-4o', maxTitles: 50 });
  expect(saved.status).toBe(200);
  const data = await saved.json();
  expect(data.settings).toMatchObject({ model: 'gpt-4o', apiKeySource: 'env', hasApiKey: true, active: true });
  const savedFile = fs.readFileSync(path.join(tmp, 'ai-settings.json'), 'utf8');
  expect(savedFile).not.toContain('sk-env-only-7777');
});

test('POST validates provider, URL, maxTitles and JSON body', async () => {
  expect((await post('{nope')).status).toBe(400);
  expect((await post({ provider: 'bogus' })).status).toBe(400);
  expect((await post({ provider: 'openai', enabled: true, apiKey: '', baseUrl: 'ftp://example.com' })).status).toBe(400);
  expect((await post({ provider: 'openai', enabled: false, baseUrl: 'not a url' })).status).toBe(400);
  expect((await post({ provider: 'ollama', maxTitles: 0 })).status).toBe(400);
  expect((await post({ provider: 'ollama', maxTitles: 99999 })).status).toBe(400);
  // Turning AI off can be saved without a key.
  expect((await post({ provider: 'openai', enabled: false, apiKey: '', baseUrl: 'https://api.openai.com/v1' })).status).toBe(200);
});

test('connection test reports success and provider errors without leaking the key', async () => {
  await post({ enabled: true, provider: 'openai', apiKey: 'sk-test-secret-0000' });

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  const okRes = await (await testConnection()).json();
  expect(okRes.ok).toBe(true);
  expect(okRes.message).toContain('OpenAI');
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-secret-0000');

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Incorrect API key provided' } }),
    }))
  );
  const errRes = await (await testConnection()).json();
  expect(errRes.ok).toBe(false);
  expect(errRes.error).toContain('HTTP 401');
  expect(errRes.error).toContain('Incorrect API key provided');
  expect(JSON.stringify(errRes)).not.toContain('sk-test-secret-0000');
});

test('connection test explains when AI is disabled or missing a key', async () => {
  await post({ enabled: false, provider: 'openai', apiKey: '', baseUrl: 'https://api.openai.com/v1' });
  const disabled = await (await testConnection()).json();
  expect(disabled.ok).toBe(false);
  expect(disabled.error).toMatch(/turned off/i);
});
