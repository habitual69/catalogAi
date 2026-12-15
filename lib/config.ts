/**
 * Config codec - the shareable addon config is base64 of
 * `providers.csv:country:categories.csv:rpdbKey:timestamp`.
 */

import { PROVIDERS } from './providers';
import { CATEGORIES, type Category } from './ai/taxonomy';

export interface AddonConfig {
  providers: string[];
  country: string;
  categories: Category[];
  rpdbKey: string;
  timestamp: number;
}

export const DEFAULT_CATEGORIES: Category[] = ['Action', 'Comedy', 'Drama'];

export function encodeConfig({
  providers = [],
  country = 'US',
  categories = DEFAULT_CATEGORIES,
  rpdbKey = '',
  timestamp = Date.now(),
}: Partial<AddonConfig> = {}): string {
  const payload = [providers.join(','), country, categories.join(','), rpdbKey, timestamp].join(':');
  return Buffer.from(payload, 'utf8').toString('base64');
}

export function decodeConfig(raw = ''): AddonConfig {
  let parts: string[] = [];
  try {
    parts = Buffer.from(String(raw), 'base64').toString('utf8').split(':');
  } catch {
    parts = [];
  }
  const [providers = '', country = '', categories = '', rpdbKey = '', timestamp = ''] = parts;
  const countryCode = country.toUpperCase();
  const validCategories = categories
    .split(',')
    .map(s => s.trim())
    .filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c));
  return {
    providers: providers.split(',').map(s => s.trim()).filter(id => Object.hasOwn(PROVIDERS, id)),
    country: /^[A-Z]{2}$/.test(countryCode) ? countryCode : 'US',
    categories: validCategories.length ? validCategories : DEFAULT_CATEGORIES,
    rpdbKey: rpdbKey || '',
    timestamp: Number(timestamp) || 0,
  };
}
