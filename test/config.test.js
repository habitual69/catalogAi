import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeConfig, decodeConfig, DEFAULT_CATEGORIES } from '../src/lib/config.js';

test('round-trips a full config', () => {
  const cfg = {
    providers: ['nfx', 'dnp'],
    country: 'NL',
    categories: ['Action', 'Comedy'],
    rpdbKey: 't0-abc123',
    timestamp: 1700000000000,
  };
  assert.deepEqual(decodeConfig(encodeConfig(cfg)), cfg);
});

test('junk base64 decodes to defaults, never throws', () => {
  for (const raw of ['', '///', 'not-base64!!', Buffer.from('a:b').toString('base64')]) {
    const cfg = decodeConfig(raw);
    assert.equal(cfg.country, 'US');
    assert.deepEqual(cfg.categories, DEFAULT_CATEGORIES);
    assert.deepEqual(cfg.providers, []);
    assert.equal(cfg.rpdbKey, '');
  }
});

test('drops unknown provider and category codes', () => {
  const raw = Buffer.from('nfx,vki,bogus:GB:Action,Nonsense:key1:123').toString('base64');
  const cfg = decodeConfig(raw);
  assert.deepEqual(cfg.providers, ['nfx', 'vki']);
  assert.deepEqual(cfg.categories, ['Action']);
  assert.equal(cfg.country, 'GB');
  assert.equal(cfg.timestamp, 123);
});

test('drops Object.prototype keys posing as providers', () => {
  const raw = Buffer.from('constructor,__proto__,toString,nfx:US').toString('base64');
  assert.deepEqual(decodeConfig(raw).providers, ['nfx']);
});

test('uppercases country and keeps only 2-letter codes', () => {
  assert.equal(decodeConfig(Buffer.from('nfx:gb').toString('base64')).country, 'GB');
  assert.equal(decodeConfig(Buffer.from('nfx:usa').toString('base64')).country, 'US');
});
