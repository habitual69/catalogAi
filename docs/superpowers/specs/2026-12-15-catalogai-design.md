# catalogAi - Design

Date: 2026-12-15
Status: Draft for approval

## Intent

catalogAi is a new Stremio addon. It pools trending titles from 30+ streaming
providers (Netflix, Disney+, HBO Max, Prime Video, ...) via the same JustWatch +
Cinemeta pipeline the sibling addon `Stremio-Streaming-Catalogs-Addon` already
uses, then an AI layer organizes the pool into catalogs:

- **Trending** (movies and series)
- **Top Movies** / **Top Series**
- **Per-genre rows** for both types: Action, Adventure, Animation, Comedy,
  Crime, Documentary, Drama, Family, Fantasy, Horror, Mystery, Romance,
  Sci-Fi, Thriller

The "AI" is pluggable:

- **LLM mode** - when `AI_API_KEY` is configured, the server sends new titles to
  any OpenAI-compatible chat completions endpoint (OpenAI, Groq, OpenRouter,
  Ollama, ...) and uses the model's category assignments.
- **Classifier mode** - with no key, a deterministic metadata classifier
  (JustWatch/Cinemeta genres + keyword rules) fills the same catalogs.

Both modes produce the same catalog shape; the addon always works out of the box.

The project is standalone at `D:\PROJECTS\catalogAi` (sibling of the existing
addon), with its own git history. Backend port: **7800** (the existing addon
uses 7700).

## Goals

- Same Stremio integration surface as the sibling addon: `manifest.json`,
  configured manifests, catalog endpoints, a Vue config UI served by Express.
- AI-organized catalogs: Trending, Top Movies, Top Series, and genre rows per
  type, user-selectable in the config UI.
- Zero-config startup: no AI key required; LLM is an enhancement.
- Robust refresh: bounded concurrency, per-provider error isolation, an
  overlap guard, and a served-from-memory catalog set.
- Token discipline: LLM is only called for titles it has never classified
  (classification cache keyed by IMDb ID).
- Tests for pure logic: classifier, config codec, catalog builder.

## Non-goals

- User accounts or per-user server state.
- Per-request AI calls; AI runs at refresh time and results are cached.
- Streams, subtitles, or meta endpoints - catalogs only.
- Replacing or modifying the existing addon.
- Netflix Top 10 integration (can come later; it is a separate pipeline).

## Anti-goals (would make this a failure even if it "works")

- The AI key ever appears in the shareable addon URL or manifest.
- One failed provider fetch kills the whole refresh.
- Every refresh re-sends the whole pool to the LLM.
- Every genre row showing the same titles (categories must partition sensibly).
- The addon bricking when the LLM returns garbage - always fall back.

## Approaches considered

1. **Extend the existing addon** - add AI catalogs to the current repo.
   Rejected: the user asked for another addon; keeping it separate avoids
   destabilizing the existing deployment.
2. **Copy-then-modify the existing repo wholesale** - fastest path.
   Rejected as a *plan*: the existing boot path (serial awaits, no error
   isolation) and provider-list duplication are exactly what we'd want to fix,
   so the pipeline is rewritten while reusing its proven API calls.
3. **New standalone project, reuse the proven API interaction, rebuild the
   server layer cleanly** (chosen).

## Architecture

```
catalogAi/
  index.js                     # entry: app.listen(PORT || 7800)
  package.json                 # ESM, express + cors only (fetch for LLM)
  src/
    server/
      index.js                 # express app, cache wiring, refresh loop
      routes/manifest.js       # default + configured manifest
      routes/catalog.js        # catalog endpoint
    services/
      justwatch.js             # trending fetch per provider/region
      cinemeta.js              # metadata enrichment
      pool.js                  # gather + dedupe across providers
      ai/
        index.js               # categorize(pool): LLM then classifier
        llm.js                 # OpenAI-compatible client
        classifier.js          # deterministic genre/keyword classifier
        taxonomy.js            # canonical category list + genre mapping
      catalogBuilder.js       # pool + categories -> catalog map
    lib/
      config.js                # encode/decode base64 config
      providers.js             # single source of truth for providers/regions
    utils/cache.js             # JSON disk cache with TTL
  vue/                         # config UI (Vue 3 + Vite + Tailwind)
  cache/                       # runtime cache (gitignored)
  scripts/smoke.js             # manual end-to-end check
  test/                        # node:test unit tests
```

### Data flow

1. **Pool refresh** (lazy, per country; at boot only for the default country):
   - `pool.js` fetches JustWatch trending for each provider for a country,
     with bounded concurrency (4) and `Promise.allSettled`; failed providers
     are logged and skipped.
   - Each pool entry keeps its per-provider evidence: `providers: [{id, rank}]`
     (a title can appear on several providers), plus Cinemeta enrichment
     (genres, year, imdbRating, poster).
   - Pool is deduped by IMDb ID, keyed by country, persisted to `cache/`.
2. **Categorization** (`ai/index.js`, global, keyed by IMDb ID):
   - Classifier always runs first (genre/keyword rules).
   - With an LLM configured, uncached or classifier-only titles are refined in
     batches of 40 (capped by `AI_MAX_TITLES`, default 200 per run).
   - Results persist in the classification cache with provenance.
3. **Row assembly** (`catalogBuilder.js`, per config, cached by config hash):
   - Filter the country pool to the config's selected providers.
   - Build Trending, Top Movies, Top Series and the selected genre rows for
     both types (see Ordering below).
4. **Manifest** - `/:config/manifest.json` decodes the base64 config
   (`providers:country:categories:rpdbKey:timestamp`) and lists the selected
   catalogs. Default `/manifest.json` returns a starter set for the default
   country and provider set.
5. **Catalog** - `/:config/catalog/:type/:id.json` assembles (or returns the
   cached) row, applies optional RPDB poster replacement, returns `{ metas }`.
   Unknown rows return `{ metas: [] }` (never a hung request).

### Ordering and row semantics

- **Trending** = whole filtered pool, ordered by best per-provider JustWatch
  rank, then imdbRating desc, then year desc. Movies and series separately.
- **Top Movies / Top Series** = same pool ordered by imdbRating desc (titles
  without a rating rank last), tie-broken by trending rank. Top 50.
- **Genre rows** = multi-label but capped: a title appears in at most its 2
  strongest genre rows (classifier priority picks the primary; the LLM may add
  one secondary). Rows ordered by trending rank. Trending/Top are purely
  derived - the AI never assigns them.
- Rows are capped at 100 items (Stremio's practical catalog size).

### LLM contract

- `POST {AI_BASE_URL}/chat/completions` with `{AI_MODEL}`, JSON-only prompt.
- Input per batch: `[{imdbId, title, year, type, genres, overview?}]`.
- Expected output: `[{ "imdbId": "tt...", "categories": ["Action", ...] }]`.
- Response is parsed defensively: fenced JSON tolerated, unknown IDs dropped,
  unknown categories dropped, titles with no valid answer keep the classifier
  result. Any error (network, 4xx/5xx, bad JSON) logs once and falls back.
- Env: `AI_API_KEY` (enables LLM), `AI_BASE_URL` (default
  `https://api.openai.com/v1`), `AI_MODEL` (default `gpt-4o-mini`),
  `AI_MAX_TITLES`, `AI_ENABLED` (default true; set `false` to force classifier).

### Caching

- `cache/pools.json` - per-country pool (`country -> { timestamp, items }`),
  TTL = refresh interval.
- `cache/catalogs.json` - assembled rows per config hash (`sha1(config)` ->
  `{ timestamp, rows }`), TTL = refresh interval.
- `cache/classifications.json` - `imdbId -> { categories, source:
  "classifier"|"llm", ts }`. No TTL; classifier entries are eligible for LLM
  upgrade (oldest first) so adding a key later actually improves warmed data.
- HTTP responses get the same `Cache-Control` strategy as the sibling addon.

### Config UI

Vue 3 + Vite + Tailwind, dark theme consistent with the existing addon.
Controls: country selector, provider icon grid (icons copied from the sibling
repo's `vue/public`), category checkboxes (Trending/Top always on), RPDB key
input, install button + copyable manual URL. No AI key field - the LLM key is
a server-side deployment setting, never user-supplied.

## Decisions made by the builder (mine, correctable)

- Port 7800.
- No Netflix Top 10 in v1.
- Category taxonomy is a fixed list (above); AI assigns within it, it cannot
  invent new rows (keeps the manifest stable - Stremio caches manifests hard).
- Provider support matrix lives in one `providers.js`; the UI, manifest, and
  pool all read from it.
- Node >= 18, `fetch` for the LLM client, `axios` for JustWatch (parity with the
  sibling addon's request behavior).
- Provider selection is real: rows are assembled per config from a shared
  per-country pool (filter by selected providers), cached by config hash.
- The country selector drives the JustWatch country/language for pool fetches;
  each provider keeps a default region in `providers.js` only for the default
  manifest.
- No `aiFlag` in the config codec. AI is purely server-side; there is nothing
  for a user to opt into or out of per install.
- Multi-label genre assignment capped at 2 rows per title (see Ordering).
- Classification cache stores provenance so LLM mode can upgrade
  classifier-only entries after a key is added.

## Error handling

- Every external call has a timeout; failures degrade to skipped items.
- Refresh failures keep the previous catalog set in memory.
- LLM failures never fail the refresh.
- Production stderr goes to `logs/error.log` (NOT into the statically served
  `vue/dist`).

## Testing

- `node:test` unit tests: taxonomy mapping, classifier on representative
  metadata, config encode/decode round-trip, catalog builder partitioning,
  LLM response parsing (fixtures, no network).
- `scripts/smoke.js`: boots the pool for one provider and prints the built rows.

## Stack revision (2026-12-16, user-directed)

The user directed: TypeScript + Next.js + shadcn/ui. This replaces the
Express + Vue stack above; every functional requirement stands.

- **Framework:** Next.js (App Router) in TypeScript (strict), Node runtime.
  Stremio endpoints are served by one catch-all route handler
  `app/[...path]/route.ts` delegating to `lib/handle.ts`, which parses the
  path exactly like the Express routes did (`/manifest.json`,
  `/:config/manifest.json`, `/:config/catalog/:type/:id/:extra?.json`).
- **UI:** React client component at `/` built with shadcn/ui (Tailwind),
  replacing the Vue app: country, provider grid, category checkboxes, RPDB
  key, install URL. The install URL is derived from
  `NEXT_PUBLIC_APP_URL || window.location.origin` - no per-environment file
  needed for the common case.
- **Code:** `lib/` mirrors the old `src/` layout: `lib/config.ts`,
  `lib/providers.ts`, `lib/stremio.ts`, `lib/cache.ts`,
  `lib/ai/{taxonomy,classifier,llm,index}.ts`,
  `lib/services/{justwatch,cinemeta,pool,catalogBuilder}.ts` plus
  `lib/rows.ts` (per-config assembly), `lib/manifest.ts` and
  `lib/handle.ts`.
- **Tests:** Vitest (TypeScript-native) replacing node:test; same cases.
- **Deployment:** Docker multi-stage `next build` (standalone output),
  port 7800. Node >= 20.9 (Next.js requirement).
- The Express/Vue implementation is preserved on git branch
  `catalogai-build`; the Next.js rebuild happens on `nextjs-build`.
