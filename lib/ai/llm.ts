import { CATEGORIES, mapGenre, type Category } from './taxonomy';
import {
  DEFAULT_CURATION_PROMPT,
  DEFAULT_PROMPT_TEMPLATE,
  DEFAULT_TEMPERATURE,
  DEFAULT_TOP_P,
} from './providers';
import type { MediaType } from '../providers';

const MAX_CATEGORIES = 2;
const CANONICAL: Set<string> = new Set(CATEGORIES);
const CATEGORY_INDEX: Map<string, number> = new Map(CATEGORIES.map((category, index) => [category, index]));

export interface LlmTitle {
  id: string;
  name: string;
  type: MediaType;
  year?: number;
  genres: string[];
  imdbRating?: number;
}

export interface LlmDetailedResult {
  categories: Category[];
  /** 0-100 recommendation score chosen by the model. */
  score?: number;
}

export interface LlmTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LlmTraceResult {
  results: Map<string, LlmDetailedResult>;
  usage: LlmTokenUsage;
  rawOutput?: string;
}

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  /** Editable recommendation/sorting instructions appended to the prompt. */
  criteriaPrompt?: string;
  /** Advanced override for the whole system prompt template. */
  promptTemplate?: string;
  temperature?: number;
  topP?: number;
  /** 0 = omit max_tokens and use the provider default (or auto-cap in tokenSaver mode). */
  maxOutputTokens?: number;
  /** Ultra-compact prompt format + tight output token cap. */
  tokenSaver?: boolean;
  /** Local small-model mode (Ollama / LM Studio): uses clearer JSON object schema and 500 retry. */
  localMode?: boolean;
  /** Provider-specific headers (e.g. OpenCode Go session + User-Agent). */
  headers?: Record<string, string>;
}

export interface FetchLikeResponse {
  ok: boolean;
  status?: number;
  headers?: { get?(name: string): string | null };
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

export class LlmHttpError extends Error {
  status: number;
  retryAfterMs?: number;

  constructor(status: number, detail = '', retryAfterMs?: number) {
    super(detail ? `LLM HTTP ${status}: ${detail}` : `LLM HTTP ${status}`);
    this.name = 'LlmHttpError';
    this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

function parseLlmRetryAfterMs(response: FetchLikeResponse): number | undefined {
  const raw = response.headers?.get?.('retry-after');
  if (!raw || !raw.trim()) return undefined;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(15 * 60 * 1000, Math.max(1000, Math.round(seconds * 1000)));
  }
  const timestamp = Date.parse(raw);
  if (Number.isFinite(timestamp)) {
    const delta = timestamp - Date.now();
    if (delta > 0) return Math.min(15 * 60 * 1000, Math.max(1000, delta));
  }
  return undefined;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<FetchLikeResponse>;

export function isGeminiInteractionsUrl(baseUrl: string): boolean {
  return /generativelanguage\.googleapis\.com\/v1beta\/interactions$/i.test(baseUrl);
}

export function isGeminiNativeV1BetaUrl(baseUrl: string): boolean {
  return /generativelanguage\.googleapis\.com\/v1beta$/i.test(baseUrl);
}

function normalizeCategory(value: unknown): Category | null {
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 0 && value < CATEGORIES.length) return CATEGORIES[value];
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (CANONICAL.has(trimmed)) return trimmed as Category;
    const asNumber = Number(trimmed);
    if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber < CATEGORIES.length) {
      return CATEGORIES[asNumber];
    }
  }
  return null;
}

function normalizeScore(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return undefined;
  // Small local models occasionally copy the 0-10 IMDb rating verbatim (e.g. 8.8 or 9.3).
  if (numeric > 0 && numeric <= 10 && !Number.isInteger(numeric)) {
    return Math.max(0, Math.min(100, Math.round(numeric * 10)));
  }
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

/** Find matching closing bracket/brace index for `openChar` at `start`, ignoring string contents. */
function findMatchingClose(text: string, start: number): number {
  const open = text[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Extract individual tuple/object items when an outer array wrapper has stray tokens or partial truncation. */
function extractIndividualEntries(text: string): unknown[] | null {
  const entries: unknown[] = [];
  const pattern = /\[\s*"tt\d+"|\{\s*"(?:imdbId|i)"\s*:/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index;
    const end = findMatchingClose(text, start);
    if (end <= start) continue;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
      if (parsed && typeof parsed === 'object') entries.push(parsed);
      pattern.lastIndex = end + 1;
    } catch {
      // Skip malformed entry and continue scanning remaining items.
    }
  }
  return entries.length > 0 ? entries : null;
}

function extractCandidateEntries(text: string): unknown[] | null {
  const tryParse = (raw: string): unknown[] | null => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        parsed = JSON.parse(raw.replace(/,\s*([\]}])/g, '$1'));
      } catch {
        return null;
      }
    }
    if (Array.isArray(parsed)) {
      // Never mistake a single entry tuple like ["tt1",[0],80] or category index list [3,6] for the outer list.
      if (parsed.length > 0 && typeof parsed[0] === 'string') return null;
      if (parsed.length > 0 && !parsed.some((item) => item && typeof item === 'object')) return null;
      return parsed;
    }
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      // Handle objects keyed directly by IMDb id: { "tt123": [0, 5, 88] } or { "tt123": { c: [0], s: 88 } }
      const entries = Object.entries(record);
      if (entries.some(([id]) => /^tt\d+$/i.test(id))) {
        const keyedEntries: unknown[] = [];
        for (const [id, value] of entries) {
          if (!value || typeof value !== 'object') continue;
          if (Array.isArray(value)) {
            keyedEntries.push(
              Array.isArray(value[0]) ? [id, value[0], value[1]] : [id, ...value]
            );
          } else {
            keyedEntries.push({ i: id, ...(value as Record<string, unknown>) });
          }
        }
        if (keyedEntries.length > 0) return keyedEntries;
      }
      for (const key of ['r', 'items', 'results', 'data', 'titles']) {
        if (Array.isArray(record[key])) return record[key] as unknown[];
      }
      for (const value of Object.values(record)) {
        if (
          Array.isArray(value) &&
          value.some((entry) => entry && typeof entry === 'object')
        ) {
          return value;
        }
      }
    }
    return null;
  };

  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const parsed = tryParse(fenced[1].trim());
    if (parsed) return parsed;
  }

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const objMatch = text.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const parsed = tryParse(objMatch[0]);
    if (parsed) return parsed;
  }

  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    const parsed = tryParse(arrMatch[0]);
    if (parsed) return parsed;
  }

  // Handle LLM glitches like `[ येतात\n ["tt1",[0],80]]` or `[湿\n[["tt1",[0],80]]\n]`
  // by trying balanced `[...]` / `{...}` spans and recovering individual entries.
  let opensScanned = 0;
  for (let i = 0; i < text.length && opensScanned < 24; i++) {
    const ch = text[i];
    if (ch !== '[' && ch !== '{') continue;
    opensScanned += 1;
    const end = findMatchingClose(text, i);
    if (end > i) {
      const parsed = tryParse(text.slice(i, end + 1));
      if (parsed && parsed.length > 0) return parsed;
    }
  }

  const firstItem = text.search(/\[\s*"tt\d+"|\{\s*"(?:imdbId|i)"\s*:/i);
  if (firstItem >= 0) {
    const lastBracket = text.lastIndexOf(']');
    if (lastBracket > firstItem) {
      const wrapped = tryParse(`[${text.slice(firstItem, lastBracket + 1)}`);
      if (wrapped && wrapped.length > 0) return wrapped;
    }
  }

  return extractIndividualEntries(text);
}

/**
 * Defensively parse an LLM reply into imdbId -> { categories, score }.
 *
 * Accepts the compact format we ask for (`["tt1",[0,5],82]`), wrapped local
 * replies (`{"r":[["tt1",[0,5],82]]}`), flat tuples (`["tt1",0,5,82]`), and
 * legacy objects (`{"imdbId":"tt1","categories":["Action"],"score":82}` or
 * short keys `i/c/s`). Drops unknown ids or entries without any valid category,
 * and keeps at most 2 canonical, deduped categories per title.
 */
export function parseLLMResponseDetailed(
  text: string,
  validIds: Set<string>
): Map<string, LlmDetailedResult> {
  const result = new Map<string, LlmDetailedResult>();
  if (typeof text !== 'string') return result;

  const entries = extractCandidateEntries(text);
  if (!entries) return result;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    let imdbId: unknown;
    let rawCategories: unknown;
    let rawScore: unknown;

    if (Array.isArray(entry)) {
      imdbId = entry[0];
      // Some small local models echo the title string in slot 1: ["tt1", "Title", 0, 3, 88].
      const rest =
        entry.length >= 3 &&
        typeof entry[1] === 'string' &&
        normalizeCategory(entry[1]) === null &&
        !entry[1].includes(',')
          ? entry.slice(2)
          : entry.slice(1);
      if (Array.isArray(rest[0])) {
        // Standard compact tuple: ["tt123", [categoryIndexes], score]
        rawCategories = rest[0];
        rawScore = rest[1];
      } else if (rest.length >= 2 && rest.every((part) => typeof part === 'number')) {
        // Flattened tuple from small local models: ["tt123", cat1, cat2, score] or ["tt123", cat1, score]
        const nums = rest as number[];
        const last = nums[nums.length - 1];
        const hasScore = nums.length >= 3 || last >= CATEGORIES.length || !Number.isInteger(last);
        rawCategories = hasScore ? nums.slice(0, -1) : nums;
        rawScore = hasScore ? last : undefined;
      } else {
        rawCategories = rest[0];
        rawScore = rest[1];
      }
    } else {
      const record = entry as Record<string, unknown>;
      imdbId = record.imdbId ?? record.i;
      rawCategories = record.categories ?? record.c;
      rawScore = record.score ?? record.s;
    }

    if (typeof imdbId !== 'string' || !validIds.has(imdbId)) continue;
    const list = Array.isArray(rawCategories)
      ? rawCategories
      : typeof rawCategories === 'number'
        ? [rawCategories]
        : typeof rawCategories === 'string'
          ? rawCategories.split(',').map((part) => part.trim())
          : [];
    const kept = [
      ...new Set(
        list
          .map(normalizeCategory)
          .filter((category): category is Category => category !== null)
      ),
    ].slice(0, MAX_CATEGORIES);
    if (kept.length === 0) continue;

    const score = normalizeScore(rawScore);
    result.set(imdbId, score === undefined ? { categories: kept } : { categories: kept, score });
  }
  return result;
}

/** Backwards-compatible wrapper returning only the categories. */
export function parseLLMResponse(text: string, validIds: Set<string>): Map<string, Category[]> {
  const detailed = parseLLMResponseDetailed(text, validIds);
  const result = new Map<string, Category[]>();
  for (const [id, entry] of detailed) result.set(id, entry.categories);
  return result;
}

/**
 * Compact request payload: short keys and category indexes instead of full
 * genre strings/poster data keeps input tokens (and output tokens) small.
 */
function compactTitle(t: LlmTitle): {
  i: string;
  n: string;
  k: 'm' | 's';
  y: number;
  r: number;
  g: number[];
} {
  const fallbackGenres = [
    ...new Set(
      t.genres
        .map((genre) => mapGenre(genre))
        .filter((category): category is Category => category !== null)
        .map((category) => CATEGORY_INDEX.get(category))
        .filter((index): index is number => index !== undefined)
    ),
  ].slice(0, 3);
  const cleanName = t.name.length > 60 ? `${t.name.slice(0, 57)}...` : t.name;
  return {
    i: t.id,
    n: cleanName,
    k: t.type === 'movie' ? 'm' : 's',
    y: t.year ?? 0,
    r: typeof t.imdbRating === 'number' && t.imdbRating > 0 ? Math.round(t.imdbRating * 10) / 10 : 0,
    g: fallbackGenres,
  };
}

/** Ultra-compact pipe-delimited lines used in Token Saver mode (~45% fewer input tokens). */
function pipeEncodeTitles(titles: LlmTitle[]): string {
  return titles
    .map((t) => {
      const c = compactTitle(t);
      const safeName = c.n.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
      return `${c.i}|${safeName}|${c.k}|${c.y}|${c.r}|${c.g.join(',')}`;
    })
    .join('\n');
}

function isLocalEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|ollama|host\.docker\.internal)(?::\d+)?(?:\/|$)/i.test(
    baseUrl.trim()
  );
}

const LOCAL_SMALL_MODEL_PROMPT = `Classify every title into 1-2 category indexes ({{categories}}) and an integer score 0-100 (e.g. 92, NOT 9.2).
Criteria: {{criteria}}
Return ONLY JSON object {"r":[["id",[catIdx],score],...]}.
Example output: {"r":[["tt1",[0,5],88],["tt2",[2],94]]}`;

function isBuiltInDefaultPromptTemplate(custom?: string): boolean {
  if (!custom) return true;
  if (custom === DEFAULT_PROMPT_TEMPLATE.trim()) return true;
  return (
    custom.startsWith('You curate a streaming catalog. Categories:') &&
    custom.includes('["imdbId",[categoryIndexes],recommendationScore]')
  );
}

/** Build the exact system prompt; exported so the dashboard can show what was sent. */
export function buildSystemPrompt(
  criteriaPrompt?: string,
  promptTemplate?: string,
  localMode = false
): string {
  const categoryList = CATEGORIES.map((category, index) => `${index}=${category}`).join(', ');
  const criteria = criteriaPrompt?.trim() || DEFAULT_CURATION_PROMPT;
  const custom = promptTemplate?.trim();
  const useLocalTemplate = localMode && isBuiltInDefaultPromptTemplate(custom);
  const template = useLocalTemplate
    ? LOCAL_SMALL_MODEL_PROMPT
    : custom || DEFAULT_PROMPT_TEMPLATE;
  return template
    .replaceAll('{{categories}}', categoryList)
    .replaceAll('{{criteria}}', criteria);
}

function buildMessages(
  titles: LlmTitle[],
  criteriaPrompt?: string,
  promptTemplate?: string,
  tokenSaver = false,
  localMode = false
): { role: 'system' | 'user'; content: string }[] {
  const system = buildSystemPrompt(criteriaPrompt, promptTemplate, localMode);
  const usePipeFormat = tokenSaver || localMode;
  const userContent = usePipeFormat
    ? `${localMode ? 'Classify all titles below (do not echo this input):\n' : ''}Format: id|title|m/s|year|rating|fallbackIdx\n${pipeEncodeTitles(titles)}`
    : JSON.stringify(titles.map(compactTitle));
  return [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];
}

async function readHttpErrorDetail(response: FetchLikeResponse): Promise<string> {
  try {
    if (typeof response.text === 'function') {
      const raw = await response.text();
      if (!raw) return '';
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: unknown } | string };
        const detail =
          typeof parsed.error === 'string'
            ? parsed.error
            : typeof parsed.error?.message === 'string'
              ? parsed.error.message
              : raw;
        return detail.trim().slice(0, 160);
      } catch {
        return raw.trim().slice(0, 160);
      }
    }
    const json = (await response.json()) as { error?: { message?: unknown } | string } | null;
    if (json && typeof json === 'object') {
      const detail =
        typeof json.error === 'string'
          ? json.error
          : typeof json.error?.message === 'string'
            ? json.error.message
            : '';
      return detail.trim().slice(0, 160);
    }
  } catch {
    // Ignore body read failures; status code is enough.
  }
  return '';
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractOpenAiUsage(json: unknown): LlmTokenUsage {
  if (!json || typeof json !== 'object') return {};
  const usage = (json as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return {};
  const p = Number(usage.prompt_tokens);
  const c = Number(usage.completion_tokens);
  const t = Number(usage.total_tokens);
  return {
    ...(Number.isFinite(p) && p >= 0 ? { promptTokens: p } : {}),
    ...(Number.isFinite(c) && c >= 0 ? { completionTokens: c } : {}),
    ...(Number.isFinite(t) && t >= 0 ? { totalTokens: t } : {}),
  };
}

function extractGeminiUsage(json: unknown): LlmTokenUsage {
  if (!json || typeof json !== 'object') return {};
  const root = json as { usageMetadata?: Record<string, unknown> };
  const meta = root.usageMetadata;
  if (!meta || typeof meta !== 'object') return {};
  const p = Number(meta.promptTokenCount);
  const c = Number(meta.candidatesTokenCount);
  const t = Number(meta.totalTokenCount);
  return {
    ...(Number.isFinite(p) && p >= 0 ? { promptTokens: p } : {}),
    ...(Number.isFinite(c) && c >= 0 ? { completionTokens: c } : {}),
    ...(Number.isFinite(t) && t >= 0 ? { totalTokens: t } : {}),
  };
}

function extractGeminiText(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const root = json as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const candidates = root.candidates ?? [];
  const parts = candidates[0]?.content?.parts ?? [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('\n');
}

function extractInteractionsText(json: unknown): string {
  if (!json || typeof json !== 'object') return '';
  const root = json as {
    output_text?: unknown;
    outputs?: { type?: unknown; text?: unknown; content?: { type?: unknown; text?: unknown }[] }[];
    steps?: { role?: unknown; content?: { type?: unknown; text?: unknown }[] }[];
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  if (typeof root.output_text === 'string' && root.output_text.trim()) return root.output_text;

  const chunks: string[] = [];
  if (Array.isArray(root.outputs)) {
    for (const out of root.outputs) {
      if (typeof out?.text === 'string') chunks.push(out.text);
      if (Array.isArray(out?.content)) {
        for (const c of out.content) {
          if (typeof c?.text === 'string') chunks.push(c.text);
        }
      }
    }
  }
  if (chunks.length === 0 && Array.isArray(root.steps)) {
    for (const step of root.steps) {
      if (step?.role && step.role !== 'model') continue;
      if (Array.isArray(step?.content)) {
        for (const c of step.content) {
          if (typeof c?.text === 'string') chunks.push(c.text);
        }
      }
    }
  }
  if (chunks.length === 0 && Array.isArray(root.candidates)) {
    return extractGeminiText(json);
  }
  return chunks.join('\n');
}

function extractInteractionsUsage(json: unknown): LlmTokenUsage {
  if (!json || typeof json !== 'object') return {};
  const usage = (json as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== 'object') return {};
  const p = Number(usage.total_input_tokens ?? usage.initial_input_tokens ?? usage.prompt_tokens);
  const c = Number(usage.total_output_tokens ?? usage.completion_tokens);
  const t = Number(usage.total_tokens);
  return {
    ...(Number.isFinite(p) && p >= 0 ? { promptTokens: p } : {}),
    ...(Number.isFinite(c) && c >= 0 ? { completionTokens: c } : {}),
    ...(Number.isFinite(t) && t >= 0 ? { totalTokens: t } : {}),
  };
}

/**
 * Classify titles, get recommendation scores, and return token usage metrics.
 */
export async function classifyWithLLMTrace(
  titles: LlmTitle[],
  {
    apiKey,
    baseUrl,
    model,
    timeoutMs = 30000,
    criteriaPrompt,
    promptTemplate,
    temperature = DEFAULT_TEMPERATURE,
    topP = DEFAULT_TOP_P,
    maxOutputTokens = 0,
    tokenSaver = false,
    localMode,
    headers: extraHeaders = {},
  }: LlmConfig,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<LlmTraceResult> {
  const isLocal = localMode ?? isLocalEndpoint(baseUrl);
  const messages = buildMessages(titles, criteriaPrompt, promptTemplate, tokenSaver, isLocal);
  const effectiveMaxTokens =
    maxOutputTokens > 0
      ? maxOutputTokens
      : isLocal
        ? Math.min(1800, titles.length * 36 + 64)
        : tokenSaver
          ? Math.min(1800, titles.length * 24 + 48)
          : 0;
  const validIds = new Set(titles.map((t) => t.id));

  if (isGeminiInteractionsUrl(baseUrl)) {
    const modelName = model.startsWith('models/') ? model : `models/${model}`;
    const sendInteractions = async (includeThinkingLevel: boolean) => {
      const generationConfig: Record<string, unknown> = {
        ...(effectiveMaxTokens > 0 ? { max_output_tokens: effectiveMaxTokens } : {}),
        ...(includeThinkingLevel ? { thinking_level: 'low' } : {}),
      };
      return fetchImpl(`${baseUrl}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: {
          ...extraHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelName,
          input: `${messages[0].content}\n\n${messages[1].content}`,
          generation_config: generationConfig,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    };

    let response = await sendInteractions(true);
    if (!response.ok && response.status === 400) {
      response = await sendInteractions(false);
    }

    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new LlmHttpError(
        response.status ?? 500,
        detail,
        parseLlmRetryAfterMs(response)
      );
    }
    const json = await response.json();
    const content = extractInteractionsText(json);
    return {
      results: parseLLMResponseDetailed(content, validIds),
      usage: extractInteractionsUsage(json),
      ...(content ? { rawOutput: content.trim().slice(0, 1200) } : {}),
    };
  }

  if (isGeminiNativeV1BetaUrl(baseUrl)) {
    const cleanModel = model.replace(/^models\//, '');
    const generationConfig: Record<string, unknown> = {
      temperature,
      topP,
      ...(effectiveMaxTokens > 0 ? { maxOutputTokens: effectiveMaxTokens } : {}),
      ...(tokenSaver ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    };
    const response = await fetchImpl(
      `${baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          ...extraHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: messages[0].content }] },
          contents: [{ role: 'user', parts: [{ text: messages[1].content }] }],
          generationConfig,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new LlmHttpError(
        response.status ?? 500,
        detail,
        parseLlmRetryAfterMs(response)
      );
    }
    const json = await response.json();
    const content = extractGeminiText(json);
    return {
      results: parseLLMResponseDetailed(content, validIds),
      usage: extractGeminiUsage(json),
      ...(content ? { rawOutput: content.trim().slice(0, 1200) } : {}),
    };
  }

  const openAiBody = JSON.stringify({
    model,
    temperature,
    top_p: topP,
    ...(isLocal ? { response_format: { type: 'json_object' } } : {}),
    ...(effectiveMaxTokens > 0 ? { max_tokens: effectiveMaxTokens } : {}),
    messages,
  });

  const sendOpenAi = () =>
    fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        ...extraHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: openAiBody,
      signal: AbortSignal.timeout(timeoutMs),
    });

  let response = await sendOpenAi();
  // Local runners (especially Ollama on Windows) can return a transient 500/502/503
  // when resetting slots between requests; wait briefly and retry once.
  if (!response.ok && isLocal && (response.status === 500 || response.status === 502 || response.status === 503)) {
    await sleepMs(750);
    response = await sendOpenAi();
  }

  if (!response.ok) {
    const detail = await readHttpErrorDetail(response);
    throw new LlmHttpError(
      response.status ?? 500,
      detail,
      parseLlmRetryAfterMs(response)
    );
  }

  const json = (await response.json()) as
    | { choices?: { message?: { content?: string } }[]; usage?: unknown }
    | null
    | undefined;
  const content = json?.choices?.[0]?.message?.content ?? '';
  return {
    results: parseLLMResponseDetailed(content, validIds),
    usage: extractOpenAiUsage(json),
    ...(content ? { rawOutput: content.trim().slice(0, 1200) } : {}),
  };
}

/**
 * Classify titles and get recommendation scores via an OpenAI-compatible chat
 * completions endpoint (or Cloud Code Assist). Throws on HTTP error so the
 * caller can retry/fallback.
 */
export async function classifyWithLLMDetailed(
  titles: LlmTitle[],
  config: LlmConfig,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<Map<string, LlmDetailedResult>> {
  const traced = await classifyWithLLMTrace(titles, config, fetchImpl);
  return traced.results;
}

/** Backwards-compatible wrapper returning only categories. */
export async function classifyWithLLM(
  titles: LlmTitle[],
  config: LlmConfig,
  fetchImpl: FetchLike = globalThis.fetch
): Promise<Map<string, Category[]>> {
  const detailed = await classifyWithLLMDetailed(titles, config, fetchImpl);
  const result = new Map<string, Category[]>();
  for (const [id, entry] of detailed) result.set(id, entry.categories);
  return result;
}
