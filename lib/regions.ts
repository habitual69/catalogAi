/**
 * Region data for the configuration page: which providers a region offers
 * (ported from the Vue app) and the JustWatch country code each region maps to.
 */

import { DEFAULT_COUNTRY } from './providers';
import regionsToCountries from './regions-to-countries.json';

/** Streaming providers available per region. */
export const regions: Record<string, string[]> = {
  'United States': [
    'nfx',
    'nfk',
    'dnp',
    'amp',
    'atp',
    'hbm',
    'cru',
    'pmp',
    'mgl',
    'cts',
    'hlu',
    'pcp',
    'stz',
    'dpe',
    'mbi',
    'vki',
    'shd',
    'bbo',
    'act',
    'crc',
    'iqi',
    'sha',
  ],
  'United Kingdom': [
    'nfx',
    'nfk',
    'dnp',
    'amp',
    'atp',
    'hbm',
    'cru',
    'mgl',
    'cts',
    'mbi',
    'itv',
    'bbc',
    'al4',
    'bbo',
    'act',
  ],
  Brazil: ['nfx', 'nfk', 'dnp', 'atp', 'amp', 'pmp', 'hbm', 'cru', 'clv', 'gop', 'mgl', 'cts', 'mbi'],
  India: ['nfx', 'nfk', 'atp', 'amp', 'cru', 'zee', 'jhs', 'mgl', 'cts', 'dpe', 'sonyliv', 'mbi', 'vki'],
  Turkey: ['nfx', 'nfk', 'dnp', 'amp', 'cru', 'hbm', 'mgl', 'cts', 'mbi'],
  Netherlands: ['nfx', 'nfk', 'dnp', 'amp', 'atp', 'hbm', 'cru', 'hay', 'vil', 'sst', 'mgl', 'cts', 'nlz', 'dpe', 'mbi'],
  France: ['nfx', 'nfk', 'dnp', 'amp', 'atp', 'hbm', 'hay', 'cpd', 'mbi'],
  Germany: ['nfx', 'nfk', 'dnp', 'amp', 'atp', 'hbm', 'cru', 'hay', 'mgl', 'cts', 'sgo', 'dpe', 'vki'],
  Spain: ['nfx', 'nfk', 'dnp', 'amp', 'atp', 'hbm', 'cru', 'mp9'],
  Any: [
    'nfx',
    'nfk',
    'dnp',
    'amp',
    'atp',
    'hbm',
    'pmp',
    'hlu',
    'pcp',
    'clv',
    'gop',
    'zee',
    'jhs',
    'hay',
    'vil',
    'sst',
    'mgl',
    'cts',
    'cru',
    'nlz',
    'cpd',
    'stz',
    'dpe',
    'mbi',
    'vki',
    'sgo',
    'sonyliv',
    'mp9',
    'shd',
    'bbo',
    'act',
    'itv',
    'bbc',
    'al4',
    'crc',
    'iqi',
    'sha',
  ],
};

/**
 * JustWatch country code for each region in the picker. `Any` (no region
 * detected) falls back to the server default so the config stays decodable.
 */
export const REGION_CODES: Record<string, string> = {
  'United States': 'US',
  'United Kingdom': 'GB',
  Brazil: 'BR',
  India: 'IN',
  Turkey: 'TR',
  Netherlands: 'NL',
  France: 'FR',
  Germany: 'DE',
  Spain: 'ES',
  Any: DEFAULT_COUNTRY,
};

const countriesByTimezone = regionsToCountries as Record<string, string>;

/** Timezone-map country names that differ from the picker's option labels. */
const COUNTRY_ALIASES: Record<string, string> = {
  'Britain (UK)': 'United Kingdom',
};

/** Legacy IANA timezone names (e.g. Windows Chrome reporting Asia/Calcutta). */
const TIMEZONE_ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
};

/** Region guessed from the browser's timezone, restricted to the picker's options. */
export function detectRegion(timezone = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  const canonicalTz = TIMEZONE_ALIASES[timezone] ?? timezone;
  const raw = countriesByTimezone[canonicalTz];
  const country = raw ? (COUNTRY_ALIASES[raw] ?? raw) : raw;
  return country && Object.hasOwn(regions, country) ? country : 'Any';
}
