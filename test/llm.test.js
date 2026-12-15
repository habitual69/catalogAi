import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLLMResponse, classifyWithLLM } from '../src/services/ai/llm.js';

const ids = new Set(['tt1', 'tt2']);

test('parses fenced JSON and drops invalid entries', () => {
  const text = '```json\n[{"imdbId":"tt1","categories":["Action","Nonsense"]},{"imdbId":"tt9","categories":["Comedy"]},{"imdbId":"tt2","categories":"not-an-array"}]\n```';
  const map = parseLLMResponse(text, ids);
  assert.deepEqual(map.get('tt1'), ['Action']);
  assert.equal(map.has('tt9'), false);
  assert.equal(map.has('tt2'), false);
});

test('returns empty map on prose with no JSON', () => {
  assert.equal(parseLLMResponse('I cannot help with that.', ids).size, 0);
});

test('classifyWithLLM posts and parses a mocked response', async () => {
  const fakeFetch = async (url, init) => {
    assert.equal(url, 'https://llm.example/v1/chat/completions');
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'test-model');
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: '[{"imdbId":"tt1","categories":["Drama"]}]' } }] };
      },
    };
  };
  const map = await classifyWithLLM(
    [{ id: 'tt1', name: 'A', type: 'movie', year: 2020, genres: [] }],
    { apiKey: 'k', baseUrl: 'https://llm.example/v1', model: 'test-model' },
    fakeFetch
  );
  assert.deepEqual(map.get('tt1'), ['Drama']);
});

test('classifyWithLLM throws on HTTP error', async () => {
  const fakeFetch = async () => ({ ok: false, status: 500, async json() { return {}; } });
  await assert.rejects(() =>
    classifyWithLLM([{ id: 'tt1', name: 'A', type: 'movie', year: 2020, genres: [] }],
      { apiKey: 'k', baseUrl: 'https://llm.example/v1', model: 'm' }, fakeFetch));
});
