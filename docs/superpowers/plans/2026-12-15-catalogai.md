# catalogAi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `catalogAi`, a Stremio addon that pools trending titles from streaming providers and serves AI-organized catalogs (Trending, Top Movies/Series, and per-genre rows), with a pluggable LLM layer and a deterministic classifier fallback.

**Architecture:** Express ESM backend in `src/` (routes / services / lib / utils), a per-country provider pool cached on disk, a per-IMDb-ID classification cache, per-config row assembly cached by config hash, and a Vue 3 + Vite + Tailwind config UI served from `vue/dist`. Data comes from JustWatch's GraphQL API (trending per provider) enriched by Cinemeta.

**Tech Stack:** Node >= 18 (ESM), Express 4, cors, axios, Vue 3, Vite, Tailwind CSS, `node:test` for tests, global `fetch` for the LLM client.

**Spec:** `docs/superpowers/specs/2026-12-15-catalogai-design.md`

## Global Constraints

- Node >= 18, ESM only (`"type": "module"`), no CommonJS.
- Backend port: **7800** (`process.env.PORT || 7800`).
- Backend dependencies limited to: `express`, `cors`, `axios` (+ `nodemon` as devDependency). No AI SDK - the LLM client uses global `fetch`.
- The AI key must never appear in the manifest, catalog output, or config URL. AI env lives server-side: `AI_API_KEY`, `AI_BASE_URL` (default `https://api.openai.com/v1`), `AI_MODEL` (default `gpt-4o-mini`), `AI_MAX_TITLES` (default `200`), `AI_ENABLED`.
- Config codec format: `providers.csv:country:categories.csv:rpdbKey:timestamp` encoded as base64.
- Canonical categories (exact strings): `Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, Horror, Mystery, Romance, Sci-Fi, Thriller`.
- Catalog rows are capped at 100 items; Top rows at 50.
- All external HTTP calls have a timeout.
- No secrets or generated artifacts committed: `cache/`, `vue/dist/`, `node_modules/`, `logs/`, `.env`.

## Review Focus

- A refresh where every provider call fails: the addon must still serve manifests and empty rows, never crash or hang.
- LLM returns prose, fenced JSON, or partial/garbage IDs: keep the valid entries, fall back for the rest, never throw out of the request path.
- Junk base64 config (`///`, missing fields, unknown provider/category codes): decode to defaults, never throw.
- The same title trending on several providers: dedupe once per type and merge provider evidence.
- Truncated/corrupt cache JSON on disk: ignore and rebuild, never fatal.

---

### Task 1: Project scaffold + config codec

**Files:**
- Create: `package.json`, `.gitignore`, `src/lib/config.js`
- Test: `test/config.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `encodeConfig({ providers, country, categories, rpdbKey, timestamp }) -> string` (base64) and `decodeConfig(raw) -> { providers: string[], country: string, categories: string[], rpdbKey: string, timestamp: number }`. Unknown provider/category codes are dropped; missing fields get defaults (`country: 'US'`, `categories: DEFAULT_CATEGORIES`, `rpdbKey: ''`, `timestamp: 0`).

- [ ] **Step 1: Initialize the project**

```bash
cd D:\PROJECTS\catalogAi
git init
```

`package.json`:

```json
{
  "name": "catalogai",
  "version": "1.0.0",
  "description": "Stremio addon with AI-organized streaming catalogs",
  "main": "index.js",
  "type": "module",
  "engines": { "node": ">=18" },
  "scripts": {
    "start": "node index.js",
    "dev": "nodemon index.js",
    "test": "node --test test/"
  },
  "dependencies": {
    "axios": "^1.21.1",
    "cors": "^2.8.5",
    "express": "^4.18.1"
  },
  "devDependencies": {
    "nodemon": "^3.1.14"
  }
}
```

`.gitignore`:

```
node_modules/
cache/
logs/
vue/dist/
.env
*.log
```

- [ ] **Step 2: Write the failing test**

`test/config.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeConfig, decodeConfig, DEFAULT_CATEGORIES } from '../src/lib/config.js';

test('round-trips a full config', () => {
  const cfg = {
    providers: ['nfx', 'dnp'],
    country: 'NL',
    categories: ['Action', 'Comedy'],
    rpdbKey: 't0-abc123',
    timestamp: 1700000000000,
  };
  assert.deepEqual(decodeConfig(encodeConfig(cfg)), cfg);
});

test('junk base64 decodes to defaults, never throws', () => {
  for (const raw of ['', '///', 'not-base64!!', Buffer.from('a:b').toString('base64')]) {
    const cfg = decodeConfig(raw);
    assert.equal(cfg.country, 'US');
    assert.deepEqual(cfg.categories, DEFAULT_CATEGORIES);
    assert.deepEqual(cfg.providers, []);
    assert.equal(cfg.rpdbKey, '');
  }
});

test('drops unknown provider and category codes', () => {
  const raw = Buffer.from('nfx,vki,bogus:GB:Action,Nonsense:key1:123').toString('base64');
  const cfg = decodeConfig(raw);
  assert.deepEqual(cfg.providers, ['nfx', 'vki']);
  assert.deepEqual(cfg.categories, ['Action']);
  assert.equal(cfg.country, 'GB');
  assert.equal(cfg.timestamp, 123);
});

test('uppercases country and keeps only 2-letter codes', () => {
  assert.equal(decodeConfig(Buffer.from('nfx:gb').toString('base64')).country, 'GB');
  assert.equal(decodeConfig(Buffer.from('nfx:usa').toString('base64')).country, 'US');
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test`
Expected: FAIL - `Cannot find module '../src/lib/config.js'`.

- [ ] **Step 4: Implement `src/lib/config.js`**

Implementation notes: import `PROVIDERS` from `../lib/providers.js` for the valid provider set and `CATEGORIES` from `../services/ai/taxonomy.js` for the valid category set. To keep this task self-contained, add stub files now with only the exported constants (`src/lib/providers.js` exporting `PROVIDERS = {}` temporarily is NOT acceptable - instead define the constants in `config.js` imports conditionally). Simplest correct path: create `src/lib/providers.js` and `src/services/ai/taxonomy.js` in this same commit with their final constant data (provider registry from Task 5's table, category list above). They are pure data, no logic.

`config.js` logic:

```js
import { PROVIDERS } from './providers.js';
import { CATEGORIES } from '../services/ai/taxonomy.js';

export const DEFAULT_CATEGORIES = ['Action', 'Comedy', 'Drama'];

export function encodeConfig({ providers = [], country = 'US', categories = DEFAULT_CATEGORIES, rpdbKey = '', timestamp = Date.now() }) {
  const payload = [providers.join(','), country, categories.join(','), rpdbKey, timestamp].join(':');
  return Buffer.from(payload, 'utf8').toString('base64');
}

export function decodeConfig(raw = '') {
  let parts = [];
  try {
    parts = Buffer.from(String(raw), 'base64').toString('utf8').split(':');
  } catch {
    parts = [];
  }
  const [providers = '', country = '', categories = '', rpdbKey = '', timestamp = ''] = parts;
  const countryCode = country.toUpperCase();
  return {
    providers: providers.split(',').map(s => s.trim()).filter(id => PROVIDERS[id]),
    country: /^[A-Z]{2}$/.test(countryCode) ? countryCode : 'US',
    categories: categories.split(',').map(s => s.trim()).filter(c => CATEGORIES.includes(c)).length
      ? categories.split(',').map(s => s.trim()).filter(c => CATEGORIES.includes(c))
      : DEFAULT_CATEGORIES,
    rpdbKey: rpdbKey || '',
    timestamp: Number(timestamp) || 0,
  };
}
```

Note the test `'a:b'` decodes to country `US` and default categories - the defaults rule above handles it.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npm test`
Expected: all 4 tests PASS.

- [ ] **Step 6: Commit**

```bash
git add package.json .gitignore src/lib/config.js src/lib/providers.js src/services/ai/taxonomy.js test/config.test.js
git commit -m "feat: scaffold catalogAi with config codec"
```

---

### Task 2: Taxonomy mapping + deterministic classifier

**Files:**
- Create: `src/services/ai/taxonomy.js` (constants + mapping functions), `src/services/ai/classifier.js`
- Test: `test/classifier.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `CATEGORIES: string[]` (canonical list, from Global Constraints).
  - `mapGenre(genre: string) -> string | null` - normalizes a raw genre string ("Science Fiction", "Kids", "sci-fi") to a canonical category.
  - `CATEGORY_PRIORITY: string[]` - primary-assignment order (Documentary, Animation, Family, Horror, Thriller, Crime, Mystery, Sci-Fi, Fantasy, Romance, Comedy, Action, Adventure, Drama).
  - `classify({ name, genres = [], type }) -> string[]` - at most 2 categories, primary first, `[]` when nothing matches.

- [ ] **Step 1: Write the failing test**

`test/classifier.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapGenre, CATEGORIES } from '../src/services/ai/taxonomy.js';
import { classify as classifyTitle } from '../src/services/ai/classifier.js';

test('maps raw genres to canonical categories', () => {
  assert.equal(mapGenre('Science Fiction'), 'Sci-Fi');
  assert.equal(mapGenre('sci-fi'), 'Sci-Fi');
  assert.equal(mapGenre('Kids'), 'Family');
  assert.equal(mapGenre('Action'), 'Action');
  assert.equal(mapGenre('Soap Opera'), null);
});

test('classify caps at 2 categories, priority first', () => {
  const result = classifyTitle({ name: 'X', genres: ['Comedy', 'Horror', 'Action'], type: 'movie' });
  assert.equal(result.length, 2);
  assert.equal(result[0], 'Horror');
});

test('keyword fallback when genres are missing', () => {
  assert.ok(classifyTitle({ name: 'Love at First Sight', genres: [], type: 'movie' }).includes('Romance'));
  assert.ok(classifyTitle({ name: 'Space Robot Future', genres: [], type: 'movie' }).includes('Sci-Fi'));
  assert.deepEqual(classifyTitle({ name: 'Untitled', genres: [], type: 'movie' }), []);
});
```

- [ ] **Step 2: Run to verify the failure**

Run: `npm test`
Expected: FAIL - missing exports from `taxonomy.js` / `classifier.js`.

- [ ] **Step 3: Implement**

`taxonomy.js`: the `CATEGORIES` array; a `GENRE_ALIASES` object keyed lowercase raw genre -> canonical:

| raw (lowercase) | canonical |
|---|---|
| action | Action |
| adventure | Adventure |
| animation, animated, anime | Animation |
| comedy | Comedy |
| crime | Crime |
| documentary | Documentary |
| drama | Drama |
| family, kids | Family |
| fantasy | Fantasy |
| horror | Horror |
| mystery | Mystery |
| romance | Romance |
| science fiction, sci-fi, scifi | Sci-Fi |
| thriller | Thriller |

`mapGenre` lowercases + trims, checks the alias table, else returns `null`.

`classifier.js`:

```js
import { mapGenre, CATEGORY_PRIORITY } from './taxonomy.js';

const KEYWORDS = [
  [/love|romance|wedding|dating/i, 'Romance'],
  [/space|alien|robot|future|cyber|sci[- ]?fi/i, 'Sci-Fi'],
  [/zombie|haunt|ghost|demon|killer|blood/i, 'Horror'],
  [/detective|murder|crime|heist|police/i, 'Crime'],
  [/comic|stand[- ]?up|funny|parody/i, 'Comedy'],
  [/kids?|family|junior/i, 'Family'],
  [/anime|animated/i, 'Animation'],
  [/dragon|magic|kingdom|fantasy/i, 'Fantasy'],
];

export function classify({ name = '', genres = [], type }) {
  const found = new Set(genres.map(mapGenre).filter(Boolean));
  for (const [pattern, category] of KEYWORDS) {
    if (pattern.test(name)) found.add(category);
  }
  return [...found]
    .sort((a, b) => CATEGORY_PRIORITY.indexOf(a) - CATEGORY_PRIORITY.indexOf(b))
    .slice(0, 2);
}
```

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/ai/taxonomy.js src/services/ai/classifier.js test/classifier.test.js
git commit -m "feat: add taxonomy mapping and deterministic classifier"
```

---

### Task 3: LLM client (OpenAI-compatible)

**Files:**
- Create: `src/services/ai/llm.js`
- Test: `test/llm.test.js`

**Interfaces:**
- Consumes: `CATEGORIES` from taxonomy.
- Produces:
  - `parseLLMResponse(text, validIds: Set<string>) -> Map<string, string[]>` - defensive parser.
  - `classifyWithLLM(titles, { apiKey, baseUrl, model, timeoutMs = 30000 }, fetchImpl = globalThis.fetch) -> Promise<Map<string, string[]>>` - one POST to `${baseUrl}/chat/completions`; throws on HTTP error (caller falls back).

- [ ] **Step 1: Write the failing test**

`test/llm.test.js`:

```js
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
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - module not found.

- [ ] **Step 3: Implement `src/services/ai/llm.js`**

Key decisions baked in:
- Extract JSON with a regex for the first `[...]` block: `const match = text.match(/\[[\s\S]*\]/)`.
- Accept entries only when `imdbId` is in `validIds` and `categories` is an array; keep only canonical categories, cap 2, dedupe.
- Chat message: system prompt `You are a movie catalog curator. Assign each title to at most 2 of these categories: ${CATEGORIES.join(', ')}. Reply with strict JSON: [{"imdbId": "...", "categories": ["..."]}]` and a user message with `JSON.stringify(titles.map(({ id, name, type, year, genres }) => ({ imdbId: id, title: name, type, year, genres })))`.
- POST headers `{ 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }`, `signal: AbortSignal.timeout(timeoutMs)`.
- On `!response.ok`, throw `new Error(\`LLM HTTP ${response.status}\`)`.
- Return `parseLLMResponse(content, new Set(titles.map(t => t.id)))` where `content = json.choices?.[0]?.message?.content ?? ''`.

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/ai/llm.js test/llm.test.js
git commit -m "feat: add OpenAI-compatible LLM client with defensive parsing"
```

---

### Task 4: AI orchestrator with provenance cache

**Files:**
- Create: `src/services/ai/index.js`
- Test: `test/ai-orchestrator.test.js`

**Interfaces:**
- Consumes: `classify` (classifier), `classifyWithLLM` (llm), `CATEGORIES`.
- Produces: `categorizeTitles(items, options) -> Promise<Map<string, { categories: string[], source: 'classifier' | 'llm', ts: number }>>` where `options = { cache = new Map(), llm = null, maxTitles = 200, batchSize = 40, now = Date.now }`.
  - Always fills missing/classifier-only entries via the classifier.
  - If `llm` is configured (`llm.apiKey` present), upgrades entries whose `source !== 'llm'`, oldest `ts` first, at most `maxTitles`, in batches of `batchSize`.
  - LLM errors are caught per batch: log once, keep classifier results.
  - Never re-classifies entries already `source: 'llm'`.

- [ ] **Step 1: Write the failing test**

`test/ai-orchestrator.test.js`:

```js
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
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - module not found.

- [ ] **Step 3: Implement `src/services/ai/index.js`**

Algorithm (write exactly this):
1. For each item: if no cache entry, set `{ categories: classify(item), source: 'classifier', ts: now() }`.
2. If `llm?.apiKey`: collect entries with `source !== 'llm'`, sort by `ts` asc, slice `maxTitles`.
3. For each chunk of `batchSize`: `await llm.classify(chunkItems)` inside try/catch; on success, for each returned `[id, categories]` with non-empty categories, set `{ categories: categories.slice(0,2), source: 'llm', ts: now() }`; on error, `console.error('[ai] LLM batch failed:', e.message)` once per batch and continue.
4. Return the cache.

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/ai/index.js test/ai-orchestrator.test.js
git commit -m "feat: add AI orchestrator with provenance-aware classification cache"
```

---

### Task 5: Provider registry + JustWatch/Cinemeta clients

**Files:**
- Create/finalize: `src/lib/providers.js` (registry was stubbed in Task 1 - now complete with `types`/`icon`), `src/services/justwatch.js`, `src/services/cinemeta.js`
- Test: `test/providers.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `PROVIDERS: Record<string, { name, types: ('movie'|'series')[], icon }>`, `DEFAULT_PROVIDERS`, `DEFAULT_COUNTRY = 'US'`.
  - `languageForCountry(country) -> string`.
  - `justwatch.getTrending({ provider, type, country, language, limit = 100 }) -> Promise<Array<{ imdbId, title, rank, posterUrl }>>` - returns `[]` on error (logs).
  - `justwatch.buildQuery({ provider, type, country, language, limit }) -> object` (exported for tests).
  - `cinemeta.fetchMeta(imdbId, type, title) -> Promise<{ id, name, genres, year, imdbRating, poster } | null>` with 5 s timeout; never throws.
  - `cinemeta.getBasicMeta(imdbId, title, type)`.

- [ ] **Step 1: Write the failing test**

`test/providers.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDERS, DEFAULT_PROVIDERS, DEFAULT_COUNTRY } from '../src/lib/providers.js';
import { buildQuery, languageForCountry } from '../src/services/justwatch.js';

test('registry is consistent', () => {
  assert.ok(Object.keys(PROVIDERS).length >= 30);
  for (const id of DEFAULT_PROVIDERS) assert.ok(PROVIDERS[id], `default provider ${id} missing`);
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.match(id, /^[a-z0-9]+$/);
    assert.ok(p.name && p.icon, `${id} incomplete`);
    assert.ok(p.types.length >= 1 && p.types.every(t => ['movie', 'series'].includes(t)));
  }
  assert.equal(DEFAULT_COUNTRY, 'US');
});

test('every provider icon exists in vue/public', () => {
  for (const p of Object.values(PROVIDERS)) {
    assert.ok(fs.existsSync(path.join(import.meta.dirname, '../vue/public', p.icon)), `missing icon ${p.icon}`);
  }
});

test('buildQuery targets JustWatch with provider and type', () => {
  const q = buildQuery({ provider: 'nfx', type: 'movie', country: 'GB', language: 'en', limit: 100 });
  assert.equal(q.variables.popularTitlesFilter.objectTypes[0], 'MOVIE');
  assert.deepEqual(q.variables.popularTitlesFilter.packages, ['nfx']);
  assert.equal(q.variables.country, 'GB');
  assert.equal(q.variables.first, 100);
});

test('languageForCountry falls back to en', () => {
  assert.equal(languageForCountry('FR'), 'fr');
  assert.equal(languageForCountry('ZZ'), 'en');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - icons missing in `vue/public` until Task 9 copies them; run Task 9's copy step first if executing out of order. (If executing in order: copy the 38 `.webp` icons from `D:\PROJECTS\Stremio-Streaming-Catalogs-Addon\vue\public` into `vue/public` as part of this task's setup, and create `vue/public` now.)

- [ ] **Step 3: Implement**

- `providers.js`: the registry from the design (all 38 sibling providers; types default `['movie','series']`; `hay`/`dpe` series-only; `mbi`/`crc` movie-only). `DEFAULT_PROVIDERS = ['nfx', 'dnp', 'amp', 'atp', 'hbm']`, `DEFAULT_COUNTRY = 'US'`.
- `justwatch.js`: `COUNTRY_LANGUAGES` map (`BR:pt, FR:fr, DE:de, ES:es, NL:nl, IT:it, PT:pt, MX:es, AR:es, JP:ja, KR:ko, TR:tr, PL:pl, SE:sv, DK:da, NO:no, FI:fi, RU:ru, IN:en`), `languageForCountry`, `buildQuery` (the sibling's `GetPopularTitles` query with `popularTitlesFilter: { objectTypes: [type === 'movie' ? 'MOVIE' : 'SHOW'], packages: [provider] }`), and `getTrending` using `axios.post('https://apis.justwatch.com/graphql', q, { timeout: 20000 })`, mapping edges to `{ imdbId, title, rank: index, posterUrl }` and skipping entries without `imdbId`.
- `cinemeta.js`: adapt the sibling's `fetchCinemetaMeta` (same endpoint, timeout 5000, `validateStatus: s => s < 500`), returning `{ id, name, genres = [], year, imdbRating, poster }`; plus `getBasicMeta`.

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/providers.js src/services/justwatch.js src/services/cinemeta.js vue/public test/providers.test.js
git commit -m "feat: add provider registry, JustWatch trending client, Cinemeta enrichment"
```

---

### Task 6: Per-country provider pool with disk cache

**Files:**
- Create: `src/services/pool.js`, `src/utils/cache.js`
- Test: `test/pool.test.js`

**Interfaces:**
- Consumes: `PROVIDERS`, `justwatch.getTrending`, `cinemeta.fetchMeta`.
- Produces:
  - `cache.js`: `loadCache(name) -> object | null`, `saveCache(name, data)`, `cacheAgeMs(name) -> number | null` reading/writing `cache/<name>.json` under `CACHE_DIR` (default `<repo>/cache`, override via `process.env.CACHE_DIR`); corrupt JSON returns `null` and logs once.
  - `pool.getPoolItems(country, providerIds, options = {}) -> Promise<Array<PoolItem>>`:
    ```js
    // PoolItem
    { id, type: 'movie'|'series', name, poster, genres: string[], year, imdbRating, providers: [{ id, rank }] }
    ```
    - `options = { trendingFn = justwatch.getTrending, metaFn = cinemeta.fetchMeta, ttlMs = 6h, concurrency = 4, now = Date.now }`.
    - Disk state: `cache/pools.json` = `{ [country]: { [providerId]: { timestamp, items: [{ imdbId, title, rank, posterUrl, type }] } } }`.
    - Missing/expired providers are fetched (movie and series calls per provider when supported), enriched with Cinemeta (concurrency-bounded, failures fall back to basic meta), then merged + deduped by `${type}:${id}`; when a title appears for several providers, `providers` accumulates.
    - A provider fetch failure is logged and skipped (never rejects).

- [ ] **Step 1: Write the failing test**

`test/pool.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPoolItems } from '../src/services/pool.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogai-'));
process.env.CACHE_DIR = tmp;

const trendingFn = async ({ provider, type }) => [
  { imdbId: type === 'movie' ? 'tt1' : 'tt2', title: `${provider}-${type}`, rank: 0, posterUrl: 'p.jpg' },
];
const metaFn = async (imdbId) => (imdbId === 'tt1'
  ? { id: 'tt1', name: 'Movie One', genres: ['Action'], year: 2020, imdbRating: 8.1, poster: 'c.jpg' }
  : null);

test('dedupes across providers and merges provider evidence', async () => {
  const items = await getPoolItems('US', ['nfx', 'dnp'], { trendingFn, metaFn });
  const movie = items.find(i => i.id === 'tt1' && i.type === 'movie');
  assert.deepEqual(movie.providers.map(p => p.id).sort(), ['dnp', 'nfx']);
  assert.equal(movie.name, 'Movie One');
});

test('cinemeta failure falls back to basic meta', async () => {
  const items = await getPoolItems('US', ['nfx'], { trendingFn, metaFn });
  const show = items.find(i => i.type === 'series');
  assert.equal(show.name, 'nfx-series');
});

test('serves from disk cache within TTL', async () => {
  let calls = 0;
  const counting = async (args) => { calls++; return trendingFn(args); };
  await getPoolItems('GB', ['nfx'], { trendingFn: counting, metaFn });
  const first = calls;
  await getPoolItems('GB', ['nfx'], { trendingFn: counting, metaFn });
  assert.equal(calls, first);
});

test('corrupt pools cache is ignored', async () => {
  fs.writeFileSync(path.join(tmp, 'pools.json'), '{broken');
  const items = await getPoolItems('NL', ['nfx'], { trendingFn, metaFn });
  assert.ok(items.length > 0);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - module not found.

- [ ] **Step 3: Implement**

`cache.js` as specified (read file inside try/catch; on JSON parse error log `[cache] corrupt <name>.json, ignoring` once).

`pool.js`: 
1. Load `pools.json`.
2. For each `providerId` (with a `PROVIDERS[providerId]` check): if entry fresh (`now - timestamp < ttlMs`), reuse; else queue fetch for each supported type via `runWithConcurrency` helper (simple worker-pool over tasks, 4 workers).
3. Enrich each fetched title via `metaFn` (concurrency-bounded); on `null` use `{ id, name: title, genres: [], year: null, imdbRating: null, poster: posterUrl }`.
4. Save refreshed pools (only providers that were fetched or all - write the merged object).
5. Merge all selected providers' items: key `${type}:${imdbId}`; on duplicate push `{ id: providerId, rank }` into `providers`; keep first non-empty name/poster/genres.
6. Return array.

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/pool.js src/utils/cache.js test/pool.test.js
git commit -m "feat: add per-country provider pool with bounded concurrency and disk cache"
```

---

### Task 7: Catalog builder

**Files:**
- Create: `src/services/catalogBuilder.js`
- Test: `test/catalogBuilder.test.js`

**Interfaces:**
- Consumes: `PoolItem` from pool, `CATEGORIES`.
- Produces: `buildRows(items, { categories, classifications }) -> Record<string, StremioMeta[]>`:
  - Keys: `ai-trending:movie`, `ai-trending:series`, `ai-top:movie`, `ai-top:series`, `ai-<slug>:movie`, `ai-<slug>:series` where `slug = category.toLowerCase().replace(/[^a-z0-9]+/g, '-')` (`Sci-Fi` -> `ai-sci-fi`).
  - `StremioMeta = { id, type, name, poster, posterShape: 'poster', genres, releaseInfo, imdbRating? }`.
  - `classifications`: `Map<id, { categories }>` keyed by `id` only (movie and series IMDb IDs don't collide).

- [ ] **Step 1: Write the failing test**

`test/catalogBuilder.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRows } from '../src/services/catalogBuilder.js';

const item = (id, type, rank, rating, providers = ['nfx']) => ({
  id, type, name: `T${id}`, poster: 'p', genres: [], year: 2020, imdbRating: rating,
  providers: providers.map(p => ({ id: p, rank })),
});
const classifications = new Map([
  ['tt1', { categories: ['Action', 'Comedy'] }],
  ['tt2', { categories: ['Drama'] }],
  ['tt3', { categories: ['Action'] }],
]);

test('builds trending, top and genre rows per type', () => {
  const rows = buildRows([item('tt1', 'movie', 5, 7.5), item('tt2', 'movie', 1, 9.0), item('tt3', 'series', 0, 6.0)],
    { categories: ['Action', 'Comedy', 'Drama'], classifications });
  assert.deepEqual(Object.keys(rows).sort(), [
    'ai-action:movie', 'ai-action:series', 'ai-comedy:movie', 'ai-comedy:series',
    'ai-drama:movie', 'ai-drama:series', 'ai-top:movie', 'ai-top:series',
    'ai-trending:movie', 'ai-trending:series',
  ]);
});

test('trending orders by best rank; top orders by rating desc', () => {
  const rows = buildRows([item('tt1', 'movie', 5, 7.5), item('tt2', 'movie', 1, 9.0)],
    { categories: [], classifications });
  assert.deepEqual(rows['ai-trending:movie'].map(m => m.id), ['tt2', 'tt1']);
  assert.deepEqual(rows['ai-top:movie'].map(m => m.id), ['tt2', 'tt1']);
});

test('genre rows honor max 2 assignments and provider filter is done upstream', () => {
  const rows = buildRows([item('tt1', 'movie', 0, 8)], { categories: ['Action', 'Comedy'], classifications });
  assert.equal(rows['ai-action:movie'].length, 1);
  assert.equal(rows['ai-comedy:movie'].length, 1);
});

test('caps rows at 100 and formats metas', () => {
  const many = Array.from({ length: 150 }, (_, i) => item(`tt${1000 + i}`, 'movie', i, 5));
  const rows = buildRows(many, { categories: [], classifications: new Map() });
  assert.equal(rows['ai-trending:movie'].length, 100);
  assert.equal(rows['ai-top:movie'].length, 50);
  assert.deepEqual(Object.keys(rows['ai-trending:movie'][0]).sort(),
    ['genres', 'id', 'imdbRating', 'name', 'poster', 'posterShape', 'releaseInfo', 'type']);
});

test('empty input yields empty rows, never throws', () => {
  assert.deepEqual(buildRows([], { categories: ['Action'], classifications: new Map() }),
    { 'ai-trending:movie': [], 'ai-trending:series': [], 'ai-top:movie': [], 'ai-top:series': [], 'ai-action:movie': [], 'ai-action:series': [] });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - module not found.

- [ ] **Step 3: Implement**

`buildRows`:
1. Split items into movies/series.
2. `bestRank(item) = Math.min(...providers.map(p => p.rank))`.
3. `toMeta(item)`: include `imdbRating` only when `Number(item.imdbRating) > 0`; `releaseInfo = item.year ? String(item.year) : undefined`.
4. For each type: trending = sorted by `bestRank` asc, then `imdbRating` desc (null last), then year desc, slice 100; top = sorted by rating desc (null last), then bestRank, slice 50.
5. For each requested category: filter items whose classification includes the category, sort by bestRank, slice 100. Classification comes from `classifications.get(item.id)?.categories ?? []`.
6. Always include the four base rows even when empty.

- [ ] **Step 4: Run to verify pass**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/services/catalogBuilder.js test/catalogBuilder.test.js
git commit -m "feat: add catalog row builder with trending/top/genre semantics"
```

---

### Task 8: Express server, manifest and catalog routes

**Files:**
- Create: `index.js`, `src/server/index.js`, `src/server/routes/manifest.js`, `src/server/routes/catalog.js`, `src/lib/stremio.js`
- Test: `test/manifest.test.js`

**Interfaces:**
- Consumes: `decodeConfig`, `PROVIDERS`, `buildRows`, `getPoolItems`, `categorizeTitles`, `cache.js`.
- Produces:
  - `buildManifest(config, baseUrl) -> object` with `id: 'pw.ers.catalogai'`, `name: 'catalogAi'`, `version`, `resources: ['catalog']`, `types: ['movie','series']`, `idPrefixes: ['tt']`, `behaviorHints: { configurable: true }`, `logo: `${baseUrl}/logo.svg``, and catalogs: trending movie/series (`ai-trending`, names `Trending Movies`/`Trending Series`), top movie/series (`ai-top`, `Top Movies`/`Top Series`), then for each category: `ai-<slug>` movie + series named `<Category> Movies`/`<Category> Series`.
  - `handleCatalog(req, res, deps)` - async, always responds (`{ metas: [] }` on unknown row or error).
  - `replaceRpdbPosters(rpdbKey, metas)` (copy of sibling's).
  - `createApp(deps)` exported from `src/server/index.js` for smoke tests; `index.js` just listens.

- [ ] **Step 1: Write the failing test**

`test/manifest.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManifest } from '../src/server/routes/manifest.js';
import { encodeConfig } from '../src/lib/config.js';
import { decodeConfig } from '../src/lib/config.js';

const config = decodeConfig(encodeConfig({ providers: ['nfx'], country: 'US', categories: ['Action', 'Sci-Fi'] }));

test('manifest lists trending, top and genre rows for both types', () => {
  const m = buildManifest(config, 'http://localhost:7800');
  const ids = m.catalogs.map(c => `${c.id}:${c.type}`);
  assert.ok(ids.includes('ai-trending:movie'));
  assert.ok(ids.includes('ai-top:series'));
  assert.ok(ids.includes('ai-action:movie'));
  assert.ok(ids.includes('ai-sci-fi:series'));
  assert.equal(m.behaviorHints.configurable, true);
  assert.equal(m.logo, 'http://localhost:7800/logo.svg');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL - module not found.

- [ ] **Step 3: Implement**

- `manifest.js`: `buildManifest` per interface. `slugify(category)` shared with the builder (import it from `catalogBuilder.js` - export `slugify` there).
- `catalog.js`: parse config from `req.params.configuration`; if `id` startsWith `ai-`: `rows = await deps.getRows(config)`; respond `replaceRpdbPosters(config.rpdbKey, rows[`${id}:${type}`] ?? [])`. Unknown type -> `{ metas: [] }`. try/catch -> `{ metas: [] }` and log.
- `src/server/index.js`: `createApp({ getRows } = {})` - wires static `vue/dist`, fallback route, manifest routes (`/manifest.json` and `/:configuration/manifest.json`), catalog routes (`/catalog/:type/:id/:extra?.json` and `/:configuration/catalog/:type/:id/:extra?.json`). Default `getRows` implementation (used in production): assemble rows for a config by calling `getPoolItems(config.country, config.providers)` then `categorizeTitles(items, { cache: classifications, llm })` then `buildRows`, memoized in a Map keyed by sha1 of the config string with TTL. Load/save the classification cache via `cache.js` (`classifications.json`).
- `index.js` (root):
  ```js
  import app from './src/server/index.js';
  const port = process.env.PORT || 7800;
  app.listen(port, () => console.log(`http://127.0.0.1:${port}/manifest.json`));
  ```
- Production error handling: `NODE_ENV=production` writes stderr to `logs/error.log` (NOT into `vue/dist`), creating `logs/` if missing.

- [ ] **Step 4: Run tests + a live smoke**

```bash
npm test
```
Expected: PASS.

Then:
```bash
node index.js
curl -s http://localhost:7800/manifest.json
```
Expected: JSON manifest with catalogs. (Catalog rows need the JustWatch pool; a network fetch may take a while on first call - acceptable, but the endpoint must respond even with `{ metas: [] }` if everything fails. Kill the server after.)

- [ ] **Step 5: Commit**

```bash
git add index.js src/server src/lib/stremio.js test/manifest.test.js
git commit -m "feat: wire Express server with manifest and catalog routes"
```

---

### Task 9: Vue configuration UI

**Files:**
- Create: `vue/package.json`, `vue/vite.config.js`, `vue/tailwind.config.cjs`, `vue/postcss.config.cjs`, `vue/index.html`, `vue/.env`, `vue/.env.development`, `vue/src/main.js`, `vue/src/style.css`, `vue/src/App.vue`, `vue/src/components/VButton.vue`, `vue/src/components/VInput.vue`, `vue/src/regions-to-countries.json`, `vue/public/logo.svg`
- Copy: provider `.webp` icons + `stremio.png` from the sibling repo (`D:\PROJECTS\Stremio-Streaming-Catalogs-Addon\vue\public`) into `vue/public`.

**Interfaces:**
- Consumes: the backend config format (base64 of `providers:country:categories:rpdbKey:timestamp`).
- Produces: `vue/dist/index.html` + assets via `npm run build`, served by Express.

- [ ] **Step 1: Copy the sibling's working frontend foundation**

Copy `style.css`, `tailwind.config.cjs`, `postcss.config.cjs`, `vite.config.js`, `index.html`, `VButton.vue`, `VInput.vue`, `regions-to-countries.json` from `D:\PROJECTS\Stremio-Streaming-Catalogs-Addon\vue`. Copy all `.webp` icons and `stremio.png` from its `vue/public` into `vue/public`. Create `vue/package.json` as the sibling's but renamed, plus `vue/.env` (`VITE_APP_URL='http://localhost:7800'`) and `vue/.env.development` (same).

- [ ] **Step 2: Write `App.vue`**

Sections (dark theme, same visual language as the sibling):
- Header: `catalogAi` title + one-line pitch + Ko-fi/GitHub links (reuse sibling markup).
- Country `<select>` from `regions` (all providers always shown - country is a server-side fetch filter, not a UI filter).
- Provider icon grid: one `<Popper>` + `<img>` per provider (icon from `/public`), toggled into `state.providers`; start with `['nfx','dnp','amp','atp','hbm']`.
- Category checkboxes for the 14 canonical categories (Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, Horror, Mystery, Romance, Sci-Fi, Thriller); default checked: Action, Comedy, Drama.
- RPDB key input (optional, `pattern="t[0-3]-[a-zA-Z0-9\-]+"`).
- Install button: builds config parts `[providers.join(','), countryCode, categories.join(','), rpdbKey, Date.now()]`, `btoa(parts.join(':'))`, URL `${import.meta.env.VITE_APP_URL}/${encodeURIComponent(base64)}/manifest.json`, sets `stremio://` redirect, shows a copyable manual URL.
- Validation alerts: at least 1 provider; at least 1 category.

`logo.svg`: simple purple sparkle mark + `catalogAi` wordmark.

- [ ] **Step 3: Install, build, verify**

```bash
cd vue && npm install && npm run build
```
Expected: `vue/dist/index.html` exists.

Then from the repo root:
```bash
node index.js
curl -s http://localhost:7800/ | head -n 5
```
Expected: the built `index.html` containing `catalogAi`. Kill the server after.

- [ ] **Step 4: Commit**

```bash
git add vue
git commit -m "feat: add Vue configuration UI for catalogAi"
```

---

### Task 10: Docker, README, final verification

**Files:**
- Create: `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `README.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Docker files**

`Dockerfile` (multi-stage, node:20-alpine): stage `ui` builds `vue/`; stage `app` installs production deps, copies `src/ index.js`, copies `vue/dist` from `ui`, `EXPOSE 7800`, `ENV NODE_ENV=production`, healthcheck `curl -f http://localhost:7800/manifest.json`, `CMD ["npm", "start"]`.

`docker-compose.yml`: one service, build context `.`, ports `7800:7800`, env `NODE_ENV=production`, `AI_API_KEY` passthrough (optional), restart unless-stopped, healthcheck.

`.dockerignore`: `node_modules`, `cache`, `logs`, `vue/node_modules`, `vue/dist`, `.git`.

- [ ] **Step 2: README.md**

Sections: What it is + catalog list, screenshot placeholder, Quick start (`npm install`, `npm --prefix vue install`, `npm --prefix vue run build`, `npm start`), Development (backend `npm run dev`, frontend `cd vue && npm run dev`), Configuration (all env vars incl. AI settings with an OpenAI/Groq/Ollama example), Adding providers (point to `src/lib/providers.js` as the single source), Docker, Tests (`npm test`), License.

- [ ] **Step 3: Final verification**

```bash
npm test
```
Expected: all tests PASS.

```bash
node index.js
curl -s http://localhost:7800/manifest.json | head -c 400
curl -s "http://localhost:7800/catalog/movie/ai-trending.json" | head -c 400
```
Expected: manifest JSON; catalog returns `{"metas":[...]}` (possibly empty if upstream is unreachable - must still return JSON). Kill the server.

- [ ] **Step 4: Commit**

```bash
git add Dockerfile docker-compose.yml .dockerignore README.md
git commit -m "docs: add Docker setup and README"
git log --oneline
```

---

## Self-Review Notes

- Spec coverage: pool/AI/rows/manifest/UI/caching/testing all have tasks; Netflix Top 10 is an explicit non-goal.
- `slugify` is defined once in `catalogBuilder.js` and imported by `manifest.js` (consistency between row keys and manifest ids).
- All cache files, config parsing, LLM parsing and pool merging have tests pinning the Review Focus failure modes.
