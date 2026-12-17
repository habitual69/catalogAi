import { expect, test } from 'vitest';
import { decodeConfig, encodeConfig } from '@/lib/config';
import { buildManifest } from '@/lib/manifest';

const config = decodeConfig(
  encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action', 'Sci-Fi'] })
);

test('manifest lists trending, top and genre rows for both types', () => {
  const m = buildManifest(config, 'http://localhost:7800');
  const ids = m.catalogs.map((c) => `${c.id}:${c.type}`);
  expect(ids).toContain('ai-picks:movie');
  expect(ids).toContain('ai-picks:series');
  expect(ids).toContain('ai-provider-nfx:movie');
  expect(ids).toContain('ai-provider-nfx:series');
  expect(m.catalogs.find((c) => c.id === 'ai-provider-nfx' && c.type === 'movie')?.name).toBe(
    'Netflix Movies'
  );
  expect(m.catalogs.find((c) => c.id === 'ai-provider-nfx' && c.type === 'series')?.name).toBe(
    'Netflix Series'
  );
  const idsOrder = m.catalogs.map((c) => c.id);
  expect(idsOrder.indexOf('ai-provider-nfx')).toBeGreaterThan(idsOrder.indexOf('ai-picks'));
  expect(idsOrder.indexOf('ai-provider-nfx')).toBeLessThan(idsOrder.indexOf('ai-trending'));
  expect(ids).toContain('ai-trending:movie');
  expect(ids).toContain('ai-top:series');
  expect(ids).toContain('ai-action:movie');
  expect(ids).toContain('ai-sci-fi:series');
  expect(m.catalogs.every((catalog) => catalog.extra?.some((e) => e.name === 'skip'))).toBe(true);
  expect(m.behaviorHints.configurable).toBe(true);
  expect(m.logo).toBe('http://localhost:7800/logo.svg');
});

test('manifest lists built-in curated profile catalogs from config', () => {
  const profiled = decodeConfig(
    encodeConfig({
      providers: ['nfx'],
      country: 'US',
      categories: ['Action'],
      profiles: ['mind-benders', 'feel-good', 'not-a-profile'],
    })
  );
  const m = buildManifest(profiled, 'http://localhost:7800');
  expect(m.catalogs.find((c) => c.id === 'profile-mind-benders' && c.type === 'movie')?.name).toBe(
    'Mind-benders Movies'
  );
  expect(
    m.catalogs.find((c) => c.id === 'profile-feel-good' && c.type === 'series')?.name
  ).toBe('Feel-good Series');
  expect(m.catalogs.some((c) => c.id === 'profile-not-a-profile')).toBe(false);
  expect(
    m.catalogs
      .filter((c) => c.id.startsWith('profile-'))
      .every((c) => c.extra?.some((e) => e.name === 'skip'))
  ).toBe(true);
});

test('manifest labels genre rows and description with the AI mode', () => {
  const active = buildManifest(config, 'http://localhost:7800', {
    aiActive: true,
    providerName: 'OpenAI',
    model: 'gpt-4o-mini',
  });
  expect(active.catalogs.find((c) => c.id === 'ai-action' && c.type === 'movie')?.name).toBe(
    'Action Movies (AI)'
  );
  expect(active.catalogs.find((c) => c.id === 'ai-picks' && c.type === 'movie')?.name).toBe(
    'AI Recommended Movies (AI)'
  );
  expect(active.description).toContain('OpenAI');
  expect(active.description).toContain('gpt-4o-mini');

  const fallback = buildManifest(config, 'http://localhost:7800', { aiActive: false });
  expect(fallback.catalogs.find((c) => c.id === 'ai-sci-fi' && c.type === 'series')?.name).toBe(
    'Sci-Fi Series (Fallback)'
  );
  expect(fallback.catalogs.find((c) => c.id === 'ai-picks' && c.type === 'series')?.name).toBe(
    'AI Recommended Series (Fallback)'
  );
  expect(fallback.description).toMatch(/fallback/i);
});
