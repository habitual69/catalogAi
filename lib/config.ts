/**
 * Config codec - the shareable addon config is base64 of
 * `providers.csv:country:categories.csv:rpdbKey:timestamp`.
 */

import { PROVIDERS } from './providers';
import { CATEGORIES, type Category } from './ai/taxonomy';
import { isCustomProfileSlug } from './custom-profiles';
import { isProfileSlug } from './profiles';

function isKnownProfileSlug(value: unknown): value is string {
  return isProfileSlug(value) || isCustomProfileSlug(value);
}

export interface AddonConfig {
  providers: string[];
  country: string;
  categories: Category[];
  rpdbKey: string;
  timestamp: number;
  /** Selected built-in curated profile slugs (optional for older configs). */
  profiles?: string[];
}

export const DEFAULT_CATEGORIES: Category[] = ['Action', 'Comedy', 'Drama'];

export function encodeConfig({
  providers = [],
  country = 'US',
  categories = DEFAULT_CATEGORIES,
  rpdbKey = '',
  timestamp = Date.now(),
  profiles = [],
}: Partial<AddonConfig> = {}): string {
  const parts = [providers.join(','), country, categories.join(','), rpdbKey, timestamp];
  const validProfiles = [...new Set(profiles.filter(isKnownProfileSlug))];
  if (validProfiles.length > 0) parts.push(validProfiles.join(','));
  return Buffer.from(parts.join(':'), 'utf8').toString('base64');
}

export function decodeConfig(raw = ''): AddonConfig {
  let parts: string[] = [];
  try {
    parts = Buffer.from(String(raw), 'base64').toString('utf8').split(':');
  } catch {
    parts = [];
  }
  const [providers = '', country = '', categories = '', rpdbKey = '', timestamp = '', profiles = ''] =
    parts;
  const countryCode = country.toUpperCase();
  const validCategories = categories
    .split(',')
    .map(s => s.trim())
    .filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c));
  const config: AddonConfig = {
    providers: providers.split(',').map(s => s.trim()).filter(id => Object.hasOwn(PROVIDERS, id)),
    country: /^[A-Z]{2}$/.test(countryCode) ? countryCode : 'US',
    categories: validCategories.length ? validCategories : DEFAULT_CATEGORIES,
    rpdbKey: rpdbKey || '',
    timestamp: Number(timestamp) || 0,
  };
  const validProfiles = [...new Set(profiles.split(',').map(s => s.trim()).filter(isKnownProfileSlug))].slice(0, 30);
  if (validProfiles.length > 0) config.profiles = validProfiles;
  return config;
}
