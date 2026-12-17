import { expect, test } from 'vitest';
import {
  buildSystemPrompt,
  parseLLMResponse,
  parseLLMResponseDetailed,
  classifyWithLLM,
  classifyWithLLMDetailed,
  type FetchLike,
} from '@/lib/ai/llm';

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

test('parses compact tuple replies with category indexes and a recommendation score', () => {
  const text = '```json\n[["tt1",[0,12],87],["tt2",[3,"Nonsense"],105],["tt9",[0],50]]\n```';
  const detailed = parseLLMResponseDetailed(text, ids);
  expect(detailed.get('tt1')).toEqual({ categories: ['Action', 'Sci-Fi'], score: 87 });
  expect(detailed.get('tt2')).toEqual({ categories: ['Comedy'], score: 100 });
  expect(detailed.has('tt9')).toBe(false);
  expect(parseLLMResponse(text, ids).get('tt1')).toEqual(['Action', 'Sci-Fi']);
});

test('sends a compact token-optimized request payload with custom criteria and temperature', async () => {
  let body:
    | {
        model: string;
        temperature: number;
        top_p: number;
        max_tokens?: number;
        messages: { role: string; content: string }[];
      }
    | undefined;
  const fakeFetch: FetchLike = async (_url, init) => {
    body = JSON.parse(String(init.body));
    return {
      ok: true,
      async json() {
        return { choices: [{ message: { content: '[["tt1",[0],90]]' } }] };
      },
    };
  };
  const result = await classifyWithLLMDetailed(
    [
      {
        id: 'tt1',
        name: 'A',
        type: 'movie',
        year: 2020,
        genres: ['Science Fiction', 'Action'],
        imdbRating: 8.7,
      },
    ],
    {
      apiKey: 'k',
      baseUrl: 'https://llm.example/v1',
      model: 'test-model',
      criteriaPrompt: 'Prefer popular recent blockbusters',
      promptTemplate: 'CUSTOM {{categories}} || {{criteria}} || FORMAT ["imdbId",[categoryIndexes],recommendationScore]',
      temperature: 0.7,
      topP: 0.8,
      maxOutputTokens: 512,
    },
    fakeFetch
  );
  expect(result.get('tt1')).toEqual({ categories: ['Action'], score: 90 });
  expect(body?.model).toBe('test-model');
  expect(body?.temperature).toBe(0.7);
  expect(body?.top_p).toBe(0.8);
  expect(body?.max_tokens).toBe(512);
  expect(body!.messages[0].content).toBe(
    'CUSTOM 0=Action, 1=Adventure, 2=Animation, 3=Comedy, 4=Crime, 5=Documentary, 6=Drama, 7=Family, 8=Fantasy, 9=Horror, 10=Mystery, 11=Romance, 12=Sci-Fi, 13=Thriller || Prefer popular recent blockbusters || FORMAT ["imdbId",[categoryIndexes],recommendationScore]'
  );
  const user = JSON.parse(body!.messages[1].content);
  expect(user).toEqual([{ i: 'tt1', n: 'A', k: 'm', y: 2020, r: 8.7, g: [12, 0] }]);
  expect(Object.keys(user[0]).sort()).toEqual(['g', 'i', 'k', 'n', 'r', 'y']);
  expect(body!.messages[0].content).toContain('0=Action');
  expect(body!.messages[0].content).toContain('Prefer popular recent blockbusters');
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

test('parses local JSON object wrappers, flat tuples, title-prefixed tuples, ID maps, and 0-10 decimal scores', () => {
  const wrapped = JSON.stringify({
    classifications: [
      ['tt1', 0, 12, 9.3],
      ['tt2', '3, 6', 84],
    ],
  });
  const detailed = parseLLMResponseDetailed(wrapped, ids);
  expect(detailed.get('tt1')).toEqual({ categories: ['Action', 'Sci-Fi'], score: 93 });
  expect(detailed.get('tt2')).toEqual({ categories: ['Comedy', 'Drama'], score: 84 });

  const gemmaAndKeyed = JSON.stringify({
    r: [['tt1', 'Inception', 0, 12, 91]],
  });
  expect(parseLLMResponseDetailed(gemmaAndKeyed, ids).get('tt1')).toEqual({
    categories: ['Action', 'Sci-Fi'],
    score: 91,
  });

  const idMap = JSON.stringify({
    tt1: [0, 88],
    tt2: { c: [3], s: 79 },
  });
  const parsedMap = parseLLMResponseDetailed(idMap, ids);
  expect(parsedMap.get('tt1')).toEqual({ categories: ['Action'], score: 88 });
  expect(parsedMap.get('tt2')).toEqual({ categories: ['Comedy'], score: 79 });
});

test('buildSystemPrompt upgrades legacy built-in default template for local small models', () => {
  const legacyDefault =
    'You curate a streaming catalog. Categories: {{categories}}.\nRecommendation and sorting criteria from the user: {{criteria}}\nReply with ONLY a JSON array of ["imdbId",[categoryIndexes],recommendationScore] entries.';
  const localPrompt = buildSystemPrompt('Prefer comedies', legacyDefault, true);
  expect(localPrompt).toContain('Return ONLY JSON object {"r"');
  expect(localPrompt).toContain('Prefer comedies');
});

test('local Ollama endpoints use json_object mode and retry once on transient HTTP 500', async () => {
  let calls = 0;
  let sentBody: Record<string, unknown> | undefined;
  const fakeFetch: FetchLike = async (_url, init) => {
    calls += 1;
    sentBody = JSON.parse(String(init.body));
    if (calls === 1) {
      return {
        ok: false,
        status: 500,
        async text() {
          return JSON.stringify({ error: { message: 'wsarecv: connection reset' } });
        },
        async json() {
          return {};
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: '{"r":[["tt1",[0],89]]}' } }] };
      },
    };
  };

  const map = await classifyWithLLM(
    [{ id: 'tt1', name: 'Die Hard', type: 'movie', year: 1988, genres: ['Action'] }],
    { apiKey: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:1.5b', localMode: true },
    fakeFetch
  );
  expect(calls).toBe(2);
  expect(sentBody?.response_format).toEqual({ type: 'json_object' });
  expect(map.get('tt1')).toEqual(['Action']);
});

test('parseLLMResponseDetailed recovers Gemini arrays prefixed by stray tokens or wrapping junk', () => {
  const ids = new Set(['tt4925292', 'tt11123072', 'tt9999999']);

  const strayAfterBracket = '[\u0020येतात\n  ["tt4925292",[3,6],88],\n  ["tt9999999",[0],75]\n]';
  const parsedA = parseLLMResponseDetailed(strayAfterBracket, ids);
  expect(parsedA.get('tt4925292')).toEqual({ categories: ['Comedy', 'Drama'], score: 88 });
  expect(parsedA.get('tt9999999')).toEqual({ categories: ['Action'], score: 75 });

  const nestedWithJunk = '[湿\n[["tt11123072",[4],72],["tt4925292",[6],90]]\n]';
  const parsedB = parseLLMResponseDetailed(nestedWithJunk, ids);
  expect(parsedB.get('tt11123072')).toEqual({ categories: ['Crime'], score: 72 });
  expect(parsedB.get('tt4925292')).toEqual({ categories: ['Drama'], score: 90 });

  const partialCorrupt =
    'prefix [["tt4925292",[3],84], BROKEN_TOKEN, {"i":"tt11123072","c":[4],"s":79}';
  const parsedC = parseLLMResponseDetailed(partialCorrupt, ids);
  expect(parsedC.get('tt4925292')).toEqual({ categories: ['Comedy'], score: 84 });
  expect(parsedC.get('tt11123072')).toEqual({ categories: ['Crime'], score: 79 });
});
