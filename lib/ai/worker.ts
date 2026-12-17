/**
 * Background AI classification worker.
 *
 * Catalog requests never wait on the LLM: the deterministic classifier fills
 * missing titles immediately, rows are returned from cache, and pending
 * titles are queued here. The worker drains the queue in category-grouped
 * batches (small, compact requests), persists AI categories + recommendation
 * scores to `cache/classifications.json`, and never resends titles that are
 * already AI-classified or still in a retry cooldown.
 */

import type { Classification } from './index';
import { classify } from './classifier';
import {
  buildSystemPrompt,
  classifyWithLLMTrace,
  LlmHttpError,
  type LlmTitle,
} from './llm';
import { getClassificationMap, saveClassifications, touchClassifications } from './classificationStore';
import {
  DEFAULT_LOCAL_BATCH_SIZE,
  DEFAULT_LOCAL_TIMEOUT_MS,
  isLocalProvider,
} from './providers';
import { providerRequestHeaders } from './requestHeaders';
import { effectiveApiKey, loadAiSettings } from './settings';
import { CATEGORIES, mapGenre, type Category } from './taxonomy';
import { getDailyTokensUsed, recordLlmEvent } from '../observability';
import { emitLiveEvent } from '../realtime';
import type { PoolItem } from '../services/pool';

const WORKER_KEY = Symbol.for('catalogai.aiWorker.v1');
const DEFAULT_MAX_TITLES = 200;
const DEFAULT_CLOUD_BATCH_GAP_MS = 1500;
const DEFAULT_LOCAL_BATCH_GAP_MS = 500;
const MAX_ADAPTIVE_GAP_MS = 15_000;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000;

export type AiErrorKind = 'overload' | 'rate_limit' | 'timeout' | 'auth' | 'billing' | 'error';

const CATEGORY_INDEX = new Map<string, number>(CATEGORIES.map((category, index) => [category, index]));

interface WorkerState {
  queue: Map<string, PoolItem>;
  inflight: boolean;
  timer?: ReturnType<typeof setTimeout> & { unref?: () => void };
  timerAt: number;
  lastRequestAt: number;
  overloadLevel: number;
  cooldownUntil: number;
  lastErrorKind?: AiErrorKind;
  lastErrorMessage?: string;
  generation: number;
}

type Holder = { [WORKER_KEY]?: WorkerState };

export interface AiWorkerStatus {
  queued: number;
  running: boolean;
  pendingRetry: number;
}

export interface AiWorkerPolicy {
  overloadLevel: number;
  cooldownUntil: number;
  lastErrorKind?: AiErrorKind;
  lastErrorMessage?: string;
  effectiveBatchSize: number;
  effectiveGapMs: number;
}

export function classifyAiError(err: unknown): {
  kind: AiErrorKind;
  status?: number;
  retryAfterMs?: number;
  message: string;
} {
  const message = err instanceof Error ? err.message : String(err);
  const status = err instanceof LlmHttpError ? err.status : undefined;
  const retryAfterMs = err instanceof LlmHttpError ? err.retryAfterMs : undefined;

  if (status === 429 || /\bHTTP 429\b|rate[- ]?limit|too many requests|quota/i.test(message)) {
    return { kind: 'rate_limit', status: status ?? 429, retryAfterMs, message };
  }
  if (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /\bHTTP (?:502|503|504)\b|high demand|overloaded|try again later|temporarily unavailable|capacity/i.test(
      message
    )
  ) {
    return { kind: 'overload', status: status ?? 503, retryAfterMs, message };
  }
  if (
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    /timeout|aborted|fetch failed|econnreset|etimedout/i.test(message)
  ) {
    return { kind: 'timeout', status, retryAfterMs, message };
  }
  if (status === 401 || status === 403 || /\bHTTP (?:401|403)\b/i.test(message)) {
    return { kind: 'auth', status, retryAfterMs, message };
  }
  if (status === 402 || /\bHTTP 402\b/i.test(message)) {
    return { kind: 'billing', status, retryAfterMs, message };
  }
  return { kind: 'error', status, retryAfterMs, message };
}

function resolveBatchGapMs(localProvider: boolean, overloadLevel = 0): number {
  const envRaw = process.env.AI_BATCH_GAP_MS;
  if (envRaw !== undefined && envRaw.trim() !== '') {
    const parsed = Number(envRaw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const base = Math.floor(parsed);
      return overloadLevel > 0 ? Math.min(MAX_ADAPTIVE_GAP_MS, base * 2 ** overloadLevel) : base;
    }
  }
  if (process.env.VITEST) return 0;
  const base = localProvider ? DEFAULT_LOCAL_BATCH_GAP_MS : DEFAULT_CLOUD_BATCH_GAP_MS;
  return overloadLevel > 0 ? Math.min(MAX_ADAPTIVE_GAP_MS, base * 2 ** overloadLevel) : base;
}

function computeEffectiveBatchSize(
  configuredBatchSize: number,
  tokenSaver: boolean | undefined,
  localProvider: boolean,
  overloadLevel: number
): number {
  const base = localProvider
    ? Math.min(configuredBatchSize, DEFAULT_LOCAL_BATCH_SIZE)
    : tokenSaver
      ? Math.min(50, Math.max(configuredBatchSize, 30))
      : configuredBatchSize;
  if (overloadLevel <= 0) return base;
  const floor = localProvider ? 4 : 8;
  const shrunk = Math.max(floor, Math.ceil(base / 2 ** overloadLevel));
  return Math.min(base, shrunk);
}

function getWorkerState(): WorkerState {
  const holder = globalThis as Holder;
  if (!holder[WORKER_KEY]) {
    holder[WORKER_KEY] = {
      queue: new Map(),
      inflight: false,
      timerAt: 0,
      lastRequestAt: 0,
      overloadLevel: 0,
      cooldownUntil: 0,
      generation: 0,
    };
  }
  return holder[WORKER_KEY]!;
}

export function clearWorkerBackoff(): void {
  const state = getWorkerState();
  state.overloadLevel = 0;
  state.cooldownUntil = 0;
  state.lastErrorKind = undefined;
  state.lastErrorMessage = undefined;
}

export function getAiWorkerPolicy(): AiWorkerPolicy {
  const state = getWorkerState();
  const settings = loadAiSettings();
  const localProvider = isLocalProvider(settings.provider);
  const cooldownActive = state.cooldownUntil > Date.now();
  return {
    overloadLevel: state.overloadLevel,
    cooldownUntil: cooldownActive ? state.cooldownUntil : 0,
    ...(state.lastErrorKind && (cooldownActive || state.overloadLevel > 0)
      ? { lastErrorKind: state.lastErrorKind, lastErrorMessage: state.lastErrorMessage }
      : {}),
    effectiveBatchSize: computeEffectiveBatchSize(
      settings.batchSize,
      settings.tokenSaver,
      localProvider,
      state.overloadLevel
    ),
    effectiveGapMs: resolveBatchGapMs(localProvider, state.overloadLevel),
  };
}

function toLlmTitle(item: PoolItem): LlmTitle {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    year: item.year,
    genres: item.genres,
    imdbRating: item.imdbRating,
  };
}

function bestSectionRank(item: PoolItem): number {
  if (item.providers.length === 0) return 9999;
  return Math.min(...item.providers.map((p) => p.rank));
}

/** Group queued titles by their current/fallback primary category. */
function categorySortKey(item: PoolItem, classifications: Map<string, Classification>): number {
  const existing = classifications.get(item.id);
  const primary = existing?.categories?.[0];
  if (primary) {
    const index = CATEGORY_INDEX.get(primary);
    if (index !== undefined) return index;
  }
  for (const genre of item.genres) {
    const mapped = mapGenre(genre);
    const index = mapped ? CATEGORY_INDEX.get(mapped) : undefined;
    if (index !== undefined) return index;
  }
  return CATEGORIES.length;
}

function fallbackEntry(item: PoolItem, now: number): Classification {
  return {
    categories: classify({ name: item.name, genres: item.genres, type: item.type }),
    source: 'classifier',
    ts: now,
  };
}

function scheduleDrain(delayMs: number): void {
  const state = getWorkerState();
  if (state.inflight) return;
  const at = Date.now() + Math.max(0, delayMs);
  if (state.timer && state.timerAt <= at) return;
  if (state.timer) clearTimeout(state.timer);
  state.timerAt = at;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    state.timerAt = 0;
    void drainAiQueue();
  }, Math.max(0, delayMs));
  state.timer.unref?.();
}

function earliestQueueRetry(state: WorkerState, classifications: Map<string, Classification>, now: number): number | null {
  let next = Number.POSITIVE_INFINITY;
  for (const item of state.queue.values()) {
    const entry = classifications.get(item.id);
    if (entry?.source === 'llm') {
      state.queue.delete(item.id);
      continue;
    }
    const retryAt = entry?.aiRetryAfter ?? now;
    if (retryAt <= now) return now;
    if (retryAt < next) next = retryAt;
  }
  return Number.isFinite(next) ? next : null;
}

/**
 * Queue titles for background AI classification. Titles already classified
 * by the AI are dropped from the queue; titles inside a retry cooldown are
 * skipped so the same list is not sent repeatedly.
 */
export function enqueueAiClassification(
  items: PoolItem[],
  options: { force?: boolean } = {}
): void {
  const state = getWorkerState();
  const classifications = getClassificationMap();
  const now = Date.now();
  let queuedAny = false;

  for (const item of items) {
    const existing = classifications.get(item.id);
    if (!options.force && existing?.source === 'llm') {
      state.queue.delete(item.id);
      continue;
    }
    if (!options.force && existing?.aiRetryAfter && existing.aiRetryAfter > now) continue;

    state.queue.set(item.id, item);
    queuedAny = true;
  }
  if (queuedAny) {
    emitLiveEvent('overview');
    scheduleDrain(25);
  }
}

/**
 * Drain pending titles in background. Public so tests can await a full pass;
 * production calls it via timers (fire-and-forget from catalog requests).
 */
export async function drainAiQueue(): Promise<void> {
  const state = getWorkerState();
  if (state.inflight) return;
  state.inflight = true;
  emitLiveEvent('overview');
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = undefined;
    state.timerAt = 0;
  }

  const generation = state.generation;
  let continueDelay: number | null = null;
  let paused = false;

  try {
    let processed = 0;
    let consecutiveFailures = 0;

    while (state.generation === generation) {
      const settings = loadAiSettings();
      const apiKey = settings.enabled ? effectiveApiKey(settings) : '';
      if (!settings.enabled || !apiKey) {
        state.queue.clear();
        break;
      }
      if (settings.backgroundPaused) {
        paused = true;
        break;
      }
      if (
        settings.dailyTokenBudget &&
        settings.dailyTokenBudget > 0 &&
        getDailyTokensUsed() >= settings.dailyTokenBudget
      ) {
        paused = true;
        break;
      }

      if (state.cooldownUntil > Date.now()) {
        continueDelay = Math.max(25, state.cooldownUntil - Date.now());
        break;
      }

      const maxTitles = settings.maxTitles > 0 ? settings.maxTitles : DEFAULT_MAX_TITLES;
      if (processed >= maxTitles) {
        if (state.queue.size > 0) continueDelay = 25;
        break;
      }

      const classifications = getClassificationMap();
      const now = Date.now();
      const ready: PoolItem[] = [];
      for (const item of state.queue.values()) {
        const entry = classifications.get(item.id);
        if (entry?.source === 'llm') {
          state.queue.delete(item.id);
          continue;
        }
        if (entry?.aiRetryAfter && entry.aiRetryAfter > now) continue;
        ready.push(item);
      }
      if (ready.length === 0) {
        const retryAt = earliestQueueRetry(state, classifications, now);
        if (retryAt !== null) continueDelay = Math.max(25, retryAt - now);
        break;
      }

      ready.sort(
        (a, b) =>
          categorySortKey(a, classifications) - categorySortKey(b, classifications) ||
          bestSectionRank(a) - bestSectionRank(b) ||
          a.id.localeCompare(b.id)
      );
      const localProvider = isLocalProvider(settings.provider);
      const effectiveBatchSize = computeEffectiveBatchSize(
        settings.batchSize,
        settings.tokenSaver,
        localProvider,
        state.overloadLevel
      );
      const effectiveTimeoutMs = localProvider
        ? Math.max(settings.timeoutMs, DEFAULT_LOCAL_TIMEOUT_MS)
        : settings.timeoutMs;
      const batch = ready.slice(0, Math.min(effectiveBatchSize, maxTitles - processed));
      for (const item of batch) state.queue.delete(item.id);

      const titles = batch.map(toLlmTitle);
      const startedAt = Date.now();
      const systemPrompt = buildSystemPrompt(
        settings.curationPrompt,
        settings.promptTemplate,
        localProvider
      );
      const inputDetails = titles.map((title) => ({
        id: title.id,
        name: title.name,
        type: title.type,
        rating: title.imdbRating,
        genres: title.genres,
      }));
      const diagnostics = {
        prompt: systemPrompt,
        criteria: settings.curationPrompt,
        temperature: settings.temperature,
        topP: settings.topP,
        maxOutputTokens: settings.maxOutputTokens,
        batchSize: batch.length,
        input: inputDetails,
      };
      let capturedRawOutput: string | undefined;
      try {
        const batchGapMs = resolveBatchGapMs(localProvider, state.overloadLevel);
        if (batchGapMs > 0 && state.lastRequestAt > 0) {
          const waitMs = state.lastRequestAt + batchGapMs - Date.now();
          if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs));
            if (state.generation !== generation) {
              for (const item of batch) state.queue.set(item.id, item);
              break;
            }
          }
        }
        state.lastRequestAt = Date.now();

        const traced = await classifyWithLLMTrace(titles, {
          apiKey,
          baseUrl: settings.baseUrl,
          model: settings.model,
          timeoutMs: effectiveTimeoutMs,
          criteriaPrompt: settings.curationPrompt,
          promptTemplate: settings.promptTemplate,
          temperature: settings.temperature,
          topP: settings.topP,
          maxOutputTokens: settings.maxOutputTokens,
          tokenSaver: settings.tokenSaver,
          localMode: localProvider,
          headers: providerRequestHeaders(settings.provider),
        });
        capturedRawOutput = traced.rawOutput;
        const result = traced.results;
        if (state.generation !== generation) break;

        if (titles.length > 0 && result.size === 0) {
          throw new Error('AI returned 0 valid items (open Inspect for raw reply)');
        }

        const finished = Date.now();
        const map = getClassificationMap();
        for (const [id, entry] of result) {
          map.set(id, {
            categories: entry.categories.slice(0, 2),
            source: 'llm',
            ts: finished,
            ...(typeof entry.score === 'number' ? { score: entry.score } : {}),
          });
        }
        const returned = new Set(result.keys());
        for (const item of batch) {
          if (returned.has(item.id)) continue;
          const existing = map.get(item.id) ?? fallbackEntry(item, finished);
          // Missing from the reply: keep fallback and don't resend for a while.
          map.set(item.id, {
            ...existing,
            aiAttemptedAt: finished,
            aiRetryAfter: finished + settings.unmatchedRetryCooldownMs,
          });
        }
        touchClassifications();
        saveClassifications();
        const namesById = new Map(titles.map((title) => [title.id, title.name]));
        recordLlmEvent({
          ts: Date.now(),
          ok: true,
          provider: settings.provider,
          model: settings.model,
          baseUrl: settings.baseUrl,
          titles: titles.length,
          updated: result.size,
          durationMs: Date.now() - startedAt,
          ...traced.usage,
          ...diagnostics,
          ...(result.size < titles.length && traced.rawOutput ? { rawOutput: traced.rawOutput } : {}),
          output: [...result.entries()].map(([id, entry]) => ({
            id,
            name: namesById.get(id),
            categories: entry.categories,
            score: entry.score,
          })),
        });
        processed += batch.length;
        consecutiveFailures = 0;
        if (state.overloadLevel > 0) state.overloadLevel -= 1;
        if (state.overloadLevel === 0) {
          state.lastErrorKind = undefined;
          state.lastErrorMessage = undefined;
        }
        state.cooldownUntil = 0;
      } catch (e) {
        if (state.generation !== generation) break;
        const finished = Date.now();
        consecutiveFailures += 1;
        const classified = classifyAiError(e);
        if (
          classified.kind === 'overload' ||
          classified.kind === 'rate_limit' ||
          classified.kind === 'timeout'
        ) {
          state.overloadLevel = Math.min(4, state.overloadLevel + 1);
        }
        state.lastErrorKind = classified.kind;
        state.lastErrorMessage = classified.message;

        // Exponential backoff prevents hammering overloaded or rate-limited providers.
        const exponentialMs = Math.min(
          24 * 60 * 60 * 1000,
          settings.retryCooldownMs * 2 ** Math.min(5, Math.max(0, state.overloadLevel - 1) + consecutiveFailures - 1)
        );
        const backoffMs =
          classified.kind === 'rate_limit'
            ? Math.max(exponentialMs, classified.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS)
            : classified.kind === 'overload' && classified.retryAfterMs
              ? Math.max(exponentialMs, classified.retryAfterMs)
              : classified.kind === 'auth' || classified.kind === 'billing'
                ? Math.max(exponentialMs, 30 * 60 * 1000)
                : exponentialMs;

        const map = getClassificationMap();
        for (const item of batch) {
          const existing = map.get(item.id) ?? fallbackEntry(item, finished);
          map.set(item.id, {
            ...existing,
            aiAttemptedAt: finished,
            aiRetryAfter: finished + backoffMs,
          });
          // Retry automatically once the cooldown elapses.
          state.queue.set(item.id, item);
        }
        touchClassifications();
        saveClassifications();
        recordLlmEvent({
          ts: Date.now(),
          ok: false,
          provider: settings.provider,
          model: settings.model,
          baseUrl: settings.baseUrl,
          titles: titles.length,
          updated: 0,
          durationMs: Date.now() - startedAt,
          ...diagnostics,
          ...(capturedRawOutput ? { rawOutput: capturedRawOutput } : {}),
          error: classified.message,
        });
        processed += batch.length;

        // Circuit-break immediately on high-demand overload (503/502/504), rate-limit (429),
        // timeouts, or auth/billing errors rather than piling on failing requests.
        const shouldBreakImmediately =
          classified.kind === 'rate_limit' ||
          classified.kind === 'overload' ||
          classified.kind === 'timeout' ||
          classified.kind === 'auth' ||
          classified.kind === 'billing' ||
          consecutiveFailures >= 3;
        if (shouldBreakImmediately) {
          state.cooldownUntil = finished + backoffMs;
          continueDelay = Math.max(25, backoffMs);
          break;
        }
        if (localProvider && state.generation === generation && state.queue.size > 0 && processed < maxTitles) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        // Otherwise skip this failed batch (its retry cooldown is stored) and
        // continue with the remaining ready batches in the queue.
      }
    }
  } finally {
    state.inflight = false;
    emitLiveEvent('overview');
    const settingsNow = loadAiSettings();
    if (state.queue.size > 0 && !paused && !settingsNow.backgroundPaused) {
      const current = getWorkerState();
      let delay = continueDelay;
      if (state.generation !== generation || delay === null) {
        const now = Date.now();
        const classifications = getClassificationMap();
        const retryAt = earliestQueueRetry(current, classifications, now);
        if (retryAt !== null) delay = retryAt <= now ? 25 : Math.max(25, retryAt - now);
      }
      if (delay !== null) scheduleDrain(delay);
    }
  }
}

/** Re-schedule draining after settings are updated (e.g. unpaused / retry change). */
export function resumeAiWorker(options: { force?: boolean } = {}): void {
  const state = getWorkerState();
  if (options.force) clearWorkerBackoff();
  if (state.queue.size === 0 || state.inflight) return;
  const settings = loadAiSettings();
  if (settings.backgroundPaused || !settings.enabled) return;
  const apiKey = effectiveApiKey(settings);
  if (!apiKey) return;
  const wait = state.cooldownUntil > Date.now() ? state.cooldownUntil - Date.now() : 25;
  emitLiveEvent('overview');
  scheduleDrain(wait);
}

export function getAiWorkerStatus(): AiWorkerStatus {
  const state = getWorkerState();
  const classifications = getClassificationMap();
  const now = Date.now();
  let pendingRetry = 0;
  for (const id of state.queue.keys()) {
    const entry = classifications.get(id);
    if (entry?.aiRetryAfter && entry.aiRetryAfter > now) pendingRetry += 1;
  }
  return { queued: state.queue.size, running: state.inflight, pendingRetry };
}

/** Cancel scheduled work, reset adaptive backoff, and discard queued titles. */
export function resetAiWorker(): void {
  const state = getWorkerState();
  state.generation += 1;
  state.queue.clear();
  state.overloadLevel = 0;
  state.cooldownUntil = 0;
  state.lastErrorKind = undefined;
  state.lastErrorMessage = undefined;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = undefined;
    state.timerAt = 0;
  }
  emitLiveEvent('overview');
}
