import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { getClassificationMap, resetClassifications } from '@/lib/ai/classificationStore';
import { encodeConfig } from '@/lib/config';
import { handle, type HandleDeps } from '@/lib/handle';
import { DEFAULT_PROVIDERS } from '@/lib/providers';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-handle-'));
process.env.CACHE_DIR = tmp;
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const makeReq = (url: string) => new Request(`http://localhost:7800${url}`);
const cfg = encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action'] });

test('serves the default manifest', async () => {
  const res = await handle(makeReq('/manifest.json'), ['manifest.json']);
  expect(res.status).toBe(200);
  expect((await res.json()).name).toBe('catalogAi');
});

test('catalog without a config segment uses the default config', async () => {
  let seen: Parameters<NonNullable<HandleDeps['getRows']>>[0] | undefined;
  const deps: HandleDeps = {
    getRows: async (config) => {
      seen = config;
      return { 'ai-trending:movie': [{ id: 'tt1', type: 'movie', name: 'X', posterShape: 'poster' }] };
    },
  };
  const res = await handle(makeReq('/catalog/movie/ai-trending.json'), ['catalog', 'movie', 'ai-trending.json'], deps);
  expect(seen?.providers).toEqual(DEFAULT_PROVIDERS);
  expect((await res.json()).metas.length).toBe(1);
});

test('serves the configured manifest', async () => {
  const res = await handle(makeReq(`/${cfg}/manifest.json`), [cfg, 'manifest.json']);
  expect(res.status).toBe(200);
});

test('deps.version overrides the manifest version', async () => {
  const res = await handle(makeReq('/manifest.json'), ['manifest.json'], { version: '9.9.9' });
  expect((await res.json()).version).toBe('9.9.9');
});

test('serves a catalog row and an empty row for unknown ids', async () => {
  const deps: HandleDeps = {
    getRows: async () => ({
      'ai-trending:movie': [{ id: 'tt1', type: 'movie', name: 'X', posterShape: 'poster' }],
    }),
  };
  const ok = await handle(makeReq(`/${cfg}/catalog/movie/ai-trending.json`), [cfg, 'catalog', 'movie', 'ai-trending.json'], deps);
  expect((await ok.json()).metas.length).toBe(1);
  const unknown = await handle(makeReq(`/${cfg}/catalog/movie/nope.json`), [cfg, 'catalog', 'movie', 'nope.json'], deps);
  expect((await unknown.json()).metas).toEqual([]);
});

test('parses the extra segment', async () => {
  const deps: HandleDeps = { getRows: async () => ({}) };
  const res = await handle(makeReq(`/${cfg}/catalog/movie/ai-top/skip=50.json`), [cfg, 'catalog', 'movie', 'ai-top', 'skip=50.json'], deps);
  expect(res.status).toBe(200);
});

test('unknown paths return 404, never hang', async () => {
  const res = await handle(makeReq('/nonsense'), ['nonsense']);
  expect(res.status).toBe(404);
});

test('a failing row service still answers with an empty row', async () => {
  const deps: HandleDeps = {
    getRows: async () => {
      throw new Error('upstream down');
    },
  };
  const res = await handle(makeReq(`/${cfg}/catalog/movie/ai-trending.json`), [cfg, 'catalog', 'movie', 'ai-trending.json'], deps);
  expect(res.status).toBe(200);
  expect((await res.json()).metas).toEqual([]);
});

test('RPDB posters are applied to catalog rows', async () => {
  const rpdbCfg = encodeConfig({ providers: ['nfx'], categories: ['Action'], rpdbKey: 't0-key' });
  const deps: HandleDeps = {
    getRows: async () => ({
      'ai-trending:movie': [{ id: 'tt1', type: 'movie', name: 'X', posterShape: 'poster' }],
    }),
  };
  const res = await handle(makeReq(`/${rpdbCfg}/catalog/movie/ai-trending.json`), [rpdbCfg, 'catalog', 'movie', 'ai-trending.json'], deps);
  const meta = (await res.json()).metas[0];
  expect(meta.poster).toBe('https://api.ratingposterdb.com/t0-key/imdb/poster-default/tt1.jpg');
});

test('JSON responses disable stale caching so AI labels stay fresh', async () => {
  const res = await handle(makeReq('/manifest.json'), ['manifest.json']);
  expect(res.headers.get('content-type')).toBe('application/json');
  expect(res.headers.get('cache-control')).toBe('no-store');
});

test('Stremio responses allow cross-origin fetching', async () => {
  const manifest = await handle(makeReq('/manifest.json'), ['manifest.json']);
  expect(manifest.headers.get('access-control-allow-origin')).toBe('*');
  const notFound = await handle(makeReq('/nonsense'), ['nonsense']);
  expect(notFound.headers.get('access-control-allow-origin')).toBe('*');
});

test('genre catalog rows expose provenance headers for source labeling', async () => {
  resetClassifications();
  const map = getClassificationMap();
  map.set('ttA', { categories: ['Action'], source: 'llm', ts: 1 });
  map.set('ttB', { categories: ['Action'], source: 'classifier', ts: 1 });
  const deps: HandleDeps = {
    getRows: async () => ({
      'ai-action:movie': [
        { id: 'ttA', type: 'movie', name: 'A', posterShape: 'poster' },
        { id: 'ttB', type: 'movie', name: 'B', posterShape: 'poster' },
      ],
    }),
  };
  const res = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-action.json`),
    [cfg, 'catalog', 'movie', 'ai-action.json'],
    deps
  );
  expect(res.status).toBe(200);
  expect(res.headers.get('x-catalog-source')).toBe('mixed');
  expect(res.headers.get('x-ai-items')).toBe('1');
  expect(res.headers.get('x-fallback-items')).toBe('1');
});

test('paginates catalog rows with skip= and reports total items', async () => {
  const many = Array.from({ length: 150 }, (_, index) => ({
    id: `tt${index}`,
    type: 'movie' as const,
    name: `Title ${index}`,
    posterShape: 'poster' as const,
  }));
  const deps: HandleDeps = {
    getRows: async () => ({ 'ai-trending:movie': many }),
  };

  const first = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-trending.json`),
    [cfg, 'catalog', 'movie', 'ai-trending.json'],
    deps
  );
  const firstBody = await first.json();
  expect(firstBody.metas).toHaveLength(100);
  expect(firstBody.metas[0].id).toBe('tt0');
  expect(first.headers.get('x-catalog-skip')).toBe('0');
  expect(first.headers.get('x-catalog-total')).toBe('150');

  const second = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-trending/skip=100.json`),
    [cfg, 'catalog', 'movie', 'ai-trending', 'skip=100.json'],
    deps
  );
  const secondBody = await second.json();
  expect(secondBody.metas).toHaveLength(50);
  expect(secondBody.metas[0].id).toBe('tt100');
  expect(second.headers.get('x-catalog-skip')).toBe('100');
  expect(second.headers.get('x-catalog-total')).toBe('150');

  const pastEnd = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-trending/skip=150.json`),
    [cfg, 'catalog', 'movie', 'ai-trending', 'skip=150.json'],
    deps
  );
  expect((await pastEnd.json()).metas).toEqual([]);
});

test('rating-ranked rows are labeled as ratings provenance', async () => {
  const deps: HandleDeps = {
    getRows: async () => ({
      'ai-trending:movie': [{ id: 'tt1', type: 'movie', name: 'X', posterShape: 'poster' }],
    }),
  };
  const res = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-trending.json`),
    [cfg, 'catalog', 'movie', 'ai-trending.json'],
    deps
  );
  expect(res.headers.get('x-catalog-source')).toBe('ratings');

  const providerDeps: HandleDeps = {
    getRows: async () => ({
      'ai-provider-nfx:movie': [{ id: 'tt2', type: 'movie', name: 'Netflix Title', posterShape: 'poster' }],
    }),
  };
  const providerRes = await handle(
    makeReq(`/${cfg}/catalog/movie/ai-provider-nfx.json`),
    [cfg, 'catalog', 'movie', 'ai-provider-nfx.json'],
    providerDeps
  );
  expect(providerRes.status).toBe(200);
  expect((await providerRes.json()).metas).toHaveLength(1);
  expect(providerRes.headers.get('x-catalog-source')).toBe('ratings');
  expect(providerRes.headers.get('x-catalog-total')).toBe('1');
});
