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
    'ai-picks:movie',
    'ai-picks:series',
    'ai-top:movie',
    'ai-top:series',
    'ai-trending:movie',
    'ai-trending:series',
  ]);
});

test('builds per-provider rows alongside shared and AI rows', () => {
  const rows = buildRows(
    [
      item('tt1', 'movie', 5, 7.5, ['nfx']),
      item('tt2', 'movie', 1, 6.8, ['nfx', 'dnp']),
      item('tt3', 'series', 0, 8.2, ['dnp']),
    ],
    { categories: ['Action'], classifications, providers: ['nfx', 'dnp', 'mbi'] }
  );
  expect(rows['ai-provider-nfx:movie'].map((m) => m.id)).toEqual(['tt2', 'tt1']);
  expect(rows['ai-provider-nfx:series']).toEqual([]);
  expect(rows['ai-provider-dnp:movie'].map((m) => m.id)).toEqual(['tt2']);
  expect(rows['ai-provider-dnp:series'].map((m) => m.id)).toEqual(['tt3']);
  expect(rows['ai-provider-mbi:movie']).toEqual([]);
  // Mubi is movie-only, so no series row is emitted for it.
  expect(rows['ai-provider-mbi:series']).toBeUndefined();
  // Shared AI picks still exist alongside provider rows.
  expect(rows['ai-picks:movie'].map((m) => m.id)).toEqual(['tt1', 'tt2']);
});

test('builds built-in curated profile rows using rules and classifications', () => {
  const profileItems: PoolItem[] = [
    {
      ...item('tt1', 'movie', 0, 8.8),
      name: 'Space Time',
      year: 2024,
      genres: ['Science Fiction'],
    },
    {
      ...item('tt2', 'movie', 4, 7.2),
      name: 'Love Story',
      year: 2023,
      genres: ['Comedy', 'Romance'],
    },
    {
      ...item('tt3', 'movie', 1, 9.1),
      name: 'Crime Night',
      year: 2022,
      genres: ['Crime', 'Thriller'],
    },
  ];
  const categoriesMap = new Map<string, { categories: string[]; source?: string; score?: number }>([
    ['tt1', { categories: ['Sci-Fi'], source: 'llm', score: 90 }],
    ['tt2', { categories: ['Comedy', 'Romance'], source: 'llm', score: 70 }],
    ['tt3', { categories: ['Crime', 'Thriller'], source: 'llm', score: 60 }],
  ]);
  const rows = buildRows(profileItems, {
    categories: [],
    classifications: categoriesMap,
    profiles: ['mind-benders', 'feel-good', 'no-grit', 'acclaimed'],
  });
  expect(rows['profile-mind-benders:movie'].map((m) => m.id)).toEqual(['tt1']);
  expect(rows['profile-feel-good:movie'].map((m) => m.id)).toEqual(['tt2']);
  // no-grit excludes crime/thriller; includes the highly rated sci-fi + feel-good title.
  expect(rows['profile-no-grit:movie'].map((m) => m.id)).toEqual(['tt1', 'tt2']);
  expect(rows['profile-acclaimed:movie'].map((m) => m.id)).toEqual(['tt3', 'tt1']);
  expect(rows['profile-mind-benders:series']).toEqual([]);
});

test('ranking modes and weights control AI picks and provider row ordering', () => {
  const items = [
    item('tt1', 'movie', 5, 7.5, ['nfx']),
    item('tt2', 'movie', 1, 9.0, ['nfx']),
    item('tt3', 'movie', 50, 6.0, ['nfx']),
  ];
  const scores = new Map<string, { categories: string[]; source?: string; score?: number }>([
    ['tt1', { categories: ['Action'], source: 'llm', score: 95 }],
    ['tt2', { categories: ['Drama'], source: 'llm', score: 60 }],
    ['tt3', { categories: ['Comedy'], source: 'llm', score: 20 }],
  ]);

  const byRating = buildRows(items, {
    categories: [],
    classifications: scores,
    ranking: {
      mode: 'rating',
      weights: { ai: 0, rating: 100, popularity: 0, recency: 0 },
      providerSort: 'rank',
    },
  });
  expect(byRating['ai-picks:movie'].map((m) => m.id)).toEqual(['tt2', 'tt1', 'tt3']);
  expect(byRating['ai-provider-nfx:movie']).toBeUndefined();

  const blendedAiHeavy = buildRows(items, {
    categories: [],
    classifications: scores,
    providers: ['nfx'],
    ranking: {
      mode: 'blended',
      weights: { ai: 100, rating: 0, popularity: 0, recency: 0 },
      providerSort: 'blended',
    },
  });
  expect(blendedAiHeavy['ai-picks:movie'].map((m) => m.id)).toEqual(['tt1', 'tt2', 'tt3']);
  expect(blendedAiHeavy['ai-provider-nfx:movie'].map((m) => m.id)).toEqual(['tt1', 'tt2', 'tt3']);

  const providerByRating = buildRows(items, {
    categories: [],
    classifications: scores,
    providers: ['nfx'],
    ranking: {
      mode: 'ai',
      weights: { ai: 60, rating: 25, popularity: 10, recency: 5 },
      providerSort: 'rating',
    },
  });
  expect(providerByRating['ai-picks:movie'].map((m) => m.id)).toEqual(['tt1', 'tt2', 'tt3']);
  expect(providerByRating['ai-provider-nfx:movie'].map((m) => m.id)).toEqual(['tt2', 'tt1', 'tt3']);
});

test('AI picks row uses AI-classified titles and sorts by AI score, else top-rated fallback', () => {
  const items = [item('tt1', 'movie', 5, 7.5), item('tt2', 'movie', 1, 9.0), item('tt3', 'movie', 3, 8.5)];
  const fallback = buildRows(items, { categories: [], classifications });
  expect(fallback['ai-picks:movie'].map((m) => m.id)).toEqual(['tt2', 'tt3', 'tt1']);

  const mixedSources = new Map<string, { categories: string[]; source?: string; score?: number }>([
    ['tt1', { categories: ['Action'], source: 'llm', score: 95 }],
    ['tt2', { categories: ['Drama'], source: 'classifier' }],
    ['tt3', { categories: ['Comedy'], source: 'llm', score: 40 }],
  ]);
  const ai = buildRows(items, { categories: [], classifications: mixedSources });
  // AI score beats IMDb rating ordering (tt1 is lower rated but scored higher by AI).
  expect(ai['ai-picks:movie'].map((m) => m.id)).toEqual(['tt1', 'tt3']);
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

test('builds full rows for pagination and formats metas', () => {
  const many = Array.from({ length: 150 }, (_, i) => item(`tt${1000 + i}`, 'movie', i, 5));
  const rows = buildRows(many, { categories: [], classifications: new Map() });
  expect(rows['ai-trending:movie'].length).toBe(150);
  expect(rows['ai-top:movie'].length).toBe(150);
  expect(rows['ai-picks:movie'].length).toBe(150);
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
    'ai-picks:movie': [],
    'ai-picks:series': [],
    'ai-trending:movie': [],
    'ai-trending:series': [],
    'ai-top:movie': [],
    'ai-top:series': [],
    'ai-action:movie': [],
    'ai-action:series': [],
  });
});
