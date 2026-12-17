'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  PlugZap,
} from 'lucide-react';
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
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_CURATION_PROMPT,
  DEFAULT_DAILY_TOKEN_BUDGET,
  DEFAULT_LOCAL_BATCH_SIZE,
  DEFAULT_LOCAL_TIMEOUT_MS,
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
  isLocalProvider,
  PROVIDER_ROW_SORTS,
  RANKING_MODES,
  type AiModelOption,
  type AiProviderId,
  type ProviderRowSort,
  type PublicAiSettings,
  type RankingMode,
} from '@/lib/ai/providers';
import { cn } from '@/lib/utils';

export interface AiStatus {
  loaded: boolean;
  active: boolean;
  enabled: boolean;
  providerName: string;
}

interface AiSettingsPanelProps {
  onStatusChange?: (status: AiStatus) => void;
  onSaved?: () => void;
}

const PROMPT_PRESETS: { label: string; prompt: string }[] = [
  { label: 'Balanced', prompt: DEFAULT_CURATION_PROMPT },
  {
    label: 'Popular & mainstream',
    prompt:
      'Prioritize mainstream popularity on streaming services, strong provider rank and broad audience appeal; favor widely known recent titles.',
  },
  {
    label: 'High IMDb quality',
    prompt:
      'Prioritize high IMDb ratings, acclaimed, award-worthy titles and strong critical quality over raw popularity.',
  },
  {
    label: 'Fresh releases',
    prompt:
      'Strongly prioritize recent release years and newly trending titles while keeping IMDb ratings solid.',
  },
  {
    label: 'Hidden gems',
    prompt:
      'Prefer underrated, high-rated older or niche titles over blockbusters; avoid the most mainstream picks.',
  },
  {
    label: 'Family friendly',
    prompt:
      'Prefer family-friendly, all-ages titles with good ratings and broad appeal; avoid horror and violent crime.',
  },
];

const RANKING_MODE_LABELS: Record<RankingMode, string> = {
  ai: 'AI recommendation score',
  rating: 'IMDb rating',
  popularity: 'Popularity / JustWatch rank',
  blended: 'Blended weighted score',
};

const PROVIDER_SORT_LABELS: Record<ProviderRowSort, string> = {
  rank: 'Provider JustWatch rank',
  ai: 'AI recommendation score',
  rating: 'IMDb rating',
  blended: 'Blended weighted score',
};

const FIELD =
  'h-12 w-full rounded-xl border-2 border-ink/20 bg-paper-raised px-3.5 text-sm text-ink outline-none transition-colors placeholder:text-muted-foreground/80 hover:border-ink/35 focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:cursor-not-allowed disabled:opacity-50';

const ACTION =
  'inline-flex h-12 items-center justify-center gap-2 rounded-full border-2 border-ink px-5 text-sm font-semibold outline-none transition-colors duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:cursor-not-allowed disabled:opacity-50';

interface Message {
  kind: 'success' | 'error';
  text: string;
}

const normalizeUrl = (value: string) => value.trim().replace(/\/+$/, '');

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatModelLabel(option: AiModelOption): string {
  return option.free ? `${option.id} (free)` : option.id;
}

export function AiSettingsPanel({ onStatusChange, onSaved }: AiSettingsPanelProps) {
  const [settings, setSettings] = useState<PublicAiSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [enabled, setEnabled] = useState(true);
  const [provider, setProvider] = useState<AiProviderId>('openai');
  const [baseUrl, setBaseUrl] = useState(AI_PROVIDERS.openai.baseUrl);
  const [model, setModel] = useState(AI_PROVIDERS.openai.defaultModel);
  const [maxTitles, setMaxTitles] = useState('200');
  const [curationPrompt, setCurationPrompt] = useState(DEFAULT_CURATION_PROMPT);
  const [promptTemplate, setPromptTemplate] = useState(DEFAULT_PROMPT_TEMPLATE);
  const [temperature, setTemperature] = useState(String(DEFAULT_TEMPERATURE));
  const [topP, setTopP] = useState(String(DEFAULT_TOP_P));
  const [maxOutputTokens, setMaxOutputTokens] = useState(String(DEFAULT_MAX_OUTPUT_TOKENS));
  const [batchSize, setBatchSize] = useState(String(DEFAULT_AI_BATCH_SIZE));
  const [timeoutMs, setTimeoutMs] = useState(String(DEFAULT_AI_TIMEOUT_MS));
  const [retryCooldownMs, setRetryCooldownMs] = useState(String(DEFAULT_RETRY_COOLDOWN_MS));
  const [unmatchedRetryCooldownMs, setUnmatchedRetryCooldownMs] = useState(
    String(DEFAULT_UNMATCHED_RETRY_MS)
  );
  const [backgroundPaused, setBackgroundPaused] = useState(false);
  const [tokenSaver, setTokenSaver] = useState(DEFAULT_TOKEN_SAVER);
  const [dailyTokenBudget, setDailyTokenBudget] = useState(String(DEFAULT_DAILY_TOKEN_BUDGET));
  const [rankingMode, setRankingMode] = useState<RankingMode>(DEFAULT_RANKING_MODE);
  const [providerRowSort, setProviderRowSort] = useState<ProviderRowSort>(DEFAULT_PROVIDER_ROW_SORT);
  const [weightAi, setWeightAi] = useState(String(DEFAULT_RANKING_WEIGHTS.ai));
  const [weightRating, setWeightRating] = useState(String(DEFAULT_RANKING_WEIGHTS.rating));
  const [weightPopularity, setWeightPopularity] = useState(String(DEFAULT_RANKING_WEIGHTS.popularity));
  const [weightRecency, setWeightRecency] = useState(String(DEFAULT_RANKING_WEIGHTS.recency));
  const [reclassifyOnSave, setReclassifyOnSave] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearKey, setClearKey] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const [availableModels, setAvailableModels] = useState<AiModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);
  const modelsRequest = useRef(0);

  const preset = AI_PROVIDERS[provider];
  const savedProfileForSelected = settings?.savedProviders?.[provider];
  const isSelectedCurrentProvider = settings?.provider === provider;
  const hasSavedKeyForSelected = Boolean(
    savedProfileForSelected?.hasApiKey || (isSelectedCurrentProvider && settings?.hasApiKey)
  );
  const keySourceForSelected: 'saved' | 'env' | 'none' = savedProfileForSelected?.hasApiKey
    ? 'saved'
    : isSelectedCurrentProvider
      ? settings?.apiKeySource ?? 'none'
      : 'none';
  const keyHintForSelected =
    savedProfileForSelected?.apiKeyHint ||
    (isSelectedCurrentProvider ? settings?.apiKeyHint ?? '' : '');

  const loadModels = async (manual = false): Promise<void> => {
    const trimmedBase = normalizeUrl(baseUrl);
    if (!isValidHttpUrl(trimmedBase)) {
      setAvailableModels([]);
      setModelsError(manual ? 'Enter a valid base URL (http:// or https://) to load models.' : '');
      return;
    }
    const savedBaseForSelected = normalizeUrl(
      savedProfileForSelected?.baseUrl || preset.baseUrl || (isSelectedCurrentProvider ? settings?.baseUrl ?? '' : '')
    );
    const usingSavedKey =
      hasSavedKeyForSelected && !clearKey && savedBaseForSelected === trimmedBase;
    const requestKey = apiKey.trim();
    if (preset.requiresKey && !requestKey && !usingSavedKey) {
      setAvailableModels([]);
      setModelsError(manual ? `Add a ${preset.name} API key to list the available models.` : '');
      return;
    }

    const seq = ++modelsRequest.current;
    setModelsLoading(true);
    setModelsError('');
    try {
      const res = await fetch('/api/ai-config/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          baseUrl: trimmedBase,
          apiKey: requestKey || undefined,
          clearApiKey: clearKey ? true : undefined,
        }),
      });
      const data = (await res.json()) as { models?: AiModelOption[]; error?: string };
      if (seq !== modelsRequest.current) return;
      if (!res.ok || !data.models) {
        throw new Error(data.error ?? 'Could not load models from the provider.');
      }
      setAvailableModels(data.models);
      setCustomModelMode(false);
      if (data.models.length > 0) {
        setModel(current => {
          const trimmed = current.trim();
          return trimmed && data.models!.some(option => option.id === trimmed)
            ? trimmed
            : data.models![0].id;
        });
      }
    } catch (e) {
      if (seq !== modelsRequest.current) return;
      setAvailableModels([]);
      setModelsError(e instanceof Error ? e.message : 'Could not load models from the provider.');
    } finally {
      if (seq === modelsRequest.current) setModelsLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const apply = (next: PublicAiSettings) => {
      setSettings(next);
      setEnabled(next.enabled);
      setProvider(next.provider);
      setBaseUrl(next.baseUrl);
      setModel(next.model);
      setMaxTitles(String(next.maxTitles));
      setCurationPrompt(next.curationPrompt || DEFAULT_CURATION_PROMPT);
      setPromptTemplate(next.promptTemplate || DEFAULT_PROMPT_TEMPLATE);
      setTemperature(String(next.temperature));
      setTopP(String(next.topP));
      setMaxOutputTokens(String(next.maxOutputTokens));
      setBatchSize(String(next.batchSize));
      setTimeoutMs(String(next.timeoutMs));
      setRetryCooldownMs(String(next.retryCooldownMs));
      setUnmatchedRetryCooldownMs(String(next.unmatchedRetryCooldownMs));
      setBackgroundPaused(next.backgroundPaused);
      setTokenSaver(next.tokenSaver ?? DEFAULT_TOKEN_SAVER);
      setDailyTokenBudget(String(next.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET));
      setRankingMode(next.rankingMode);
      setProviderRowSort(next.providerRowSort);
      setWeightAi(String(next.rankingWeights?.ai ?? DEFAULT_RANKING_WEIGHTS.ai));
      setWeightRating(String(next.rankingWeights?.rating ?? DEFAULT_RANKING_WEIGHTS.rating));
      setWeightPopularity(String(next.rankingWeights?.popularity ?? DEFAULT_RANKING_WEIGHTS.popularity));
      setWeightRecency(String(next.rankingWeights?.recency ?? DEFAULT_RANKING_WEIGHTS.recency));
      setReclassifyOnSave(false);
      setApiKey('');
      setClearKey(false);
      setDirty(false);
    };

    (async () => {
      try {
        const res = await fetch('/api/ai-config', { cache: 'no-store' });
        const data = (await res.json()) as { settings?: PublicAiSettings; error?: string };
        if (!res.ok || !data.settings) throw new Error(data.error ?? 'Could not load AI settings.');
        if (!cancelled) apply(data.settings);
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : 'Could not load AI settings.');
          onStatusChange?.({ loaded: true, active: false, enabled: false, providerName: '' });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!settings) return;
    onStatusChange?.({
      loaded: true,
      active: settings.active,
      enabled: settings.enabled,
      providerName: AI_PROVIDERS[settings.provider].name,
    });
  }, [settings, onStatusChange]);

  // Fetch the provider's model list automatically once a key is entered (or
  // immediately for keyless providers like Ollama / custom local endpoints).
  // Wait for settings to load so a saved/env key can be reused server-side.
  useEffect(() => {
    if (loading || !settings) return;
    modelsRequest.current++;

    const trimmedBase = normalizeUrl(baseUrl);
    if (!isValidHttpUrl(trimmedBase)) {
      setAvailableModels([]);
      setModelsError('');
      setModelsLoading(false);
      return;
    }
    const savedBaseForSelected = normalizeUrl(
      savedProfileForSelected?.baseUrl || preset.baseUrl || (isSelectedCurrentProvider ? settings.baseUrl : '')
    );
    const usingSavedKey =
      hasSavedKeyForSelected && !clearKey && savedBaseForSelected === trimmedBase;
    const hasRequestKey = Boolean(apiKey.trim());
    if (preset.requiresKey && !hasRequestKey && !usingSavedKey) {
      setAvailableModels([]);
      setModelsError('');
      setModelsLoading(false);
      setCustomModelMode(false);
      return;
    }

    const timer = window.setTimeout(
      () => {
        void loadModels();
      },
      hasRequestKey ? 500 : 100
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, settings, provider, baseUrl, apiKey, clearKey, preset.requiresKey]);

  const touch = () => {
    setDirty(true);
    setMessage(null);
  };

  const chooseProvider = (id: AiProviderId) => {
    modelsRequest.current++;
    setAvailableModels([]);
    setModelsError('');
    setModelsLoading(false);
    setCustomModelMode(false);
    setProvider(id);
    setApiKey('');
    setClearKey(false);
    setShowKey(false);
    const next = AI_PROVIDERS[id];
    const savedProfile = settings?.savedProviders?.[id];
    if (id === 'custom') {
      if (savedProfile?.baseUrl || savedProfile?.model) {
        setBaseUrl(savedProfile.baseUrl ?? '');
        setModel(savedProfile.model ?? '');
      } else if (provider !== 'custom') {
        setBaseUrl('');
        setModel('');
      }
    } else {
      setBaseUrl(savedProfile?.baseUrl || next.baseUrl);
      setModel(savedProfile?.model || next.defaultModel);
    }
    if (isLocalProvider(id)) {
      if (Number(batchSize) > DEFAULT_LOCAL_BATCH_SIZE) {
        setBatchSize(String(DEFAULT_LOCAL_BATCH_SIZE));
      }
      if (Number(timeoutMs) < DEFAULT_LOCAL_TIMEOUT_MS) {
        setTimeoutMs(String(DEFAULT_LOCAL_TIMEOUT_MS));
      }
    } else if (isLocalProvider(provider)) {
      if (Number(batchSize) === DEFAULT_LOCAL_BATCH_SIZE) {
        setBatchSize(String(DEFAULT_AI_BATCH_SIZE));
      }
      if (Number(timeoutMs) === DEFAULT_LOCAL_TIMEOUT_MS) {
        setTimeoutMs(String(DEFAULT_AI_TIMEOUT_MS));
      }
    }
    touch();
  };

  const validate = (): string | null => {
    if (!model.trim()) return 'Enter a model name.';
    if (!baseUrl.trim()) return 'Enter the provider base URL.';
    try {
      const parsed = new URL(baseUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'Base URL must start with http:// or https://.';
      }
    } catch {
      return 'Enter a valid base URL.';
    }
    const n = Number(maxTitles);
    if (!Number.isInteger(n) || n < 1 || n > AI_MAX_TITLES_LIMIT) {
      return `Max titles must be a whole number between 1 and ${AI_MAX_TITLES_LIMIT}.`;
    }
    if (curationPrompt.trim().length > AI_CURATION_PROMPT_MAX) {
      return `Curation prompt cannot be longer than ${AI_CURATION_PROMPT_MAX} characters.`;
    }
    const temp = Number(temperature);
    if (!Number.isFinite(temp) || temp < 0 || temp > AI_TEMPERATURE_MAX) {
      return `Temperature must be a number between 0 and ${AI_TEMPERATURE_MAX}.`;
    }
    const batch = Number(batchSize);
    if (!Number.isInteger(batch) || batch < 1 || batch > AI_BATCH_SIZE_LIMIT) {
      return `Batch size must be a whole number between 1 and ${AI_BATCH_SIZE_LIMIT}.`;
    }
    const timeout = Number(timeoutMs);
    if (!Number.isInteger(timeout) || timeout < AI_TIMEOUT_MS_MIN || timeout > AI_TIMEOUT_MS_MAX) {
      return `Request timeout must be a whole number between ${AI_TIMEOUT_MS_MIN} and ${AI_TIMEOUT_MS_MAX} ms.`;
    }
    const p = Number(topP);
    if (!Number.isFinite(p) || p <= 0 || p > 1) {
      return 'Top-p must be a number greater than 0 and at most 1.';
    }
    const outTokens = Number(maxOutputTokens);
    if (!Number.isInteger(outTokens) || outTokens < 0 || outTokens > AI_MAX_OUTPUT_TOKENS_LIMIT) {
      return `Max output tokens must be a whole number between 0 and ${AI_MAX_OUTPUT_TOKENS_LIMIT}.`;
    }
    if (promptTemplate.trim().length > AI_PROMPT_TEMPLATE_MAX) {
      return `Prompt template cannot be longer than ${AI_PROMPT_TEMPLATE_MAX} characters.`;
    }
    for (const [label, value] of [
      ['Retry cooldown', retryCooldownMs],
      ['Unmatched retry cooldown', unmatchedRetryCooldownMs],
    ] as const) {
      const ms = Number(value);
      if (!Number.isInteger(ms) || ms < 0 || ms > AI_RETRY_COOLDOWN_MAX) {
        return `${label} must be a whole number between 0 and ${AI_RETRY_COOLDOWN_MAX} ms.`;
      }
    }
    const weights = [weightAi, weightRating, weightPopularity, weightRecency].map(Number);
    if (weights.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
      return 'Ranking weights must be numbers between 0 and 100.';
    }
    if (weights.reduce((sum, value) => sum + value, 0) <= 0) {
      return 'At least one ranking weight must be greater than 0.';
    }
    const budget = Number(dailyTokenBudget);
    if (!Number.isInteger(budget) || budget < 0 || budget > AI_DAILY_TOKEN_BUDGET_MAX) {
      return `Daily token budget must be a whole number between 0 and ${AI_DAILY_TOKEN_BUDGET_MAX}.`;
    }
    if (enabled && preset.requiresKey) {
      const keepsExistingKey = hasSavedKeyForSelected && !clearKey;
      if (!apiKey.trim() && !keepsExistingKey) {
        return `${preset.name} needs an API key. Add one or turn AI off to use the fallback classifier.`;
      }
    }
    return null;
  };

  const applySaved = (next: PublicAiSettings) => {
    setSettings(next);
    setEnabled(next.enabled);
    setProvider(next.provider);
    setBaseUrl(next.baseUrl);
    setModel(next.model);
    setMaxTitles(String(next.maxTitles));
    setCurationPrompt(next.curationPrompt || DEFAULT_CURATION_PROMPT);
    setPromptTemplate(next.promptTemplate || DEFAULT_PROMPT_TEMPLATE);
    setTemperature(String(next.temperature));
    setTopP(String(next.topP));
    setMaxOutputTokens(String(next.maxOutputTokens));
    setBatchSize(String(next.batchSize));
    setTimeoutMs(String(next.timeoutMs));
    setRetryCooldownMs(String(next.retryCooldownMs));
    setUnmatchedRetryCooldownMs(String(next.unmatchedRetryCooldownMs));
    setBackgroundPaused(next.backgroundPaused);
    setTokenSaver(next.tokenSaver ?? DEFAULT_TOKEN_SAVER);
    setDailyTokenBudget(String(next.dailyTokenBudget ?? DEFAULT_DAILY_TOKEN_BUDGET));
    setRankingMode(next.rankingMode);
    setProviderRowSort(next.providerRowSort);
    setWeightAi(String(next.rankingWeights?.ai ?? DEFAULT_RANKING_WEIGHTS.ai));
    setWeightRating(String(next.rankingWeights?.rating ?? DEFAULT_RANKING_WEIGHTS.rating));
    setWeightPopularity(String(next.rankingWeights?.popularity ?? DEFAULT_RANKING_WEIGHTS.popularity));
    setWeightRecency(String(next.rankingWeights?.recency ?? DEFAULT_RANKING_WEIGHTS.recency));
    setReclassifyOnSave(false);
    setApiKey('');
    setClearKey(false);
    setDirty(false);
    onSaved?.();
  };

  const persist = async (): Promise<PublicAiSettings | null> => {
    const clientError = validate();
    if (clientError) {
      setMessage({ kind: 'error', text: clientError });
      return null;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/ai-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled,
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          maxTitles: Number(maxTitles),
          curationPrompt: curationPrompt.trim() || DEFAULT_CURATION_PROMPT,
          promptTemplate: promptTemplate.trim() || DEFAULT_PROMPT_TEMPLATE,
          temperature: Number(temperature),
          topP: Number(topP),
          maxOutputTokens: Number(maxOutputTokens),
          batchSize: Number(batchSize),
          timeoutMs: Number(timeoutMs),
          retryCooldownMs: Number(retryCooldownMs),
          unmatchedRetryCooldownMs: Number(unmatchedRetryCooldownMs),
          backgroundPaused,
          tokenSaver,
          dailyTokenBudget: Number(dailyTokenBudget),
          rankingMode,
          providerRowSort,
          rankingWeights: {
            ai: Number(weightAi),
            rating: Number(weightRating),
            popularity: Number(weightPopularity),
            recency: Number(weightRecency),
          },
          reclassify: reclassifyOnSave || undefined,
          apiKey: apiKey.trim() || undefined,
          clearApiKey: clearKey ? true : undefined,
        }),
      });
      const data = (await res.json()) as { settings?: PublicAiSettings; error?: string };
      if (!res.ok || !data.settings) throw new Error(data.error ?? 'Could not save AI settings.');
      applySaved(data.settings);
      return data.settings;
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save AI settings.' });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const saved = await persist();
    if (!saved) return;
    setMessage({
      kind: 'success',
      text: saved.active
        ? `Saved. ${AI_PROVIDERS[saved.provider].name} is connected and will classify incoming titles.`
        : 'Saved. catalogAi will use the ratings and genre fallback.',
    });
  };

  const handleTest = async () => {
    setTesting(true);
    setMessage(null);
    try {
      if (dirty) {
        const saved = await persist();
        if (!saved) return;
      }
      const res = await fetch('/api/ai-config/test', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) {
        setMessage({ kind: 'success', text: data.message ?? 'Connection works.' });
      } else {
        setMessage({ kind: 'error', text: data.error ?? 'Connection test failed.' });
      }
    } catch {
      setMessage({ kind: 'error', text: 'Could not reach the local server to run the test.' });
    } finally {
      setTesting(false);
    }
  };

  const busy = saving || testing;
  const statusLabel = loading ? 'Checking' : settings?.active ? 'Connected' : 'Fallback mode';

  const modelInList = availableModels.some(option => option.id === model);
  const keyRequirementLabel = preset.requiresKey
    ? 'Required'
    : preset.id === 'ollama'
      ? 'No key needed'
      : 'Optional';

  const keyPlaceholder = () => {
    if (hasSavedKeyForSelected && keySourceForSelected === 'saved' && !clearKey) {
      return `Saved key (${keyHintForSelected}) - leave blank to keep`;
    }
    if (hasSavedKeyForSelected && keySourceForSelected === 'env') {
      return `Using server key (${keyHintForSelected}) - leave blank to keep`;
    }
    return preset.keyPlaceholder || 'API key';
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void handleSave();
      }}
      className="rounded-[2rem] border-2 border-ink bg-butter-soft p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Provider connection</p>
          <p className="mt-0.5 text-xs text-ink/65">
            {settings?.active
              ? `${AI_PROVIDERS[settings.provider].name} (${settings.model})`
              : 'Stored on this server, never in your install link.'}
          </p>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold',
            loading
              ? 'bg-sage text-ink'
              : settings?.active
                ? 'bg-forest text-paper'
                : 'border-2 border-ink/20 bg-paper-raised text-ink'
          )}
        >
          {loading ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : settings?.active ? (
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="size-3.5" aria-hidden="true" />
          )}
          {statusLabel}
        </span>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border-2 border-brick bg-brick-soft px-3.5 py-3 text-sm font-medium text-brick"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      <div className="my-4 h-0.5 bg-ink/10" />

      <div className="flex items-start justify-between gap-4">
        <div>
          <p id="ai-enabled-label" className="text-sm font-semibold">
            Use AI classification
          </p>
          <p className="mt-0.5 max-w-sm text-xs leading-relaxed text-ink/65">
            Off means the deterministic classifier reads IMDb genres, ratings and keywords instead.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="ai-enabled-label"
          onClick={() => {
            setEnabled(value => !value);
            touch();
          }}
          className={cn(
            'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink p-0.5 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
            enabled ? 'bg-ink' : 'bg-paper-raised'
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-5 rounded-full border-2 border-ink transition-transform duration-150',
              enabled ? 'translate-x-6 bg-tomato' : 'translate-x-0 bg-paper'
            )}
          />
        </button>
      </div>

      <div className="mt-5">
        <span className="text-sm font-semibold">Provider</span>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="AI provider">
          {Object.values(AI_PROVIDERS).map(option => {
            const active = provider === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => chooseProvider(option.id)}
                className={cn(
                  'flex min-h-12 flex-col items-start justify-center rounded-xl border-2 px-3 py-2 text-left outline-none transition-colors duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                  active
                    ? 'border-ink bg-ink text-paper'
                    : 'border-ink/15 bg-paper-raised hover:border-ink/40'
                )}
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span className="text-sm font-semibold leading-tight">{option.name}</span>
                  {settings?.savedProviders?.[option.id]?.hasApiKey && (
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide',
                        active ? 'bg-paper/20 text-paper' : 'bg-mint-soft text-forest'
                      )}
                    >
                      Saved
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    'mt-0.5 text-[11px] leading-tight',
                    active ? 'text-paper/70' : 'text-muted-foreground'
                  )}
                >
                  {option.tagline}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {provider === 'ollama' && (
          <div className="rounded-2xl border-2 border-ink/20 bg-mint-soft/70 p-4 text-xs text-ink sm:col-span-2">
            <p className="font-semibold">Recommended low-memory CPU models (no GPU needed)</p>
            <p className="mt-1 leading-relaxed text-ink/80">
              Use <code className="rounded bg-paper px-1.5 py-0.5 font-mono font-semibold">qwen2.5:1.5b</code>{' '}
              (~1 GB disk, ~2 GB RAM — best JSON accuracy on CPU) or{' '}
              <code className="rounded bg-paper px-1.5 py-0.5 font-mono font-semibold">qwen2.5:0.5b</code>{' '}
              (~400 MB disk, ~1 GB RAM — fastest on 1–2 GB RAM VPS). Local CPU models are automatically
              capped to 8 titles per batch with a 90s timeout and JSON object mode so they do not time out.
              Pull on your server with{' '}
              <code className="rounded bg-paper px-1.5 py-0.5 font-mono">ollama pull qwen2.5:1.5b</code>.
            </p>
          </div>
        )}

        <div className="sm:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="ai-api-key" className="text-sm font-semibold">
              API key
            </label>
            <span
              className={cn(
                'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                preset.requiresKey
                  ? 'border border-ink/15 bg-paper-raised text-ink/70'
                  : 'bg-mint-soft text-forest'
              )}
            >
              {keyRequirementLabel}
            </span>
          </div>
          <div className="relative mt-2">
            <KeyRound
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="ai-api-key"
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value);
                touch();
              }}
              placeholder={clearKey ? 'Saved key will be removed when you save' : keyPlaceholder()}
              autoComplete="off"
              spellCheck={false}
              disabled={clearKey}
              className={cn(FIELD, 'pl-10 pr-14 font-mono text-[13px]')}
            />
            <button
              type="button"
              onClick={() => setShowKey(value => !value)}
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              disabled={clearKey}
              className="absolute right-0.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-sage hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:opacity-40"
            >
              {showKey ? (
                <EyeOff className="size-4" aria-hidden="true" />
              ) : (
                <Eye className="size-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {clearKey ? (
              <p className="font-medium text-brick">
                The saved key will be removed when you save.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setClearKey(false);
                    touch();
                  }}
                  className="rounded-sm font-semibold underline underline-offset-2 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-cobalt"
                >
                  Keep it
                </button>
              </p>
            ) : hasSavedKeyForSelected && keySourceForSelected === 'saved' ? (
              <p>
                A key is saved on the server for {preset.name} ({keyHintForSelected}). Enter a new key to replace it, or{' '}
                <button
                  type="button"
                  onClick={() => {
                    setClearKey(true);
                    setApiKey('');
                    touch();
                  }}
                  className="rounded-sm font-semibold underline underline-offset-2 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-cobalt"
                >
                  remove it
                </button>
                .
              </p>
            ) : hasSavedKeyForSelected && keySourceForSelected === 'env' ? (
              <p>
                Using the server environment key ({keyHintForSelected}). Enter a key here to override it.
              </p>
            ) : preset.id === 'ollama' ? (
              <p>
                Ollama runs locally and needs no API key. Add one only if your endpoint sits behind an auth
                proxy.
              </p>
            ) : (
              <p>
                {preset.requiresKey
                  ? `Required for ${preset.name}. Paste the key from your provider dashboard to load its models.`
                  : `${preset.name} does not require a key. Add one only if your endpoint requires it.`}
              </p>
            )}
          </div>
        </div>

        <div className="min-w-0">
          <label htmlFor="ai-model" className="text-sm font-semibold">
            Model
          </label>

          <div className="mt-2 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              {availableModels.length > 0 && !customModelMode ? (
                <div className="relative">
                  <select
                    id="ai-model"
                    value={modelInList ? model : model.trim() ? model : (availableModels[0]?.id ?? '')}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === '__custom__') {
                        setCustomModelMode(true);
                        setModel('');
                      } else {
                        setModel(value);
                      }
                      touch();
                    }}
                    className={cn(FIELD, 'cursor-pointer appearance-none pr-11 font-mono text-[13px]')}
                  >
                    {!modelInList && model.trim() && <option value={model}>{model}</option>}
                    {availableModels.map(option => (
                      <option key={option.id} value={option.id}>
                        {formatModelLabel(option)}
                      </option>
                    ))}
                    <option value="__custom__">Other model...</option>
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-ink/60"
                    aria-hidden="true"
                  />
                </div>
              ) : (
                <>
                  <input
                    id="ai-model"
                    type="text"
                    value={model}
                    onChange={(event) => {
                      setModel(event.target.value);
                      touch();
                    }}
                    list="ai-model-suggestions"
                    placeholder={
                      preset.defaultModel ||
                      (preset.requiresKey ? 'Enter key or type a model name' : 'Enter a model name')
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className={cn(FIELD, 'font-mono text-[13px]')}
                  />
                  <datalist id="ai-model-suggestions">
                    {(availableModels.length > 0
                      ? availableModels.map(option => option.id)
                      : preset.models
                    ).map(name => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadModels(true)}
              disabled={modelsLoading || loading}
              aria-label="Refresh models"
              title="Refresh models"
              className="inline-flex size-12 shrink-0 items-center justify-center rounded-xl border-2 border-ink/20 bg-paper-raised text-ink outline-none transition-colors hover:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={cn('size-4', modelsLoading && 'animate-spin')}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="mt-1.5 text-xs leading-relaxed">
            {modelsLoading ? (
              <p className="text-muted-foreground">Loading models from {preset.name}...</p>
            ) : modelsError ? (
              <p className="flex items-start gap-1.5 text-brick">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{modelsError} You can still type a model name manually.</span>
              </p>
            ) : availableModels.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                <span>
                  {provider === 'openrouter'
                    ? `${availableModels.length} models loaded, ${availableModels.filter(option => option.free).length} free listed first.`
                    : `${availableModels.length} models loaded from ${preset.name}.`}
                </span>
                {customModelMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomModelMode(false);
                      if (!modelInList) setModel(availableModels[0]?.id ?? '');
                      touch();
                    }}
                    className="rounded-sm font-semibold text-ink underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-cobalt"
                  >
                    Pick from list
                  </button>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">
                {preset.requiresKey
                  ? `Available models load automatically after you enter an API key.${preset.models.length > 0 ? ` Suggested: ${preset.models.slice(0, 2).join(', ')}.` : ''}`
                  : preset.models.length > 0
                    ? `Suggested: ${preset.models.slice(0, 2).join(', ')}.`
                    : 'Any model name your endpoint serves.'}
              </p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="ai-max-titles" className="text-sm font-semibold">
            Max titles per pass
          </label>
          <input
            id="ai-max-titles"
            type="number"
            min={1}
            max={AI_MAX_TITLES_LIMIT}
            step={1}
            value={maxTitles}
            onChange={(event) => {
              setMaxTitles(event.target.value);
              touch();
            }}
            className={cn(FIELD, 'mt-2')}
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            Cap on titles sent to the model each classification pass.
          </p>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="ai-base-url" className="text-sm font-semibold">
            Base URL
          </label>
          <input
            id="ai-base-url"
            type="url"
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              touch();
            }}
            placeholder="https://api.openai.com/v1"
            autoComplete="off"
            spellCheck={false}
            className={cn(FIELD, 'mt-2 font-mono text-[13px]')}
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            {/generativelanguage\.googleapis\.com\/v1beta\/interactions$/i.test(baseUrl)
              ? 'Google AI Studio Interactions API (?key=...). Supports models/gemini-4-hydrogen and low thinking_level.'
              : /generativelanguage\.googleapis\.com\/v1beta$/i.test(baseUrl)
                ? 'Google Gemini native v1beta generateContent API (?key=...).'
                : 'OpenAI-compatible endpoint. Requests are sent to /chat/completions.'}
          </p>
        </div>

        <div className="sm:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="ai-curation-prompt" className="text-sm font-semibold">
              AI curation prompt
            </label>
            <button
              type="button"
              onClick={() => {
                setCurationPrompt(DEFAULT_CURATION_PROMPT);
                touch();
              }}
              className="rounded-sm text-xs font-semibold text-ink/70 underline underline-offset-2 outline-none transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt"
            >
              Reset to default
            </button>
          </div>
          <textarea
            id="ai-curation-prompt"
            rows={3}
            maxLength={AI_CURATION_PROMPT_MAX}
            value={curationPrompt}
            onChange={(event) => {
              setCurationPrompt(event.target.value);
              touch();
            }}
            placeholder={DEFAULT_CURATION_PROMPT}
            className={cn(FIELD, 'mt-2 h-auto min-h-24 resize-y py-3 text-[13px] leading-relaxed')}
          />
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            Tell the AI how to rank and classify recommendations: popularity, IMDb rating, recency, genres to
            prefer or avoid, etc. The category list and JSON response format are appended automatically.
          </p>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {PROMPT_PRESETS.map(preset => {
              const active = curationPrompt.trim() === preset.prompt;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setCurationPrompt(preset.prompt);
                    touch();
                  }}
                  className={cn(
                    'rounded-full border-2 px-3 py-1.5 text-[11px] font-semibold outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                    active
                      ? 'border-ink bg-ink text-paper'
                      : 'border-ink/15 bg-paper-raised text-ink hover:border-ink/40'
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <details className="mt-4 rounded-xl border-2 border-ink/10 bg-paper-raised/70 p-3.5">
            <summary className="cursor-pointer text-xs font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt">
              Advanced system prompt template
            </summary>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-2">
              <p className="max-w-xl text-[11px] leading-relaxed text-muted-foreground">
                Full prompt override. Placeholders <span className="font-mono">{'{{categories}}'}</span> and{' '}
                <span className="font-mono">{'{{criteria}}'}</span> are replaced automatically. Keep the JSON
                output instructions if you want reliable parsing.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPromptTemplate(DEFAULT_PROMPT_TEMPLATE);
                  touch();
                }}
                className="shrink-0 rounded-sm text-[11px] font-semibold underline underline-offset-2 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-cobalt"
              >
                Reset template
              </button>
            </div>
            <textarea
              id="ai-prompt-template"
              rows={6}
              maxLength={AI_PROMPT_TEMPLATE_MAX}
              value={promptTemplate}
              onChange={(event) => {
                setPromptTemplate(event.target.value);
                touch();
              }}
              placeholder={DEFAULT_PROMPT_TEMPLATE}
              className={cn(
                FIELD,
                'mt-2 h-auto min-h-36 resize-y py-3 font-mono text-[11px] leading-relaxed'
              )}
            />
          </details>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <div className="rounded-xl border-2 border-ink/10 bg-paper-raised/70 p-4">
            <p className="text-xs font-semibold">Generation settings</p>
            <div className="mt-3 grid gap-4 border-t border-ink/10 pt-3 sm:grid-cols-2">
              <div className="flex items-start justify-between gap-3 rounded-xl border border-ink/10 bg-paper p-3">
                <div>
                  <p id="ai-token-saver-label" className="text-xs font-semibold">
                    Token saver mode
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    Uses compact pipe-delimited batches (30+/batch on cloud), disables thinking tokens on
                    Gemini, and caps output length without skipping AI recommendations.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tokenSaver}
                  aria-labelledby="ai-token-saver-label"
                  onClick={() => {
                    setTokenSaver(value => !value);
                    touch();
                  }}
                  className={cn(
                    'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink p-0.5 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                    tokenSaver ? 'bg-ink' : 'bg-paper-raised'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-5 rounded-full border-2 border-ink transition-transform duration-150',
                      tokenSaver ? 'translate-x-6 bg-mint' : 'translate-x-0 bg-paper'
                    )}
                  />
                </button>
              </div>

              <div>
                <label htmlFor="ai-daily-token-budget" className="text-xs font-semibold">
                  Daily token budget
                </label>
                <input
                  id="ai-daily-token-budget"
                  type="number"
                  min={0}
                  max={AI_DAILY_TOKEN_BUDGET_MAX}
                  step={5000}
                  value={dailyTokenBudget}
                  onChange={(event) => {
                    setDailyTokenBudget(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Worker pauses automatically once daily tokens reach this cap (0 = unlimited).
                </p>
              </div>
            </div>

            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ai-temperature" className="text-xs font-semibold">
                  Temperature
                </label>
                <input
                  id="ai-temperature"
                  type="number"
                  min={0}
                  max={AI_TEMPERATURE_MAX}
                  step={0.1}
                  value={temperature}
                  onChange={(event) => {
                    setTemperature(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">0 deterministic; 0.2 recommended.</p>
              </div>
              <div>
                <label htmlFor="ai-top-p" className="text-xs font-semibold">
                  Top-p
                </label>
                <input
                  id="ai-top-p"
                  type="number"
                  min={0.01}
                  max={1}
                  step={0.05}
                  value={topP}
                  onChange={(event) => {
                    setTopP(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">Nucleus sampling, 0.01–1.</p>
              </div>
              <div>
                <label htmlFor="ai-max-output-tokens" className="text-xs font-semibold">
                  Max output tokens
                </label>
                <input
                  id="ai-max-output-tokens"
                  type="number"
                  min={0}
                  max={AI_MAX_OUTPUT_TOKENS_LIMIT}
                  step={64}
                  value={maxOutputTokens}
                  onChange={(event) => {
                    setMaxOutputTokens(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">0 = provider default.</p>
              </div>
              <div>
                <label htmlFor="ai-batch-size" className="text-xs font-semibold">
                  Batch size
                </label>
                <input
                  id="ai-batch-size"
                  type="number"
                  min={1}
                  max={AI_BATCH_SIZE_LIMIT}
                  step={1}
                  value={batchSize}
                  onChange={(event) => {
                    setBatchSize(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">Titles per request, 1–{AI_BATCH_SIZE_LIMIT}.</p>
              </div>
              <div>
                <label htmlFor="ai-timeout-ms" className="text-xs font-semibold">
                  Request timeout (ms)
                </label>
                <input
                  id="ai-timeout-ms"
                  type="number"
                  min={AI_TIMEOUT_MS_MIN}
                  max={AI_TIMEOUT_MS_MAX}
                  step={1000}
                  value={timeoutMs}
                  onChange={(event) => {
                    setTimeoutMs(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  {AI_TIMEOUT_MS_MIN}–{AI_TIMEOUT_MS_MAX} ms per batch.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border-2 border-ink/10 bg-paper-raised/70 p-4">
            <p className="text-xs font-semibold">Ranking control</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Choose how AI Recommended rows and per-provider rows are ordered.
            </p>
            <div className="mt-3 grid gap-4 border-t border-ink/10 pt-3 sm:grid-cols-2">
              <div className="flex items-start justify-between gap-3 rounded-xl border border-ink/10 bg-paper p-3">
                <div>
                  <p id="ai-token-saver-label" className="text-xs font-semibold">
                    Token saver mode
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    Uses compact pipe-delimited batches (30+/batch on cloud), disables thinking tokens on
                    Gemini, and caps output length without skipping AI recommendations.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tokenSaver}
                  aria-labelledby="ai-token-saver-label"
                  onClick={() => {
                    setTokenSaver(value => !value);
                    touch();
                  }}
                  className={cn(
                    'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink p-0.5 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                    tokenSaver ? 'bg-ink' : 'bg-paper-raised'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-5 rounded-full border-2 border-ink transition-transform duration-150',
                      tokenSaver ? 'translate-x-6 bg-mint' : 'translate-x-0 bg-paper'
                    )}
                  />
                </button>
              </div>

              <div>
                <label htmlFor="ai-daily-token-budget" className="text-xs font-semibold">
                  Daily token budget
                </label>
                <input
                  id="ai-daily-token-budget"
                  type="number"
                  min={0}
                  max={AI_DAILY_TOKEN_BUDGET_MAX}
                  step={5000}
                  value={dailyTokenBudget}
                  onChange={(event) => {
                    setDailyTokenBudget(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Worker pauses automatically once daily tokens reach this cap (0 = unlimited).
                </p>
              </div>
            </div>

            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ai-ranking-mode" className="text-xs font-semibold">
                  AI Recommended row sorting
                </label>
                <div className="relative mt-2">
                  <select
                    id="ai-ranking-mode"
                    value={rankingMode}
                    onChange={(event) => {
                      setRankingMode(event.target.value as RankingMode);
                      touch();
                    }}
                    className={cn(FIELD, 'h-11 cursor-pointer appearance-none pr-10 text-[13px]')}
                  >
                    {RANKING_MODES.map(mode => (
                      <option key={mode} value={mode}>
                        {RANKING_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-ink/60"
                    aria-hidden="true"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="ai-provider-sort" className="text-xs font-semibold">
                  Provider rows sorting
                </label>
                <div className="relative mt-2">
                  <select
                    id="ai-provider-sort"
                    value={providerRowSort}
                    onChange={(event) => {
                      setProviderRowSort(event.target.value as ProviderRowSort);
                      touch();
                    }}
                    className={cn(FIELD, 'h-11 cursor-pointer appearance-none pr-10 text-[13px]')}
                  >
                    {PROVIDER_ROW_SORTS.map(sort => (
                      <option key={sort} value={sort}>
                        {PROVIDER_SORT_LABELS[sort]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-ink/60"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>
            <p className="mt-4 text-[11px] font-semibold">Blended weights (0–100)</p>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ['AI score', weightAi, setWeightAi],
                  ['IMDb rating', weightRating, setWeightRating],
                  ['Popularity', weightPopularity, setWeightPopularity],
                  ['Recency', weightRecency, setWeightRecency],
                ] as const
              ).map(([label, value, setter]) => (
                <label key={label} className="flex flex-col gap-1.5 text-[11px] font-semibold">
                  {label}
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={value}
                    onChange={(event) => {
                      setter(event.target.value);
                      touch();
                    }}
                    className={cn(FIELD, 'h-11')}
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Used when sorting is set to Blended. Weights are normalized automatically and must total above 0.
            </p>
          </div>
          </div>

          <div className="mt-4 rounded-xl border-2 border-ink/10 bg-paper-raised/70 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p id="ai-bg-worker-label" className="text-xs font-semibold">
                  Background AI worker
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  {backgroundPaused
                    ? 'Paused — queued titles wait until you resume.'
                    : 'Running — queued titles are classified in the background.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!backgroundPaused}
                aria-labelledby="ai-bg-worker-label"
                onClick={() => {
                  setBackgroundPaused(value => !value);
                  touch();
                }}
                className={cn(
                  'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink p-0.5 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                  !backgroundPaused ? 'bg-ink' : 'bg-paper'
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-5 rounded-full border-2 border-ink transition-transform duration-150',
                    !backgroundPaused ? 'translate-x-6 bg-tomato' : 'translate-x-0 bg-paper'
                  )}
                />
              </button>
            </div>
            <div className="mt-3 grid gap-4 border-t border-ink/10 pt-3 sm:grid-cols-2">
              <div className="flex items-start justify-between gap-3 rounded-xl border border-ink/10 bg-paper p-3">
                <div>
                  <p id="ai-token-saver-label" className="text-xs font-semibold">
                    Token saver mode
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                    Uses compact pipe-delimited batches (30+/batch on cloud), disables thinking tokens on
                    Gemini, and caps output length without skipping AI recommendations.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tokenSaver}
                  aria-labelledby="ai-token-saver-label"
                  onClick={() => {
                    setTokenSaver(value => !value);
                    touch();
                  }}
                  className={cn(
                    'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-ink p-0.5 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                    tokenSaver ? 'bg-ink' : 'bg-paper-raised'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-5 rounded-full border-2 border-ink transition-transform duration-150',
                      tokenSaver ? 'translate-x-6 bg-mint' : 'translate-x-0 bg-paper'
                    )}
                  />
                </button>
              </div>

              <div>
                <label htmlFor="ai-daily-token-budget" className="text-xs font-semibold">
                  Daily token budget
                </label>
                <input
                  id="ai-daily-token-budget"
                  type="number"
                  min={0}
                  max={AI_DAILY_TOKEN_BUDGET_MAX}
                  step={5000}
                  value={dailyTokenBudget}
                  onChange={(event) => {
                    setDailyTokenBudget(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Worker pauses automatically once daily tokens reach this cap (0 = unlimited).
                </p>
              </div>
            </div>

            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ai-retry-cooldown" className="text-xs font-semibold">
                  Retry cooldown after failure (ms)
                </label>
                <input
                  id="ai-retry-cooldown"
                  type="number"
                  min={0}
                  max={AI_RETRY_COOLDOWN_MAX}
                  step={1000}
                  value={retryCooldownMs}
                  onChange={(event) => {
                    setRetryCooldownMs(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">0–{AI_RETRY_COOLDOWN_MAX} ms.</p>
              </div>
              <div>
                <label htmlFor="ai-unmatched-retry" className="text-xs font-semibold">
                  Unmatched reply cooldown (ms)
                </label>
                <input
                  id="ai-unmatched-retry"
                  type="number"
                  min={0}
                  max={AI_RETRY_COOLDOWN_MAX}
                  step={60000}
                  value={unmatchedRetryCooldownMs}
                  onChange={(event) => {
                    setUnmatchedRetryCooldownMs(event.target.value);
                    touch();
                  }}
                  className={cn(FIELD, 'mt-2 h-11')}
                />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Longest wait before re-sending titles missing from a reply.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <label className="mt-5 flex items-start gap-2.5 rounded-xl border-2 border-ink/10 bg-paper-raised/70 p-3.5 text-xs">
        <input
          type="checkbox"
          checked={reclassifyOnSave}
          onChange={(event) => {
            setReclassifyOnSave(event.target.checked);
            touch();
          }}
          className="mt-0.5 size-4 accent-ink"
        />
        <span>
          <span className="font-semibold">Reclassify all cached titles after saving</span>
          <span className="mt-0.5 block leading-relaxed text-muted-foreground">
            Clears cached AI categories/scores and sends every title to the model again with these settings.
            Leave off to keep existing AI recommendations across provider or model switches and classify only
            new or missing titles in the background.
          </span>
        </span>
      </label>

      <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
        <button
          type="submit"
          disabled={busy || loading || !settings}
          className={cn(ACTION, 'bg-ink text-paper hover:bg-tomato hover:text-ink')}
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="size-4" aria-hidden="true" />
          )}
          {saving ? 'Saving...' : 'Save AI settings'}
        </button>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={busy || loading || !settings}
          className={cn(ACTION, 'bg-paper-raised text-ink hover:bg-ink hover:text-paper')}
        >
          {testing ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <PlugZap className="size-4" aria-hidden="true" />
          )}
          {testing ? 'Testing...' : 'Test connection'}
        </button>
      </div>

      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'mt-3 flex items-start gap-2 rounded-xl border-2 px-3.5 py-3 text-sm font-medium',
            message.kind === 'error'
              ? 'border-brick bg-brick-soft text-brick'
              : 'border-forest bg-mint-soft text-forest'
          )}
        >
          {message.kind === 'error' ? (
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-ink/65">
        <KeyRound className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Your key is stored in <span className="font-mono text-[11px]">cache/ai-settings.json</span> on this server
          and is never written into the install URL, manifest, or catalog output.
        </span>
      </p>
    </form>
  );
}
