/**
 * AI provider presets and shared settings types.
 * Pure data + types so both the client (configuration UI) and the server
 * (settings resolution / LLM adapter) can import this module.
 */

export type AiProviderId =
  | 'openai'
  | 'google-gemini'
  | 'groq'
  | 'openrouter'
  | 'deepseek'
  | 'mistral'
  | 'together'
  | 'cerebras'
  | 'sambanova'
  | 'xai'
  | 'opencode-go'
  | 'ollama'
  | 'lm-studio'
  | 'custom';

export interface AiModelOption {
  id: string;
  free: boolean;
  contextLength?: number;
}

export interface AiProviderPreset {
  id: AiProviderId;
  name: string;
  tagline: string;
  baseUrl: string;
  /** Optional separate models-list endpoint when it differs from `${baseUrl}/models`. */
  modelsUrl?: string;
  defaultModel: string;
  models: readonly string[];
  requiresKey: boolean;
  keyPlaceholder: string;
}

export const AI_PROVIDERS: Record<AiProviderId, AiProviderPreset> = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    tagline: 'GPT models',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
    requiresKey: true,
    keyPlaceholder: 'sk-...',
  },
  'google-gemini': {
    id: 'google-gemini',
    name: 'Google Gemini',
    tagline: 'AI Studio (Gemini 4 / 2.5)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    defaultModel: 'models/gemini-4-hydrogen',
    models: [
      'models/gemini-4-hydrogen',
      'models/gemini-2.5-flash-lite',
      'models/gemini-2.5-flash',
      'models/gemini-2.5-pro',
    ],
    requiresKey: true,
    keyPlaceholder: 'AIza...',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    tagline: 'Fast open models',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.1-8b-instant',
    models: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'mixtral-8x7b-32768'],
    requiresKey: true,
    keyPlaceholder: 'gsk_...',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    tagline: 'One key, many models',
    baseUrl: 'https://openrouter.ai/api/v1',
    // Left blank so the model picker auto-selects the first free model once
    // the key is entered and OpenRouter's model list is loaded.
    defaultModel: '',
    models: [
      'openai/gpt-4o-mini',
      'meta-llama/llama-3.1-70b-instruct',
      'anthropic/claude-3.5-haiku',
    ],
    requiresKey: true,
    keyPlaceholder: 'sk-or-...',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    tagline: 'Low-cost reasoning & chat',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    requiresKey: true,
    keyPlaceholder: 'sk-...',
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral',
    tagline: 'Mistral AI models',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-small-latest', 'open-mistral-nemo', 'mistral-medium-latest'],
    requiresKey: true,
    keyPlaceholder: 'Your Mistral API key',
  },
  together: {
    id: 'together',
    name: 'Together',
    tagline: 'Open-source models',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    models: [
      'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'mistralai/Mixtral-8x7B-Instruct-v0.1',
    ],
    requiresKey: true,
    keyPlaceholder: 'Your Together API key',
  },
  cerebras: {
    id: 'cerebras',
    name: 'Cerebras',
    tagline: 'Ultra-fast inference',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: 'llama3.1-8b',
    models: ['llama3.1-8b', 'llama-3.3-70b', 'qwen-3-32b'],
    requiresKey: true,
    keyPlaceholder: 'csk-...',
  },
  sambanova: {
    id: 'sambanova',
    name: 'SambaNova',
    tagline: 'Fast Llama inference',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModel: 'Meta-Llama-3.1-8B-Instruct',
    models: ['Meta-Llama-3.1-8B-Instruct', 'Meta-Llama-3.3-70B-Instruct'],
    requiresKey: true,
    keyPlaceholder: 'Your SambaNova API key',
  },
  xai: {
    id: 'xai',
    name: 'xAI',
    tagline: 'Grok models',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    models: ['grok-3-mini', 'grok-3', 'grok-2-latest'],
    requiresKey: true,
    keyPlaceholder: 'xai-...',
  },
  'opencode-go': {
    id: 'opencode-go',
    name: 'OpenCode Go',
    tagline: 'Go subscription',
    // OpenAI-compatible chat endpoint (chat/completions lives under this base).
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    // Subscription model catalogue lives outside the OpenAI-compatible path.
    modelsUrl: 'https://opencode.ai/inference/go/v1/models',
    defaultModel: 'deepseek-v4.1-flash',
    models: [
      'deepseek-v4.1-flash',
      'glm-5.3',
      'kimi-k3',
      'claude-haiku-5-5',
      'gpt-6-luna',
      'minimax-m3',
      'qwen3.8-max',
    ],
    requiresKey: true,
    keyPlaceholder: 'OpenCode Go API key',
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama',
    tagline: 'Local CPU/GPU (qwen2.5:1.5b)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:1.5b',
    models: ['qwen2.5:1.5b', 'qwen2.5:0.5b', 'llama3.2:1b', 'gemma3:1b', 'llama3.1', 'qwen2.5'],
    requiresKey: false,
    keyPlaceholder: 'No API key needed for local Ollama',
  },
  'lm-studio': {
    id: 'lm-studio',
    name: 'LM Studio',
    tagline: 'Local desktop server',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    models: ['local-model'],
    requiresKey: false,
    keyPlaceholder: 'No API key needed for LM Studio',
  },
  custom: {
    id: 'custom',
    name: 'Custom',
    tagline: 'Any OpenAI-compatible API',
    baseUrl: '',
    defaultModel: '',
    models: [],
    requiresKey: false,
    keyPlaceholder: 'API key (optional)',
  },
};

export const DEFAULT_AI_PROVIDER: AiProviderId = 'openai';

export const AI_MAX_TITLES_LIMIT = 1000;

/** Settings shape safe to send to the browser - never contains the API key. */
export const DEFAULT_CURATION_PROMPT =
  'Prefer higher IMDb ratings, strong popularity on streaming services and broad appeal; rank newer releases slightly higher.';

export const DEFAULT_PROMPT_TEMPLATE = `Categories: {{categories}}.
Criteria: {{criteria}}
Input keys: i=id, n=title, k=m|s, y=year, r=rating, g=fallbackIdx.
Reply ONLY JSON array: [["imdbId",[categoryIndexes],recommendationScore],...] (max 2 cats, score 0-100).`;

export const DEFAULT_TEMPERATURE = 0.2;
export const DEFAULT_TOP_P = 1;
export const DEFAULT_MAX_OUTPUT_TOKENS = 0;
export const DEFAULT_AI_BATCH_SIZE = 20;
export const DEFAULT_LOCAL_BATCH_SIZE = 8;
export const DEFAULT_AI_TIMEOUT_MS = 30000;
export const DEFAULT_LOCAL_TIMEOUT_MS = 90000;
export const AI_BATCH_SIZE_LIMIT = 50;
export const AI_TEMPERATURE_MAX = 2;
export const AI_TIMEOUT_MS_MIN = 5000;
export const AI_TIMEOUT_MS_MAX = 120000;

export function isLocalProvider(provider: AiProviderId): boolean {
  return provider === 'ollama' || provider === 'lm-studio';
}
export const AI_CURATION_PROMPT_MAX = 4000;
export const AI_PROMPT_TEMPLATE_MAX = 8000;
export const AI_MAX_OUTPUT_TOKENS_LIMIT = 8192;
export const DEFAULT_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
export const DEFAULT_UNMATCHED_RETRY_MS = 6 * 60 * 60 * 1000;
export const AI_RETRY_COOLDOWN_MAX = 24 * 60 * 60 * 1000;
export const DEFAULT_TOKEN_SAVER = true;
export const DEFAULT_DAILY_TOKEN_BUDGET = 100000;
export const AI_DAILY_TOKEN_BUDGET_MAX = 50_000_000;

export type RankingMode = 'ai' | 'rating' | 'popularity' | 'blended';
export type ProviderRowSort = 'rank' | 'ai' | 'rating' | 'blended';

export interface RankingWeights {
  ai: number;
  rating: number;
  popularity: number;
  recency: number;
}

export interface RankingOptions {
  mode: RankingMode;
  weights: RankingWeights;
  providerSort: ProviderRowSort;
}

export const DEFAULT_RANKING_MODE: RankingMode = 'ai';
export const DEFAULT_PROVIDER_ROW_SORT: ProviderRowSort = 'rank';
export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  ai: 60,
  rating: 25,
  popularity: 10,
  recency: 5,
};

export const RANKING_MODES: readonly RankingMode[] = ['ai', 'rating', 'popularity', 'blended'];
export const PROVIDER_ROW_SORTS: readonly ProviderRowSort[] = ['rank', 'ai', 'rating', 'blended'];

export interface PublicSavedProviderConfig {
  hasApiKey: boolean;
  apiKeyHint: string;
  baseUrl?: string;
  model?: string;
}

export interface PublicAiSettings {
  enabled: boolean;
  provider: AiProviderId;
  baseUrl: string;
  model: string;
  maxTitles: number;
  /** User instructions that steer classification and recommendation scores. */
  curationPrompt: string;
  /** Advanced full system prompt template with {{categories}}/{{criteria}} placeholders. */
  promptTemplate: string;
  temperature: number;
  topP: number;
  /** 0 = omit max_tokens and use the provider default. */
  maxOutputTokens: number;
  batchSize: number;
  timeoutMs: number;
  retryCooldownMs: number;
  unmatchedRetryCooldownMs: number;
  backgroundPaused: boolean;
  tokenSaver: boolean;
  dailyTokenBudget: number;
  rankingMode: RankingMode;
  rankingWeights: RankingWeights;
  providerRowSort: ProviderRowSort;
  hasApiKey: boolean;
  /** Where the key comes from: saved via this UI, or server environment. */
  apiKeySource: 'saved' | 'env' | 'none';
  apiKeyHint: string;
  active: boolean;
  /** Non-secret metadata for every provider saved previously (keeps keys/models when switching). */
  savedProviders?: Partial<Record<AiProviderId, PublicSavedProviderConfig>>;
}
