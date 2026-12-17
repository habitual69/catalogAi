# catalogAi

A Stremio addon that serves AI-organized streaming catalogs. It pools trending titles from streaming providers (via JustWatch), enriches them with Cinemeta metadata, and classifies them into genres using an OpenAI-compatible LLM with a deterministic classifier fallback.

## Catalogs

For each of movies and series, the addon exposes:

- **AI Recommended** - `AI Recommended Movies` / `AI Recommended Series`, ordered by the model's 0-100 recommendation score (then IMDb rating/rank). If AI is not connected or has not classified any titles yet, it falls back to the top-rated IMDb titles so the row is always populated.
- **Provider rows** - for every selected service, `Netflix Movies`, `Netflix Series`, `Disney+ Movies`, `Disney+ Series`, etc. (only supported types, e.g. Mubi is movie-only). Lists titles available on that service ordered by that provider's own JustWatch rank, then rating/year. Shown alongside AI Recommended and the other rows.
- **Curated profiles** - built-in mood/year/quality profiles computed inside catalogAi (no external API): Top 2026, Top 2025, Mind-benders, Slow cinema, Nothing grim, Feel-good, Funny and strange, Non-stop, Pure absurdity, Acclaimed, Hidden gems. Select them on the config page; each selected profile adds `<Profile> Movies` and `<Profile> Series` rows using profile rules (categories, keywords, year, min rating) combined with AI recommendation scores. They are paginated and documented in the dashboard as `Built-in profile`.
- **Trending** - ordered by best JustWatch rank across your selected providers, then rating, then year
- **Top** - ordered by IMDb rating, then rank
- **Category rows** - one per selected category (`Action Movies`, `Sci-Fi Series`, ...), built from AI/classifier category assignments (up to 100 titles)

Canonical categories: Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, Horror, Mystery, Romance, Sci-Fi, Thriller.

## Quick start

```bash
npm install
npm run dev
```

Open <http://localhost:7800/>, pick your country, providers, categories, curated profiles and optional RPDB key, then click **Install addon**. All configuration is base64-encoded in the install URL; nothing is stored on the server. (Config format: `providers:country:categories:rpdbKey:timestamp[:profiles]`; the optional 6th field holds comma-separated built-in profile slugs.)

## Production

```bash
npm run build
npm start
```

The app runs on port **7800**. Local `npm run build` + `npm start` uses the standard Next.js server. The Dockerfile sets `NEXT_OUTPUT=standalone` for its build stage, which emits the self-contained `.next/standalone/server.js` used by the container image.

## Pagination (infinite scroll)

- Every manifest catalog advertises Stremio's `skip` extra (`extra: [{ name: "skip", isRequired: false }]`).
- Row builders now produce the full ordered list (up to 1000 items per row), and `/catalog/.../<id>/skip=N.json` slices a 100-item page (`skip=0`, `skip=100`, ...). Scrolling in Stremio requests the next page without refetching the pool.
- Responses include `X-Catalog-Skip`, `X-Catalog-Total`, and provenance headers (`X-Catalog-Source`, `X-AI-Items`, `X-Fallback-Items`).
- The dashboard logs each page request with `skip` / total counts.

## Background AI, cache and token optimization

- **Background queue & SQLite index (`cache/catalogai.db`):** AI categories, recommendation scores (`score`), per-provider settings, streaming pools, and observability telemetry are stored persistently in `cache/catalogai.db` (`lib/db.ts`) using Node's built-in `node:sqlite`. Once a title is AI-classified it is reused automatically even if you switch AI providers. Failed batches enter an adaptive cooldown and overload/rate-limit responses (HTTP 429/503) automatically shrink batch sizes and widen pacing.
- **Bounded inline enrichment:** Cold streaming-provider fetches enrich top-ranked titles inline within Stremio's timeout budget and complete remaining metadata in the background without blocking catalogs.
- **Token-optimized prompts:** input titles are compact short-key objects (`i` id, `n` name, `k` movie/series, `y` year, `r` IMDb rating, `g` fallback category indexes) with no poster/URL/extra data; models are asked for compact tuple replies `["imdbId",[categoryIndexes],score]` using numeric category indexes instead of names. Batches default to 20 titles and are grouped by primary category before sending, keeping responses fast and cheap.
- **AI scoring:** the model returns a 0-100 recommendation score per title; the AI Recommended rows sort by that score.
- **User-controlled prompt & criteria:** the AI curation prompt, temperature, batch size, timeout and max titles are editable in the AI curator UI (persisted in `cache/ai-settings.json`). The criteria text is injected into the system prompt so the model can prioritize popularity, ratings, recency, genres, etc. as you define.
- **Detailed AI call inspection:** every LLM call log stores the exact system prompt, criteria, temperature, batch size, the input titles sent (name, IMDb id, rating, genres) and the AI output for each title (categories + score), viewable in the dashboard.

## Configuration

### AI configuration in the UI

**All AI controls live only in the password-protected dashboard** (`/dashboard#ai-controls`). The config page shows a read-only AI status (Active provider / Fallback mode) and a link to the dashboard; it no longer edits any AI settings.

Dashboard AI controls include:
- **Provider connection:** enable/disable, provider preset (OpenAI, Groq, OpenRouter, Together, xAI/Grok, OpenCode Go, Ollama, custom OpenAI-compatible), API key, model (auto-discovered), base URL, max titles per pass
- **Curation prompt:** editable criteria text with quick presets (Balanced, Popular & mainstream, High IMDb quality, Fresh releases, Hidden gems, Family friendly)
- **Advanced prompt template:** full system prompt override with `{{categories}}` / `{{criteria}}` placeholders and reset
- **Generation settings:** temperature (0-2), top-p (0.01-1), max output tokens (0 = provider default), batch size (1-50), request timeout (5000-120000 ms)
- **Ranking control:** AI Recommended row sorting (`ai`, `rating`, `popularity`, `blended`), per-provider row sorting (`rank`, `ai`, `rating`, `blended`), and four blended weights (AI score, IMDb rating, popularity, recency)
- **Background worker:** pause/resume switch plus failure retry cooldown and unmatched-reply cooldown
- **Reclassify all cached titles after saving** checkbox (preserve cache by default; changing provider/model/base URL always reclassifies)

Settings are saved server-side in `cache/ai-settings.json` by `POST /api/ai-config`; validation rejects out-of-range values. **Test connection** posts to `/api/ai-config/test` and sends a tiny completion to verify the endpoint.

**Model discovery:** once you enter an API key (or immediately for keyless/local providers such as Ollama), the UI calls `POST /api/ai-config/models`, which queries the provider's OpenAI-compatible `GET {baseUrl}/models` endpoint and fills the model picker with every available model. OpenRouter results are sorted with free models first (`:free` IDs or zero pricing), then paid models. Cloud providers require a key before listing models; local providers like Ollama are clearly marked **No key needed** and fetched without an Authorization header. A **Refresh models** button re-fetches the list, and the model field still allows typing a custom model name if discovery fails.

The key is only stored on the server and is never returned by the API, placed in the install URL, or written into manifests/catalog output. The background worker reads saved settings each batch. Saving settings preserves existing classifications unless the provider/model/base URL changes or **Reclassify all cached titles after saving** is checked; ranking changes apply on the next catalog request. Environment variables below still work as defaults when no saved setting exists.

> Note: the settings API is unauthenticated and intended for self-hosted/local use. If you expose the config page publicly, protect `/api/ai-config` (or configure AI purely through environment variables and disallow writes).

### AI provenance, labels and dashboard

It is always visible whether a row came from AI or the fallback:

- **Stremio labels:** the manifest tells Stremio the current mode. `AI Recommended Movies/Series` and genre rows are named like `AI Recommended Movies (AI)` / `Action Movies (AI)` when an AI provider is active, and `(Fallback)` otherwise; provider rows are named `<Provider> Movies` / `<Provider> Series` (e.g. `Netflix Movies`, `Disney+ Series`); the addon description names the active provider/model. Manifest and catalog responses now send `Cache-Control: no-store` so Stremio revalidates live AI state instead of keeping a day-old copy. If an addon was installed before these rows existed, remove and re-add it (or refresh it) so Stremio fetches the new manifest.
- **Config page:** the hero summary shows the current AI badge (`AI: OpenAI` / `Fallback mode`) and states which rows use AI versus JustWatch + IMDb ratings.
- **Catalog API headers:** production catalog responses include `X-Catalog-Source` (`ai`, `mixed`, `classifier`, `ratings`, `empty`), `X-AI-Active`, and for genre rows `X-AI-Items` / `X-Fallback-Items`.
- **Dashboard at `/dashboard`:** protected login screen. On first visit you create a dashboard password (stored as a scrypt hash in `cache/dashboard-auth.json`); alternatively set `DASHBOARD_PASSWORD` to manage it from the environment (it overrides the stored password, and `/api/dashboard/setup` is disabled in that mode). Sessions are signed HttpOnly cookies. The dashboard shows:
  - Dashboard-only AI controls panel (provider, model/key, prompt, template, generation, ranking weights, worker pause, retry cooldowns, reclassify toggle).
  - Current AI status: active/fallback, enabled state, provider, model, key source (saved vs environment, masked), max titles, batch size, temperature and the active curation criteria.
  - Classification cache breakdown: total titles, how many classified by AI (`source: 'llm'`) vs the deterministic fallback, with a flat ratio bar.
  - Recent catalog requests with per-row provenance badge (`AI`, `AI + fallback`, `Fallback`, `Rankings + ratings`, `No items`), exact AI/fallback title counts, page `skip`/total counts, items served, duration, country and services.
  - Recent LLM calls with success/failure, model, titles sent/updated, duration and error messages. Each call row is expandable (**Inspect**) to show the exact system prompt sent, temperature, batch size, every input title with rating/genres, and the AI's returned categories and recommendation score for each title (or "not returned by AI").
  - Auto-refresh every 15 seconds plus manual refresh.
- Activity is stored on the server in `cache/observability.json` (last 100 catalog requests and 50 LLM calls), and LLM classification events are recorded by the production adapter without ever recording API keys.

### Environment variables

Environment variables (server-side only - the AI key never appears in manifests, catalog output, or config URLs):

| Variable | Default | Description |
| --- | --- | --- |
| `AI_API_KEY` | _(unset)_ | API key for an OpenAI-compatible endpoint. When unset, the deterministic classifier is used. |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Base URL of the chat completions API. |
| `AI_MODEL` | `gpt-4o-mini` | Model name. |
| `AI_MAX_TITLES` | `200` | Maximum titles sent per background worker pass (continues in follow-up passes). |
| `AI_CURATION_PROMPT` | built-in criteria | Default recommendation/sorting instructions appended to the AI prompt when not saved via dashboard. |
| `AI_PROMPT_TEMPLATE` | built-in template | Default full system prompt template (`{{categories}}`, `{{criteria}}`). |
| `AI_TEMPERATURE` | `0.2` | Default model sampling temperature (0-2). |
| `AI_TOP_P` | `1` | Default nucleus sampling top-p (0.01-1). |
| `AI_MAX_OUTPUT_TOKENS` | `0` | Default max_tokens sent to provider (0 = omit). |
| `AI_BATCH_SIZE` | `20` | Titles per compact LLM request batch (1-50). |
| `AI_TIMEOUT_MS` | `30000` | Per-batch request timeout in ms (5000-120000). |
| `AI_RETRY_MS` | `300000` | Retry cooldown after a failed batch (5 minutes). |
| `AI_UNMATCHED_RETRY_MS` | `21600000` | Retry cooldown for titles missing from a model reply (6 hours). |
| `AI_BACKGROUND_PAUSED` | `false` | Set `true`/`1` to pause the background worker by default. |
| `AI_RANKING_MODE` | `ai` | AI Recommended sorting: `ai`, `rating`, `popularity`, `blended`. |
| `AI_RANKING_WEIGHTS` | `60,25,10,5` | Blended weights for AI score, rating, popularity, recency. |
| `AI_PROVIDER_ROW_SORT` | `rank` | Provider rows sorting: `rank`, `ai`, `rating`, `blended`. |
| `AI_ENABLED` | `true` | Set to `false` (or `0`) to disable the LLM even when a key is present. |
| `CACHE_DIR` | `./cache` | Directory for the SQLite index (`catalogai.db`) and JSON mirrors (`pools.json`, `classifications.json`, `ai-settings.json`, `observability.json`, `dashboard-auth.json`). |
| `DASHBOARD_PASSWORD` | _(unset)_ | Password for `/dashboard`; when set it overrides the first-run stored password. |
| `OPENCODE_SESSION_ID` | _random per process_ | Optional stable `x-opencode-session` value for OpenCode Go requests. |
| `PORT` | `7800` | Port for the standalone server (`node server.js`); the `dev`/`start` scripts pin 7800. |
| `NEXT_PUBLIC_APP_URL` | browser origin | Public base URL used when building install links on the config page. |

Examples:

```bash
# OpenAI
AI_API_KEY=sk-... AI_MODEL=gpt-4o-mini npm start

# Groq
AI_API_KEY=gsk_... AI_BASE_URL=https://api.groq.com/openai/v1 AI_MODEL=llama-3.1-70b-versatile npm start

# Ollama (local)
AI_API_KEY=ollama AI_BASE_URL=http://localhost:11434/v1 AI_MODEL=llama3.1 npm start

# OpenCode Go subscription
AI_API_KEY=ocg_... AI_BASE_URL=https://opencode.ai/inference/go/openai/v1 AI_MODEL=deepseek-v4.1-flash npm start
```

The **OpenCode Go** preset uses `https://opencode.ai/inference/go/openai/v1` for OpenAI-compatible chat completions and the subscription's dedicated `https://opencode.ai/inference/go/v1/models` endpoint for model discovery (embedding and decision models are filtered out). OpenCode Go requests automatically send the required `x-opencode-session` header (a stable session id for the server process; override with `OPENCODE_SESSION_ID` if desired) and `User-Agent: catalogAi/2.0` on chat completions, connection tests and model listing.

If the LLM is unreachable or returns invalid output, catalog requests still succeed using the deterministic classifier and IMDb ratings/genres.

## Adding providers

`lib/providers.ts` is the single source of truth for streaming providers (JustWatch package id, display name, supported types, and SVG logo path). Place the SVG icon in `public/logos/` and register the provider in `lib/providers.ts`; the config grid, dashboard, and provider pool pick it up automatically. Region availability and country codes live in `lib/regions.ts`.

## Profiles & Local Discovery Engine

Visit `/profiles` to browse 53 curated mood/theme/format profiles, inspect Door age-guidance & irritants breakdowns, search across indexed titles, or create custom taste profiles (`/api/v1/me/profiles`) exported directly to Stremio. Full OpenAPI 3.1 documentation is available at `/api/v1/openapi.json`.

## Support

Support development on [Ko-fi](https://ko-fi.com/arbindsingh).

## Tests

```bash
npm test          # Vitest unit tests
npm run typecheck # tsc --noEmit
npm run build     # production build
```

## Docker & VPS Deployment (Production)

Copy `.env.example` to `.env` and set `DASHBOARD_PASSWORD` and `PUBLIC_APP_URL` before deploying publicly:

```bash
cp .env.example .env
docker compose up -d --build
```

### 1. Custom domain via Caddy HTTPS proxy (VPS)

Point your domain's DNS `A`/`AAAA` record to your VPS, set `DOMAIN=catalog.yourdomain.com` and `PUBLIC_APP_URL=https://catalog.yourdomain.com` in `.env`, and run:

```bash
docker compose --profile proxy up -d --build
```

Caddy (`deploy/Caddyfile`) automatically provisions Let's Encrypt HTTPS certificates and disables buffering on the SSE streams. For Nginx + Certbot on the host, see `deploy/nginx.conf`.

### 2. Custom domain via Cloudflare Tunnel (no open ports required)

1. Create a tunnel in Cloudflare Zero Trust and point the public hostname (e.g. `https://catalog.yourdomain.com`) to service `http://catalogai:7800`.
2. Set `CLOUDFLARE_TUNNEL_TOKEN=...` and `PUBLIC_APP_URL=https://catalog.yourdomain.com` in `.env`.
3. Start both containers:

```bash
docker compose --profile tunnel up -d --build
```

### 3. Low-memory CPU-only local AI (no GPU required)

To run 100% locally on a low-RAM VPS without a GPU or external API key, use Ollama with **`qwen2.5:1.5b`** (~1 GB disk, ~2 GB RAM, strongest JSON formatting accuracy in its size class) or **`qwen2.5:0.5b`** (~400 MB disk, ~1 GB RAM for 1–2 GB VPS):

```bash
# In .env:
# AI_BASE_URL=http://ollama:11434/v1
# AI_MODEL=qwen2.5:1.5b
# OLLAMA_LOCAL_MODEL=qwen2.5:1.5b
# AI_TIMEOUT_MS=60000
docker compose --profile local-ai up -d --build
```

The `local-ai` profile automatically pulls the model into the `ollama-models` volume on startup and caps concurrency (`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`) so RAM stays low. Keep **Token saver mode** enabled in `/dashboard#ai-controls` so obvious IMDb-rated titles are scored locally and only ambiguous titles hit the CPU model.

## License

MIT
