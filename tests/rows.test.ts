import { expect, test } from 'vitest';
import { decodeConfig, encodeConfig } from '@/lib/config';
import { createRowsService } from '@/lib/rows';
import type { PoolItem } from '@/lib/services/pool';

const poolItemA: PoolItem = {
  id: 'ttA',
  type: 'movie',
  name: 'A',
  genres: [],
  providers: [{ id: 'nfx', rank: 0 }],
};
const poolItemB: PoolItem = {
  id: 'ttB',
  type: 'movie',
  name: 'B',
  genres: [],
  providers: [{ id: 'dnp', rank: 0 }],
};

test('getRows filters providers, assembles rows and memoizes by config', async () => {
  let poolCalls = 0;
  const svc = createRowsService({
    poolItems: async () => {
      poolCalls++;
      return [poolItemA, poolItemB];
    },
    classifications: new Map([['ttA', { categories: ['Action'], source: 'classifier', ts: 1 }]]),
    llm: null,
  });
  const cfg = decodeConfig(encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action'] }));
  const rows1 = await svc.getRows(cfg);
  await svc.getRows(cfg);
  expect(poolCalls).toBe(1); // second call served from memo
  expect(rows1['ai-action:movie'].map((m) => m.id)).toEqual(['ttA']); // B filtered out (dnp)
});

test('an empty provider selection returns empty rows instead of throwing', async () => {
  const svc = createRowsService({
    poolItems: async () => [],
    classifications: new Map(),
    llm: null,
  });
  const rows = await svc.getRows(decodeConfig(encodeConfig({ providers: [], categories: ['Action'] })));
  expect(rows['ai-trending:movie']).toEqual([]);
});

test('recomputes rows when the classification version changes (background AI update)', async () => {
  let poolCalls = 0;
  let version = 0;
  const svc = createRowsService({
    poolItems: async () => {
      poolCalls++;
      return [poolItemA];
    },
    classifications: new Map(),
    llm: null,
    getVersion: () => version,
  });
  const cfg = decodeConfig(encodeConfig({ providers: ['nfx'], categories: ['Action'] }));
  await svc.getRows(cfg);
  await svc.getRows(cfg);
  expect(poolCalls).toBe(1);
  version += 1;
  await svc.getRows(cfg);
  expect(poolCalls).toBe(2);
});

test('schedules background AI without awaiting it', async () => {
  let scheduled: string[] = [];
  const svc = createRowsService({
    poolItems: async () => [poolItemA],
    classifications: new Map(),
    llm: null,
    scheduleAi: (items) => {
      scheduled = items.map((item) => item.id);
    },
  });
  const cfg = decodeConfig(encodeConfig({ providers: ['nfx'], categories: ['Action'] }));
  const rows = await svc.getRows(cfg);
  expect(rows['ai-picks:movie'].length).toBe(1);
  expect(scheduled).toEqual(['ttA']);
});

test('recomputes rows once the memoized entry is older than the TTL', async () => {
  let poolCalls = 0;
  let clock = 1000;
  const svc = createRowsService({
    poolItems: async () => {
      poolCalls++;
      return [poolItemA];
    },
    classifications: new Map(),
    llm: null,
    ttlMs: 100,
    now: () => clock,
  });
  const cfg = decodeConfig(encodeConfig({ providers: ['nfx'], categories: ['Action'] }));
  await svc.getRows(cfg);
  clock += 50;
  await svc.getRows(cfg);
  expect(poolCalls).toBe(1);
  clock += 100;
  await svc.getRows(cfg);
  expect(poolCalls).toBe(2);
});
