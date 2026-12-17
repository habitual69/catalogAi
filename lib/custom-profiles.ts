/**
 * Custom user profiles & OpenAPI-style /discover filter engine.
 *
 * Custom profiles are persisted locally in `cache/custom-profiles.json` and
 * can be exposed both through `/api/v1/me/profiles` + `/api/v1/discover` and
 * inside Stremio catalogs using `custom-<id>` slugs.
 */

import { CATEGORIES, type Category } from './ai/taxonomy';
import {
  analyzeTitle,
  type AnalyzedTitle,
  type CharacteristicAxis,
  type ClassificationHint,
  type IrritantParam,
} from './analysis';
import { loadCache, saveCache } from './cache';
import { matchesProfileDefinition, type ProfileDefinition, type ProfileSort } from './profiles';
import type { MediaType } from './providers';
import { emitLiveEvent } from './realtime';
import type { PoolItem } from './services/pool';

const CACHE_NAME = 'custom-profiles';
export const CUSTOM_PROFILE_PREFIX = 'custom-';

export interface DiscoverFilter {
  mediaType?: MediaType;
  includeGenres?: Category[];
  excludeGenres?: Category[];
  countries?: string[];
  minRating?: number;
  maxRating?: number;
  yearFrom?: number;
  yearTo?: number;
  maxAge?: number;
  minAge?: number;
  tags?: string[];
  text?: string;
  characteristics?: Partial<Record<CharacteristicAxis, [number, number]>>;
  maxIrritants?: Partial<Record<IrritantParam, number>>;
  sort?: ProfileSort;
}

export interface CustomProfile extends DiscoverFilter {
  id: string;
  name: string;
  description: string;
  isMain: boolean;
  createdAt: number;
  updatedAt: number;
}

function sanitizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function customProfileSlug(id: string): string {
  return `${CUSTOM_PROFILE_PREFIX}${id}`;
}

export function extractCustomProfileId(slug: string): string | null {
  if (!slug.startsWith(CUSTOM_PROFILE_PREFIX)) return null;
  const id = slug.slice(CUSTOM_PROFILE_PREFIX.length);
  return /^[a-z0-9][a-z0-9-]{0,47}$/.test(id) ? id : null;
}

export function loadCustomProfiles(): CustomProfile[] {
  const raw = loadCache<unknown>(CACHE_NAME);
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is CustomProfile => {
    if (!item || typeof item !== 'object') return false;
    const rec = item as Partial<CustomProfile>;
    return typeof rec.id === 'string' && typeof rec.name === 'string';
  });
}

export function getCustomProfile(idOrSlug: string): CustomProfile | undefined {
  const id = extractCustomProfileId(idOrSlug) ?? idOrSlug;
  return loadCustomProfiles().find((p) => p.id === id);
}

export function isCustomProfileSlug(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const id = extractCustomProfileId(value);
  return id !== null && getCustomProfile(id) !== undefined;
}

export function saveCustomProfile(input: {
  id?: string;
  name: string;
  description?: string;
  isMain?: boolean;
  filter: DiscoverFilter;
}): CustomProfile {
  const existing = loadCustomProfiles();
  const baseId = sanitizeSlug(input.id || input.name) || `profile-${Date.now()}`;
  const existingIndex = existing.findIndex((p) => p.id === baseId);
  const now = Date.now();

  const record: CustomProfile = {
    id: baseId,
    name: input.name.trim(),
    description: (input.description ?? '').trim(),
    isMain: Boolean(input.isMain),
    createdAt: existingIndex >= 0 ? existing[existingIndex].createdAt : now,
    updatedAt: now,
    ...normalizeFilter(input.filter),
  };

  if (record.isMain) {
    for (const item of existing) item.isMain = false;
  }

  if (existingIndex >= 0) {
    existing[existingIndex] = record;
  } else {
    existing.push(record);
  }
  saveCache(CACHE_NAME, existing);
  emitLiveEvent('profiles');
  return record;
}

export function deleteCustomProfile(id: string): boolean {
  const existing = loadCustomProfiles();
  const filtered = existing.filter((p) => p.id !== id);
  if (filtered.length === existing.length) return false;
  saveCache(CACHE_NAME, filtered);
  emitLiveEvent('profiles');
  return true;
}

function normalizeFilter(filter: DiscoverFilter): DiscoverFilter {
  const validCategories = new Set<string>(CATEGORIES);
  const out: DiscoverFilter = {
    sort: filter.sort ?? 'ai',
  };
  if (filter.mediaType === 'movie' || filter.mediaType === 'series') out.mediaType = filter.mediaType;
  if (filter.includeGenres?.length) {
    out.includeGenres = filter.includeGenres.filter((g): g is Category => validCategories.has(g));
  }
  if (filter.excludeGenres?.length) {
    out.excludeGenres = filter.excludeGenres.filter((g): g is Category => validCategories.has(g));
  }
  if (filter.countries?.length) {
    out.countries = [
      ...new Set(filter.countries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c))),
    ];
  }
  if (typeof filter.minRating === 'number' && Number.isFinite(filter.minRating)) out.minRating = filter.minRating;
  if (typeof filter.maxRating === 'number' && Number.isFinite(filter.maxRating)) out.maxRating = filter.maxRating;
  if (typeof filter.yearFrom === 'number' && Number.isFinite(filter.yearFrom)) out.yearFrom = filter.yearFrom;
  if (typeof filter.yearTo === 'number' && Number.isFinite(filter.yearTo)) out.yearTo = filter.yearTo;
  if (typeof filter.maxAge === 'number' && Number.isFinite(filter.maxAge)) out.maxAge = filter.maxAge;
  if (typeof filter.minAge === 'number' && Number.isFinite(filter.minAge)) out.minAge = filter.minAge;
  if (filter.tags?.length) out.tags = filter.tags.map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (filter.text?.trim()) out.text = filter.text.trim();
  if (filter.characteristics) out.characteristics = filter.characteristics;
  if (filter.maxIrritants) out.maxIrritants = filter.maxIrritants;
  return out;
}

/**
 * Parse OpenAPI `with_params` grammar (`axis:lo-hi,irritant:0-1,...`).
 */
export function parseWithParams(raw?: string | null): {
  characteristics: Partial<Record<CharacteristicAxis, [number, number]>>;
  maxIrritants: Partial<Record<IrritantParam, number>>;
} {
  const characteristics: Partial<Record<CharacteristicAxis, [number, number]>> = {};
  const maxIrritants: Partial<Record<IrritantParam, number>> = {};
  if (!raw) return { characteristics, maxIrritants };

  const charAxes = new Set<string>(['tone', 'humor', 'pacing', 'intellectual_demand']);
  const irritantParams = new Set<string>([
    'bleakness',
    'fear_factor',
    'graphic_violence',
    'sexual_content',
    'strong_language',
    'open_ending',
    'absurdism',
    'complexity_overload',
    'vulgar_humor',
  ]);

  for (const token of raw.split(',')) {
    const [keyPart, rangePart] = token.trim().split(':');
    if (!keyPart || !rangePart) continue;
    const [loRaw, hiRaw] = rangePart.split('-');
    const lo = Number(loRaw);
    const hi = hiRaw !== undefined ? Number(hiRaw) : lo;
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;

    if (charAxes.has(keyPart)) {
      characteristics[keyPart as CharacteristicAxis] = [lo, hi];
    } else if (irritantParams.has(keyPart)) {
      maxIrritants[keyPart as IrritantParam] = hi;
    }
  }
  return { characteristics, maxIrritants };
}

export function customProfileToDefinition(profile: CustomProfile): ProfileDefinition {
  return {
    slug: customProfileSlug(profile.id),
    name: profile.name,
    group: 'mood',
    description: profile.description || 'Custom user profile',
    types: profile.mediaType ? [profile.mediaType] : undefined,
    includeAny: profile.includeGenres,
    excludeAny: profile.excludeGenres,
    countriesAny: profile.countries,
    minRating: profile.minRating,
    maxRating: profile.maxRating,
    yearFrom: profile.yearFrom,
    yearTo: profile.yearTo,
    tagsAny: profile.tags,
    keywords: profile.text ? [profile.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')] : undefined,
    characteristics: profile.characteristics,
    maxIrritants: profile.maxIrritants,
    sort: profile.sort ?? 'ai',
  };
}

/**
 * Evaluate a PoolItem against a DiscoverFilter / CustomProfile.
 */
export function matchesDiscoverFilter(
  item: PoolItem,
  filter: DiscoverFilter,
  classification?: ClassificationHint,
  precomputed?: AnalyzedTitle
): boolean {
  const analyzed = precomputed ?? analyzeTitle(item, classification);

  if (filter.minAge !== undefined && (analyzed.door.age?.minAge ?? 0) < filter.minAge) {
    return false;
  }
  if (filter.maxAge !== undefined && (analyzed.door.age?.minAge ?? 0) > filter.maxAge) {
    return false;
  }

  // Country filter requires ALL items to match one of the requested countries (if specified)
  if (filter.countries && filter.countries.length > 0) {
    if (!filter.countries.some((c) => analyzed.countries.includes(c))) return false;
  }

  if (filter.tags && filter.tags.length > 0) {
    if (!filter.tags.some((t) => analyzed.tags.includes(t))) return false;
  }

  if (filter.text && filter.text.trim()) {
    const q = filter.text.trim().toLowerCase();
    const haystack = `${item.name} ${item.genres.join(' ')} ${item.description ?? ''}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  const def = customProfileToDefinition({
    id: 'discover',
    name: 'discover',
    description: '',
    isMain: false,
    createdAt: 0,
    updatedAt: 0,
    ...filter,
    countries: undefined,
    tags: undefined,
    text: undefined,
  });

  return matchesProfileDefinition(item, def, classification, analyzed);
}
