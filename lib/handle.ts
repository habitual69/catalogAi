/**
 * Framework-agnostic Stremio addon handler: manifest routes, catalog rows and
 * path parsing. `app/[...path]/route.ts` only delegates here, which keeps the
 * routing logic unit-testable without a Next.js server.
 */

import { AI_PROVIDERS } from './ai/providers';
import {
  getClassificationMap,
  getClassificationsVersion,
  saveClassifications,
} from './ai/classificationStore';
import { isAiActive, loadAiSettings } from './ai/settings';
import { enqueueAiClassification } from './ai/worker';
import { DEFAULT_CATEGORIES, decodeConfig, type AddonConfig } from './config';
import { buildManifest } from './manifest';
import { recordCatalogEvent, type CatalogRowKind, type CatalogRowSource } from './observability';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, type MediaType } from './providers';
import { resolvePublicOrigin } from './public-url';
import { createRowsService, type RowsService } from './rows';
import { replaceRpdbPosters, type StremioMeta } from './stremio';

export interface HandleDeps {
  getRows?: (config: AddonConfig) => Promise<Record<string, StremioMeta[]>>;
  version?: string;
}

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  // Rows and labels change with live AI settings/classification progress, so
  // Stremio should always revalidate instead of keeping a day-old response.
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...HEADERS, ...extraHeaders } });
}

const DEFAULT_MANIFEST_CONFIG: AddonConfig = {
  providers: DEFAULT_PROVIDERS,
  country: DEFAULT_COUNTRY,
  categories: DEFAULT_CATEGORIES,
  rpdbKey: '',
  timestamp: 0,
};

let defaultRows: RowsService | null = null;

/** Drop the singleton so the next request reloads settings and classifications. */
export function resetDefaultRows(): void {
  defaultRows = null;
}

/**
 * Production rows service (singleton): assembly is synchronous against the
 * shared classification cache; pending titles are queued for the background
 * AI worker so the catalog response never waits on the model.
 */
function getDefaultRows(): RowsService {
  if (defaultRows) return defaultRows;

  const service = createRowsService({
    classifications: getClassificationMap(),
    llm: null,
    getVersion: getClassificationsVersion,
    scheduleAi: (items) => enqueueAiClassification(items),
    ranking: () => {
      const settings = loadAiSettings();
      return {
        mode: settings.rankingMode,
        weights: settings.rankingWeights,
        providerSort: settings.providerRowSort,
      };
    },
  });
  defaultRows = {
    async getRows(config) {
      const rows = await service.getRows(config);
      saveClassifications();
      return rows;
    },
  };
  return defaultRows;
}

function manifestResponse(config: AddonConfig, baseUrl: string, version?: string): Response {
  const settings = loadAiSettings();
  const manifest = buildManifest(config, baseUrl, {
    aiActive: isAiActive(settings),
    providerName: AI_PROVIDERS[settings.provider].name,
    model: settings.model,
  });
  return json(version === undefined ? manifest : { ...manifest, version });
}

function rowKindFor(id: string): CatalogRowKind {
  if (id === 'ai-picks') return 'picks';
  if (id.startsWith('ai-provider-')) return 'provider';
  if (id.startsWith('profile-')) return 'profile';
  if (id === 'ai-trending') return 'trending';
  if (id === 'ai-top') return 'top';
  if (id.startsWith('ai-')) return 'genre';
  return 'unknown';
}

const CATALOG_PAGE_SIZE = 100;

function parseSkip(extra?: string): number {
  if (!extra) return 0;
  let decoded = extra;
  try {
    decoded = decodeURIComponent(extra);
  } catch {
    // Keep raw text for parsing.
  }
  const match = decoded.match(/(?:^|\/|&)skip=(\d+)/);
  const value = match ? Number(match[1]) : 0;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

async function catalogResponse(
  rowsService: RowsService,
  config: AddonConfig,
  type: MediaType,
  id: string,
  skip: number
): Promise<Response> {
  const startedAt = Date.now();
  const rowKind = rowKindFor(id);
  const settings = loadAiSettings();
  const aiActive = isAiActive(settings);
  const provenanceBase = {
    catalogId: id,
    type,
    country: config.country,
    providers: [...config.providers],
    rowKind,
    aiActive,
    provider: aiActive ? settings.provider : undefined,
    model: aiActive ? settings.model : undefined,
    skip,
  };

  try {
    const rows = await rowsService.getRows(config);
    const allMetas = replaceRpdbPosters(config.rpdbKey, rows[`${id}:${type}`] ?? []);
    const totalItems = allMetas.length;
    const metas = allMetas.slice(skip, skip + CATALOG_PAGE_SIZE);

    let source: CatalogRowSource;
    let aiCount = 0;
    let classifierCount = 0;
    if (rowKind === 'genre' || rowKind === 'picks' || rowKind === 'profile') {
      const classifications = getClassificationMap();
      for (const meta of metas) {
        const entry = classifications.get(meta.id);
        if (entry?.source === 'llm') aiCount += 1;
        else classifierCount += 1;
      }
      source =
        metas.length === 0
          ? 'empty'
          : aiCount > 0 && classifierCount > 0
            ? 'mixed'
            : aiCount > 0
              ? 'ai'
              : 'classifier';
    } else {
      source = metas.length === 0 ? 'empty' : 'ratings';
    }

    recordCatalogEvent({
      ts: Date.now(),
      ...provenanceBase,
      source,
      itemCount: metas.length,
      totalItems,
      aiCount,
      classifierCount,
      durationMs: Date.now() - startedAt,
    });

    const labels: Record<string, string> = {
      'X-Catalog-Source': source,
      'X-AI-Active': String(aiActive),
      'X-Catalog-Skip': String(skip),
      'X-Catalog-Total': String(totalItems),
    };
    if (rowKind === 'genre' || rowKind === 'picks' || rowKind === 'profile') {
      labels['X-AI-Items'] = String(aiCount);
      labels['X-Fallback-Items'] = String(classifierCount);
    }
    return json({ metas }, 200, labels);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    recordCatalogEvent({
      ts: Date.now(),
      ...provenanceBase,
      source: 'empty',
      itemCount: 0,
      totalItems: 0,
      aiCount: 0,
      classifierCount: 0,
      durationMs: Date.now() - startedAt,
      error: message,
    });
    console.error('[handle] catalog failed:', message);
    return json({ metas: [] }, 200, {
      'X-Catalog-Source': 'empty',
      'X-AI-Active': String(aiActive),
      'X-Catalog-Skip': String(skip),
      'X-Catalog-Total': '0',
    });
  }
}

export async function handle(
  req: Request,
  pathSegments: string[],
  deps: HandleDeps = {}
): Promise<Response> {
  const baseUrl = resolvePublicOrigin(req);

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
      const configSegment = pathSegments.slice(0, i).join('/');
      const config = configSegment ? decodeConfig(configSegment) : DEFAULT_MANIFEST_CONFIG;
      const id = rest[0].replace(/\.json$/, '');
      // Stremio appends `/<extra>.json` for pagination (e.g. `skip=100`).
      const extra = rest.length > 1 ? rest.slice(1).join('/').replace(/\.json$/, '') : undefined;
      const skip = parseSkip(extra);
      const rowsService: RowsService = deps.getRows ? { getRows: deps.getRows } : getDefaultRows();
      return catalogResponse(rowsService, config, type, id, skip);
    }
  }

  return new Response('Not found', { status: 404, headers: HEADERS });
}
