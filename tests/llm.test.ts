import { expect, test } from 'vitest';
import { parseLLMResponse, classifyWithLLM, type FetchLike } from '@/lib/ai/llm';

const ids = new Set(['tt1', 'tt2']);

test('parses fenced JSON and drops invalid entries', () => {
  const text = '```json\n[{"imdbId":"tt1","categories":["Action","Nonsense"]},{"imdbId":"tt9","categories":["Comedy"]},{"imdbId":"tt2","categories":"not-an-array"}]\n```';
  const map = parseLLMResponse(text, ids);
  expect(map.get('tt1')).toEqual(['Action']);
  expect(map.has('tt9')).toBe(false);
  expect(map.has('tt2')).toBe(false);
});

test('returns empty map on prose with no JSON', () => {
  expect(parseLLMResponse('I cannot help with that.', ids).size).toBe(0);
});

test('classifyWithLLM posts and parses a mocked response', async () => {
  const fakeFetch: FetchLike = async (url, init) => {
    expect(url).toBe('https://llm.example/v1/chat/completions');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('test-model');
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
  expect(map.get('tt1')).toEqual(['Drama']);
});

test('classifyWithLLM throws on HTTP error', async () => {
  const fakeFetch: FetchLike = async () => ({ ok: false, status: 500, async json() { return {}; } });
  await expect(() =>
    classifyWithLLM([{ id: 'tt1', name: 'A', type: 'movie', year: 2020, genres: [] }],
      { apiKey: 'k', baseUrl: 'https://llm.example/v1', model: 'm' }, fakeFetch)).rejects.toThrow();
});
