/**
 * Shared dashboard overview snapshot builder used by both
 * `GET /api/dashboard/overview` and `GET /api/dashboard/stream` (SSE).
 */

import { getClassificationMap } from './ai/classificationStore';
import { AI_PROVIDERS } from './ai/providers';
import { isRefreshingPools } from './ai/reclassify';
import { loadAiSettings, publicAiSettings } from './ai/settings';
import { getAiWorkerPolicy, getAiWorkerStatus } from './ai/worker';
import { dbListPoolScopes, dbStats } from './db';
import { getObservabilityState, type CatalogRowSource } from './observability';

export function buildDashboardOverview() {
  const obs = getObservabilityState();
  const settings = loadAiSettings();
  const publicSettings = publicAiSettings(settings);
  const preset = AI_PROVIDERS[settings.provider];

  const classificationCache = getClassificationMap();
  let llm = 0;
  let classifier = 0;
  let scoredTitles = 0;
  let scoreSum = 0;
  const categoryCounts = new Map<string, number>();

  for (const entry of classificationCache.values()) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.source === 'llm') llm += 1;
    else classifier += 1;
    if (typeof entry.score === 'number' && Number.isFinite(entry.score)) {
      scoredTitles += 1;
      scoreSum += entry.score;
    }
    if (Array.isArray(entry.categories)) {
      for (const cat of entry.categories) {
        categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
      }
    }
  }

  const topCategories = [...categoryCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([category, count]) => ({ category, count }));

  const db = dbStats();
  const scopes = dbListPoolScopes();
  const providerScopes = scopes.reduce((sum, scope) => sum + scope.providers.length, 0);

  const sources: Record<CatalogRowSource, number> = {
    ai: 0,
    mixed: 0,
    classifier: 0,
    ratings: 0,
    empty: 0,
  };
  let latencySum = 0;
  for (const event of obs.recentCatalogs) {
    if (event.source in sources) sources[event.source] += 1;
    latencySum += event.durationMs;
  }
  const sampleSize = obs.recentCatalogs.length;
  const avgLatencyMs = sampleSize > 0 ? Math.round(latencySum / sampleSize) : 0;
  const avgItemsPerRequest =
    obs.totals.catalogRequests > 0
      ? Math.round(obs.totals.itemsServed / obs.totals.catalogRequests)
      : 0;

  return {
    generatedAt: Date.now(),
    startedAt: obs.startedAt,
    ai: {
      ...publicSettings,
      providerName: preset.name,
      requiresKey: preset.requiresKey,
    },
    classifications: { total: llm + classifier, llm, classifier },
    indexStats: {
      scoredTitles,
      avgScore: scoredTitles > 0 ? Math.round(scoreSum / scoredTitles) : null,
      topCategories,
      poolTitles: db.poolTitles,
      uniquePoolTitles: db.uniquePoolTitles,
      providerScopes,
      countries: scopes.length,
    },
    catalogStats: {
      sampleSize,
      avgLatencyMs,
      avgItemsPerRequest,
      sources,
    },
    worker: getAiWorkerStatus(),
    aiPolicy: getAiWorkerPolicy(),
    refreshingPools: isRefreshingPools(),
    totals: obs.totals,
    tokens: obs.tokens,
    recentCatalogs: obs.recentCatalogs.slice().reverse(),
    recentLlm: obs.recentLlm.slice().reverse(),
  };
}
