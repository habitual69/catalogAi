/**
 * Stremio addon manifest - the catalogs advertised must exactly match the
 * row keys emitted by the catalog builder, so ids are built with the same
 * `slugify` used there.
 */

import type { AddonConfig } from './config';
import { getCustomProfile, isCustomProfileSlug } from './custom-profiles';
import { getProfile, isProfileSlug } from './profiles';
import { PROVIDERS, type MediaType } from './providers';
import { providerRowId, slugify } from './services/catalogBuilder';

export interface ManifestCatalogExtra {
  name: string;
  isRequired?: boolean;
}

export interface StremioManifest {
  id: string;
  version: string;
  name: string;
  description: string;
  logo?: string;
  resources: string[];
  types: MediaType[];
  idPrefixes: string[];
  catalogs: {
    id: string;
    type: MediaType;
    name: string;
    extra?: ManifestCatalogExtra[];
  }[];
  behaviorHints: { configurable: boolean };
}

export interface ManifestMode {
  aiActive: boolean;
  providerName?: string;
  model?: string;
}

export function buildManifest(config: AddonConfig, baseUrl: string, mode?: ManifestMode): StremioManifest {
  const suffix = mode ? (mode.aiActive ? ' (AI)' : ' (Fallback)') : '';
  const skipExtra = (): ManifestCatalogExtra[] => [{ name: 'skip', isRequired: false }];
  const catalogs: StremioManifest['catalogs'] = [
    { id: 'ai-picks', type: 'movie', name: `AI Recommended Movies${suffix}`, extra: skipExtra() },
    { id: 'ai-picks', type: 'series', name: `AI Recommended Series${suffix}`, extra: skipExtra() },
  ];

  // Provider-wise rows for every selected service (honoring movie/series
  // support), so e.g. Netflix Movies/Series and Disney+ Movies/Series appear
  // next to AI Recommended in Stremio.
  for (const providerId of [...new Set(config.providers)]) {
    if (!Object.hasOwn(PROVIDERS, providerId)) continue;
    const provider = PROVIDERS[providerId];
    for (const type of provider.types) {
      catalogs.push({
        id: providerRowId(providerId),
        type,
        name: `${provider.name} ${type === 'movie' ? 'Movies' : 'Series'}`,
        extra: skipExtra(),
      });
    }
  }

  for (const slug of [...new Set(config.profiles ?? [])]) {
    if (isProfileSlug(slug)) {
      const profile = getProfile(slug)!;
      catalogs.push({
        id: `profile-${slug}`,
        type: 'movie',
        name: `${profile.name} Movies`,
        extra: skipExtra(),
      });
      catalogs.push({
        id: `profile-${slug}`,
        type: 'series',
        name: `${profile.name} Series`,
        extra: skipExtra(),
      });
    } else if (isCustomProfileSlug(slug)) {
      const custom = getCustomProfile(slug)!;
      const types: MediaType[] = custom.mediaType ? [custom.mediaType] : ['movie', 'series'];
      for (const type of types) {
        catalogs.push({
          id: `profile-${slug}`,
          type,
          name: `${custom.name} ${type === 'movie' ? 'Movies' : 'Series'}`,
          extra: skipExtra(),
        });
      }
    }
  }

  catalogs.push(
    { id: 'ai-trending', type: 'movie', name: 'Trending Movies', extra: skipExtra() },
    { id: 'ai-trending', type: 'series', name: 'Trending Series', extra: skipExtra() },
    { id: 'ai-top', type: 'movie', name: 'Top Movies', extra: skipExtra() },
    { id: 'ai-top', type: 'series', name: 'Top Series', extra: skipExtra() }
  );

  for (const category of config.categories) {
    catalogs.push({
      id: `ai-${slugify(category)}`,
      type: 'movie',
      name: `${category} Movies${suffix}`,
      extra: skipExtra(),
    });
    catalogs.push({
      id: `ai-${slugify(category)}`,
      type: 'series',
      name: `${category} Series${suffix}`,
      extra: skipExtra(),
    });
  }

  const selectedServices = [...new Set(config.providers)]
    .filter((id) => Object.hasOwn(PROVIDERS, id))
    .map((id) => PROVIDERS[id].name);
  const serviceSummary =
    selectedServices.length > 0 ? selectedServices.join(', ') : 'default streaming services';
  const profileCount = [...new Set(config.profiles ?? [])].length;

  const modeSummary = mode?.aiActive
    ? `AI active: ${mode.providerName ?? 'provider'}${mode.model ? ` (${mode.model})` : ''}.`
    : mode
      ? 'Fallback mode (IMDb ratings & deterministic genre classifier).'
      : 'AI-backed with deterministic ratings fallback.';

  const description = [
    `AI-organized Stremio catalogs for ${config.country} (${serviceSummary}).`,
    `Includes ${catalogs.length} shelves: AI Recommended, per-provider rows, Trending, Top, ${config.categories.length} genres${profileCount > 0 ? `, and ${profileCount} curated mood/theme profiles` : ''}.`,
    modeSummary,
  ].join(' ');

  return {
    id: 'pw.ers.catalogai',
    version: process.env.npm_package_version ?? '2.0.0',
    name: 'catalogAi',
    description,
    logo: `${baseUrl}/logo.svg`,
    resources: ['catalog'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    catalogs,
    behaviorHints: { configurable: true },
  };
}
