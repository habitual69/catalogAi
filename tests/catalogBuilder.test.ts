import { expect, test } from 'vitest';
import { buildRows } from '@/lib/services/catalogBuilder';
import type { PoolItem } from '@/lib/services/pool';

const item = (
  id: string,
  type: PoolItem['type'],
  rank: number,
  rating: number,
  providers = ['nfx']
): PoolItem => ({
  id,
  type,
  name: `T${id}`,
  poster: 'p',
  genres: [],
  year: 2020,
  imdbRating: rating,
  providers: providers.map((p) => ({ id: p, rank })),
});

const classifications = new Map([
  ['tt1', { categories: ['Action', 'Comedy'] }],
  ['tt2', { categories: ['Drama'] }],
  ['tt3', { categories: ['Action'] }],
]);

test('builds trending, top and genre rows per type', () => {
  const rows = buildRows(
    [item('tt1', 'movie', 5, 7.5), item('tt2', 'movie', 1, 9.0), item('tt3', 'series', 0, 6.0)],
    { categories: ['Action', 'Comedy', 'Drama'], classifications }
  );
  expect(Object.keys(rows).sort()).toEqual([
    'ai-action:movie',
    'ai-action:series',
    'ai-comedy:movie',
    'ai-comedy:series',
    'ai-drama:movie',
    'ai-drama:series',
    'ai-top:movie',
    'ai-top:series',
    'ai-trending:movie',
    'ai-trending:series',
  ]);
});

test('trending orders by best rank; top orders by rating desc', () => {
  const rows = buildRows([item('tt1', 'movie', 5, 7.5), item('tt2', 'movie', 1, 9.0)], {
    categories: [],
    classifications,
  });
  expect(rows['ai-trending:movie'].map((m) => m.id)).toEqual(['tt2', 'tt1']);
  expect(rows['ai-top:movie'].map((m) => m.id)).toEqual(['tt2', 'tt1']);
});

test('genre rows honor max 2 assignments and provider filter is done upstream', () => {
  const rows = buildRows([item('tt1', 'movie', 0, 8)], {
    categories: ['Action', 'Comedy'],
    classifications,
  });
  expect(rows['ai-action:movie'].length).toBe(1);
  expect(rows['ai-comedy:movie'].length).toBe(1);
});

test('caps rows at 100 (trending) and 50 (top) and formats metas', () => {
  const many = Array.from({ length: 150 }, (_, i) => item(`tt${1000 + i}`, 'movie', i, 5));
  const rows = buildRows(many, { categories: [], classifications: new Map() });
  expect(rows['ai-trending:movie'].length).toBe(100);
  expect(rows['ai-top:movie'].length).toBe(50);
  expect(Object.keys(rows['ai-trending:movie'][0]).sort()).toEqual([
    'genres',
    'id',
    'imdbRating',
    'name',
    'poster',
    'posterShape',
    'releaseInfo',
    'type',
  ]);
});

test('empty input yields empty rows, never throws', () => {
  expect(buildRows([], { categories: ['Action'], classifications: new Map() })).toEqual({
    'ai-trending:movie': [],
    'ai-trending:series': [],
    'ai-top:movie': [],
    'ai-top:series': [],
    'ai-action:movie': [],
    'ai-action:series': [],
  });
});
