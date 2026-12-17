import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { analyzeTitle, parseCountries, similarityScore } from '@/lib/analysis';
import { decodeConfig, encodeConfig } from '@/lib/config';
import {
  customProfileSlug,
  deleteCustomProfile,
  loadCustomProfiles,
  matchesDiscoverFilter,
  parseWithParams,
  saveCustomProfile,
} from '@/lib/custom-profiles';
import { buildManifest } from '@/lib/manifest';
import { getProfile, matchesProfileDefinition, PROFILES } from '@/lib/profiles';
import { buildRows } from '@/lib/services/catalogBuilder';
import type { PoolItem } from '@/lib/services/pool';
import {
  buildLocalOpenApiSpec,
  handleV1Discover,
  handleV1MeProfileDelete,
  handleV1MeProfileSave,
  handleV1MeProfilesList,
  handleV1ProfileBySlug,
  handleV1Profiles,
  handleV1Search,
  handleV1TitleById,
  type V1Deps,
} from '@/lib/v1-api';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-profiles-'));
process.env.CACHE_DIR = tmp;
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const SAMPLE_POOL: PoolItem[] = [
  {
    id: 'tt1375666',
    type: 'movie',
    name: 'Inception',
    poster: 'p1.jpg',
    genres: ['Action', 'Adventure', 'Sci-Fi'],
    year: 2010,
    imdbRating: 8.8,
    country: 'United States, United Kingdom',
    description: 'A thief steals corporate secrets through dream-sharing technology and enters a puzzle-like simulation.',
    providers: [{ id: 'nfx', rank: 1 }],
  },
  {
    id: 'tt0245429',
    type: 'movie',
    name: 'Spirited Away',
    poster: 'p2.jpg',
    genres: ['Animation', 'Adventure', 'Family', 'Fantasy'],
    year: 2001,
    imdbRating: 8.6,
    country: 'Japan',
    description: 'During her family move, a young girl wanders into an enchanted spirit realm of witches and magic.',
    providers: [{ id: 'nfx', rank: 2 }],
  },
  {
    id: 'tt1190634',
    type: 'series',
    name: 'The Bridge',
    poster: 'p3.jpg',
    genres: ['Crime', 'Mystery', 'Thriller'],
    year: 2011,
    imdbRating: 8.6,
    country: 'Sweden, Denmark',
    description: 'A brutal murder on the Oresund bridge draws Swedish and Danish detectives into a dark conspiracy.',
    providers: [{ id: 'amp', rank: 3 }],
  },
  {
    id: 'tt0000100',
    type: 'movie',
    name: 'Palm Springs Loop',
    poster: 'p4.jpg',
    genres: ['Comedy', 'Romance', 'Fantasy'],
    year: 2020,
    imdbRating: 7.4,
    country: 'United States',
    description: 'Two wedding guests get stuck in a time loop reliving the same day over and over.',
    providers: [{ id: 'dnp', rank: 4 }],
  },
  {
    id: 'tt0000200',
    type: 'series',
    name: 'Neighborhood Sitcom',
    poster: 'p5.jpg',
    genres: ['Comedy'],
    year: 2019,
    imdbRating: 7.8,
    country: 'United States',
    description: 'A light workplace comedy about quirky roommates and everyday life.',
    providers: [{ id: 'nfx', rank: 5 }],
  },
];

const V1_DEPS: V1Deps = {
  poolItems: async () => SAMPLE_POOL,
  classifications: new Map([
    ['tt1375666', { categories: ['Sci-Fi', 'Thriller'], source: 'llm', score: 94 }],
    ['tt0245429', { categories: ['Animation', 'Family'], source: 'llm', score: 92 }],
  ]),
};

test('parseCountries converts country names and preserves ISO codes', () => {
  expect(parseCountries('United States, United Kingdom, JP')).toEqual(['US', 'GB', 'JP']);
  expect(parseCountries('Sweden, Denmark')).toEqual(['SE', 'DK']);
});

test('analyzeTitle produces Door mood, age, main_irritant, score and full Analysis axes', () => {
  const inception = analyzeTitle(SAMPLE_POOL[0], {
    categories: ['Sci-Fi', 'Thriller'],
    source: 'llm',
    score: 94,
  });
  expect(inception.door.score).toBeGreaterThanOrEqual(8);
  expect(inception.door.age?.rating).toMatch(/^\d+\+$/);
  expect(inception.door.mood).toHaveLength(4);
  expect(inception.analysis.characteristics.intellectual_demand).toBeGreaterThanOrEqual(4);
  expect(inception.tags).toContain('mind-twist');

  const spirited = analyzeTitle(SAMPLE_POOL[1]);
  expect(spirited.tags).toContain('anime');
  expect(spirited.tags).toContain('family-animation');
  expect(spirited.door.age?.minAge).toBeLessThanOrEqual(12);
});

test('expanded 53 ready-made profiles cover mood, theme, format, year and quality', () => {
  expect(PROFILES.length).toBe(53);
  expect(matchesProfileDefinition(SAMPLE_POOL[1], getProfile('anime')!)).toBe(true);
  expect(matchesProfileDefinition(SAMPLE_POOL[2], getProfile('nordic-crime')!)).toBe(true);
  expect(matchesProfileDefinition(SAMPLE_POOL[3], getProfile('time-loop')!)).toBe(true);
  expect(matchesProfileDefinition(SAMPLE_POOL[4], getProfile('sitcoms')!)).toBe(true);
  expect(matchesProfileDefinition(SAMPLE_POOL[2], getProfile('no-grit')!)).toBe(false);
});

test('custom profiles persist, parse with_params, and integrate into config, manifest and catalogBuilder', () => {
  const saved = saveCustomProfile({
    id: 'cozy-watch',
    name: 'Cozy Watch',
    description: 'Light & family friendly',
    filter: {
      excludeGenres: ['Horror', 'Crime', 'Thriller'],
      minRating: 7,
      maxIrritants: { bleakness: 1, graphic_violence: 1 },
      sort: 'rating',
    },
  });
  const slug = customProfileSlug(saved.id);
  expect(loadCustomProfiles().some((p) => p.id === 'cozy-watch')).toBe(true);

  const parsed = parseWithParams('tone:1-3,pacing:2-5,bleakness:0-1');
  expect(parsed.characteristics.tone).toEqual([1, 3]);
  expect(parsed.maxIrritants.bleakness).toBe(1);

  expect(matchesDiscoverFilter(SAMPLE_POOL[1], saved)).toBe(true);
  expect(matchesDiscoverFilter(SAMPLE_POOL[2], saved)).toBe(false);

  const cfg = decodeConfig(
    encodeConfig({
      providers: ['nfx'],
      country: 'US',
      categories: ['Action'],
      profiles: ['mind-benders', slug, 'does-not-exist'],
    })
  );
  expect(cfg.profiles).toEqual(['mind-benders', slug]);

  const manifest = buildManifest(cfg, 'http://localhost:7800');
  expect(manifest.catalogs.some((c) => c.id === `profile-${slug}` && c.name === 'Cozy Watch Movies')).toBe(true);

  const rows = buildRows(SAMPLE_POOL, {
    categories: [],
    classifications: new Map(),
    profiles: cfg.profiles,
  });
  expect(rows[`profile-${slug}:movie`].map((m) => m.id)).toContain('tt0245429');
  expect(rows[`profile-${slug}:movie`].map((m) => m.id)).not.toContain('tt1190634');

  expect(deleteCustomProfile('cozy-watch')).toBe(true);
  expect(deleteCustomProfile('cozy-watch')).toBe(false);
});

test('v1 API handlers serve profiles, profile titles, title breakdown, discover, search and custom CRUD', async () => {
  const listRes = await handleV1Profiles(new URL('http://localhost:7800/api/v1/profiles'), V1_DEPS);
  expect(listRes.status).toBe(200);
  expect(listRes.body.profiles).toHaveLength(53);
  expect(listRes.body.profiles.find((p) => p.slug === 'nordic-crime')?.title_count).toBe(1);

  const profileRes = await handleV1ProfileBySlug(
    'anime',
    new URL('http://localhost:7800/api/v1/profiles/anime'),
    V1_DEPS
  );
  expect(profileRes.status).toBe(200);
  if ('results' in profileRes.body && profileRes.body.results) {
    expect(profileRes.body.results.map((r) => r.imdb_id)).toEqual(['tt0245429']);
    expect(profileRes.body.results[0].door.mood.length).toBe(4);
  }

  const missingProfile = await handleV1ProfileBySlug(
    'unknown-slug',
    new URL('http://localhost:7800/api/v1/profiles/unknown-slug'),
    V1_DEPS
  );
  expect(missingProfile.status).toBe(404);

  const titleRes = await handleV1TitleById(
    'tt1375666',
    new URL('http://localhost:7800/api/v1/titles/tt1375666'),
    V1_DEPS
  );
  expect(titleRes.status).toBe(200);
  if ('title' in titleRes.body && titleRes.body.title) {
    expect(titleRes.body.title.analysis.characteristics.intellectual_demand).toBeGreaterThanOrEqual(4);
  }

  const discoverRes = await handleV1Discover(
    new URL('http://localhost:7800/api/v1/discover?with_origin_country=JP&base_rating.gte=8'),
    V1_DEPS
  );
  expect(discoverRes.status).toBe(200);
  if ('results' in discoverRes.body && discoverRes.body.results) {
    expect(discoverRes.body.results.map((r) => r.imdb_id)).toEqual(['tt0245429']);
  }

  const likeRes = await handleV1Discover(
    new URL('http://localhost:7800/api/v1/discover?like=tt1375666&similar_by=analysis'),
    V1_DEPS
  );
  expect(likeRes.status).toBe(200);
  if ('results' in likeRes.body && likeRes.body.results) {
    expect(likeRes.body.results.every((r) => r.imdb_id !== 'tt1375666')).toBe(true);
  }

  const badSearch = await handleV1Search(new URL('http://localhost:7800/api/v1/search'), V1_DEPS);
  expect(badSearch.status).toBe(422);

  const searchRes = await handleV1Search(
    new URL('http://localhost:7800/api/v1/search?q=bridge'),
    V1_DEPS
  );
  expect(searchRes.status).toBe(200);
  if ('results' in searchRes.body && searchRes.body.results) {
    expect(searchRes.body.results.map((r) => r.imdb_id)).toEqual(['tt1190634']);
  }

  const saveRes = handleV1MeProfileSave({
    name: 'Nordic Picks',
    countries: ['SE', 'DK'],
    minRating: 8,
  });
  expect(saveRes.status).toBe(201);

  const meList = await handleV1MeProfilesList(new URL('http://localhost:7800/api/v1/me/profiles'), V1_DEPS);
  expect(meList.body.profiles.some((p) => p.name === 'Nordic Picks' && p.title_count === 1)).toBe(true);

  const delRes = handleV1MeProfileDelete('nordic-picks');
  expect(delRes.status).toBe(200);

  const spec = buildLocalOpenApiSpec('http://localhost:7800');
  expect(spec.openapi).toBe('3.1.0');
  expect(JSON.stringify(spec)).not.toContain('cinesenseai.com');
  expect(similarityScore(analyzeTitle(SAMPLE_POOL[0]), analyzeTitle(SAMPLE_POOL[0]))).toBeCloseTo(1, 5);
});
