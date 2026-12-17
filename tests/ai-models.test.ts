import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as saveSettings } from '@/app/api/ai-config/route';
import { POST as listModels } from '@/app/api/ai-config/models/route';
import { providerForBaseUrl } from '@/lib/ai/settings';
import { clearCache } from '@/lib/cache';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-models-'));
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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const list = (body: unknown) =>
  listModels(
    new Request('http://localhost:7800/api/ai-config/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );

const save = (body: unknown) =>
  saveSettings(
    new Request('http://localhost:7800/api/ai-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );

test('cloud provider without a key is rejected before any network call', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const res = await list({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' });
  expect(res.status).toBe(400);
  expect((await res.json()).error).toMatch(/API key/i);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('fetches /models with the entered key, parses ids, dedupes and never echoes the key', async () => {
  const secret = 'sk-live-secret-1234';
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      object: 'list',
      data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }, { id: 'gpt-4o' }, { nope: true }],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const res = await list({ provider: 'openai', baseUrl: 'https://api.openai.com/v1/', apiKey: secret });
  const text = await res.text();
  expect(res.status).toBe(200);
  expect(text).not.toContain(secret);
  const data = JSON.parse(text);
  expect(data.models.map((m: { id: string }) => m.id)).toEqual(['gpt-4o', 'gpt-4o-mini']);

  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://api.openai.com/v1/models');
  expect(init.method).toBe('GET');
  expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${secret}`);
});

test('OpenRouter lists free models first, then paid, each alphabetically', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: 'openai/gpt-4o-mini', pricing: { prompt: '0.00015', completion: '0.0006' } },
          { id: 'z-ai/glm:free', pricing: { prompt: '0', completion: '0' } },
          { id: 'anthropic/claude', pricing: { prompt: '0.003', completion: '0.015' } },
          { id: 'deepseek/deepseek-chat:free', pricing: { prompt: '0', completion: '0' } },
          { id: 'zero/pricing', pricing: { prompt: '0', completion: '0' } },
        ],
      }),
    }))
  );

  const res = await list({
    provider: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: 'sk-or-test',
  });
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.models.map((m: { id: string }) => m.id)).toEqual([
    'deepseek/deepseek-chat:free',
    'z-ai/glm:free',
    'zero/pricing',
    'anthropic/claude',
    'openai/gpt-4o-mini',
  ]);
  expect(data.models.map((m: { free: boolean }) => m.free)).toEqual([true, true, true, false, false]);
});

test('uses a saved key only when provider and base URL match server settings', async () => {
  const savedKey = 'sk-saved-key-9999';
  expect(
    (
      await save({
        enabled: true,
        provider: 'openai',
        apiKey: savedKey,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
      })
    ).status
  ).toBe(200);

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [{ id: 'gpt-4o-mini' }] }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const ok = await list({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' });
  expect(ok.status).toBe(200);
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(init.headers).toMatchObject({ Authorization: `Bearer ${savedKey}` });

  // Switching provider must not send the saved OpenAI key to Groq.
  fetchMock.mockClear();
  const groq = await list({ provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1' });
  expect(groq.status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('local providers like Ollama need no API key and fetch without Authorization', async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      object: 'list',
      data: [{ id: 'llama3.2:latest' }, { id: 'llama3.1:latest' }],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const res = await list({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1/' });
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.models.map((m: { id: string }) => m.id)).toEqual(['llama3.1:latest', 'llama3.2:latest']);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('http://localhost:11434/v1/models');
  expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
});

test('surfaces upstream HTTP errors and invalid model payloads', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Invalid API key' } }),
    }))
  );
  const unauthorized = await list({
    provider: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: 'gsk-bad',
  });
  expect(unauthorized.status).toBe(502);
  const unauthorizedData = await unauthorized.json();
  expect(unauthorizedData.error).toContain('HTTP 401');
  expect(unauthorizedData.error).toContain('Invalid API key');

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json');
      },
    }))
  );
  const invalid = await list({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1' });
  expect(invalid.status).toBe(502);
  expect((await invalid.json()).error).toMatch(/invalid model list/i);

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ models: [{ name: 'mistral' }] }) }))
  );
  const named = await list({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1' });
  expect(named.status).toBe(200);
  expect((await named.json()).models.map((m: { id: string }) => m.id)).toEqual(['mistral']);
});

test('OpenCode Go maps its base URL and uses its dedicated models endpoint', async () => {
  expect(providerForBaseUrl('https://opencode.ai/inference/go/openai/v1/')).toBe('opencode-go');

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      object: 'list',
      data: [
        { id: 'deepseek-v4.1-flash' },
        { id: 'glm-5.3' },
        { id: 'text-embedding-3-small' },
        { id: 'qwen3-embedding-8b' },
        { id: 'jev-1.14' },
        { id: 'gpt-6-luna-decision', type: 'decision' },
        { id: 'gemini-4-argon' },
      ],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const res = await list({
    provider: 'opencode-go',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    apiKey: 'ocg-test-key',
  });
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.models.map((m: { id: string }) => m.id)).toEqual([
    'deepseek-v4.1-flash',
    'gemini-4-argon',
    'glm-5.3',
  ]);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://opencode.ai/inference/go/v1/models');
  const headers = init.headers as Record<string, string>;
  expect(headers.Authorization).toBe('Bearer ocg-test-key');
  expect(headers['x-opencode-session']).toBeTruthy();
  expect(headers['User-Agent']).toBe('catalogAi/2.0');
});

test('validates request shape, provider and base URL', async () => {
  expect((await list({ provider: 'bogus', baseUrl: 'https://x.test/v1' })).status).toBe(400);
  expect((await list({ provider: 'ollama', baseUrl: 'ftp://x.test/v1' })).status).toBe(400);
  expect((await list({ provider: 'ollama', baseUrl: 'nope' })).status).toBe(400);
  const bad = await listModels(
    new Request('http://localhost:7800/api/ai-config/models', { method: 'POST', body: '{' })
  );
  expect(bad.status).toBe(400);
});
