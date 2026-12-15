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
