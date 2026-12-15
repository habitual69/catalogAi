/**
 * Stremio addon manifest - the catalogs advertised must exactly match the
 * row keys emitted by the catalog builder, so ids are built with the same
 * `slugify` used there.
 */

import type { AddonConfig } from './config';
import type { MediaType } from './providers';
import { slugify } from './services/catalogBuilder';

export interface StremioManifest {
  id: string;
  version: string;
  name: string;
  description: string;
  logo?: string;
  resources: string[];
  types: MediaType[];
  idPrefixes: string[];
  catalogs: { id: string; type: MediaType; name: string }[];
  behaviorHints: { configurable: boolean };
}

export function buildManifest(config: AddonConfig, baseUrl: string): StremioManifest {
  const catalogs: StremioManifest['catalogs'] = [
    { id: 'ai-trending', type: 'movie', name: 'Trending Movies' },
    { id: 'ai-trending', type: 'series', name: 'Trending Series' },
    { id: 'ai-top', type: 'movie', name: 'Top Movies' },
    { id: 'ai-top', type: 'series', name: 'Top Series' },
  ];
  for (const category of config.categories) {
    catalogs.push({ id: `ai-${slugify(category)}`, type: 'movie', name: `${category} Movies` });
    catalogs.push({ id: `ai-${slugify(category)}`, type: 'series', name: `${category} Series` });
  }

  return {
    id: 'pw.ers.catalogai',
    version: process.env.npm_package_version ?? '2.0.0',
    name: 'catalogAi',
    description: 'AI-organized streaming catalogs for Stremio',
    logo: `${baseUrl}/logo.svg`,
    resources: ['catalog'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    catalogs,
    behaviorHints: { configurable: true },
  };
}
