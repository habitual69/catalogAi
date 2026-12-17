import { expect, test } from 'vitest';
import { categorizeTitles, type Classification, type LlmAdapter } from '@/lib/ai/index';
import type { Category } from '@/lib/ai/taxonomy';
import type { LlmTitle } from '@/lib/ai/llm';

const items: LlmTitle[] = [
  { id: 'tt1', name: 'Love Story', type: 'movie', genres: ['Romance'], year: 2001 },
  { id: 'tt2', name: 'Space Robot', type: 'movie', genres: [], year: 2002 },
];

test('classifier fills everything when no LLM is configured', async () => {
  const cache = await categorizeTitles(items, { llm: null });
  expect(cache.get('tt1')!.source).toBe('classifier');
  expect(cache.get('tt1')!.categories.includes('Romance')).toBe(true);
});

test('LLM upgrades classifier entries but not llm entries', async () => {
  const cache: Map<string, Classification> = new Map([
    ['tt2', { categories: ['Drama'], source: 'llm', ts: 1 }],
    ['tt1', { categories: ['Comedy'], source: 'classifier', ts: 2 }],
  ]);
  const calls: string[][] = [];
  const llm: LlmAdapter = {
    apiKey: 'k',
    async classify(titles) {
      calls.push(titles.map((t) => t.id));
      return new Map(titles.map((t): [string, Category[]] => [t.id, ['Action']]));
    },
  };
  const result = await categorizeTitles(items, { cache, llm, maxTitles: 10 });
  expect(calls).toEqual([['tt1']]);
  expect(result.get('tt1')).toEqual({ categories: ['Action'], source: 'llm', ts: result.get('tt1')!.ts });
  expect(result.get('tt2')!.source).toBe('llm');
  expect(result.get('tt2')!.categories).toEqual(['Drama']);
});

test('LLM failure keeps classifier results', async () => {
  const llm: LlmAdapter = { apiKey: 'k', async classify() { throw new Error('boom'); } };
  const result = await categorizeTitles(items, { llm });
  expect(result.get('tt1')!.source).toBe('classifier');
});

test('detailed adapter scores are stored with LLM provenance', async () => {
  const llm = {
    apiKey: 'k',
    async classify() {
      return new Map<string, ['Action']>();
    },
    async classifyDetailed() {
      return new Map([['tt1', { categories: ['Drama' as const], score: 84 }]]);
    },
  };
  const result = await categorizeTitles(items, { llm });
  expect(result.get('tt1')).toMatchObject({
    categories: ['Drama'],
    source: 'llm',
    score: 84,
  });
});

test('respects maxTitles for LLM upgrades', async () => {
  const many: LlmTitle[] = Array.from({ length: 5 }, (_, i) => ({ id: `tt${i}`, name: `T${i}`, type: 'movie', genres: [] }));
  let sent = 0;
  const llm: LlmAdapter = { apiKey: 'k', async classify(titles) { sent += titles.length; return new Map(); } };
  await categorizeTitles(many, { llm, maxTitles: 3, batchSize: 2 });
  expect(sent).toBe(3);
});
