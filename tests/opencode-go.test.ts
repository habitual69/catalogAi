import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { POST as testConnection } from '@/app/api/ai-config/test/route';
import { POST as saveSettings } from '@/app/api/ai-config/route';
import { classifyWithLLM } from '@/lib/ai/llm';
import { opencodeSessionId, providerRequestHeaders } from '@/lib/ai/requestHeaders';
import { clearCache } from '@/lib/cache';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-ocg-'));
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
  delete process.env.AI_ENABLED;
  delete process.env.OPENCODE_SESSION_ID;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('OpenCode Go headers carry a stable session id and a real User-Agent', () => {
  expect(providerRequestHeaders('openai')).toEqual({});
  const first = providerRequestHeaders('opencode-go');
  const second = providerRequestHeaders('opencode-go');
  expect(first['x-opencode-session']).toBe(opencodeSessionId());
  expect(first['x-opencode-session']).toMatch(/^[0-9a-f-]{36}$/i);
  expect(second['x-opencode-session']).toBe(first['x-opencode-session']);
  expect(first['User-Agent']).toMatch(/^catalogAi\//);

  process.env.OPENCODE_SESSION_ID = 'session-override-123';
  expect(providerRequestHeaders('opencode-go')['x-opencode-session']).toBe(
    'session-override-123'
  );
});

test('classifyWithLLM forwards provider headers on chat completions', async () => {
  const fakeFetch = async (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    expect(headers['x-opencode-session']).toBe('sess-1');
    expect(headers['User-Agent']).toBe('catalogAi/2.0');
    expect(headers.Authorization).toBe('Bearer ocg-key');
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: '[{"imdbId":"tt1","categories":["Drama"]}]' } }] };
      },
    };
  };
  const map = await classifyWithLLM(
    [{ id: 'tt1', name: 'A', type: 'movie', genres: [] }],
    {
      apiKey: 'ocg-key',
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      model: 'deepseek-v4.1-flash',
      headers: { 'x-opencode-session': 'sess-1', 'User-Agent': 'catalogAi/2.0' },
    },
    fakeFetch
  );
  expect(map.get('tt1')).toEqual(['Drama']);
});

test('connection test sends OpenCode Go session headers to chat completions', async () => {
  const saved = await saveSettings(
    new Request('http://localhost:7800/api/ai-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: true,
        provider: 'opencode-go',
        baseUrl: 'https://opencode.ai/inference/go/openai/v1',
        model: 'deepseek-v4.1-flash',
        apiKey: 'ocg-test-key',
      }),
    })
  );
  expect(saved.status).toBe(200);

  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: 'OK' } }] }),
  }));
  vi.stubGlobal('fetch', fetchMock);

  const res = await testConnection();
  expect(res.status).toBe(200);
  expect((await res.json()).ok).toBe(true);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
  const headers = init.headers as Record<string, string>;
  expect(headers.Authorization).toBe('Bearer ocg-test-key');
  expect(headers['x-opencode-session']).toBeTruthy();
  expect(headers['User-Agent']).toBe('catalogAi/2.0');
});
