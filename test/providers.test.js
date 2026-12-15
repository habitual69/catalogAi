import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDERS, DEFAULT_PROVIDERS, DEFAULT_COUNTRY } from '../src/lib/providers.js';
import { buildQuery, languageForCountry } from '../src/services/justwatch.js';

test('registry is consistent', () => {
  assert.ok(Object.keys(PROVIDERS).length >= 30);
  for (const id of DEFAULT_PROVIDERS) assert.ok(PROVIDERS[id], `default provider ${id} missing`);
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.match(id, /^[a-z0-9]+$/);
    assert.ok(p.name && p.icon, `${id} incomplete`);
    assert.ok(p.types.length >= 1 && p.types.every(t => ['movie', 'series'].includes(t)));
  }
  assert.equal(DEFAULT_COUNTRY, 'US');
});

test('every provider icon exists in vue/public', () => {
  for (const p of Object.values(PROVIDERS)) {
    assert.ok(fs.existsSync(path.join(import.meta.dirname, '../vue/public', p.icon)), `missing icon ${p.icon}`);
  }
});

test('buildQuery targets JustWatch with provider and type', () => {
  const q = buildQuery({ provider: 'nfx', type: 'movie', country: 'GB', language: 'en', limit: 100 });
  assert.equal(q.variables.popularTitlesFilter.objectTypes[0], 'MOVIE');
  assert.deepEqual(q.variables.popularTitlesFilter.packages, ['nfx']);
  assert.equal(q.variables.country, 'GB');
  assert.equal(q.variables.first, 100);
});

test('languageForCountry falls back to en', () => {
  assert.equal(languageForCountry('FR'), 'fr');
  assert.equal(languageForCountry('ZZ'), 'en');
});
