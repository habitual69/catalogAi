import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { GET as getSession } from '@/app/api/dashboard/session/route';
import { POST as setup } from '@/app/api/dashboard/setup/route';
import { POST as login } from '@/app/api/dashboard/login/route';
import { POST as logout } from '@/app/api/dashboard/logout/route';
import { GET as overview } from '@/app/api/dashboard/overview/route';
import { POST as refreshDashboard } from '@/app/api/dashboard/refresh/route';
import { getClassificationMap, resetClassifications } from '@/lib/ai/classificationStore';
import { resetAiWorker } from '@/lib/ai/worker';
import { clearCache } from '@/lib/cache';
import {
  recordCatalogEvent,
  recordLlmEvent,
  resetObservability,
} from '@/lib/observability';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-dash-'));
process.env.CACHE_DIR = tmp;

afterAll(() => {
  delete process.env.DASHBOARD_PASSWORD;
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  resetAiWorker();
  clearCache();
  resetClassifications();
  resetObservability();
  delete process.env.DASHBOARD_PASSWORD;
  delete process.env.AI_API_KEY;
});

const req = (url: string, init?: RequestInit) => new Request(`http://localhost:7800${url}`, init);
const jsonPost = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  req(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const cookieFrom = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

test('first visit requires setup, then registers and authenticates', async () => {
  const before = await (await getSession(req('/api/dashboard/session'))).json();
  expect(before).toEqual({ authenticated: false, mode: 'setup', needsSetup: true });

  const unauth = await overview(req('/api/dashboard/overview'));
  expect(unauth.status).toBe(401);

  const tooShort = await setup(jsonPost('/api/dashboard/setup', { password: '123' }));
  expect(tooShort.status).toBe(400);

  const created = await setup(jsonPost('/api/dashboard/setup', { password: 'secret123' }));
  expect(created.status).toBe(200);
  const cookie = cookieFrom(created);
  expect(cookie).toContain('catalogai_dashboard=');
  expect(created.headers.get('set-cookie')).toContain('HttpOnly');

  const sessionWithCookie = await (
    await getSession(req('/api/dashboard/session', { headers: { cookie } }))
  ).json();
  expect(sessionWithCookie).toEqual({ authenticated: true, mode: 'stored', needsSetup: false });

  const again = await setup(jsonPost('/api/dashboard/setup', { password: 'another123' }));
  expect(again.status).toBe(409);

  const ok = await overview(req('/api/dashboard/overview', { headers: { cookie } }));
  expect(ok.status).toBe(200);
});

test('stored password login rejects wrong passwords and sets a session on success', async () => {
  await setup(jsonPost('/api/dashboard/setup', { password: 'secret123' }));

  const wrong = await login(jsonPost('/api/dashboard/login', { password: 'nope' }));
  expect(wrong.status).toBe(401);

  const ok = await login(jsonPost('/api/dashboard/login', { password: 'secret123' }));
  expect(ok.status).toBe(200);
  const cookie = cookieFrom(ok);
  const session = await (
    await getSession(req('/api/dashboard/session', { headers: { cookie } }))
  ).json();
  expect(session.authenticated).toBe(true);

  const tampered = `${cookie.slice(0, -2)}xx`;
  const badSession = await (
    await getSession(req('/api/dashboard/session', { headers: { cookie: tampered } }))
  ).json();
  expect(badSession.authenticated).toBe(false);

  const loggedOut = await logout(req('/api/dashboard/logout', { method: 'POST' }));
  expect(loggedOut.headers.get('set-cookie')).toContain('Max-Age=0');
});

test('DASHBOARD_PASSWORD overrides setup and authenticates via env', async () => {
  process.env.DASHBOARD_PASSWORD = 'env-password-1';
  const session = await (await getSession(req('/api/dashboard/session'))).json();
  expect(session).toEqual({ authenticated: false, mode: 'env', needsSetup: false });

  const setupAttempt = await setup(jsonPost('/api/dashboard/setup', { password: 'secret123' }));
  expect(setupAttempt.status).toBe(409);

  const wrong = await login(jsonPost('/api/dashboard/login', { password: 'secret123' }));
  expect(wrong.status).toBe(401);

  const ok = await login(jsonPost('/api/dashboard/login', { password: 'env-password-1' }));
  expect(ok.status).toBe(200);
  const cookie = cookieFrom(ok);
  const auth = await (
    await getSession(req('/api/dashboard/session', { headers: { cookie } }))
  ).json();
  expect(auth.authenticated).toBe(true);
  expect(auth.mode).toBe('env');
});

test('overview exposes AI status, provenance events and classification stats', async () => {
  await setup(jsonPost('/api/dashboard/setup', { password: 'secret123' }));
  const cookie = cookieFrom(await login(jsonPost('/api/dashboard/login', { password: 'secret123' })));

  const classificationMap = getClassificationMap();
  classificationMap.set('tt1', { categories: ['Action'], source: 'llm', ts: 1 });
  classificationMap.set('tt2', { categories: ['Drama'], source: 'classifier', ts: 2 });
  classificationMap.set('tt3', { categories: ['Comedy'], source: 'llm', ts: 3 });
  recordLlmEvent({
    ts: 100,
    ok: true,
    provider: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1',
    titles: 2,
    updated: 2,
    durationMs: 850,
    prompt: 'SYSTEM PROMPT SENT',
    criteria: 'Prefer popular movies',
    temperature: 0.2,
    batchSize: 2,
    input: [{ id: 'tt1', name: 'Title One', rating: 8.1, genres: ['Action'] }],
    output: [{ id: 'tt1', name: 'Title One', categories: ['Action'], score: 88 }],
  });
  recordLlmEvent({
    ts: 200,
    ok: false,
    provider: 'openai',
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1',
    titles: 40,
    updated: 0,
    durationMs: 1200,
    error: 'HTTP 429',
  });
  recordCatalogEvent({
    ts: 300,
    catalogId: 'ai-trending',
    type: 'movie',
    country: 'US',
    providers: ['nfx', 'dnp'],
    rowKind: 'trending',
    source: 'ratings',
    itemCount: 10,
    aiCount: 0,
    classifierCount: 0,
    aiActive: false,
    durationMs: 20,
  });
  recordCatalogEvent({
    ts: 400,
    catalogId: 'ai-action',
    type: 'movie',
    country: 'US',
    providers: ['nfx'],
    rowKind: 'genre',
    source: 'mixed',
    itemCount: 5,
    aiCount: 2,
    classifierCount: 3,
    aiActive: true,
    provider: 'openai',
    model: 'gpt-4o-mini',
    durationMs: 35,
  });

  const res = await overview(req('/api/dashboard/overview', { headers: { cookie } }));
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const data = await res.json();
  expect(data.ai).toMatchObject({
    providerName: 'OpenAI',
    active: false,
    hasApiKey: false,
    requiresKey: true,
    temperature: 0.2,
    batchSize: 20,
    timeoutMs: 30000,
  });
  expect(data.ai.curationPrompt).toContain('IMDb ratings');
  expect(data.classifications).toEqual({ total: 3, llm: 2, classifier: 1 });
  expect(data.indexStats).toMatchObject({
    scoredTitles: 0,
    avgScore: null,
    topCategories: expect.arrayContaining([expect.objectContaining({ category: 'Action', count: 1 })]),
  });
  expect(data.catalogStats).toMatchObject({
    sampleSize: 2,
    avgLatencyMs: 28,
    avgItemsPerRequest: 8,
    sources: { ai: 0, mixed: 1, classifier: 0, ratings: 1, empty: 0 },
  });
  expect(data.worker).toEqual({ queued: 0, running: false, pendingRetry: 0 });
  expect(data.totals).toEqual({
    catalogRequests: 2,
    catalogErrors: 0,
    itemsServed: 15,
    llmCalls: 2,
    llmSuccesses: 1,
    llmFailures: 1,
  });
  // Newest first
  expect(data.recentCatalogs.map((e: { catalogId: string }) => e.catalogId)).toEqual([
    'ai-action',
    'ai-trending',
  ]);
  expect(data.recentCatalogs[0]).toMatchObject({ source: 'mixed', aiCount: 2, classifierCount: 3 });
  expect(data.recentLlm.map((e: { ts: number }) => e.ts)).toEqual([200, 100]);
  expect(data.recentLlm[0]).toMatchObject({ ok: false, error: 'HTTP 429' });
  expect(data.recentLlm[1]).toMatchObject({
    ok: true,
    prompt: 'SYSTEM PROMPT SENT',
    criteria: 'Prefer popular movies',
    temperature: 0.2,
    batchSize: 2,
    input: [{ id: 'tt1', name: 'Title One', rating: 8.1, genres: ['Action'] }],
    output: [{ id: 'tt1', name: 'Title One', categories: ['Action'], score: 88 }],
  });

  const unauthRefresh = await refreshDashboard(
    jsonPost('/api/dashboard/refresh', { refreshCatalogs: false })
  );
  expect(unauthRefresh.status).toBe(401);

  const authRefresh = await refreshDashboard(
    new Request('http://localhost:7800/api/dashboard/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ refreshCatalogs: false }),
    })
  );
  expect(authRefresh.status).toBe(200);
  const refreshData = await authRefresh.json();
  expect(refreshData.ok).toBe(true);
  expect(refreshData.overview).toBeDefined();
});
