import test from 'node:test';
import assert from 'node:assert/strict';
import { categorizeTitles } from '../src/services/ai/index.js';

const items = [
  { id: 'tt1', name: 'Love Story', type: 'movie', genres: ['Romance'], year: 2001 },
  { id: 'tt2', name: 'Space Robot', type: 'movie', genres: [], year: 2002 },
];

test('classifier fills everything when no LLM is configured', async () => {
  const cache = await categorizeTitles(items, { llm: null });
  assert.equal(cache.get('tt1').source, 'classifier');
  assert.ok(cache.get('tt1').categories.includes('Romance'));
});

test('LLM upgrades classifier entries but not llm entries', async () => {
  const cache = new Map([
    ['tt2', { categories: ['Drama'], source: 'llm', ts: 1 }],
    ['tt1', { categories: ['Comedy'], source: 'classifier', ts: 2 }],
  ]);
  const calls = [];
  const llm = {
    apiKey: 'k',
    async classify(titles) {
      calls.push(titles.map(t => t.id));
      return new Map(titles.map(t => [t.id, ['Action']]));
    },
  };
  const result = await categorizeTitles(items, { cache, llm, maxTitles: 10 });
  assert.deepEqual(calls, [['tt1']]);
  assert.deepEqual(result.get('tt1'), { categories: ['Action'], source: 'llm', ts: result.get('tt1').ts });
  assert.equal(result.get('tt2').source, 'llm');
  assert.deepEqual(result.get('tt2').categories, ['Drama']);
});

test('LLM failure keeps classifier results', async () => {
  const llm = { apiKey: 'k', async classify() { throw new Error('boom'); } };
  const result = await categorizeTitles(items, { llm });
  assert.equal(result.get('tt1').source, 'classifier');
});

test('respects maxTitles for LLM upgrades', async () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `tt${i}`, name: `T${i}`, type: 'movie', genres: [] }));
  let sent = 0;
  const llm = { apiKey: 'k', async classify(titles) { sent += titles.length; return new Map(); } };
  await categorizeTitles(many, { llm, maxTitles: 3, batchSize: 2 });
  assert.equal(sent, 3);
});
