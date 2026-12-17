/**
 * Lightweight server-side observability for the addon: records catalog requests
 * with their provenance (AI vs classifier vs ratings) and LLM classification
 * calls. Stored in memory on globalThis (shared across Next.js route bundles)
 * and persisted to `cache/observability.json` so the dashboard survives
 * restarts. Never stores API keys.
 */

import fs from 'node:fs';
import path from 'node:path';
import { cacheDir, loadCache, saveCache } from './cache';
import type { MediaType } from './providers';
import { emitLiveEvent } from './realtime';

const OBS_CACHE = 'observability';
const MAX_RECENT_CATALOGS = 100;
const MAX_RECENT_LLM = 50;
const GLOBAL_KEY = Symbol.for('catalogai.observability.v1');
const META_KEY = Symbol.for('catalogai.observability.meta.v1');

interface StateMeta {
  dir: string;
  mtimeMs: number;
}

export type CatalogRowKind = 'picks' | 'provider' | 'profile' | 'trending' | 'top' | 'genre' | 'unknown';
export type CatalogRowSource = 'ai' | 'mixed' | 'classifier' | 'ratings' | 'empty';

export interface LlmEventInputTitle {
  id: string;
  name: string;
  type?: MediaType;
  rating?: number;
  genres?: string[];
}

export interface LlmEventOutputTitle {
  id: string;
  name?: string;
  categories: string[];
  score?: number;
}

export interface LlmEvent {
  ts: number;
  ok: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  titles: number;
  updated: number;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  error?: string;
  /** Exact system prompt and criteria used for this batch. */
  prompt?: string;
  criteria?: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  /** Number of titles actually sent in this batch. */
  batchSize?: number;
  input?: LlmEventInputTitle[];
  output?: LlmEventOutputTitle[];
  /** Raw model reply snippet captured when items were missing or unparseable. */
  rawOutput?: string;
}

export interface CatalogEvent {
  ts: number;
  catalogId: string;
  type: MediaType;
  country: string;
  providers: string[];
  rowKind: CatalogRowKind;
  source: CatalogRowSource;
  itemCount: number;
  /** Full row size before pagination (when known). */
  totalItems?: number;
  /** Requested pagination offset (when > 0). */
  skip?: number;
  aiCount: number;
  classifierCount: number;
  aiActive: boolean;
  provider?: string;
  model?: string;
  durationMs: number;
  error?: string;
}

export interface ObservabilityTotals {
  catalogRequests: number;
  catalogErrors: number;
  itemsServed: number;
  llmCalls: number;
  llmSuccesses: number;
  llmFailures: number;
}

export interface ObservabilityTokens {
  prompt: number;
  completion: number;
  total: number;
  daily: number;
  dailyDate: string;
}

export interface ObservabilityState {
  startedAt: number;
  totals: ObservabilityTotals;
  tokens?: ObservabilityTokens;
  recentCatalogs: CatalogEvent[];
  recentLlm: LlmEvent[];
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyTotals(): ObservabilityTotals {
  return {
    catalogRequests: 0,
    catalogErrors: 0,
    itemsServed: 0,
    llmCalls: 0,
    llmSuccesses: 0,
    llmFailures: 0,
  };
}

function emptyTokens(): ObservabilityTokens {
  return {
    prompt: 0,
    completion: 0,
    total: 0,
    daily: 0,
    dailyDate: todayUtc(),
  };
}

function loadState(): ObservabilityState {
  const saved = loadCache<Partial<ObservabilityState>>(OBS_CACHE);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return {
      startedAt: Date.now(),
      totals: emptyTotals(),
      recentCatalogs: [],
      recentLlm: [],
    };
  }
  return {
    startedAt: typeof saved.startedAt === 'number' ? saved.startedAt : Date.now(),
    totals: { ...emptyTotals(), ...(saved.totals ?? {}) },
    recentCatalogs: Array.isArray(saved.recentCatalogs)
      ? saved.recentCatalogs.slice(-MAX_RECENT_CATALOGS)
      : [],
    recentLlm: Array.isArray(saved.recentLlm) ? saved.recentLlm.slice(-MAX_RECENT_LLM) : [],
  };
}

function fileMtimeMs(): number {
  try {
    return fs.statSync(path.join(cacheDir(), `${OBS_CACHE}.json`)).mtimeMs;
  } catch {
    return 0;
  }
}

function getState(): ObservabilityState {
  const holder = globalThis as { [GLOBAL_KEY]?: ObservabilityState; [META_KEY]?: StateMeta };
  const dir = cacheDir();
  const mtimeMs = fileMtimeMs();
  const meta = holder[META_KEY];
  if (!holder[GLOBAL_KEY] || !meta || meta.dir !== dir || (mtimeMs > 0 && mtimeMs > meta.mtimeMs)) {
    holder[GLOBAL_KEY] = loadState();
    holder[META_KEY] = { dir, mtimeMs };
  }
  return holder[GLOBAL_KEY]!;
}

function persist(): void {
  saveCache(OBS_CACHE, getState());
  const holder = globalThis as { [META_KEY]?: StateMeta };
  holder[META_KEY] = { dir: cacheDir(), mtimeMs: fileMtimeMs() };
}

export function recordCatalogEvent(event: CatalogEvent): void {
  const state = getState();
  state.totals.catalogRequests += 1;
  state.totals.itemsServed += event.itemCount;
  if (event.error) state.totals.catalogErrors += 1;
  state.recentCatalogs.push(event);
  if (state.recentCatalogs.length > MAX_RECENT_CATALOGS) {
    state.recentCatalogs.splice(0, state.recentCatalogs.length - MAX_RECENT_CATALOGS);
  }
  persist();
  emitLiveEvent('overview');
}

export function recordLlmEvent(event: LlmEvent): void {
  const state = getState();
  state.totals.llmCalls += 1;
  if (event.ok) state.totals.llmSuccesses += 1;
  else state.totals.llmFailures += 1;

  const pTok = typeof event.promptTokens === 'number' && event.promptTokens > 0 ? event.promptTokens : 0;
  const cTok = typeof event.completionTokens === 'number' && event.completionTokens > 0 ? event.completionTokens : 0;
  const tTok =
    typeof event.totalTokens === 'number' && event.totalTokens > 0 ? event.totalTokens : pTok + cTok;
  if (tTok > 0 || pTok > 0 || cTok > 0) {
    if (!state.tokens) state.tokens = emptyTokens();
    state.tokens.prompt += pTok;
    state.tokens.completion += cTok;
    state.tokens.total += tTok;
    const today = todayUtc();
    if (state.tokens.dailyDate !== today) {
      state.tokens.dailyDate = today;
      state.tokens.daily = 0;
    }
    state.tokens.daily += tTok;
  }

  state.recentLlm.push(event);
  if (state.recentLlm.length > MAX_RECENT_LLM) {
    state.recentLlm.splice(0, state.recentLlm.length - MAX_RECENT_LLM);
  }
  persist();
  emitLiveEvent('overview');
}

export function getDailyTokensUsed(): number {
  const state = getState();
  const today = todayUtc();
  if (!state.tokens || state.tokens.dailyDate !== today) return 0;
  return state.tokens.daily;
}

export function getObservabilityState(): {
  startedAt: number;
  totals: ObservabilityTotals;
  tokens: ObservabilityTokens;
  recentCatalogs: CatalogEvent[];
  recentLlm: LlmEvent[];
} {
  const state = getState();
  const today = todayUtc();
  const tokens = state.tokens ? { ...state.tokens } : emptyTokens();
  if (tokens.dailyDate !== today) {
    tokens.dailyDate = today;
    tokens.daily = 0;
  }
  return {
    startedAt: state.startedAt,
    totals: { ...state.totals },
    tokens,
    recentCatalogs: [...state.recentCatalogs],
    recentLlm: [...state.recentLlm],
  };
}

/** Reset in-memory + persisted observability (used by tests). */
export function resetObservability(): void {
  const holder = globalThis as { [GLOBAL_KEY]?: ObservabilityState; [META_KEY]?: StateMeta };
  holder[GLOBAL_KEY] = {
    startedAt: Date.now(),
    totals: emptyTotals(),
    recentCatalogs: [],
    recentLlm: [],
  };
  persist();
  emitLiveEvent('overview');
}
