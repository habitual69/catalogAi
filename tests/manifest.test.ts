import { expect, test } from 'vitest';
import { decodeConfig, encodeConfig } from '@/lib/config';
import { buildManifest } from '@/lib/manifest';

const config = decodeConfig(
  encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action', 'Sci-Fi'] })
);

test('manifest lists trending, top and genre rows for both types', () => {
  const m = buildManifest(config, 'http://localhost:7800');
  const ids = m.catalogs.map((c) => `${c.id}:${c.type}`);
  expect(ids).toContain('ai-trending:movie');
  expect(ids).toContain('ai-top:series');
  expect(ids).toContain('ai-action:movie');
  expect(ids).toContain('ai-sci-fi:series');
  expect(m.behaviorHints.configurable).toBe(true);
  expect(m.logo).toBe('http://localhost:7800/logo.svg');
});
