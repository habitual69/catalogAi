/**
 * Framework-agnostic Stremio addon handler: manifest routes, catalog rows and
 * path parsing. `app/[...path]/route.ts` only delegates here, which keeps the
 * routing logic unit-testable without a Next.js server.
 */

import type { Classification, LlmAdapter } from './ai';
import { classifyWithLLM } from './ai/llm';
import { loadCache, saveCache } from './cache';
import { DEFAULT_CATEGORIES, decodeConfig, type AddonConfig } from './config';
import { buildManifest } from './manifest';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, type MediaType } from './providers';
import { createRowsService, type RowsService } from './rows';
import { replaceRpdbPosters, type StremioMeta } from './stremio';

export interface HandleDeps {
  getRows?: (config: AddonConfig) => Promise<Record<string, StremioMeta[]>>;
  version?: string;
}

const HEADERS = {
  'Cache-Control': 'max-age=86400,stale-while-revalidate=86400,stale-if-error=86400,public',
  'Content-Type': 'application/json',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

const DEFAULT_MANIFEST_CONFIG: AddonConfig = {
  providers: DEFAULT_PROVIDERS,
  country: DEFAULT_COUNTRY,
  categories: DEFAULT_CATEGORIES,
  rpdbKey: '',
  timestamp: 0,
};

let defaultRows: RowsService | null = null;

/**
 * Production rows service (singleton): classification cache loaded from disk
 * and persisted again after each assembly, plus the LLM adapter when a key is
 * configured.
 */
function getDefaultRows(): RowsService {
  if (defaultRows) return defaultRows;

  const classifications = new Map(
    Object.entries(loadCache<Record<string, Classification>>('classifications') ?? {})
  );
  const apiKey = process.env.AI_API_KEY;
  const llm: LlmAdapter | null =
    apiKey && process.env.AI_ENABLED !== 'false'
      ? {
          apiKey,
          classify: (titles) =>
            classifyWithLLM(titles, {
              apiKey,
              baseUrl: process.env.AI_BASE_URL ?? 'https://api.openai.com/v1',
              model: process.env.AI_MODEL ?? 'gpt-4o-mini',
            }),
        }
      : null;

  const service = createRowsService({ classifications, llm });
  defaultRows = {
    async getRows(config) {
      const rows = await service.getRows(config);
      saveCache('classifications', Object.fromEntries(classifications));
      return rows;
    },
  };
  return defaultRows;
}

function manifestResponse(config: AddonConfig, baseUrl: string, version?: string): Response {
  const manifest = buildManifest(config, baseUrl);
  return json(version === undefined ? manifest : { ...manifest, version });
}

async function catalogResponse(
  rowsService: RowsService,
  config: AddonConfig,
  type: MediaType,
  id: string
): Promise<Response> {
  try {
    const rows = await rowsService.getRows(config);
    return json({ metas: replaceRpdbPosters(config.rpdbKey, rows[`${id}:${type}`] ?? []) });
  } catch (e) {
    console.error('[handle] catalog failed:', e instanceof Error ? e.message : e);
    return json({ metas: [] });
  }
}

export async function handle(
  req: Request,
  pathSegments: string[],
  deps: HandleDeps = {}
): Promise<Response> {
  const baseUrl = new URL(req.url).origin;

  if (pathSegments[0] === 'manifest.json') {
    return manifestResponse(DEFAULT_MANIFEST_CONFIG, baseUrl, deps.version);
  }

  if (pathSegments.length === 2 && pathSegments[1] === 'manifest.json') {
    return manifestResponse(decodeConfig(pathSegments[0]), baseUrl, deps.version);
  }

  const i = pathSegments.indexOf('catalog');
  if (i !== -1) {
    const type = pathSegments[i + 1];
    const rest = pathSegments.slice(i + 2);
    const last = rest[rest.length - 1];
    if ((type === 'movie' || type === 'series') && last?.endsWith('.json')) {
      const config = decodeConfig(pathSegments.slice(0, i).join('/'));
      const id = rest[0].replace(/\.json$/, '');
      // Stremio appends `/<extra>.json` for pagination (e.g. `skip=50`); it is
      // parsed for shape validation but ignored - rows are already capped.
      const extra = rest.length > 1 ? rest.slice(1).join('/').replace(/\.json$/, '') : undefined;
      void extra;
      const rowsService: RowsService = deps.getRows ? { getRows: deps.getRows } : getDefaultRows();
      return catalogResponse(rowsService, config, type, id);
    }
  }

  return new Response('Not found', { status: 404, headers: HEADERS });
}
