import { expect, test } from 'vitest';
import { encodeConfig, decodeConfig, DEFAULT_CATEGORIES, type AddonConfig } from '@/lib/config';

test('round-trips a full config', () => {
  const cfg: AddonConfig = {
    providers: ['nfx', 'dnp'],
    country: 'NL',
    categories: ['Action', 'Comedy'],
    rpdbKey: 't0-abc123',
    timestamp: 1700000000000,
  };
  expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
});

test('junk base64 decodes to defaults, never throws', () => {
  for (const raw of ['', '///', 'not-base64!!', Buffer.from('a:b').toString('base64')]) {
    const cfg = decodeConfig(raw);
    expect(cfg.country).toBe('US');
    expect(cfg.categories).toEqual(DEFAULT_CATEGORIES);
    expect(cfg.providers).toEqual([]);
    expect(cfg.rpdbKey).toBe('');
  }
});

test('drops unknown provider and category codes', () => {
  const raw = Buffer.from('nfx,vki,bogus:GB:Action,Nonsense:key1:123').toString('base64');
  const cfg = decodeConfig(raw);
  expect(cfg.providers).toEqual(['nfx', 'vki']);
  expect(cfg.categories).toEqual(['Action']);
  expect(cfg.country).toBe('GB');
  expect(cfg.timestamp).toBe(123);
});

test('drops Object.prototype keys posing as providers', () => {
  const raw = Buffer.from('constructor,__proto__,toString,nfx:US').toString('base64');
  expect(decodeConfig(raw).providers).toEqual(['nfx']);
});

test('round-trips selected curated profiles and drops unknown slugs', () => {
  const cfg: AddonConfig = {
    providers: ['nfx'],
    country: 'US',
    categories: ['Action'],
    rpdbKey: '',
    timestamp: 123,
    profiles: ['top-2026', 'mind-benders'],
  };
  expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
  const raw = Buffer.from('nfx:US:Action::123:top-2026,bogus,top-2026,feel-good').toString(
    'base64'
  );
  expect(decodeConfig(raw).profiles).toEqual(['top-2026', 'feel-good']);
});

test('uppercases country and keeps only 2-letter codes', () => {
  expect(decodeConfig(Buffer.from('nfx:gb').toString('base64')).country).toBe('GB');
  expect(decodeConfig(Buffer.from('nfx:usa').toString('base64')).country).toBe('US');
});
