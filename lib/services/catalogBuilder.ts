/**
 * Catalog row assembly: pool items + category assignments -> Stremio metas
 * keyed by catalog id (`ai-trending:movie`, `ai-top:series`, `ai-<slug>:movie`).
 *
 * Rows are built in full (up to MAX_ROW_ITEMS as a safety cap) so the route
 * handler can paginate them with Stremio's `skip` extra without refetching.
 * AI Recommended rows sort by the AI recommendation score when available.
 */

import type { Category } from '../ai/taxonomy';
import {
  DEFAULT_PROVIDER_ROW_SORT,
  DEFAULT_RANKING_MODE,
  DEFAULT_RANKING_WEIGHTS,
  type RankingMode,
  type RankingOptions,
} from '../ai/providers';
import { analyzeTitle, type AnalyzedTitle } from '../analysis';
import {
  getCustomProfile,
  isCustomProfileSlug,
  matchesDiscoverFilter,
} from '../custom-profiles';
import {
  getProfile,
  isProfileSlug,
  matchesProfileDefinition,
  type ProfileSort,
} from '../profiles';
import { PROVIDERS, type MediaType } from '../providers';
import type { StremioMeta } from '../stremio';
import type { PoolItem } from './pool';

const MAX_ROW_ITEMS = 1000;
const MAX_GENRE_ROWS = 2;

export function slugify(category: string): string {
  return category.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/** Catalog id prefix for a per-provider row, e.g. `ai-provider-nfx`. */
export function providerRowId(providerId: string): string {
  return `ai-provider-${providerId}`;
}

function bestRank(item: PoolItem): number {
  const ranks = item.providers.map((p) => p.rank);
  return ranks.length > 0 ? Math.min(...ranks) : Number.POSITIVE_INFINITY;
}

function rating(item: PoolItem): number {
  return item.imdbRating ?? Number.NEGATIVE_INFINITY;
}

function year(item: PoolItem): number {
  return item.year ?? 0;
}

function toMeta(item: PoolItem): StremioMeta {
  const meta: StremioMeta = {
    id: item.id,
    type: item.type,
    name: item.name,
    poster: item.poster,
    posterShape: 'poster',
    genres: item.genres,
    releaseInfo: item.year ? String(item.year) : undefined,
  };
  if (Number(item.imdbRating) > 0) meta.imdbRating = item.imdbRating;
  return meta;
}

function byTrending(a: PoolItem, b: PoolItem): number {
  return bestRank(a) - bestRank(b) || rating(b) - rating(a) || year(b) - year(a);
}

function byTop(a: PoolItem, b: PoolItem): number {
  return rating(b) - rating(a) || bestRank(a) - bestRank(b);
}

const CURRENT_YEAR = new Date().getFullYear();

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

type ClassificationLookup = Map<
  string,
  { categories: string[]; source?: string; score?: number }
>;

function aiScoreFor(item: PoolItem, classifications: ClassificationLookup): number | undefined {
  const entry = classifications.get(item.id);
  return entry?.source === 'llm' && typeof entry.score === 'number' ? entry.score : undefined;
}

/** Weighted 0..1 blend of AI score, IMDb rating, popularity rank and recency. */
function compareWithMode(
  a: PoolItem,
  b: PoolItem,
  mode: RankingMode | ProfileSort,
  classifications: ClassificationLookup,
  weights: RankingOptions['weights']
): number {
  if (mode === 'rating') return byTop(a, b);
  if (mode === 'popularity') return byTrending(a, b);
  if (mode === 'blended') {
    const diff =
      blendedScore(b, classifications, weights) -
      blendedScore(a, classifications, weights);
    if (Math.abs(diff) > 1e-9) return diff;
    return byTop(a, b);
  }
  const sa = aiScoreFor(a, classifications);
  const sb = aiScoreFor(b, classifications);
  if (sa !== undefined && sb !== undefined) return sb - sa || byTop(a, b);
  if (sa !== undefined) return -1;
  if (sb !== undefined) return 1;
  return byTop(a, b);
}

function matchesProfile(
  item: PoolItem,
  slug: string,
  classifications: ClassificationLookup,
  analyzed?: AnalyzedTitle
): boolean {
  const hint = classifications.get(item.id);
  const builtIn = getProfile(slug);
  if (builtIn) {
    return matchesProfileDefinition(item, builtIn, hint, analyzed);
  }
  const custom = getCustomProfile(slug);
  if (custom) {
    return matchesDiscoverFilter(item, custom, hint, analyzed);
  }
  return false;
}

function blendedScore(
  item: PoolItem,
  classifications: ClassificationLookup,
  weights: RankingOptions['weights']
): number {
  const total = weights.ai + weights.rating + weights.popularity + weights.recency;
  if (total <= 0) return Number.isFinite(rating(item)) ? clamp01(rating(item) / 10) : 0;
  const ai = aiScoreFor(item, classifications);
  const aiVal = ai !== undefined ? clamp01(ai / 100) : 0;
  const ratingVal = Number.isFinite(rating(item)) ? clamp01(rating(item) / 10) : 0;
  const rank = bestRank(item);
  const popularityVal = Number.isFinite(rank) ? clamp01(1 - rank / 100) : 0;
  const recencyVal = year(item) > 0 ? clamp01((year(item) - (CURRENT_YEAR - 20)) / 20) : 0;
  return (
    (aiVal * weights.ai +
      ratingVal * weights.rating +
      popularityVal * weights.popularity +
      recencyVal * weights.recency) /
    total
  );
}

export function buildRows(
  items: PoolItem[],
  opts: {
    categories: Category[];
    classifications: ClassificationLookup;
    providers?: string[];
    profiles?: string[];
    ranking?: RankingOptions;
  }
): Record<string, StremioMeta[]> {
  const { categories, classifications } = opts;
  const profileSlugs = [...new Set(opts.profiles ?? [])].filter(
    (slug) => isProfileSlug(slug) || isCustomProfileSlug(slug)
  );
  const ranking: RankingOptions = opts.ranking ?? {
    mode: DEFAULT_RANKING_MODE,
    weights: DEFAULT_RANKING_WEIGHTS,
    providerSort: DEFAULT_PROVIDER_ROW_SORT,
  };
  const types: MediaType[] = ['movie', 'series'];
  const providerIds = [...new Set(opts.providers ?? [])].filter((id) => Object.hasOwn(PROVIDERS, id));
  const rows: Record<string, StremioMeta[]> = {};

  for (const type of types) {
    rows[`ai-picks:${type}`] = [];
    rows[`ai-trending:${type}`] = [];
    rows[`ai-top:${type}`] = [];
  }
  for (const providerId of providerIds) {
    for (const type of PROVIDERS[providerId].types) rows[`${providerRowId(providerId)}:${type}`] = [];
  }
  for (const category of categories) {
    for (const type of types) rows[`ai-${slugify(category)}:${type}`] = [];
  }
  for (const slug of profileSlugs) {
    for (const type of types) rows[`profile-${slug}:${type}`] = [];
  }

  for (const type of types) {
    const pool = items.filter((item) => item.type === type);

    // Per-provider rows: everything available on that service, ordered by the
    // service's own JustWatch rank (then rating/year).
    for (const providerId of providerIds) {
      if (!PROVIDERS[providerId].types.includes(type)) continue;
      const rankFor = (item: PoolItem): number =>
        item.providers.find((provider) => provider.id === providerId)?.rank ?? Number.POSITIVE_INFINITY;
      const compareProvider = (a: PoolItem, b: PoolItem): number => {
        if (ranking.providerSort === 'rating') return byTop(a, b);
        if (ranking.providerSort === 'ai') {
          const sa = aiScoreFor(a, classifications);
          const sb = aiScoreFor(b, classifications);
          if (sa !== undefined && sb !== undefined) return sb - sa || byTop(a, b);
          if (sa !== undefined) return -1;
          if (sb !== undefined) return 1;
          return byTop(a, b);
        }
        if (ranking.providerSort === 'blended') {
          const diff =
            blendedScore(b, classifications, ranking.weights) -
            blendedScore(a, classifications, ranking.weights);
          if (Math.abs(diff) > 1e-9) return diff;
          return byTop(a, b);
        }
        const ra = rankFor(a);
        const rb = rankFor(b);
        if (ra !== rb) return ra - rb;
        return rating(b) - rating(a) || year(b) - year(a);
      };
      rows[`${providerRowId(providerId)}:${type}`] = pool
        .filter((item) => item.providers.some((provider) => provider.id === providerId))
        .sort(compareProvider)
        .slice(0, MAX_ROW_ITEMS)
        .map(toMeta);
    }

    rows[`ai-trending:${type}`] = [...pool].sort(byTrending).slice(0, MAX_ROW_ITEMS).map(toMeta);
    rows[`ai-top:${type}`] = [...pool].sort(byTop).slice(0, MAX_ROW_ITEMS).map(toMeta);

    // AI Recommendations: titles the AI actually classified, ordered by the
    // model's recommendation score (then rating/rank). If AI has not classified
    // any titles yet (offline/fallback), fall back to the top-rated titles.
    const aiClassified = pool.filter((item) => classifications.get(item.id)?.source === 'llm');
    const picksPool = aiClassified.length > 0 ? aiClassified : pool;
    rows[`ai-picks:${type}`] = [...picksPool]
      .sort((a, b) => compareWithMode(a, b, ranking.mode, classifications, ranking.weights))
      .slice(0, MAX_ROW_ITEMS)
      .map(toMeta);

    const analyzedById = profileSlugs.length > 0
      ? new Map(pool.map((item) => [item.id, analyzeTitle(item, classifications.get(item.id))]))
      : null;

    for (const slug of profileSlugs) {
      const sortMode: ProfileSort = getProfile(slug)?.sort ?? getCustomProfile(slug)?.sort ?? 'ai';
      rows[`profile-${slug}:${type}`] = pool
        .filter((item) => matchesProfile(item, slug, classifications, analyzedById?.get(item.id)))
        .sort((a, b) => compareWithMode(a, b, sortMode, classifications, ranking.weights))
        .slice(0, MAX_ROW_ITEMS)
        .map(toMeta);
    }

    for (const category of categories) {
      rows[`ai-${slugify(category)}:${type}`] = pool
        .filter((item) => (classifications.get(item.id)?.categories ?? []).slice(0, MAX_GENRE_ROWS).includes(category))
        .sort((a, b) => bestRank(a) - bestRank(b))
        .slice(0, MAX_ROW_ITEMS)
        .map(toMeta);
    }
  }

  return rows;
}
