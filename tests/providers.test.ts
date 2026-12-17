import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { PROVIDERS, DEFAULT_PROVIDERS, DEFAULT_COUNTRY } from '@/lib/providers';
import { detectRegion } from '@/lib/regions';
import { buildQuery, languageForCountry } from '@/lib/services/justwatch';

test('registry is consistent', () => {
  expect(Object.keys(PROVIDERS).length).toBeGreaterThanOrEqual(30);
  for (const id of DEFAULT_PROVIDERS) expect(PROVIDERS[id], `default provider ${id} missing`).toBeTruthy();
  for (const [id, p] of Object.entries(PROVIDERS)) {
    expect(id).toMatch(/^[a-z0-9]+$/);
    expect(p.name && p.icon, `${id} incomplete`).toBeTruthy();
    expect(p.types.length >= 1 && p.types.every((t) => ['movie', 'series'].includes(t))).toBe(true);
  }
  expect(DEFAULT_COUNTRY).toBe('US');
});

test('every provider icon is a valid SVG in public/logos', () => {
  for (const p of Object.values(PROVIDERS)) {
    expect(p.icon).toMatch(/^logos\/[a-z0-9]+\.svg$/);
    const fullPath = path.join(process.cwd(), 'public', p.icon);
    expect(fs.existsSync(fullPath), `missing icon ${p.icon}`).toBe(true);
    expect(fs.readFileSync(fullPath, 'utf8')).toContain('<svg');
  }
});

test('buildQuery targets JustWatch with mapped package shortName and type', () => {
  const q = buildQuery({ provider: 'nfx', type: 'movie', country: 'GB', language: 'en', limit: 100 });
  const filter = q.variables.popularTitlesFilter as { objectTypes: string[]; packages: string[] };
  expect(filter.objectTypes[0]).toBe('MOVIE');
  expect(filter.packages).toEqual(['nfx']);
  expect(q.variables.country).toBe('GB');
  expect(q.variables.first).toBe(100);

  const sony = buildQuery({ provider: 'sonyliv', type: 'series', country: 'IN', language: 'en', limit: 50 });
  const sonyFilter = sony.variables.popularTitlesFilter as { objectTypes: string[]; packages: string[] };
  expect(sonyFilter.objectTypes[0]).toBe('SHOW');
  expect(sonyFilter.packages).toEqual(['snl']);
});

test('detectRegion resolves India for both Asia/Kolkata and legacy Asia/Calcutta', () => {
  expect(detectRegion('Asia/Kolkata')).toBe('India');
  expect(detectRegion('Asia/Calcutta')).toBe('India');
});

test('languageForCountry falls back to en', () => {
  expect(languageForCountry('FR')).toBe('fr');
  expect(languageForCountry('ZZ')).toBe('en');
});
