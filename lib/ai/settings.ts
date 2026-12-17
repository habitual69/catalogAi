/**
 * Server-side AI settings: environment defaults with an optional saved
 * override in `cache/ai-settings.json`. The API key is only ever stored on
 * the server and is never returned to the browser or written into a config
 * URL / manifest / catalog response.
 */

import { loadCache, saveCache } from '../cache';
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
  DEFAULT_AI_BATCH_SIZE,
  DEFAULT_AI_PROVIDER,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_CURATION_PROMPT,
  DEFAULT_DAILY_TOKEN_BUDGET,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_PROMPT_TEMPLATE,
  DEFAULT_PROVIDER_ROW_SORT,
  DEFAULT_RANKING_MODE,
  DEFAULT_RANKING_WEIGHTS,
  DEFAULT_RETRY_COOLDOWN_MS,
  DEFAULT_TEMPERATURE,
  DEFAULT_TOKEN_SAVER,
  DEFAULT_TOP_P,
  DEFAULT_UNMATCHED_RETRY_MS,
  PROVIDER_ROW_SORTS,
  RANKING_MODES,
  type AiProviderId,
  type ProviderRowSort,
  type PublicAiSettings,
  type PublicSavedProviderConfig,
  type RankingMode,
  type RankingWeights,
} from './providers';

const SETTINGS_CACHE = 'ai-settings';
const DEFAULT_MAX_TITLES = 200;

export interface SavedProviderEntry {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface AiSettings {
  enabled: boolean;
  provider: AiProviderId;
  baseUrl: string;
  model: string;
  maxTitles: number;
  /** User instructions steering classification + recommendation score. */
  curationPrompt: string;
  /** Full system prompt template with {{categories}} / {{criteria}}. */
  promptTemplate: string;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  batchSize: number;
  timeoutMs: number;
  retryCooldownMs: number;
  unmatchedRetryCooldownMs: number;
  backgroundPaused: boolean;
  tokenSaver?: boolean;
  dailyTokenBudget?: number;
  rankingMode: RankingMode;
  rankingWeights: RankingWeights;
  providerRowSort: ProviderRowSort;
  apiKey: string;
  providerProfiles?: Partial<Record<AiProviderId, SavedProviderEntry>>;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function isProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && Object.hasOwn(AI_PROVIDERS, value);
}

export function providerForBaseUrl(baseUrl: string): AiProviderId {
  const normalized = normalizeBaseUrl(baseUrl);
  for (const preset of Object.values(AI_PROVIDERS)) {
    if (preset.baseUrl && normalizeBaseUrl(preset.baseUrl) === normalized) return preset.id;
  }
  return 'custom';
}

function parseMaxTitles(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(AI_MAX_TITLES_LIMIT, Math.floor(n));
}

function parseCuratorPrompt(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, AI_CURATION_PROMPT_MAX);
  return trimmed || fallback;
}

function parsePromptTemplate(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, AI_PROMPT_TEMPLATE_MAX);
  return trimmed || fallback;
}

function parseTemperature(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > AI_TEMPERATURE_MAX) return fallback;
  return Math.round(n * 100) / 100;
}

function parseTopP(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1) return fallback;
  return Math.round(n * 100) / 100;
}

function parseMaxOutputTokens(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > AI_MAX_OUTPUT_TOKENS_LIMIT) return fallback;
  return n;
}

function parseBatchSize(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > AI_BATCH_SIZE_LIMIT) return fallback;
  return n;
}

function parseTimeoutMs(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < AI_TIMEOUT_MS_MIN || n > AI_TIMEOUT_MS_MAX) return fallback;
  return n;
}

function parseRetryMs(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > AI_RETRY_COOLDOWN_MAX) return fallback;
  return n;
}

function parseDailyTokenBudget(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > AI_DAILY_TOKEN_BUDGET_MAX) return fallback;
  return Math.floor(n);
}

function parseTokenSaver(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}

function parseRankingMode(value: unknown, fallback: RankingMode): RankingMode {
  return typeof value === 'string' && (RANKING_MODES as readonly string[]).includes(value)
    ? (value as RankingMode)
    : fallback;
}

function parseProviderRowSort(value: unknown, fallback: ProviderRowSort): ProviderRowSort {
  return typeof value === 'string' && (PROVIDER_ROW_SORTS as readonly string[]).includes(value)
    ? (value as ProviderRowSort)
    : fallback;
}

function clampWeight(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function parseWeights(value: unknown, fallback: RankingWeights): RankingWeights {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...fallback };
  const record = value as Record<string, unknown>;
  return {
    ai: clampWeight(record.ai, fallback.ai),
    rating: clampWeight(record.rating, fallback.rating),
    popularity: clampWeight(record.popularity, fallback.popularity),
    recency: clampWeight(record.recency, fallback.recency),
  };
}

function parseEnvWeights(raw: string | undefined): RankingWeights {
  if (!raw?.trim()) return { ...DEFAULT_RANKING_WEIGHTS };
  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return { ...DEFAULT_RANKING_WEIGHTS };
  }
  return parseWeights(
    { ai: parts[0], rating: parts[1], popularity: parts[2], recency: parts[3] },
    DEFAULT_RANKING_WEIGHTS
  );
}

/** Defaults derived from environment variables. */
export function envAiSettings(): AiSettings {
  const baseUrl = normalizeBaseUrl(process.env.AI_BASE_URL || AI_PROVIDERS[DEFAULT_AI_PROVIDER].baseUrl);
  const model = process.env.AI_MODEL?.trim() || AI_PROVIDERS[DEFAULT_AI_PROVIDER].defaultModel;
  const enabled = process.env.AI_ENABLED !== 'false' && process.env.AI_ENABLED !== '0';
  return {
    enabled,
    provider: providerForBaseUrl(baseUrl),
    baseUrl,
    model,
    maxTitles: parseMaxTitles(process.env.AI_MAX_TITLES, DEFAULT_MAX_TITLES),
    curationPrompt: parseCuratorPrompt(process.env.AI_CURATION_PROMPT, DEFAULT_CURATION_PROMPT),
    promptTemplate: parsePromptTemplate(process.env.AI_PROMPT_TEMPLATE, DEFAULT_PROMPT_TEMPLATE),
    temperature: parseTemperature(process.env.AI_TEMPERATURE, DEFAULT_TEMPERATURE),
    topP: parseTopP(process.env.AI_TOP_P, DEFAULT_TOP_P),
    maxOutputTokens: parseMaxOutputTokens(process.env.AI_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS),
    batchSize: parseBatchSize(process.env.AI_BATCH_SIZE, DEFAULT_AI_BATCH_SIZE),
    timeoutMs: parseTimeoutMs(process.env.AI_TIMEOUT_MS, DEFAULT_AI_TIMEOUT_MS),
    retryCooldownMs: parseRetryMs(process.env.AI_RETRY_MS, DEFAULT_RETRY_COOLDOWN_MS),
    unmatchedRetryCooldownMs: parseRetryMs(process.env.AI_UNMATCHED_RETRY_MS, DEFAULT_UNMATCHED_RETRY_MS),
    backgroundPaused:
      process.env.AI_BACKGROUND_PAUSED === 'true' || process.env.AI_BACKGROUND_PAUSED === '1',
    tokenSaver: parseTokenSaver(process.env.AI_TOKEN_SAVER, DEFAULT_TOKEN_SAVER),
    dailyTokenBudget: parseDailyTokenBudget(process.env.AI_DAILY_TOKEN_BUDGET, DEFAULT_DAILY_TOKEN_BUDGET),
    rankingMode: parseRankingMode(process.env.AI_RANKING_MODE, DEFAULT_RANKING_MODE),
    rankingWeights: parseEnvWeights(process.env.AI_RANKING_WEIGHTS),
    providerRowSort: parseProviderRowSort(process.env.AI_PROVIDER_ROW_SORT, DEFAULT_PROVIDER_ROW_SORT),
    apiKey: process.env.AI_API_KEY?.trim() ?? '',
  };
}

function readSaved(): Record<string, unknown> | null {
  const saved = loadCache<Record<string, unknown>>(SETTINGS_CACHE);
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : null;
}

function parseProviderProfiles(
  raw: unknown
): Partial<Record<AiProviderId, SavedProviderEntry>> {
  const out: Partial<Record<AiProviderId, SavedProviderEntry>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isProviderId(id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const apiKey = typeof rec.apiKey === 'string' ? rec.apiKey.trim() : '';
    const baseUrl = typeof rec.baseUrl === 'string' ? normalizeBaseUrl(rec.baseUrl) : '';
    const model = typeof rec.model === 'string' ? rec.model.trim() : '';
    if (apiKey || baseUrl || model) {
      out[id] = {
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(model ? { model } : {}),
      };
    }
  }
  return out;
}

function readSavedProfiles(saved: Record<string, unknown> | null): Partial<Record<AiProviderId, SavedProviderEntry>> {
  const profiles = parseProviderProfiles(saved?.providerProfiles);
  if (saved && isProviderId(saved.provider)) {
    const legacyKey = typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '';
    const legacyUrl = typeof saved.baseUrl === 'string' ? normalizeBaseUrl(saved.baseUrl) : '';
    const legacyModel = typeof saved.model === 'string' ? saved.model.trim() : '';
    const existing = profiles[saved.provider] ?? {};
    const merged: SavedProviderEntry = {
      ...(existing.apiKey || legacyKey ? { apiKey: existing.apiKey ?? legacyKey } : {}),
      ...(existing.baseUrl || legacyUrl ? { baseUrl: existing.baseUrl ?? legacyUrl } : {}),
      ...(existing.model || legacyModel ? { model: existing.model ?? legacyModel } : {}),
    };
    if (merged.apiKey || merged.baseUrl || merged.model) {
      profiles[saved.provider] = merged;
    }
  }
  return profiles;
}

/** API key stored in `cache/ai-settings.json` for the given provider (or active saved provider). */
export function storedApiKey(provider?: AiProviderId): string {
  const saved = readSaved();
  if (!saved) return '';
  const target = provider ?? (isProviderId(saved.provider) ? saved.provider : undefined);
  if (target) {
    const fromProfile = readSavedProfiles(saved)[target]?.apiKey;
    if (fromProfile) return fromProfile;
    if (saved.provider !== target) return '';
  }
  return typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '';
}

/** Saved per-provider base URL / model / API key from `cache/ai-settings.json`. */
export function storedProviderConfig(provider: AiProviderId): SavedProviderEntry | null {
  const saved = readSaved();
  if (!saved) return null;
  return readSavedProfiles(saved)[provider] ?? null;
}

/** Effective settings: saved file values override env, falling back to env defaults. */
export function loadAiSettings(): AiSettings {
  const env = envAiSettings();
  const saved = readSaved();
  if (!saved) return env;

  const provider = isProviderId(saved.provider) ? saved.provider : env.provider;
  const enabled = typeof saved.enabled === 'boolean' ? saved.enabled : env.enabled;
  const profiles = readSavedProfiles(saved);
  const profile = profiles[provider];
  const savedBaseUrl = typeof saved.baseUrl === 'string' ? normalizeBaseUrl(saved.baseUrl) : '';
  const savedModel = typeof saved.model === 'string' ? saved.model.trim() : '';
  const savedKey =
    (typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '') || profile?.apiKey || '';
  return {
    enabled,
    provider,
    baseUrl: savedBaseUrl || profile?.baseUrl || env.baseUrl,
    model: savedModel || profile?.model || env.model,
    maxTitles: parseMaxTitles(saved.maxTitles, env.maxTitles),
    curationPrompt: parseCuratorPrompt(saved.curationPrompt, env.curationPrompt),
    promptTemplate: parsePromptTemplate(saved.promptTemplate, env.promptTemplate),
    temperature: parseTemperature(saved.temperature, env.temperature),
    topP: parseTopP(saved.topP, env.topP),
    maxOutputTokens: parseMaxOutputTokens(saved.maxOutputTokens, env.maxOutputTokens),
    batchSize: parseBatchSize(saved.batchSize, env.batchSize),
    timeoutMs: parseTimeoutMs(saved.timeoutMs, env.timeoutMs),
    retryCooldownMs: parseRetryMs(saved.retryCooldownMs, env.retryCooldownMs),
    unmatchedRetryCooldownMs: parseRetryMs(
      saved.unmatchedRetryCooldownMs,
      env.unmatchedRetryCooldownMs
    ),
    backgroundPaused:
      typeof saved.backgroundPaused === 'boolean' ? saved.backgroundPaused : env.backgroundPaused,
    tokenSaver: parseTokenSaver(saved.tokenSaver, env.tokenSaver ?? DEFAULT_TOKEN_SAVER),
    dailyTokenBudget: parseDailyTokenBudget(
      saved.dailyTokenBudget,
      env.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET
    ),
    rankingMode: parseRankingMode(saved.rankingMode, env.rankingMode),
    rankingWeights: parseWeights(saved.rankingWeights, env.rankingWeights),
    providerRowSort: parseProviderRowSort(saved.providerRowSort, env.providerRowSort),
    // A non-empty saved key wins; otherwise keep an env key when it belongs to this provider.
    apiKey: savedKey || (provider === env.provider ? env.apiKey : ''),
    providerProfiles: profiles,
  };
}

export function saveAiSettings(settings: AiSettings): void {
  const provider: AiProviderId = isProviderId(settings.provider)
    ? settings.provider
    : DEFAULT_AI_PROVIDER;
  const existingProfiles = readSavedProfiles(readSaved());
  const incomingProfiles = parseProviderProfiles(settings.providerProfiles);
  const mergedProfiles: Partial<Record<AiProviderId, SavedProviderEntry>> = {
    ...existingProfiles,
    ...incomingProfiles,
  };
  const trimmedKey = settings.apiKey.trim();
  const normalizedUrl = normalizeBaseUrl(settings.baseUrl);
  const trimmedModel = settings.model.trim();
  mergedProfiles[provider] = {
    ...(trimmedKey ? { apiKey: trimmedKey } : {}),
    ...(normalizedUrl ? { baseUrl: normalizedUrl } : {}),
    ...(trimmedModel ? { model: trimmedModel } : {}),
  };

  const normalized: AiSettings = {
    enabled: settings.enabled,
    provider,
    baseUrl: normalizedUrl,
    model: trimmedModel,
    maxTitles: parseMaxTitles(settings.maxTitles, DEFAULT_MAX_TITLES),
    curationPrompt: parseCuratorPrompt(settings.curationPrompt, DEFAULT_CURATION_PROMPT),
    promptTemplate: parsePromptTemplate(settings.promptTemplate, DEFAULT_PROMPT_TEMPLATE),
    temperature: parseTemperature(settings.temperature, DEFAULT_TEMPERATURE),
    topP: parseTopP(settings.topP, DEFAULT_TOP_P),
    maxOutputTokens: parseMaxOutputTokens(settings.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS),
    batchSize: parseBatchSize(settings.batchSize, DEFAULT_AI_BATCH_SIZE),
    timeoutMs: parseTimeoutMs(settings.timeoutMs, DEFAULT_AI_TIMEOUT_MS),
    retryCooldownMs: parseRetryMs(settings.retryCooldownMs, DEFAULT_RETRY_COOLDOWN_MS),
    unmatchedRetryCooldownMs: parseRetryMs(settings.unmatchedRetryCooldownMs, DEFAULT_UNMATCHED_RETRY_MS),
    backgroundPaused: Boolean(settings.backgroundPaused),
    tokenSaver: settings.tokenSaver ?? false,
    dailyTokenBudget: parseDailyTokenBudget(settings.dailyTokenBudget, 0),
    rankingMode: parseRankingMode(settings.rankingMode, DEFAULT_RANKING_MODE),
    rankingWeights: parseWeights(settings.rankingWeights, DEFAULT_RANKING_WEIGHTS),
    providerRowSort: parseProviderRowSort(settings.providerRowSort, DEFAULT_PROVIDER_ROW_SORT),
    apiKey: trimmedKey,
    providerProfiles: mergedProfiles,
  };
  saveCache(SETTINGS_CACHE, { ...normalized, updatedAt: new Date().toISOString() });
}

/**
 * Key handed to the LLM client. Local/custom providers that do not require a
 * key get a non-empty placeholder so the OpenAI-compatible client still sends
 * an Authorization header and the orchestrator treats the adapter as active.
 */
export function effectiveApiKey(settings: AiSettings): string {
  if (settings.apiKey) return settings.apiKey;
  return AI_PROVIDERS[settings.provider].requiresKey ? '' : 'local';
}

export function isAiActive(settings: AiSettings): boolean {
  return settings.enabled && Boolean(effectiveApiKey(settings));
}

export function maskKey(key: string): string {
  if (!key) return '';
  return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`;
}

export function publicAiSettings(settings: AiSettings): PublicAiSettings {
  const savedKey = storedApiKey(settings.provider);
  const source: PublicAiSettings['apiKeySource'] = savedKey
    ? 'saved'
    : settings.apiKey
      ? 'env'
      : 'none';
  const savedProviders: Partial<Record<AiProviderId, PublicSavedProviderConfig>> = {};
  if (settings.providerProfiles) {
    for (const [id, entry] of Object.entries(settings.providerProfiles)) {
      if (!isProviderId(id) || !entry) continue;
      const key = entry.apiKey?.trim() ?? '';
      if (key || entry.baseUrl || entry.model) {
        savedProviders[id] = {
          hasApiKey: Boolean(key),
          apiKeyHint: maskKey(key),
          ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
          ...(entry.model ? { model: entry.model } : {}),
        };
      }
    }
  }
  return {
    enabled: settings.enabled,
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    model: settings.model,
    maxTitles: settings.maxTitles,
    curationPrompt: settings.curationPrompt,
    promptTemplate: settings.promptTemplate,
    temperature: settings.temperature,
    topP: settings.topP,
    maxOutputTokens: settings.maxOutputTokens,
    batchSize: settings.batchSize,
    timeoutMs: settings.timeoutMs,
    retryCooldownMs: settings.retryCooldownMs,
    unmatchedRetryCooldownMs: settings.unmatchedRetryCooldownMs,
    backgroundPaused: settings.backgroundPaused,
    tokenSaver: settings.tokenSaver ?? DEFAULT_TOKEN_SAVER,
    dailyTokenBudget: settings.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET,
    rankingMode: settings.rankingMode,
    rankingWeights: settings.rankingWeights,
    providerRowSort: settings.providerRowSort,
    hasApiKey: Boolean(settings.apiKey),
    apiKeySource: source,
    apiKeyHint: maskKey(settings.apiKey),
    active: isAiActive(settings),
    ...(Object.keys(savedProviders).length > 0 ? { savedProviders } : {}),
  };
}
