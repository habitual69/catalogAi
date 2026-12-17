<div align="center">

<img src="public/icon.svg" alt="catalogAi logo" width="84" height="84" />

# catalogAi

**AI-organized streaming catalogs, curated mood profiles & live observability for Stremio.**

Pools trending movies & series from 37 streaming services via JustWatch, enriches metadata from Cinemeta, scores and categorizes titles with your chosen AI provider (with deterministic IMDb fallback), and persists everything in a local SQLite index (`cache/catalogai.db`).

<p>
  <a href="https://github.com/habitual69/catalogAi/actions/workflows/ci.yml">
    <img src="https://github.com/habitual69/catalogAi/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/Next.js-16-14140f?style=flat&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/TypeScript-5-2b4ce8?style=flat&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/SQLite-node%3Asqlite-1b6b43?style=flat&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/Docker-Ready-0db7ed?style=flat&logo=docker&logoColor=white" alt="Docker Ready" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-f5c84b?style=flat" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#quick-start">
    <img src="https://img.shields.io/badge/Quick_Start-Local_Node-14140f?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Quick Start" />
  </a>
  <a href="#docker--vps-deployment">
    <img src="https://img.shields.io/badge/Docker_Compose-Proxy_%26_Tunnel-ff5a36?style=for-the-badge&logo=docker&logoColor=white" alt="Docker Deploy" />
  </a>
  <a href="#curated-profiles--local-engine">
    <img src="https://img.shields.io/badge/53_Profiles-OpenAPI_v1-2b4ce8?style=for-the-badge&logo=openapiinitiative&logoColor=white" alt="Curated Profiles" />
  </a>
  <a href="https://ko-fi.com/arbindsingh">
    <img src="https://img.shields.io/badge/Support_on_Ko--fi-ff5e5b?style=for-the-badge&logo=ko-fi&logoColor=white" alt="Support on Ko-fi" />
  </a>
</p>

</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/addon-builder.png">
        <img src="docs/screenshots/addon-builder.png" alt="catalogAi Addon Builder" />
      </a>
      <p align="center"><strong>Addon Builder &amp; Streaming Grid</strong> — Pick country, 37 SVG-branded services, genres &amp; profiles with instant Stremio install link.</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/curated-profiles.png">
        <img src="docs/screenshots/curated-profiles.png" alt="catalogAi Curated Profiles" />
      </a>
      <p align="center"><strong>Curated Profiles &amp; Door Engine</strong> — 53 local mood, theme &amp; format shelves plus custom profile builder and OpenAPI v1.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/screenshots/dashboard-overview.png">
        <img src="docs/screenshots/dashboard-overview.png" alt="catalogAi AI Activity Dashboard Overview" />
      </a>
      <p align="center"><strong>Real-Time AI Dashboard</strong> — Live SSE updates, cache breakdown, top genres, call success rates, token budget &amp; worker status.</p>
    </td>
    <td width="50%" valign="top">
      <a href="docs/screenshots/dashboard-activity.png">
        <img src="docs/screenshots/dashboard-activity.png" alt="catalogAi Activity Log and Batch Inspector" />
      </a>
      <p align="center"><strong>Activity Log &amp; Batch Inspector</strong> — Filterable provenance stream, latency pills, prompt/output inspect drawers &amp; one-click batch retry.</p>
    </td>
  </tr>
</table>

---

## Key Features

| Feature | Details |
| --- | --- |
| **37 Streaming Services** | Netflix, Prime Video, Disney+, HBO Max, Hulu, Apple TV+, Peacock, Crunchyroll, JioHotstar, Zee5, SonyLIV, MUBI, Criterion, BBC iPlayer, and more with crisp SVG icons. |
| **Multi-Provider AI** | Built-in presets for **Google Gemini**, **OpenAI**, **Groq**, **OpenRouter**, **Together**, **xAI / Grok**, **OpenCode Go**, **Ollama (CPU local)**, and custom OpenAI-compatible endpoints. |
| **SQLite Persistence** | `cache/catalogai.db` stores AI classifications, recommendation scores, provider pools, and per-provider credentials so switching models never wipes your index. |
| **Token Saver & Backoff** | Compact tuple prompts, daily token budget cap, category-grouped batches, and adaptive cooldowns with automatic batch shrinking on HTTP `429` / `503`. |
| **Fast Stremio Catalogs** | Top-ranked titles enrich inline within Stremio's timeout budget while deeper metadata and AI classification drain asynchronously in the background. |
| **53 Local Profiles & API** | Built-in Mood, Theme, Format, Year & Quality profiles, Door age-guidance/irritants analysis, custom profile CRUD, and full Swagger/OpenAPI 3.1 JSON (`/api/v1/openapi.json`). |

---

## Catalog Rows Exposed to Stremio

For movies and series, each configured install URL builds:

- **AI Recommended** — Ordered by the model's `0–100` recommendation score (or IMDb rating / popularity blended ranking). Falls back to top-rated IMDb titles while AI warms up.
- **Provider Rows** — Dedicated rows per selected service (e.g., `Netflix Movies`, `JioHotstar Movies`, `Zee5 Series`, `SonyLIV Movies`) sorted by JustWatch provider rank.
- **Curated Profiles** — Selected local profiles such as *Top 2026*, *Mind-benders*, *Slow cinema*, *Feel-good*, *Acclaimed*, and *Hidden gems*.
- **Trending & Top** — Cross-provider trending rank and highest IMDb-rated shelves.
- **Canonical Genre Rows** — `Action`, `Adventure`, `Animation`, `Comedy`, `Crime`, `Documentary`, `Drama`, `Family`, `Fantasy`, `Horror`, `Mystery`, `Romance`, `Sci-Fi`, `Thriller` (up to `1,000` titles paginated in `100`-item `skip=N` slices).

---

## Quick Start

```bash
git clone https://github.com/habitual69/catalogAi.git
cd catalogAi
npm install
npm run dev
```

Open **[http://localhost:7800](http://localhost:7800)** to build your personalized Stremio install link, browse **[http://localhost:7800/profiles](http://localhost:7800/profiles)**, or manage AI providers in **[http://localhost:7800/dashboard](http://localhost:7800/dashboard)**.

For a local production server:

```bash
npm run build
npm start
```

---

## Docker & VPS Deployment

Copy `.env.example` to `.env` and configure `DASHBOARD_PASSWORD` and `PUBLIC_APP_URL`:

```bash
cp .env.example .env
docker compose up -d --build
```

The container runs Next.js standalone (`NEXT_OUTPUT=standalone`) as a non-root user on port `7800`, includes `/api/health` Docker healthchecks, and persists `cache/catalogai.db` in the `catalogai-cache` volume.

<details>
<summary><strong>Option 1: Custom domain with Caddy automatic HTTPS (VPS)</strong></summary>

Point your DNS `A`/`AAAA` record to the VPS, set `DOMAIN=catalog.yourdomain.com` and `PUBLIC_APP_URL=https://catalog.yourdomain.com` in `.env`, then start with the `proxy` profile:

```bash
docker compose --profile proxy up -d --build
```

Caddy (`deploy/Caddyfile`) automatically provisions Let's Encrypt TLS certificates and disables proxy buffering for real-time SSE dashboard streams. For host-level Nginx + Certbot instead, use `deploy/nginx.conf`.

</details>

<details>
<summary><strong>Option 2: Custom domain via Cloudflare Tunnel (zero open ports)</strong></summary>

1. In Cloudflare Zero Trust, create a tunnel pointing your public hostname (e.g., `https://catalog.yourdomain.com`) to `http://catalogai:7800`.
2. Set `CLOUDFLARE_TUNNEL_TOKEN=...` and `PUBLIC_APP_URL=https://catalog.yourdomain.com` in `.env`.
3. Launch both services:

```bash
docker compose --profile tunnel up -d --build
```

</details>

<details>
<summary><strong>Option 3: Low-memory CPU-only Local AI (no GPU required)</strong></summary>

Run private AI classification locally using Ollama with `qwen2.5:1.5b` (~1 GB disk, ~2 GB RAM) or `qwen2.5:0.5b` (~400 MB disk, ~1 GB RAM):

```env
AI_BASE_URL=http://ollama:11434/v1
AI_MODEL=qwen2.5:1.5b
OLLAMA_LOCAL_MODEL=qwen2.5:1.5b
AI_TIMEOUT_MS=60000
```

```bash
docker compose --profile local-ai up -d --build
```

The `local-ai` profile automatically pulls the configured model into `ollama-models` on first start and caps concurrency (`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`) for low-RAM servers. Keep **Token saver** enabled in `/dashboard#ai-controls` for fastest CPU throughput.

</details>

---

## Dashboard & AI Configuration

All AI keys, prompts, model selection, worker controls, and ranking weights live in the password-protected **`/dashboard`** (first visit creates a scrypt-hashed password stored in `cache/dashboard-auth.json`, or set `DASHBOARD_PASSWORD` in your environment):

- **Real-time SSE updates** (`GET /api/dashboard/stream`) reflect worker queue progress, token consumption, cache splits, and catalog latency as requests arrive.
- **Background AI controls** let you switch providers without resetting your classification index, run **Refresh & Run AI** on demand, test connections (`POST /api/ai-config/test`), and auto-discover models.
- **Adaptive rate-limit & overload handling** slows batch intervals, shrinks batch sizes, and avoids redundant upstream fetches whenever an API returns HTTP `429` or `503`.
- **Call inspection**: expand **Inspect** on any batch to view the exact system prompt, sampling parameters, input titles, raw model output, and returned category/score tuples.

---

## Curated Profiles & Local Engine

Visit **`/profiles`** to explore 53 ready-made Mood, Theme, Format, Year & Quality collections computed locally from your indexed pool and AI scores—with zero external classification APIs required:

- **Title Door Analysis**: inspect any movie or series (`GET /api/v1/titles/{id}`) for age guidance ratings, mood axes, and content irritant flags.
- **Custom Taste Profiles**: build and manage custom rulesets (`POST /api/v1/me/profiles`) and add them directly to your Stremio manifest.
- **OpenAPI 3.1 Spec**: interactive machine-readable API spec served at `/api/v1/openapi.json`.

---

## Environment Variables

<details>
<summary><strong>Click to expand server configuration reference</strong></summary>

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `7800` | Server listening port. |
| `BIND_HOST` | `0.0.0.0` | Host interface binding (`127.0.0.1` for local reverse proxy, `0.0.0.0` for Docker). |
| `PUBLIC_APP_URL` | browser origin | Public HTTPS base URL used in Stremio install links & manifest metadata. |
| `DASHBOARD_PASSWORD` | _(unset)_ | Overrides first-run `/dashboard` setup password (recommended on public VPS). |
| `CACHE_DIR` | `./cache` | Directory for SQLite index (`catalogai.db`) and state mirrors. |
| `AI_ENABLED` | `true` | Enables/disables background LLM classification globally (`false` runs fallback only). |
| `AI_API_KEY` | _(unset)_ | Default provider API key (kept strictly server-side). |
| `AI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible chat completions base URL (or Google Gemini OpenAI endpoint). |
| `AI_MODEL` | `gpt-4o-mini` | Default model identifier. |
| `AI_MAX_TITLES` | `200` | Maximum titles queued per background classification pass. |
| `AI_TOKEN_SAVER` | `true` | Uses compact tuple prompts and respects daily token budgets. |
| `AI_DAILY_TOKEN_BUDGET` | `100000` | Daily token ceiling (`0` = unlimited). |
| `AI_BATCH_SIZE` | `20` | Titles per compact classification batch. |
| `AI_TEMPERATURE` | `0.2` | Sampling temperature (`0–2`). |
| `AI_TOP_P` | `1` | Nucleus sampling (`0.01–1`). |
| `AI_MAX_OUTPUT_TOKENS` | `0` | Optional output token cap (`0` = provider default). |
| `AI_TIMEOUT_MS` | `30000` | Per-batch HTTP timeout in milliseconds (`5000–120000`). |
| `AI_RETRY_MS` | `300000` | Cooldown before retrying failed batches. |
| `AI_UNMATCHED_RETRY_MS` | `21600000` | Cooldown before retrying titles omitted from partial replies. |
| `AI_RANKING_MODE` | `ai` | `AI Recommended` row sort (`ai`, `rating`, `popularity`, `blended`). |
| `AI_RANKING_WEIGHTS` | `60,25,10,5` | Blended sort weights (`ai, rating, popularity, recency`). |
| `AI_PROVIDER_ROW_SORT` | `rank` | Provider row sort (`rank`, `ai`, `rating`, `blended`). |
| `AI_BACKGROUND_PAUSED` | `false` | Pause background classification worker on startup when `true`. |
| `OPENCODE_SESSION_ID` | _random per process_ | Optional stable `x-opencode-session` header for OpenCode Go. |
| `DOMAIN` | `catalog.yourdomain.com` | Public hostname used by the Caddy proxy profile. |
| `CLOUDFLARE_TUNNEL_TOKEN` | _(unset)_ | Zero Trust tunnel token used by the Cloudflare Tunnel profile. |

</details>

---

## Development & Verification

```bash
npm run typecheck   # TypeScript verification (tsc --noEmit)
npm test            # 21 Vitest test suites (119 tests)
npm run build       # Production Next.js build
```

To add a new streaming service, register its JustWatch package ID, display name, supported media types, and logo path in [`lib/providers.ts`](lib/providers.ts) and drop the crisp SVG asset into `public/logos/`.

---

<div align="center">

### Support the Project

If **catalogAi** makes your Stremio setup better, consider buying me a coffee!

<a href="https://ko-fi.com/arbindsingh">
  <img src="https://img.shields.io/badge/Ko--fi-Support_Arbind_Singh-ff5e5b?style=for-the-badge&logo=ko-fi&logoColor=white" alt="Support on Ko-fi" />
</a>

<br /><br />

Released under the [MIT License](LICENSE).

</div>
