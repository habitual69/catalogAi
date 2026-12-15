/**
 * Config codec - the shareable addon config is base64 of
 * `providers.csv:country:categories.csv:rpdbKey:timestamp`.
 */

import { PROVIDERS } from './providers.js';
import { CATEGORIES } from '../services/ai/taxonomy.js';

export const DEFAULT_CATEGORIES = ['Action', 'Comedy', 'Drama'];

export function encodeConfig({ providers = [], country = 'US', categories = DEFAULT_CATEGORIES, rpdbKey = '', timestamp = Date.now() }) {
  const payload = [providers.join(','), country, categories.join(','), rpdbKey, timestamp].join(':');
  return Buffer.from(payload, 'utf8').toString('base64');
}

export function decodeConfig(raw = '') {
  let parts = [];
  try {
    parts = Buffer.from(String(raw), 'base64').toString('utf8').split(':');
  } catch {
    parts = [];
  }
  const [providers = '', country = '', categories = '', rpdbKey = '', timestamp = ''] = parts;
  const countryCode = country.toUpperCase();
  return {
    providers: providers.split(',').map(s => s.trim()).filter(id => Object.hasOwn(PROVIDERS, id)),
    country: /^[A-Z]{2}$/.test(countryCode) ? countryCode : 'US',
    categories: categories.split(',').map(s => s.trim()).filter(c => CATEGORIES.includes(c)).length
      ? categories.split(',').map(s => s.trim()).filter(c => CATEGORIES.includes(c))
      : DEFAULT_CATEGORIES,
    rpdbKey: rpdbKey || '',
    timestamp: Number(timestamp) || 0,
  };
}
