/**
 * Catalog row assembly: pool items + category assignments -> Stremio metas
 * keyed by catalog id (`ai-trending:movie`, `ai-top:series`, `ai-<slug>:movie`).
 *
 * Trending orders by best per-provider JustWatch rank, then rating, then year
 * (cap 100). Top orders by rating (unrated last), tie-broken by rank (cap 50).
 * Genre rows keep at most 2 assignments per title, ordered by rank (cap 100).
 * Every base row and every requested category row is always emitted.
 */

import type { Category } from '../ai/taxonomy';
import type { MediaType } from '../providers';
import type { StremioMeta } from '../stremio';
import type { PoolItem } from './pool';

const TRENDING_LIMIT = 100;
const TOP_LIMIT = 50;
const GENRE_LIMIT = 100;
const MAX_GENRE_ROWS = 2;

export function slugify(category: string): string {
  return category.toLowerCase().replace(/[^a-z0-9]+/g, '-');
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

export function buildRows(
  items: PoolItem[],
  opts: {
    categories: Category[];
    classifications: Map<string, { categories: string[] }>;
  }
): Record<string, StremioMeta[]> {
  const { categories, classifications } = opts;
  const rows: Record<string, StremioMeta[]> = {};
  const types: MediaType[] = ['movie', 'series'];

  for (const type of types) {
    rows[`ai-trending:${type}`] = [];
    rows[`ai-top:${type}`] = [];
  }
  for (const category of categories) {
    for (const type of types) rows[`ai-${slugify(category)}:${type}`] = [];
  }

  for (const type of types) {
    const pool = items.filter((item) => item.type === type);

    rows[`ai-trending:${type}`] = [...pool].sort(byTrending).slice(0, TRENDING_LIMIT).map(toMeta);
    rows[`ai-top:${type}`] = [...pool].sort(byTop).slice(0, TOP_LIMIT).map(toMeta);

    for (const category of categories) {
      rows[`ai-${slugify(category)}:${type}`] = pool
        .filter((item) => (classifications.get(item.id)?.categories ?? []).slice(0, MAX_GENRE_ROWS).includes(category))
        .sort((a, b) => bestRank(a) - bestRank(b))
        .slice(0, GENRE_LIMIT)
        .map(toMeta);
    }
  }

  return rows;
}
