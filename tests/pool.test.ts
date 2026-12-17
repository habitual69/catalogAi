import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { getPoolItems } from '@/lib/services/pool';
import type { TrendingOptions, TrendingTitle } from '@/lib/services/justwatch';
import type { CinemetaMeta } from '@/lib/services/cinemeta';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-'));
process.env.CACHE_DIR = tmp;
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const trendingFn = async ({ provider, type }: TrendingOptions): Promise<TrendingTitle[]> => [
  { imdbId: type === 'movie' ? 'tt1' : 'tt2', title: `${provider}-${type}`, rank: 0, posterUrl: 'p.jpg' },
];

const metaFn = async (imdbId: string): Promise<CinemetaMeta | null> =>
  imdbId === 'tt1'
    ? { id: 'tt1', name: 'Movie One', genres: ['Action'], year: 2020, imdbRating: 8.1, poster: 'c.jpg' }
    : null;

test('dedupes across providers and merges provider evidence', async () => {
  const items = await getPoolItems('US', ['nfx', 'dnp'], { trendingFn, metaFn });
  const movie = items.find((i) => i.id === 'tt1' && i.type === 'movie');
  expect(movie?.providers.map((p) => p.id).sort()).toEqual(['dnp', 'nfx']);
  expect(movie?.name).toBe('Movie One');
});

test('cinemeta failure falls back to basic meta', async () => {
  const items = await getPoolItems('US', ['nfx'], { trendingFn, metaFn });
  const show = items.find((i) => i.type === 'series');
  expect(show?.name).toBe('nfx-series');
});

test('serves from disk cache within TTL', async () => {
  let calls = 0;
  const counting = async (args: TrendingOptions): Promise<TrendingTitle[]> => {
    calls++;
    return trendingFn(args);
  };
  await getPoolItems('GB', ['nfx'], { trendingFn: counting, metaFn });
  const first = calls;
  await getPoolItems('GB', ['nfx'], { trendingFn: counting, metaFn });
  expect(calls).toBe(first);
});

test('corrupt pools cache is ignored', async () => {
  fs.writeFileSync(path.join(tmp, 'pools.json'), '{broken');
  const items = await getPoolItems('NL', ['nfx'], { trendingFn, metaFn });
  expect(items.length).toBeGreaterThan(0);
});

test('partial provider failure keeps cached titles of the failed type', async () => {
  let clock = 0;
  const opts = { metaFn, now: () => clock, ttlMs: 1000 };
  await getPoolItems('FR', ['nfx'], { ...opts, trendingFn });
  clock = 5000;
  const partial = async ({ type }: TrendingOptions): Promise<TrendingTitle[]> => {
    if (type === 'series') throw new Error('series down');
    return [{ imdbId: 'tt9', title: 'New Movie', rank: 0, posterUrl: 'p.jpg' }];
  };
  const items = await getPoolItems('FR', ['nfx'], { ...opts, trendingFn: partial });
  expect(items.map((i) => `${i.type}:${i.id}`).sort()).toEqual(['movie:tt9', 'series:tt2']);
});

test('reuses cached metadata on refresh and spaces out Cinemeta requests', async () => {
  const metaTimes: number[] = [];
  const countedMeta = async (imdbId: string): Promise<CinemetaMeta | null> => {
    metaTimes.push(Date.now());
    return {
      id: imdbId,
      name: `Name ${imdbId}`,
      genres: ['Drama'],
      year: 2024,
      imdbRating: 8.2,
    };
  };

  let clock = 0;
  await getPoolItems('DE', ['nfx'], {
    now: () => clock,
    ttlMs: 1000,
    requestGapMs: 0,
    trendingFn: async ({ type }) =>
      type === 'movie'
        ? [
            { imdbId: 'ttCached', title: 'Cached Movie', rank: 0 },
            { imdbId: 'ttCached2', title: 'Cached Movie 2', rank: 1 },
          ]
        : [],
    metaFn: countedMeta,
  });
  expect(metaTimes).toHaveLength(2);

  // Refresh after TTL: ttCached should be reused without calling Cinemeta;
  // only ttNew1 and ttNew2 hit Cinemeta with at least ~25ms gap.
  clock = 5000;
  metaTimes.length = 0;
  const refreshed = await getPoolItems('DE', ['nfx'], {
    now: () => clock,
    ttlMs: 1000,
    requestGapMs: 35,
    concurrency: 2,
    trendingFn: async ({ type }) =>
      type === 'movie'
        ? [
            { imdbId: 'ttCached', title: 'Cached Movie', rank: 0 },
            { imdbId: 'ttNew1', title: 'New Movie 1', rank: 1 },
            { imdbId: 'ttNew2', title: 'New Movie 2', rank: 2 },
          ]
        : [],
    metaFn: countedMeta,
  });
  expect(refreshed.map((i) => i.id)).toEqual(['ttCached', 'ttNew1', 'ttNew2']);
  expect(metaTimes).toHaveLength(2);
  expect(metaTimes[1] - metaTimes[0]).toBeGreaterThanOrEqual(25);
});

test('bounds inline Cinemeta enrichment by maxInlineMeta and returns basic fallback immediately', async () => {
  const inlineCalls: string[] = [];
  const items = await getPoolItems('IN', ['sonyliv'], {
    maxInlineMeta: 2,
    backgroundEnrich: false,
    trendingFn: async ({ type }) =>
      type === 'movie'
        ? [
            { imdbId: 'tt10', title: 'Deferred Low', rank: 5 },
            { imdbId: 'tt11', title: 'Top Ranked', rank: 0 },
            { imdbId: 'tt12', title: 'Second Ranked', rank: 1 },
            { imdbId: 'tt13', title: 'Deferred Fourth', rank: 3 },
          ]
        : [],
    metaFn: async (imdbId) => {
      inlineCalls.push(imdbId);
      return {
        id: imdbId,
        name: `Rich ${imdbId}`,
        genres: ['Drama'],
        year: 2025,
        imdbRating: 8.4,
      };
    },
  });

  expect(inlineCalls).toEqual(['tt11', 'tt12']);
  expect(items).toHaveLength(4);
  expect(items.find((i) => i.id === 'tt11')?.genres).toEqual(['Drama']);
  expect(items.find((i) => i.id === 'tt10')?.name).toBe('Deferred Low');
  expect(items.find((i) => i.id === 'tt10')?.genres).toEqual([]);
});
