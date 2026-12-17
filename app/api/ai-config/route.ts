import {
  AI_BATCH_SIZE_LIMIT,
  AI_CURATION_PROMPT_MAX,
  AI_DAILY_TOKEN_BUDGET_MAX,
  AI_MAX_OUTPUT_TOKENS_LIMIT,
  AI_MAX_TITLES_LIMIT,
  AI_PROMPT_TEMPLATE_MAX,
  AI_PROVIDERS,
  AI_RETRY_COOLDOWN_MAX,
  AI_TEMPERATURE_MAX,
  AI_TIMEOUT_MS_MAX,
  AI_TIMEOUT_MS_MIN,
  DEFAULT_CURATION_PROMPT,
  DEFAULT_DAILY_TOKEN_BUDGET,
  DEFAULT_PROMPT_TEMPLATE,
  DEFAULT_TOKEN_SAVER,
  PROVIDER_ROW_SORTS,
  RANKING_MODES,
  type AiProviderId,
  type ProviderRowSort,
  type RankingMode,
  type RankingWeights,
} from '@/lib/ai/providers';
import {
  envAiSettings,
  loadAiSettings,
  normalizeBaseUrl,
  publicAiSettings,
  saveAiSettings,
  storedApiKey,
  type AiSettings,
} from '@/lib/ai/settings';
import { clearRetryCooldowns, resetClassifications } from '@/lib/ai/classificationStore';
import { enqueueCachedPoolTitles } from '@/lib/ai/reclassify';
import { resetAiWorker, resumeAiWorker } from '@/lib/ai/worker';
import { resetDefaultRows } from '@/lib/handle';
import { emitLiveEvent } from '@/lib/realtime';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: HEADERS });
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

export async function GET(): Promise<Response> {
  return json({ settings: publicAiSettings(loadAiSettings()) });
}

export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return error('Request body must be valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return error('Request body must be a JSON object.');
  }

  const input = body as Record<string, unknown>;
  const current = loadAiSettings();

  // Provider
  let provider: AiProviderId = current.provider;
  if (input.provider !== undefined) {
    if (typeof input.provider !== 'string' || !Object.hasOwn(AI_PROVIDERS, input.provider)) {
      return error('Unknown AI provider.');
    }
    provider = input.provider as AiProviderId;
  }
  const preset = AI_PROVIDERS[provider];

  // Enabled
  let enabled = current.enabled;
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') return error('enabled must be a boolean.');
    enabled = input.enabled;
  }

  // Base URL
  let baseUrl = current.baseUrl;
  if (input.baseUrl !== undefined) {
    if (typeof input.baseUrl !== 'string') return error('Base URL must be a string.');
    baseUrl = normalizeBaseUrl(input.baseUrl) || preset.baseUrl;
  }
  if (!baseUrl) return error('Base URL is required for a custom provider.');
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return error('Base URL must start with http:// or https://.');
    }
  } catch {
    return error('Base URL is not a valid URL.');
  }

  // Model
  let model = current.model;
  if (input.model !== undefined) {
    if (typeof input.model !== 'string') return error('Model must be a string.');
    model = input.model.trim() || preset.defaultModel;
  }
  if (!model) return error('Model is required.');
  if (model.length > 200) return error('Model name is too long.');

  // Max titles
  let maxTitles = current.maxTitles;
  if (input.maxTitles !== undefined) {
    const n = Number(input.maxTitles);
    if (!Number.isFinite(n) || n < 1) return error('Max titles must be a number of at least 1.');
    if (n > AI_MAX_TITLES_LIMIT) {
      return error(`Max titles cannot be greater than ${AI_MAX_TITLES_LIMIT}.`);
    }
    maxTitles = Math.floor(n);
  }

  // Recommendation controls
  let curationPrompt = current.curationPrompt;
  if (input.curationPrompt !== undefined) {
    if (typeof input.curationPrompt !== 'string') {
      return error('Curation prompt must be a string.');
    }
    const trimmed = input.curationPrompt.trim();
    if (trimmed.length > AI_CURATION_PROMPT_MAX) {
      return error(`Curation prompt cannot be longer than ${AI_CURATION_PROMPT_MAX} characters.`);
    }
    curationPrompt = trimmed || DEFAULT_CURATION_PROMPT;
  }

  let temperature = current.temperature;
  if (input.temperature !== undefined) {
    const n = Number(input.temperature);
    if (!Number.isFinite(n) || n < 0 || n > AI_TEMPERATURE_MAX) {
      return error(`Temperature must be a number between 0 and ${AI_TEMPERATURE_MAX}.`);
    }
    temperature = Math.round(n * 100) / 100;
  }

  let batchSize = current.batchSize;
  if (input.batchSize !== undefined) {
    const n = Number(input.batchSize);
    if (!Number.isInteger(n) || n < 1 || n > AI_BATCH_SIZE_LIMIT) {
      return error(`Batch size must be a whole number between 1 and ${AI_BATCH_SIZE_LIMIT}.`);
    }
    batchSize = n;
  }

  let timeoutMs = current.timeoutMs;
  if (input.timeoutMs !== undefined) {
    const n = Number(input.timeoutMs);
    if (!Number.isInteger(n) || n < AI_TIMEOUT_MS_MIN || n > AI_TIMEOUT_MS_MAX) {
      return error(`Request timeout must be a whole number of milliseconds between ${AI_TIMEOUT_MS_MIN} and ${AI_TIMEOUT_MS_MAX}.`);
    }
    timeoutMs = n;
  }

  let promptTemplate = current.promptTemplate;
  if (input.promptTemplate !== undefined) {
    if (typeof input.promptTemplate !== 'string') {
      return error('Prompt template must be a string.');
    }
    const trimmed = input.promptTemplate.trim();
    if (trimmed.length > AI_PROMPT_TEMPLATE_MAX) {
      return error(`Prompt template cannot be longer than ${AI_PROMPT_TEMPLATE_MAX} characters.`);
    }
    promptTemplate = trimmed || DEFAULT_PROMPT_TEMPLATE;
  }

  let topP = current.topP;
  if (input.topP !== undefined) {
    const n = Number(input.topP);
    if (!Number.isFinite(n) || n <= 0 || n > 1) {
      return error('Top-p must be a number greater than 0 and at most 1.');
    }
    topP = Math.round(n * 100) / 100;
  }

  let maxOutputTokens = current.maxOutputTokens;
  if (input.maxOutputTokens !== undefined) {
    const n = Number(input.maxOutputTokens);
    if (!Number.isInteger(n) || n < 0 || n > AI_MAX_OUTPUT_TOKENS_LIMIT) {
      return error(`Max output tokens must be a whole number between 0 and ${AI_MAX_OUTPUT_TOKENS_LIMIT}.`);
    }
    maxOutputTokens = n;
  }

  let retryCooldownMs = current.retryCooldownMs;
  if (input.retryCooldownMs !== undefined) {
    const n = Number(input.retryCooldownMs);
    if (!Number.isInteger(n) || n < 0 || n > AI_RETRY_COOLDOWN_MAX) {
      return error(`Retry cooldown must be a whole number of milliseconds between 0 and ${AI_RETRY_COOLDOWN_MAX}.`);
    }
    retryCooldownMs = n;
  }

  let unmatchedRetryCooldownMs = current.unmatchedRetryCooldownMs;
  if (input.unmatchedRetryCooldownMs !== undefined) {
    const n = Number(input.unmatchedRetryCooldownMs);
    if (!Number.isInteger(n) || n < 0 || n > AI_RETRY_COOLDOWN_MAX) {
      return error(`Unmatched retry cooldown must be a whole number of milliseconds between 0 and ${AI_RETRY_COOLDOWN_MAX}.`);
    }
    unmatchedRetryCooldownMs = n;
  }

  let backgroundPaused = current.backgroundPaused;
  if (input.backgroundPaused !== undefined) {
    if (typeof input.backgroundPaused !== 'boolean') {
      return error('backgroundPaused must be a boolean.');
    }
    backgroundPaused = input.backgroundPaused;
  }

  let tokenSaver = current.tokenSaver ?? DEFAULT_TOKEN_SAVER;
  if (input.tokenSaver !== undefined) {
    if (typeof input.tokenSaver !== 'boolean') {
      return error('tokenSaver must be a boolean.');
    }
    tokenSaver = input.tokenSaver;
  }

  let dailyTokenBudget = current.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET;
  if (input.dailyTokenBudget !== undefined) {
    const n = Number(input.dailyTokenBudget);
    if (!Number.isInteger(n) || n < 0 || n > AI_DAILY_TOKEN_BUDGET_MAX) {
      return error(`Daily token budget must be a whole number between 0 and ${AI_DAILY_TOKEN_BUDGET_MAX}.`);
    }
    dailyTokenBudget = n;
  }

  let rankingMode: RankingMode = current.rankingMode;
  if (input.rankingMode !== undefined) {
    if (typeof input.rankingMode !== 'string' || !(RANKING_MODES as readonly string[]).includes(input.rankingMode)) {
      return error(`Ranking mode must be one of: ${RANKING_MODES.join(', ')}.`);
    }
    rankingMode = input.rankingMode as RankingMode;
  }

  let providerRowSort: ProviderRowSort = current.providerRowSort;
  if (input.providerRowSort !== undefined) {
    if (
      typeof input.providerRowSort !== 'string' ||
      !(PROVIDER_ROW_SORTS as readonly string[]).includes(input.providerRowSort)
    ) {
      return error(`Provider row sort must be one of: ${PROVIDER_ROW_SORTS.join(', ')}.`);
    }
    providerRowSort = input.providerRowSort as ProviderRowSort;
  }

  let rankingWeights: RankingWeights = { ...current.rankingWeights };
  if (input.rankingWeights !== undefined) {
    if (!input.rankingWeights || typeof input.rankingWeights !== 'object' || Array.isArray(input.rankingWeights)) {
      return error('Ranking weights must be an object with ai, rating, popularity and recency.');
    }
    const weightsInput = input.rankingWeights as Record<string, unknown>;
    const parsed: RankingWeights = { ...current.rankingWeights };
    for (const key of ['ai', 'rating', 'popularity', 'recency'] as const) {
      if (weightsInput[key] !== undefined) {
        const n = Number(weightsInput[key]);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          return error(`${key} weight must be a number between 0 and 100.`);
        }
        parsed[key] = Math.round(n);
      }
    }
    if (parsed.ai + parsed.rating + parsed.popularity + parsed.recency <= 0) {
      return error('At least one ranking weight must be greater than 0.');
    }
    rankingWeights = parsed;
  }

  let reclassify = false;
  if (input.reclassify !== undefined) {
    if (typeof input.reclassify !== 'boolean') return error('reclassify must be a boolean.');
    reclassify = input.reclassify;
  }

  // API key: omitted/blank keeps the saved key for this provider even after
  // switching from another provider; explicit clearApiKey wipes only this provider's key.
  let savedKey = storedApiKey(provider);
  if (input.clearApiKey === true) {
    savedKey = '';
  } else if (input.apiKey !== undefined) {
    if (typeof input.apiKey !== 'string') return error('API key must be a string.');
    const nextKey = input.apiKey.trim();
    if (nextKey) savedKey = nextKey;
  }
  if (savedKey.length > 500) return error('API key is too long.');

  const envDefaults = envAiSettings();
  const effectiveKey = savedKey || (provider === envDefaults.provider ? envDefaults.apiKey : '');
  if (enabled && preset.requiresKey && !effectiveKey) {
    return error(`${preset.name} needs an API key. Add one or turn off AI to use the fallback classifier.`);
  }

  const next: AiSettings = {
    enabled,
    provider,
    baseUrl,
    model,
    maxTitles,
    curationPrompt,
    promptTemplate,
    temperature,
    topP,
    maxOutputTokens,
    batchSize,
    timeoutMs,
    retryCooldownMs,
    unmatchedRetryCooldownMs,
    backgroundPaused,
    tokenSaver,
    dailyTokenBudget,
    rankingMode,
    rankingWeights,
    providerRowSort,
    apiKey: savedKey,
    providerProfiles: current.providerProfiles,
  };
  saveAiSettings(next);

  // Preserve existing AI classifications when switching providers or models so
  // tokens are never wasted re-classifying already-indexed titles. Only an
  // explicit `reclassify: true` resets the index; otherwise keep filling
  // unclassified/missing titles across all sections in the background.
  const providerChanged = provider !== current.provider || baseUrl !== current.baseUrl || model !== current.model;
  if (reclassify) {
    resetAiWorker();
    resetClassifications();
    enqueueCachedPoolTitles({ force: true });
  } else if (providerChanged) {
    resetAiWorker();
    clearRetryCooldowns();
    if (enabled && !backgroundPaused) {
      enqueueCachedPoolTitles({ force: false });
      resumeAiWorker();
    }
  } else {
    if (enabled && !backgroundPaused) {
      enqueueCachedPoolTitles({ force: false });
    }
    resumeAiWorker();
  }
  resetDefaultRows();
  emitLiveEvent('ai');
  emitLiveEvent('overview');

  return json({ settings: publicAiSettings(loadAiSettings()) });
}
