import { expect, test } from 'vitest';
import { encodeConfig } from '@/lib/config';
import { handle, type HandleDeps } from '@/lib/handle';

const makeReq = (url: string) => new Request(`http://localhost:7800${url}`);
const cfg = encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action'] });

test('serves the default manifest', async () => {
  const res = await handle(makeReq('/manifest.json'), ['manifest.json']);
  expect(res.status).toBe(200);
  expect((await res.json()).name).toBe('catalogAi');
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

test('JSON responses carry the Stremio cache header', async () => {
  const res = await handle(makeReq('/manifest.json'), ['manifest.json']);
  expect(res.headers.get('content-type')).toBe('application/json');
  expect(res.headers.get('cache-control')).toBe(
    'max-age=86400,stale-while-revalidate=86400,stale-if-error=86400,public'
  );
});
