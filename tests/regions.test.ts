import { expect, test } from 'vitest';
import { PROVIDERS } from '@/lib/providers';
import { REGION_CODES, regions } from '@/lib/regions';

test('region provider lists only reference known providers', () => {
  for (const [region, ids] of Object.entries(regions)) {
    for (const id of ids) {
      expect(Object.hasOwn(PROVIDERS, id), `${region}: ${id}`).toBe(true);
    }
  }
});

test('every region has a 2-letter country code', () => {
  for (const region of Object.keys(regions)) {
    expect(REGION_CODES[region], region).toMatch(/^[A-Z]{2}$/);
  }
});
