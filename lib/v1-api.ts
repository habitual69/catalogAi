/**
 * Local OpenAPI-compatible v1 API service for Profiles, Discover, Search,
 * Title Door/Analysis and Custom Profiles. Powered 100% by catalogAi's own
 * JustWatch + Cinemeta pool, local Door/Analysis engine and AI classifications.
 * No external CineSenseAI API is ever called.
 */

import {
  clearRetryCooldowns,
  getClassificationMap,
} from './ai/classificationStore';
import { CATEGORIES, mapGenre, type Category } from './ai/taxonomy';
import { enqueueAiClassification, resumeAiWorker } from './ai/worker';
import {
  analyzeTitle,
  similarityScore,
  type Analysis,
  type AnalyzedTitle,
  type ClassificationHint,
  type Door,
} from './analysis';
import {
  customProfileSlug,
  deleteCustomProfile,
  getCustomProfile,
  loadCustomProfiles,
  matchesDiscoverFilter,
  parseWithParams,
  saveCustomProfile,
  type CustomProfile,
  type DiscoverFilter,
} from './custom-profiles';
import {
  getProfile,
  matchesProfileDefinition,
  PROFILES,
  type ProfileDefinition,
  type ProfileSort,
} from './profiles';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, PROVIDERS, type MediaType } from './providers';
import { resolvePublicOrigin } from './public-url';
import { fetchMeta } from './services/cinemeta';
import { getPoolItems, type PoolItem } from './services/pool';

export interface V1TitleCard {
  type: 'movie' | 'tv';
  imdb_id: string;
  title: string;
  year: number | null;
  imdb_rating: number | null;
  genres: string[];
  categories: Category[];
  tags: string[];
  countries: string[];
  description: string | null;
  providers: string[];
  url: string;
  poster: string | null;
  door: Door;
}

export interface V1TitleDetail extends V1TitleCard {
  analysis: Analysis;
}

export interface V1ProfileOut {
  slug: string;
  name: string;
  group: string;
  title_count: number;
  description: string;
  url: string;
  previews: { imdb_id: string; title: string; poster: string | null; type: 'movie' | 'tv' }[];
}

export interface V1Deps {
  poolItems?: typeof getPoolItems;
  classifications?: Map<string, ClassificationHint>;
  fetchMetaFn?: typeof fetchMeta;
  scheduleAi?: (items: PoolItem[]) => void;
}

const V1_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};

export function v1JsonResponse(result: { status: number; body: unknown }): Response {
  return new Response(JSON.stringify(result.body), { status: result.status, headers: V1_HEADERS });
}

function attribution(origin: string) {
  return { service: 'catalogAi', url: origin };
}

function parseMediaTypeParam(raw: string | null): MediaType | undefined {
  if (raw === 'movie') return 'movie';
  if (raw === 'tv' || raw === 'series') return 'series';
  return undefined;
}

function parsePageAndLimit(url: URL, defaultLimit = 24): { page: number; limit: number } {
  const rawPage = Number(url.searchParams.get('page') ?? '1');
  const rawLimit = Number(url.searchParams.get('limit') ?? String(defaultLimit));
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.floor(rawLimit)) : defaultLimit;
  return { page, limit };
}

function parseYearBound(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const match = raw.match(/^(\d{4})/);
  if (!match) return undefined;
  const yr = Number(match[1]);
  return Number.isFinite(yr) ? yr : undefined;
}

function bestRank(item: PoolItem): number {
  const ranks = item.providers.map((p) => p.rank);
  return ranks.length > 0 ? Math.min(...ranks) : Number.POSITIVE_INFINITY;
}

function sortItems(
  entries: { item: PoolItem; analyzed: AnalyzedTitle; sim?: number }[],
  sortBy: string,
  classifications: Map<string, ClassificationHint>
) {
  return [...entries].sort((a, b) => {
    if (sortBy === 'similarity' && a.sim !== undefined && b.sim !== undefined) {
      if (Math.abs(b.sim - a.sim) > 1e-6) return b.sim - a.sim;
    }
    if (sortBy === 'popularity') {
      const diff = bestRank(a.item) - bestRank(b.item);
      if (diff !== 0) return diff;
    }
    if (sortBy === 'year') {
      const diff = (b.item.year ?? 0) - (a.item.year ?? 0);
      if (diff !== 0) return diff;
    }
    if (sortBy === 'ai' || sortBy === 'score') {
      const sa = classifications.get(a.item.id)?.score ?? (a.analyzed.door.score ?? 0) * 10;
      const sb = classifications.get(b.item.id)?.score ?? (b.analyzed.door.score ?? 0) * 10;
      if (sb !== sa) return sb - sa;
    }
    if (sortBy === 'blended') {
      const scoreA = (a.analyzed.door.score ?? 5) * 10 + (a.item.imdbRating ?? 5) * 5 - Math.min(50, bestRank(a.item)) * 0.2;
      const scoreB = (b.analyzed.door.score ?? 5) * 10 + (b.item.imdbRating ?? 5) * 5 - Math.min(50, bestRank(b.item)) * 0.2;
      if (Math.abs(scoreB - scoreA) > 1e-6) return scoreB - scoreA;
    }
    const ratingDiff = (b.item.imdbRating ?? 0) - (a.item.imdbRating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return bestRank(a.item) - bestRank(b.item);
  });
}

function toTitleCard(item: PoolItem, analyzed: AnalyzedTitle, origin: string): V1TitleCard {
  return {
    type: item.type === 'series' ? 'tv' : 'movie',
    imdb_id: item.id,
    title: item.name,
    year: item.year ?? null,
    imdb_rating: item.imdbRating ?? null,
    genres: item.genres,
    categories: analyzed.categories,
    tags: analyzed.tags,
    countries: analyzed.countries,
    description: item.description ?? null,
    providers: item.providers.map((p) => p.id),
    url: `${origin}/profiles?title=${encodeURIComponent(item.id)}`,
    poster: item.poster ?? null,
    door: analyzed.door,
  };
}

async function loadPoolContext(url: URL, deps: V1Deps = {}) {
  const countryRaw = (url.searchParams.get('country') ?? DEFAULT_COUNTRY).toUpperCase();
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : DEFAULT_COUNTRY;
  const providersParam = url.searchParams.get('providers');
  const requestedProviders = providersParam
    ? providersParam
        .split(',')
        .map((s) => s.trim())
        .filter((id) => Object.hasOwn(PROVIDERS, id))
    : [];
  const providers = requestedProviders.length > 0 ? requestedProviders : [...DEFAULT_PROVIDERS];

  const poolFn = deps.poolItems ?? getPoolItems;
  const classifications = deps.classifications ?? getClassificationMap();
  const forceRefresh = url.searchParams.get('refresh') === '1';
  const items = await poolFn(country, providers, forceRefresh ? { ttlMs: 0 } : undefined);

  const schedule = deps.scheduleAi ?? (deps.poolItems ? undefined : enqueueAiClassification);
  if (schedule && items.length > 0) {
    try {
      if (forceRefresh && !deps.poolItems) clearRetryCooldowns();
      schedule(items);
      if (forceRefresh && !deps.poolItems) resumeAiWorker();
    } catch {
      // Best-effort background classification; never block API responses.
    }
  }

  const analyzedById = new Map<string, AnalyzedTitle>(
    items.map((item) => [`${item.type}:${item.id}`, analyzeTitle(item, classifications.get(item.id))])
  );

  return { country, providers, items, classifications, analyzedById, origin: url.origin };
}

export function originFromRequest(req: Request): string {
  return resolvePublicOrigin(req);
}

function profileOutFor(
  profile: ProfileDefinition,
  matches: { item: PoolItem; analyzed: AnalyzedTitle }[],
  origin: string
): V1ProfileOut {
  return {
    slug: profile.slug,
    name: profile.name,
    group: profile.group,
    title_count: matches.length,
    description: profile.description,
    url: `${origin}/profiles/${profile.slug}`,
    previews: matches.slice(0, 3).map(({ item }) => ({
      imdb_id: item.id,
      title: item.name,
      poster: item.poster ?? null,
      type: item.type === 'series' ? 'tv' : 'movie',
    })),
  };
}

export async function handleV1Profiles(reqUrl: URL, deps: V1Deps = {}) {
  const ctx = await loadPoolContext(reqUrl, deps);
  const profiles: V1ProfileOut[] = PROFILES.map((profile) => {
    const matched = ctx.items
      .map((item) => ({ item, analyzed: ctx.analyzedById.get(`${item.type}:${item.id}`)! }))
      .filter(({ item, analyzed }) =>
        matchesProfileDefinition(item, profile, ctx.classifications.get(item.id), analyzed)
      );
    const sorted = sortItems(matched, profile.sort, ctx.classifications);
    return profileOutFor(profile, sorted, ctx.origin);
  });

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      country: ctx.country,
      providers: ctx.providers,
      pool_total: ctx.items.length,
      profiles,
    },
  };
}

export async function handleV1ProfileBySlug(slug: string, reqUrl: URL, deps: V1Deps = {}) {
  const ctx = await loadPoolContext(reqUrl, deps);
  const builtIn = getProfile(slug);
  const custom = !builtIn ? getCustomProfile(slug) : undefined;
  if (!builtIn && !custom) {
    return { status: 404, body: { error: `Unknown profile: ${slug}` } };
  }

  const mediaType = parseMediaTypeParam(reqUrl.searchParams.get('type'));
  const queryText = (reqUrl.searchParams.get('q') ?? '').trim().toLowerCase();
  const { page, limit } = parsePageAndLimit(reqUrl, 24);

  const matched = ctx.items
    .filter((item) => (!mediaType || item.type === mediaType))
    .filter((item) => {
      if (!queryText) return true;
      return `${item.name} ${item.genres.join(' ')} ${item.description ?? ''}`
        .toLowerCase()
        .includes(queryText);
    })
    .map((item) => ({ item, analyzed: ctx.analyzedById.get(`${item.type}:${item.id}`)! }))
    .filter(({ item, analyzed }) =>
      builtIn
        ? matchesProfileDefinition(item, builtIn, ctx.classifications.get(item.id), analyzed)
        : matchesDiscoverFilter(item, custom!, ctx.classifications.get(item.id), analyzed)
    );

  const defaultSort: ProfileSort = builtIn?.sort ?? custom?.sort ?? 'ai';
  const sortBy = reqUrl.searchParams.get('sort_by') || defaultSort;
  const sorted = sortItems(matched, sortBy, ctx.classifications);

  const totalResults = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalResults / limit));
  const offset = (page - 1) * limit;
  const pageItems = sorted.slice(offset, offset + limit);

  const profileOut: V1ProfileOut = builtIn
    ? profileOutFor(builtIn, sorted, ctx.origin)
    : {
        slug: customProfileSlug(custom!.id),
        name: custom!.name,
        group: 'custom',
        title_count: totalResults,
        description: custom!.description || 'Custom user profile',
        url: `${ctx.origin}/profiles/${customProfileSlug(custom!.id)}`,
        previews: sorted.slice(0, 3).map(({ item }) => ({
          imdb_id: item.id,
          title: item.name,
          poster: item.poster ?? null,
          type: item.type === 'series' ? 'tv' : 'movie',
        })),
      };

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      page,
      total_pages: totalPages,
      total_results: totalResults,
      results: pageItems.map(({ item, analyzed }) => toTitleCard(item, analyzed, ctx.origin)),
      profile: profileOut,
    },
  };
}

export async function handleV1TitleById(id: string, reqUrl: URL, deps: V1Deps = {}) {
  const ctx = await loadPoolContext(reqUrl, deps);
  const requestedType = parseMediaTypeParam(reqUrl.searchParams.get('type'));

  let item = ctx.items.find((entry) => entry.id === id && (!requestedType || entry.type === requestedType));
  if (!item) {
    const metaFn = deps.fetchMetaFn ?? fetchMeta;
    const typesToTry: MediaType[] = requestedType ? [requestedType] : ['movie', 'series'];
    for (const type of typesToTry) {
      const meta = await metaFn(id, type);
      if (meta) {
        item = {
          id: meta.id,
          type,
          name: meta.name,
          poster: meta.poster,
          genres: meta.genres,
          year: meta.year,
          imdbRating: meta.imdbRating,
          description: meta.description,
          country: meta.country,
          runtime: meta.runtime,
          providers: [],
        };
        break;
      }
    }
  }

  if (!item) {
    return { status: 404, body: { error: `Title not found: ${id}` } };
  }

  const analyzed = analyzeTitle(item, ctx.classifications.get(item.id));
  const detail: V1TitleDetail = {
    ...toTitleCard(item, analyzed, ctx.origin),
    analysis: analyzed.analysis,
  };

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      title: detail,
    },
  };
}

function parseGenreList(raw: string | null): Category[] | undefined {
  if (!raw) return undefined;
  const valid = new Set<string>(CATEGORIES);
  const out: Category[] = [];
  for (const part of raw.split(',')) {
    const mapped = mapGenre(part.trim()) ?? (valid.has(part.trim()) ? (part.trim() as Category) : null);
    if (mapped) out.push(mapped);
  }
  return out.length > 0 ? [...new Set(out)] : undefined;
}

export async function handleV1Discover(reqUrl: URL, deps: V1Deps = {}) {
  const ctx = await loadPoolContext(reqUrl, deps);
  const sp = reqUrl.searchParams;
  const { page, limit } = parsePageAndLimit(reqUrl, 24);

  const profileParam = sp.get('profile');
  const customProfile = profileParam ? getCustomProfile(profileParam) : undefined;
  const builtInProfile = profileParam && !customProfile ? getProfile(profileParam) : undefined;
  if (profileParam && !customProfile && !builtInProfile) {
    return { status: 404, body: { error: `Profile not found: ${profileParam}` } };
  }

  const { characteristics, maxIrritants } = parseWithParams(sp.get('with_params'));
  const countriesParam = sp.get('with_origin_country');
  const countries = countriesParam
    ? countriesParam
        .split(/[|,]/)
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z]{2}$/.test(s))
    : undefined;
  const tagsParam = sp.get('with_tags');
  const tags = tagsParam
    ? tagsParam
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : undefined;

  const filter: DiscoverFilter = {
    mediaType: parseMediaTypeParam(sp.get('media_type')),
    includeGenres: parseGenreList(sp.get('with_genres')),
    excludeGenres: parseGenreList(sp.get('exclude_genres')),
    countries: countries?.length ? countries : undefined,
    tags: tags?.length ? tags : undefined,
    text: sp.get('with_text') ?? undefined,
    minRating: sp.has('base_rating.gte') ? Number(sp.get('base_rating.gte')) : undefined,
    maxRating: sp.has('base_rating.lte') ? Number(sp.get('base_rating.lte')) : undefined,
    yearFrom: parseYearBound(sp.get('primary_release_date.gte')),
    yearTo: parseYearBound(sp.get('primary_release_date.lte')),
    minAge: sp.has('age_min.gte') ? Number(sp.get('age_min.gte')) : undefined,
    maxAge: sp.has('age_min.lte') ? Number(sp.get('age_min.lte')) : undefined,
    characteristics: Object.keys(characteristics).length > 0 ? characteristics : undefined,
    maxIrritants: Object.keys(maxIrritants).length > 0 ? maxIrritants : undefined,
  };

  const likeId = sp.get('like');
  const similarByRaw = sp.get('similar_by');
  const similarBy: 'meaning' | 'tags' | 'analysis' =
    similarByRaw === 'tags' || similarByRaw === 'analysis' ? similarByRaw : 'meaning';
  let likeTarget: { item: PoolItem; analyzed: AnalyzedTitle } | undefined;
  if (likeId) {
    const found = ctx.items.find((i) => i.id === likeId);
    if (found) {
      likeTarget = { item: found, analyzed: ctx.analyzedById.get(`${found.type}:${found.id}`)! };
    } else {
      const meta = (await (deps.fetchMetaFn ?? fetchMeta)(likeId, 'movie')) ?? (await (deps.fetchMetaFn ?? fetchMeta)(likeId, 'series'));
      if (meta) {
        const tempItem: PoolItem = {
          id: meta.id,
          type: 'movie',
          name: meta.name,
          genres: meta.genres,
          year: meta.year,
          imdbRating: meta.imdbRating,
          description: meta.description,
          country: meta.country,
          runtime: meta.runtime,
          providers: [],
        };
        likeTarget = { item: tempItem, analyzed: analyzeTitle(tempItem, ctx.classifications.get(meta.id)) };
      }
    }
  }

  const candidates = ctx.items
    .filter((item) => !likeId || item.id !== likeId)
    .map((item) => {
      const analyzed = ctx.analyzedById.get(`${item.type}:${item.id}`)!;
      const sim = likeTarget ? similarityScore(likeTarget.analyzed, analyzed, similarBy) : undefined;
      return { item, analyzed, sim };
    })
    .filter(({ item, analyzed }) => {
      const hint = ctx.classifications.get(item.id);
      if (customProfile && !matchesDiscoverFilter(item, customProfile, hint, analyzed)) return false;
      if (builtInProfile && !matchesProfileDefinition(item, builtInProfile, hint, analyzed)) return false;
      return matchesDiscoverFilter(item, filter, hint, analyzed);
    });

  const sortBy = sp.get('sort_by') || (likeTarget ? 'similarity' : customProfile?.sort ?? builtInProfile?.sort ?? 'ai');
  const sorted = sortItems(candidates, sortBy, ctx.classifications);

  const totalResults = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalResults / limit));
  const offset = (page - 1) * limit;
  const pageItems = sorted.slice(offset, offset + limit);

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      page,
      total_pages: totalPages,
      total_results: totalResults,
      results: pageItems.map(({ item, analyzed }) => toTitleCard(item, analyzed, ctx.origin)),
    },
  };
}

export async function handleV1Search(reqUrl: URL, deps: V1Deps = {}) {
  const q = (reqUrl.searchParams.get('q') ?? '').trim();
  if (!q) {
    return { status: 422, body: { error: 'Query parameter `q` is required.' } };
  }
  const ctx = await loadPoolContext(reqUrl, deps);
  const mediaType = parseMediaTypeParam(reqUrl.searchParams.get('type'));
  const { page, limit } = parsePageAndLimit(reqUrl, 24);
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);

  const matched = ctx.items
    .filter((item) => !mediaType || item.type === mediaType)
    .filter((item) => {
      const hay = `${item.name} ${item.year ?? ''} ${item.genres.join(' ')} ${item.description ?? ''}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    })
    .map((item) => ({ item, analyzed: ctx.analyzedById.get(`${item.type}:${item.id}`)! }));

  const sorted = sortItems(matched, 'popularity', ctx.classifications);
  const totalResults = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalResults / limit));
  const offset = (page - 1) * limit;

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      page,
      total_pages: totalPages,
      total_results: totalResults,
      results: sorted
        .slice(offset, offset + limit)
        .map(({ item, analyzed }) => toTitleCard(item, analyzed, ctx.origin)),
    },
  };
}

export async function handleV1MeProfilesList(reqUrl: URL, deps: V1Deps = {}) {
  const ctx = await loadPoolContext(reqUrl, deps);
  const custom = loadCustomProfiles();
  const profiles = custom.map((profile: CustomProfile) => {
    const count = ctx.items.filter((item) =>
      matchesDiscoverFilter(
        item,
        profile,
        ctx.classifications.get(item.id),
        ctx.analyzedById.get(`${item.type}:${item.id}`)
      )
    ).length;
    return {
      ...profile,
      slug: customProfileSlug(profile.id),
      title_count: count,
    };
  });

  return {
    status: 200,
    body: {
      attribution: attribution(ctx.origin),
      profiles,
    },
  };
}

export function handleV1MeProfileSave(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, body: { error: 'Request body must be a JSON object.' } };
  }
  const input = body as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) return { status: 400, body: { error: 'Profile name is required.' } };
  if (name.length > 80) return { status: 400, body: { error: 'Profile name must be 80 characters or less.' } };

  const filter: DiscoverFilter = {
    mediaType:
      input.mediaType === 'movie' || input.mediaType === 'series' ? input.mediaType : undefined,
    includeGenres: Array.isArray(input.includeGenres)
      ? input.includeGenres.filter((g): g is Category => typeof g === 'string')
      : undefined,
    excludeGenres: Array.isArray(input.excludeGenres)
      ? input.excludeGenres.filter((g): g is Category => typeof g === 'string')
      : undefined,
    countries: Array.isArray(input.countries)
      ? input.countries.filter((c): c is string => typeof c === 'string')
      : undefined,
    minRating: typeof input.minRating === 'number' ? input.minRating : undefined,
    maxRating: typeof input.maxRating === 'number' ? input.maxRating : undefined,
    yearFrom: typeof input.yearFrom === 'number' ? input.yearFrom : undefined,
    yearTo: typeof input.yearTo === 'number' ? input.yearTo : undefined,
    maxAge: typeof input.maxAge === 'number' ? input.maxAge : undefined,
    minAge: typeof input.minAge === 'number' ? input.minAge : undefined,
    tags: Array.isArray(input.tags)
      ? input.tags.filter((t): t is string => typeof t === 'string')
      : undefined,
    text: typeof input.text === 'string' ? input.text : undefined,
    characteristics:
      input.characteristics && typeof input.characteristics === 'object'
        ? (input.characteristics as DiscoverFilter['characteristics'])
        : undefined,
    maxIrritants:
      input.maxIrritants && typeof input.maxIrritants === 'object'
        ? (input.maxIrritants as DiscoverFilter['maxIrritants'])
        : undefined,
    sort:
      input.sort === 'ai' || input.sort === 'rating' || input.sort === 'popularity' || input.sort === 'blended'
        ? input.sort
        : 'ai',
  };

  const saved = saveCustomProfile({
    id: typeof input.id === 'string' ? input.id : undefined,
    name,
    description: typeof input.description === 'string' ? input.description : '',
    isMain: Boolean(input.isMain ?? input.is_main),
    filter,
  });

  return {
    status: 201,
    body: {
      profile: {
        ...saved,
        slug: customProfileSlug(saved.id),
      },
    },
  };
}

export function handleV1MeProfileDelete(id: string) {
  const deleted = deleteCustomProfile(id);
  if (!deleted) {
    return { status: 404, body: { error: `Custom profile not found: ${id}` } };
  }
  return { status: 200, body: { deleted: true, id } };
}

export function buildLocalOpenApiSpec(origin: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'catalogAi Profiles & Discovery API',
      version: '1.0.0',
      description:
        'Self-hosted profiles, Door mood/irritant/age analysis, similarity discovery and custom taste profiles powered locally by catalogAi.',
    },
    servers: [{ url: origin }],
    paths: {
      '/api/v1/profiles': {
        get: {
          summary: 'Ready-made profiles',
          description: 'Lists all built-in mood, theme, format, year and quality profiles with live title counts.',
          parameters: [
            { name: 'country', in: 'query', schema: { type: 'string', default: 'US' } },
            { name: 'providers', in: 'query', schema: { type: 'string', example: 'nfx,dnp,amp' } },
          ],
        },
      },
      '/api/v1/profiles/{slug}': {
        get: {
          summary: 'Titles of one ready-made or custom profile',
          parameters: [
            { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['movie', 'tv'] } },
            { name: 'sort_by', in: 'query', schema: { type: 'string', enum: ['ai', 'rating', 'popularity', 'blended', 'year'] } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 24 } },
          ],
        },
      },
      '/api/v1/titles/{id}': {
        get: {
          summary: 'One title: its Door and full multi-axis Analysis breakdown',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string', example: 'tt1375666' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['movie', 'tv'] } },
          ],
        },
      },
      '/api/v1/discover': {
        get: {
          summary: 'Filter titles by mood axes, irritants, genres, year, age, or find similar titles',
          parameters: [
            { name: 'like', in: 'query', schema: { type: 'string' } },
            { name: 'similar_by', in: 'query', schema: { type: 'string', enum: ['meaning', 'tags', 'analysis'] } },
            { name: 'profile', in: 'query', schema: { type: 'string' } },
            { name: 'media_type', in: 'query', schema: { type: 'string', enum: ['movie', 'tv'] } },
            { name: 'with_genres', in: 'query', schema: { type: 'string' } },
            { name: 'exclude_genres', in: 'query', schema: { type: 'string' } },
            { name: 'with_origin_country', in: 'query', schema: { type: 'string' } },
            { name: 'with_params', in: 'query', schema: { type: 'string', example: 'tone:1-3,pacing:3-5,bleakness:0-1' } },
            { name: 'with_tags', in: 'query', schema: { type: 'string' } },
            { name: 'with_text', in: 'query', schema: { type: 'string' } },
            { name: 'base_rating.gte', in: 'query', schema: { type: 'number' } },
            { name: 'primary_release_date.gte', in: 'query', schema: { type: 'string' } },
            { name: 'primary_release_date.lte', in: 'query', schema: { type: 'string' } },
            { name: 'age_min.lte', in: 'query', schema: { type: 'integer' } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 24 } },
          ],
        },
      },
      '/api/v1/search': {
        get: {
          summary: 'Search pool titles by name with Door metadata',
          parameters: [
            { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['movie', 'tv'] } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 24 } },
          ],
        },
      },
      '/api/v1/me/profiles': {
        get: { summary: 'List your saved custom profiles' },
        post: { summary: 'Create or update a custom profile' },
      },
      '/api/v1/me/profiles/{id}': {
        delete: { summary: 'Delete a saved custom profile' },
      },
    },
  };
}
