'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { AiSettingsPanel } from '@/components/ai-settings-panel';
import { SiteHeader } from '@/components/site-header';
import { CATEGORIES } from '@/lib/ai/taxonomy';
import { getProfile } from '@/lib/profiles';
import { PROVIDERS } from '@/lib/providers';
import { cn } from '@/lib/utils';

type RowKind = 'picks' | 'provider' | 'profile' | 'trending' | 'top' | 'genre' | 'unknown';
type RowSource = 'ai' | 'mixed' | 'classifier' | 'ratings' | 'empty';

interface CatalogEvent {
  ts: number;
  catalogId: string;
  type: 'movie' | 'series';
  country: string;
  providers: string[];
  rowKind: RowKind;
  source: RowSource;
  itemCount: number;
  totalItems?: number;
  skip?: number;
  aiCount: number;
  classifierCount: number;
  aiActive: boolean;
  provider?: string;
  model?: string;
  durationMs: number;
  error?: string;
}

interface LlmEvent {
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
  prompt?: string;
  criteria?: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  batchSize?: number;
  input?: { id: string; name: string; type?: string; rating?: number; genres?: string[] }[];
  output?: { id: string; name?: string; categories: string[]; score?: number }[];
  rawOutput?: string;
}

interface Overview {
  generatedAt: number;
  startedAt: number;
  ai: {
    enabled: boolean;
    active: boolean;
    provider: string;
    providerName: string;
    model: string;
    baseUrl: string;
    maxTitles: number;
    curationPrompt: string;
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
    rankingMode: string;
    rankingWeights: { ai: number; rating: number; popularity: number; recency: number };
    providerRowSort: string;
    hasApiKey: boolean;
    apiKeySource: 'saved' | 'env' | 'none';
    apiKeyHint: string;
    requiresKey: boolean;
  };
  classifications: { total: number; llm: number; classifier: number };
  indexStats?: {
    scoredTitles: number;
    avgScore: number | null;
    topCategories: { category: string; count: number }[];
    poolTitles: number;
    uniquePoolTitles: number;
    providerScopes: number;
    countries: number;
  };
  catalogStats?: {
    sampleSize: number;
    avgLatencyMs: number;
    avgItemsPerRequest: number;
    sources: Record<RowSource, number>;
  };
  worker: { queued: number; running: boolean; pendingRetry: number };
  aiPolicy?: {
    overloadLevel: number;
    cooldownUntil: number;
    lastErrorKind?: 'overload' | 'rate_limit' | 'timeout' | 'auth' | 'billing' | 'error';
    lastErrorMessage?: string;
    effectiveBatchSize: number;
    effectiveGapMs: number;
  };
  refreshingPools?: boolean;
  totals: {
    catalogRequests: number;
    catalogErrors: number;
    itemsServed: number;
    llmCalls: number;
    llmSuccesses: number;
    llmFailures: number;
  };
  tokens?: {
    prompt: number;
    completion: number;
    total: number;
    daily: number;
    dailyDate: string;
  };
  recentCatalogs: CatalogEvent[];
  recentLlm: LlmEvent[];
}

type SessionMode = 'env' | 'stored' | 'setup';

const FIELD =
  'h-12 w-full rounded-xl border-2 border-ink/20 bg-paper px-3.5 text-sm text-ink outline-none transition-colors placeholder:text-muted-foreground/80 hover:border-ink/35 focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt';

const SOURCE_META: Record<RowSource, { label: string; className: string }> = {
  ai: { label: 'AI', className: 'bg-tomato text-ink' },
  mixed: { label: 'AI + fallback', className: 'bg-butter text-ink' },
  classifier: { label: 'Fallback', className: 'bg-sage text-ink' },
  ratings: { label: 'Rankings + ratings', className: 'bg-cobalt text-paper' },
  empty: { label: 'No items', className: 'border border-ink/15 bg-paper text-muted-foreground' },
};

function formatDurationShort(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`;
  return `${Math.round(ms)} ms`;
}

function parseErrorBadge(error: string): { code: string; message: string } {
  const httpMatch = error.match(/^(?:LLM\s+)?(HTTP\s+\d{3})\s*:\s*([\s\S]+)$/i);
  if (httpMatch) {
    return { code: httpMatch[1].toUpperCase(), message: httpMatch[2].trim() };
  }
  if (/timeout|aborted/i.test(error)) return { code: 'TIMEOUT', message: error };
  return { code: 'ERROR', message: error };
}

function catalogStrategyLabel(event: CatalogEvent): string {
  if (event.rowKind === 'provider') return 'Provider rank + IMDb rating';
  if (event.rowKind === 'trending' || event.rowKind === 'top') return 'JustWatch rank + IMDb rating';
  if (event.rowKind === 'profile') {
    return event.aiCount > 0 ? 'AI critical acclaim + IMDb' : 'Built-in profile';
  }
  if (event.source === 'classifier') return 'Fallback heuristic classifier';
  if (event.source === 'ai') return 'AI critical acclaim + IMDb';
  if (event.source === 'mixed') return `${event.aiCount} AI / ${event.classifierCount} fallback`;
  return 'JustWatch rank + IMDb rating';
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function catalogLabel(catalogId: string, type: 'movie' | 'series'): string {
  const typeLabel = type === 'movie' ? 'Movies' : 'Series';
  if (catalogId === 'ai-picks') return `AI Recommended ${typeLabel}`;
  if (catalogId.startsWith('ai-provider-')) {
    const providerId = catalogId.slice('ai-provider-'.length);
    const provider = Object.hasOwn(PROVIDERS, providerId) ? PROVIDERS[providerId] : null;
    return `${provider?.name ?? providerId} ${typeLabel}`;
  }
  if (catalogId.startsWith('profile-')) {
    const profile = getProfile(catalogId.slice('profile-'.length));
    return `${profile?.name ?? catalogId.slice('profile-'.length)} ${typeLabel}`;
  }
  if (catalogId === 'ai-trending') return `Trending ${typeLabel}`;
  if (catalogId === 'ai-top') return `Top ${typeLabel}`;
  if (catalogId.startsWith('ai-')) {
    const slug = catalogId.slice(3);
    const category =
      CATEGORIES.find(
        name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === slug
      ) ?? slug;
    return `${category} ${typeLabel}`;
  }
  return `${catalogId} (${type})`;
}

function SourceBadge({ source }: { source: RowSource }) {
  const meta = SOURCE_META[source];
  return (
    <span className={cn('inline-flex shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold', meta.className)}>
      {meta.label}
    </span>
  );
}

export default function DashboardPage() {
  const [session, setSession] = useState<{
    loading: boolean;
    authenticated: boolean;
    mode: SessionMode | null;
  }>({ loading: true, authenticated: false, mode: null });
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState('');
  const [refreshNotice, setRefreshNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [invokingAi, setInvokingAi] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [tab, setTab] = useState<'overview' | 'controls' | 'activity'>('overview');
  const [criteriaExpanded, setCriteriaExpanded] = useState(false);
  const [activityFilter, setActivityFilter] = useState<'all' | 'ai' | 'fallback' | 'failed'>('all');
  const [activityQuery, setActivityQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== 'activity' || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab]);

  useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (hash === 'ai-controls' || hash === 'controls') setTab('controls');
      else if (hash === 'activity') setTab('activity');
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, []);

  const selectTab = (next: 'overview' | 'controls' | 'activity') => {
    setTab(next);
    const hash = next === 'controls' ? '#ai-controls' : next === 'activity' ? '#activity' : '#overview';
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
  };

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`/api/dashboard/overview?t=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.status === 401) {
        setSession(current => ({ ...current, authenticated: false }));
        return;
      }
      const data = (await res.json()) as Overview & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not load dashboard data.');
      setOverview(data);
      setOverviewError('');
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setOverviewError('Refresh timed out after 10 seconds.');
      } else {
        setOverviewError(e instanceof Error ? e.message : 'Could not load dashboard data.');
      }
    } finally {
      window.clearTimeout(timer);
      if (!silent) setRefreshing(false);
    }
  }, []);

  const invokeRefresh = useCallback(async (refreshCatalogs = true) => {
    if (refreshCatalogs) setRefreshing(true);
    else setInvokingAi(true);
    setOverviewError('');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch('/api/dashboard/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshCatalogs }),
        signal: controller.signal,
      });
      if (res.status === 401) {
        setSession(current => ({ ...current, authenticated: false }));
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        aiActive?: boolean;
        backgroundPaused?: boolean;
        queued?: number;
        running?: boolean;
        seededPoolCount?: number;
        refreshingPools?: boolean;
        throttledPools?: boolean;
        pausedForAiOverload?: boolean;
        nextPoolRefreshInSec?: number;
        overview?: Overview;
      };
      if (!res.ok) throw new Error(data.error ?? 'Could not refresh and invoke AI.');
      if (data.overview) setOverview(data.overview);
      window.setTimeout(() => void loadOverview(true), 1200);

      const poolThrottleSuffix = data.pausedForAiOverload
        ? ` Upstream list fetching is paused while AI recovers (${data.nextPoolRefreshInSec ?? 60}s cooldown) so demand spikes settle.`
        : data.throttledPools
          ? ` Streaming lists were refreshed recently (next upstream check in ${data.nextPoolRefreshInSec ?? 60}s to respect rate limits).`
          : '';

      if (!data.aiActive) {
        setRefreshNotice(
          refreshCatalogs
            ? data.throttledPools
              ? `Streaming lists were refreshed recently; next upstream check in ${data.nextPoolRefreshInSec ?? 60}s. Connect an AI provider in AI controls to organize titles.`
              : 'Catalog lists are refreshing in the background. Connect an AI provider in AI controls to organize titles with AI.'
            : 'Connect or enable an AI provider in AI controls before running AI.'
        );
      } else if (data.backgroundPaused) {
        setRefreshNotice(
          refreshCatalogs
            ? `Catalog lists checked, but the background AI worker is paused in AI controls.${poolThrottleSuffix}`
            : 'Background AI worker is paused. Unpause it in AI controls to start processing.'
        );
      } else if (data.pausedForAiOverload) {
        setRefreshNotice(
          `AI provider is currently in temporary cooldown (~${data.nextPoolRefreshInSec ?? 60}s left). Upstream movie fetches paused automatically; cached batches will resume with smaller batch size & wider pacing.`
        );
      } else if ((data.queued ?? 0) > 0 || data.running) {
        setRefreshNotice(
          refreshCatalogs
            ? `Background AI started (${data.queued ?? 0} queued).${poolThrottleSuffix || ' Checking streaming lists for new titles with rate-limit spacing.'}`
            : `Background AI started (${data.queued ?? 0} titles queued).`
        );
      } else {
        setRefreshNotice(
          refreshCatalogs
            ? data.throttledPools
              ? `All cached titles are organized.${poolThrottleSuffix}`
              : `Checking streaming providers for newly updated lists (${data.seededPoolCount ?? 0} cached titles already checked).`
            : 'All currently cached titles are already organized by AI.'
        );
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setOverviewError('Refresh timed out after 15 seconds.');
      } else {
        setOverviewError(e instanceof Error ? e.message : 'Could not refresh and invoke AI.');
      }
    } finally {
      window.clearTimeout(timer);
      setRefreshing(false);
      setInvokingAi(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/dashboard/session', { cache: 'no-store' });
        const data = (await res.json()) as { authenticated?: boolean; mode?: SessionMode };
        if (cancelled) return;
        const authenticated = Boolean(data.authenticated);
        setSession({ loading: false, authenticated, mode: data.mode ?? null });
        if (authenticated) void loadOverview(true);
      } catch {
        if (!cancelled) {
          setSession({ loading: false, authenticated: false, mode: null });
          setAuthError('Could not reach the dashboard API.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadOverview]);

  const backgroundBusy = Boolean(
    overview &&
      (overview.worker.running ||
        overview.worker.queued > 0 ||
        overview.worker.pendingRetry > 0 ||
        overview.refreshingPools)
  );

  // Real-time Server-Sent Events stream while authenticated.
  useEffect(() => {
    if (!session.authenticated || typeof EventSource === 'undefined') {
      setLiveConnected(false);
      return;
    }
    const source = new EventSource('/api/dashboard/stream');
    source.addEventListener('open', () => setLiveConnected(true));
    source.addEventListener('overview', (event) => {
      try {
        const data = JSON.parse((event as MessageEvent<string>).data) as Overview;
        setOverview(data);
        setOverviewError('');
        setLiveConnected(true);
      } catch {
        // Ignore malformed SSE payload.
      }
    });
    source.addEventListener('error', () => {
      setLiveConnected(false);
    });
    return () => {
      source.close();
      setLiveConnected(false);
    };
  }, [session.authenticated]);

  // Fallback polling when SSE is unavailable, plus immediate refresh on tab focus.
  useEffect(() => {
    if (!session.authenticated) return;
    const onFocus = () => {
      if (document.visibilityState === 'visible') void loadOverview(true);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    if (liveConnected && !backgroundBusy) {
      return () => {
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onFocus);
      };
    }
    const intervalMs = backgroundBusy ? 2500 : 10000;
    const id = window.setInterval(() => {
      void loadOverview(true);
    }, intervalMs);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [session.authenticated, loadOverview, backgroundBusy, liveConnected]);

  const handleAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError('');
    if (session.mode !== 'env' && session.mode !== 'setup') {
      setAuthError('Dashboard authentication is not ready. Reload the page.');
      return;
    }
    if (session.mode === 'setup') {
      if (password.length < 6) {
        setAuthError('Use a password of at least 6 characters.');
        return;
      }
    } else if (!password) {
      setAuthError('Enter your dashboard password.');
      return;
    }
    setBusy(true);
    try {
      const endpoint = session.mode === 'setup' ? '/api/dashboard/setup' : '/api/dashboard/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? 'Authentication failed.');
      setPassword('');
      setSession(current => ({
        ...current,
        authenticated: true,
        mode: current.mode === 'setup' ? 'stored' : current.mode,
      }));
      void loadOverview();
    } catch (e) {
      setAuthError(e instanceof Error ? e.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/dashboard/logout', { method: 'POST' });
    } catch {
      // Clear the local view regardless.
    }
    setOverview(null);
    setPassword('');
    setAuthError('');
    setSession(current => ({ ...current, authenticated: false }));
  };

  if (session.loading) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-paper text-ink">
        <Loader2 className="size-5 animate-spin" aria-label="Loading dashboard" />
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <div className="min-h-svh bg-paper text-ink">
        <SiteHeader active="dashboard" />
        <main className="mx-auto flex w-full max-w-[1440px] flex-col items-center px-4 py-8 sm:px-6 sm:py-14">
          <div className="w-full max-w-md rounded-[2rem] border-2 border-ink bg-paper-raised p-6 sm:p-8">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-butter px-3 py-1.5 text-xs font-semibold text-ink">
              <KeyRound className="size-3.5" aria-hidden="true" />
              Protected dashboard
            </span>
            <h1 className="mt-5 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              {session.mode === 'setup' ? 'Create a dashboard password' : 'Sign in to dashboard'}
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
              {session.mode === 'setup'
                ? 'Choose a password for this server. You will use it to view AI activity, row provenance and classification stats.'
                : session.mode === 'env'
                  ? 'Enter the dashboard password configured by the DASHBOARD_PASSWORD environment variable.'
                  : 'Enter your dashboard password to see what your addon is really serving.'}
            </p>

            <form onSubmit={handleAuth} className="mt-6 flex flex-col gap-3">
              <label htmlFor="dashboard-password" className="text-sm font-semibold">
                {session.mode === 'setup' ? 'New password' : 'Password'}
              </label>
              <input
                id="dashboard-password"
                type="password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                autoComplete={session.mode === 'setup' ? 'new-password' : 'current-password'}
                placeholder={session.mode === 'setup' ? 'At least 6 characters' : 'Enter password'}
                required
                className={cn(FIELD, 'font-mono')}
              />
              <button
                type="submit"
                disabled={busy}
                className="mt-1 inline-flex h-12 items-center justify-center gap-2 rounded-full border-2 border-ink bg-tomato px-5 text-sm font-semibold text-ink outline-none transition-colors duration-150 hover:bg-ink hover:text-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="size-4" aria-hidden="true" />
                )}
                {session.mode === 'setup' ? 'Create password' : 'Sign in'}
              </button>
              {authError && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border-2 border-brick bg-brick-soft px-3.5 py-2.5 text-sm font-medium text-brick"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {authError}
                </p>
              )}
            </form>

            <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
              {session.mode === 'env'
                ? 'The password comes from the server environment (DASHBOARD_PASSWORD).'
                : 'The password is stored as a scrypt hash in cache/dashboard-auth.json on this server. You can also set DASHBOARD_PASSWORD to manage it from the environment instead.'}
            </p>
          </div>
        </main>
      </div>
    );
  }

  const ai = overview?.ai;
  const total = overview?.classifications.total ?? 0;
  const llm = overview?.classifications.llm ?? 0;
  const classifier = overview?.classifications.classifier ?? 0;
  const aiPct = total > 0 ? Math.round((llm / total) * 100) : 0;
  const fbPct = total > 0 ? 100 - aiPct : 0;
  const aiStatusLabel = ai?.active ? 'Active' : ai?.enabled ? 'Needs setup' : 'Disabled';
  const aiReason =
    ai?.active
      ? `${ai.providerName} is classifying titles`
      : !ai?.enabled
        ? 'AI classification is turned off'
        : !ai?.hasApiKey && ai?.requiresKey
          ? 'No API key saved'
          : 'Fallback mode';
  const lastLlm = overview?.recentLlm[0];

  const callsTotal = overview?.totals.llmCalls ?? 0;
  const callsOk = overview?.totals.llmSuccesses ?? 0;
  const callsFail = overview?.totals.llmFailures ?? 0;
  const callsOkPct = callsTotal > 0 ? Math.round((callsOk / callsTotal) * 100) : 100;
  const callsOkRatio = callsTotal > 0 ? Number(((callsOk / callsTotal) * 100).toFixed(1)) : 100;
  const callsFailRatio = callsTotal > 0 ? Number((100 - callsOkRatio).toFixed(1)) : 0;
  const tokenBudget = ai?.dailyTokenBudget ?? 0;
  const tokensDaily = overview?.tokens?.daily ?? 0;
  const tokenBudgetPct =
    tokenBudget > 0 ? Math.min(100, Math.round((tokensDaily / tokenBudget) * 100)) : 0;

  const reqTotal = overview?.totals.catalogRequests ?? 0;
  const reqErr = overview?.totals.catalogErrors ?? 0;
  const reqOkPct = reqTotal > 0 ? Math.max(0, Math.round(((reqTotal - reqErr) / reqTotal) * 100)) : 100;
  const rowSources = overview?.catalogStats?.sources;
  const aiServedRows = rowSources ? rowSources.ai + rowSources.mixed : 0;
  const rankOrFallbackRows = rowSources ? rowSources.ratings + rowSources.classifier : 0;
  const rowSampleTotal = aiServedRows + rankOrFallbackRows;
  const aiRowsPct = rowSampleTotal > 0 ? Math.round((aiServedRows / rowSampleTotal) * 100) : 0;
  const topGenresMax = overview?.indexStats?.topCategories?.[0]?.count || 1;
  const totalActivityCount = overview
    ? overview.recentCatalogs.length + overview.recentLlm.length
    : 0;

  const overviewPreviewEvents = overview
    ? [
        ...overview.recentCatalogs.slice(0, 5).map((event) => ({
          kind: 'catalog' as const,
          ts: event.ts,
          event,
        })),
        ...overview.recentLlm.slice(0, 5).map((event) => ({
          kind: 'llm' as const,
          ts: event.ts,
          event,
        })),
      ]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 5)
    : [];

  const normalizedQuery = activityQuery.trim().toLowerCase();
  const filteredCatalogs = (overview?.recentCatalogs ?? []).filter((event) => {
    if (activityFilter === 'ai' && event.source !== 'ai' && event.source !== 'mixed') return false;
    if (activityFilter === 'fallback' && event.source !== 'classifier' && event.source !== 'ratings') {
      return false;
    }
    if (activityFilter === 'failed' && !event.error) return false;
    if (!normalizedQuery) return true;
    const text = `${catalogLabel(event.catalogId, event.type)} ${catalogStrategyLabel(event)} ${event.catalogId} ${event.country} ${event.source} ${event.error ?? ''}`.toLowerCase();
    return text.includes(normalizedQuery);
  });
  const filteredLlm = (overview?.recentLlm ?? []).filter((event) => {
    if (activityFilter === 'ai' && !event.ok) return false;
    if (activityFilter === 'fallback') return false;
    if (activityFilter === 'failed' && event.ok) return false;
    if (!normalizedQuery) return true;
    const text = `${event.model} ${event.provider} ${event.error ?? ''}`.toLowerCase();
    return text.includes(normalizedQuery);
  });

  const allCat = overview?.recentCatalogs ?? [];
  const allLlm = overview?.recentLlm ?? [];
  const activityCounts = {
    all: allCat.length + allLlm.length,
    ai:
      allCat.filter((e) => e.source === 'ai' || e.source === 'mixed').length +
      allLlm.filter((e) => e.ok).length,
    fallback: allCat.filter((e) => e.source === 'classifier' || e.source === 'ratings').length,
    failed: allCat.filter((e) => Boolean(e.error)).length + allLlm.filter((e) => !e.ok).length,
  };
  const catAvgMs =
    filteredCatalogs.length > 0
      ? filteredCatalogs.reduce((sum, e) => sum + e.durationMs, 0) / filteredCatalogs.length
      : 0;
  const catSlowCount = filteredCatalogs.filter((e) => e.durationMs >= 10_000).length;
  const catEmptyCount = filteredCatalogs.filter(
    (e) => e.itemCount === 0 || e.source === 'empty'
  ).length;

  const llmOkCount = filteredLlm.filter((e) => e.ok).length;
  const llmFailCount = filteredLlm.length - llmOkCount;
  const llmAvgMs =
    filteredLlm.length > 0
      ? filteredLlm.reduce((sum, e) => sum + e.durationMs, 0) / filteredLlm.length
      : 0;
  const llmTokensSum = filteredLlm.reduce((sum, e) => sum + (e.totalTokens ?? 0), 0);

  const aiPolicy = overview?.aiPolicy;
  const policyCooldownSec =
    aiPolicy?.cooldownUntil && overview
      ? Math.max(0, Math.ceil((aiPolicy.cooldownUntil - overview.generatedAt) / 1000))
      : 0;
  const workerState = !overview?.ai.active
    ? 'Fallback (AI off)'
    : overview.ai.backgroundPaused
      ? 'Paused'
      : overview.worker.running
        ? 'Working now'
        : policyCooldownSec > 0
          ? aiPolicy?.lastErrorKind === 'rate_limit'
            ? `Rate-limit pause (${policyCooldownSec}s)`
            : aiPolicy?.lastErrorKind === 'overload'
              ? `High-demand backoff (${policyCooldownSec}s)`
              : aiPolicy?.lastErrorKind === 'auth' || aiPolicy?.lastErrorKind === 'billing'
                ? 'Provider action needed'
                : `Backoff (${policyCooldownSec}s)`
          : overview.worker.queued > 0
            ? `Queued (${overview.worker.queued})`
            : overview.worker.pendingRetry > 0
              ? `Waiting retry (${overview.worker.pendingRetry})`
              : 'Ready';

  return (
    <div className="editorial-canvas min-h-svh text-ink">
      <SiteHeader active="dashboard" onSignOut={() => void handleLogout()} />

      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pb-12 pt-7 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div className="flex max-w-2xl flex-col gap-2.5">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-ink/15 bg-paper-raised px-3 py-1 text-xs font-semibold text-ink/80 shadow-sm">
                <span className="relative flex size-2" aria-hidden="true">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-tomato opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-tomato" />
                </span>
                Live addon activity
              </span>
            </div>
            <div>
              <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight text-ink sm:text-[36px]">
                AI activity dashboard
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                See whether each catalog row is served by AI or by the fallback classifier, and audit every model
                call your addon makes.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-2.5 md:items-end">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-forest">
              <span
                className={cn(
                  'size-2 rounded-full',
                  liveConnected ? 'animate-pulse bg-forest' : 'bg-butter'
                )}
                aria-hidden="true"
              />
              {liveConnected ? 'Live updates on' : `Auto-refresh ${backgroundBusy ? '3s' : '10s'}`}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {overview && (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  Updated {formatTime(overview.generatedAt)}
                </span>
              )}
              <button
                type="button"
                onClick={() => void invokeRefresh(true)}
                disabled={refreshing || invokingAi}
                title="Fetch newly trending titles across providers and run background AI"
                className="inline-flex items-center gap-2 rounded-full border-[1.5px] border-ink bg-paper-raised px-4 py-2 text-xs font-bold text-ink shadow-pill-hard outline-none transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('size-3.5', (refreshing || overview?.refreshingPools) && 'animate-spin')}
                  aria-hidden="true"
                />
                {refreshing ? 'Refreshing...' : 'Refresh & Run AI'}
              </button>
            </div>
          </div>
        </div>

        <section
          className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center"
          aria-label="Dashboard navigation and worker status"
        >
          <div
            role="tablist"
            aria-label="Dashboard sections"
            className="inline-flex w-full items-center rounded-full border-[1.5px] border-ink bg-paper-raised p-1 shadow-pill-hard lg:w-auto lg:min-w-[400px]"
          >
            {(
              [
                ['overview', 'Overview'],
                ['controls', 'AI controls'],
                ['activity', `Activity${overview ? ` (${totalActivityCount})` : ''}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => selectTab(key)}
                className={cn(
                  'flex-1 rounded-full px-4 py-2 text-center text-xs outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-tomato',
                  tab === key
                    ? 'bg-ink font-bold text-paper'
                    : 'font-semibold text-ink/70 hover:text-ink'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {overview && (
            <div className="flex w-full items-center justify-between gap-4 rounded-2xl border-[1.5px] border-ink/85 bg-paper-raised px-4 py-2.5 shadow-sm lg:w-auto lg:min-w-[360px]">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={cn(
                    'flex size-3 shrink-0 items-center justify-center rounded-full ring-4 transition-colors',
                    overview.worker.running
                      ? 'bg-tomato ring-tomato/20'
                      : overview.ai.backgroundPaused
                        ? 'bg-butter ring-butter/25'
                        : 'bg-forest ring-forest/15'
                  )}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-ink">
                    Background AI: {workerState}
                  </p>
                  <div className="mt-0.5 flex items-center gap-2">
                    <p className="truncate font-mono text-[11px] tabular-nums text-muted-foreground">
                      {overview.refreshingPools
                        ? 'Updating provider lists...'
                        : overview.ai.active
                          ? overview.worker.queued > 0 || overview.worker.running
                            ? `Queue ${overview.worker.queued}${overview.worker.pendingRetry > 0 ? ` · ${overview.worker.pendingRetry} retry` : ''}`
                            : `${llm.toLocaleString()} AI · ${classifier.toLocaleString()} fallback`
                          : 'Configure AI in AI controls'}
                    </p>
                    {total > 0 && (
                      <div
                        className="hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-ink/10 sm:flex"
                        aria-hidden="true"
                      >
                        <div className="h-full bg-tomato transition-all duration-500" style={{ width: `${aiPct}%` }} />
                        <div className="h-full bg-butter transition-all duration-500" style={{ width: `${fbPct}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
              {overview.ai.active && !overview.ai.backgroundPaused && (
                <button
                  type="button"
                  onClick={() => void invokeRefresh(false)}
                  disabled={invokingAi || refreshing}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3.5 py-1.5 text-xs font-bold text-paper transition-colors hover:bg-ink/85 active:scale-[0.98] disabled:opacity-50"
                >
                  {invokingAi && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                  {overview.worker.running ? 'Working...' : 'Run AI now'}
                </button>
              )}
            </div>
          )}
        </section>

        {refreshNotice && !overviewError && (
          <p
            role="status"
            className="flex items-center justify-between gap-3 rounded-2xl border-[1.5px] border-ink/20 bg-mint-soft/80 px-4 py-2.5 text-xs font-medium text-ink shadow-sm"
          >
            <span>{refreshNotice}</span>
            <button
              type="button"
              onClick={() => setRefreshNotice('')}
              className="shrink-0 font-bold underline underline-offset-2"
            >
              Dismiss
            </button>
          </p>
        )}

        {overviewError && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-2xl border-[1.5px] border-brick bg-brick-soft px-4 py-3 text-sm font-medium text-brick"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {overviewError}
          </p>
        )}

        {!overview ? (
          <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading activity...
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <>
            {aiPolicy && (policyCooldownSec > 0 || aiPolicy.overloadLevel > 0) && (
              <div className="flex flex-col gap-3 rounded-3xl border-[1.5px] border-ink bg-butter-soft p-4 text-sm shadow-editorial-card sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="min-w-0">
                  <p className="font-bold text-ink">
                    {aiPolicy.lastErrorKind === 'overload'
                      ? `${ai?.providerName ?? 'AI provider'} is experiencing temporary high demand`
                      : aiPolicy.lastErrorKind === 'rate_limit'
                        ? `${ai?.providerName ?? 'AI provider'} rate limit reached — pacing requests`
                        : aiPolicy.lastErrorKind === 'auth' || aiPolicy.lastErrorKind === 'billing'
                          ? `${ai?.providerName ?? 'AI provider'} rejected authentication or billing`
                          : aiPolicy.lastErrorKind === 'timeout'
                            ? `${ai?.providerName ?? 'AI provider'} timed out — shrinking batches automatically`
                            : 'Adaptive retry policy active'}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-ink/75">
                    {aiPolicy.lastErrorMessage ? `${aiPolicy.lastErrorMessage} · ` : ''}
                    Auto-tuned to {aiPolicy.effectiveBatchSize} titles/batch
                    {aiPolicy.effectiveGapMs > 0 ? ` with ${(aiPolicy.effectiveGapMs / 1000).toFixed(1)}s pacing` : ''}
                    {policyCooldownSec > 0
                      ? `; upstream catalog fetches paused during ${policyCooldownSec}s cooldown.`
                      : ' until clean batches restore normal throughput.'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void invokeRefresh(false)}
                    disabled={invokingAi || refreshing}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-ink bg-ink px-4 text-xs font-bold text-paper transition-colors hover:bg-tomato hover:text-ink disabled:opacity-50"
                  >
                    {invokingAi && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                    Retry now
                  </button>
                  <button
                    type="button"
                    onClick={() => selectTab('controls')}
                    className="inline-flex h-9 items-center justify-center rounded-full border-[1.5px] border-ink bg-paper-raised px-4 text-xs font-bold text-ink transition-colors hover:bg-ink hover:text-paper"
                  >
                    Switch provider
                  </button>
                </div>
              </div>
            )}

            {!ai?.active && (
              <div className="flex flex-col gap-3 rounded-3xl border-[1.5px] border-ink bg-butter-soft p-4 shadow-editorial-card sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div>
                  <p className="text-sm font-bold">AI is not active right now</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink/70">
                    Genre rows are being built by the deterministic fallback classifier; Trending and Top use
                    JustWatch rank and IMDb ratings. Add or fix your AI provider to switch genre rows to AI.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab('controls')}
                  className="inline-flex h-9 shrink-0 items-center justify-center self-start rounded-full border-[1.5px] border-ink bg-paper-raised px-4 text-xs font-bold text-ink shadow-pill-hard transition-transform hover:-translate-y-0.5 sm:self-center"
                >
                  Configure AI
                </button>
              </div>
            )}

            {ai?.active && llm === 0 && (
              <div className="flex flex-col gap-3 rounded-3xl border-[1.5px] border-ink bg-butter-soft p-4 text-sm shadow-editorial-card sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div>
                  <p className="font-bold">AI is configured, but no titles have been classified by AI yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink/70">
                    Click &ldquo;Refresh &amp; Run AI&rdquo; or load a catalog row in Stremio to start the
                    background worker. It sends up to {ai.maxTitles} titles per run to {ai.providerName} (
                    {ai.model}) in small category-grouped batches while catalogs stay fast.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void invokeRefresh(true)}
                  disabled={refreshing || invokingAi}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 self-start rounded-full border-[1.5px] border-ink bg-ink px-4 text-xs font-bold text-paper transition-colors hover:bg-tomato hover:text-ink disabled:opacity-50 sm:self-center"
                >
                  {refreshing || invokingAi ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                  )}
                  Run AI now
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-2 xl:grid-cols-4">
              {/* CARD 1: Dark Ink Card — AI provider */}
              <article
                className="flex h-full min-w-0 flex-col gap-4 rounded-3xl border-[1.5px] border-ink bg-ink p-5 text-paper shadow-editorial-dark transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 92% 0%, rgba(255, 90, 54, 0.16) 0%, transparent 52%), linear-gradient(180deg, rgba(255, 255, 255, 0.04) 0%, transparent 38%)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-paper/55">
                      AI provider
                    </p>
                    <h2 className="mt-1 truncate font-display text-2xl font-extrabold tracking-tight text-paper">
                      {ai?.active ? ai.providerName : 'Fallback'}
                    </h2>
                    <p
                      className="mt-0.5 truncate font-mono text-xs text-paper/70"
                      title={ai?.active ? ai.model : aiReason}
                    >
                      {ai?.active ? ai.model : aiReason}
                    </p>
                  </div>
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold',
                      ai?.active
                        ? 'border-mint/40 bg-mint/15 text-mint'
                        : 'border-butter/40 bg-butter/20 text-butter'
                    )}
                  >
                    <span
                      className={cn('size-1.5 rounded-full', ai?.active ? 'bg-mint' : 'bg-butter')}
                      aria-hidden="true"
                    />
                    {aiStatusLabel}
                  </span>
                </div>

                <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-paper/10 pt-3 text-xs">
                  {(
                    [
                      ['Enabled', ai?.enabled ? 'Yes' : 'No', false],
                      [
                        'API key',
                        ai?.hasApiKey
                          ? `${ai.apiKeySource === 'env' ? 'Env' : 'Saved'} ${ai.apiKeyHint}`
                          : 'Not set',
                        false,
                      ],
                      ['Max titles', ai?.maxTitles, false],
                      ['Batch', ai?.batchSize, false],
                      ['Temp / Top-p', `${ai?.temperature} / ${ai?.topP}`, false],
                      [
                        'Worker',
                        ai?.backgroundPaused ? 'Paused' : 'Running',
                        !ai?.backgroundPaused,
                      ],
                      ['Token saver', ai?.tokenSaver ? 'On' : 'Off', false],
                      ['AI row sort', ai?.rankingMode, false],
                    ] as const
                  ).map(([label, value, highlight]) => (
                    <div key={String(label)} className="min-w-0 border-b border-paper/10 pb-2">
                      <dt className="text-[11px] text-paper/55">{label}</dt>
                      <dd
                        className={cn(
                          'mt-0.5 truncate font-mono font-semibold tabular-nums',
                          highlight ? 'text-mint' : 'text-paper'
                        )}
                      >
                        {value}
                      </dd>
                    </div>
                  ))}
                  <div className="col-span-2 min-w-0">
                    <dt className="text-[11px] text-paper/55">Provider sort</dt>
                    <dd className="mt-0.5 truncate font-mono font-semibold text-paper">
                      {ai?.providerRowSort}
                    </dd>
                  </div>
                </dl>

                {ai?.curationPrompt && (
                  <div className="flex flex-col gap-1.5 rounded-2xl border border-paper/10 bg-paper/[0.06] p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-paper/70">
                        Criteria
                      </span>
                      <button
                        type="button"
                        aria-expanded={criteriaExpanded}
                        onClick={() => setCriteriaExpanded((prev) => !prev)}
                        className="rounded text-[11px] font-semibold text-tomato hover:underline focus-visible:outline-2 focus-visible:outline-tomato"
                      >
                        {criteriaExpanded ? 'Collapse' : 'Expand'}
                      </button>
                    </div>
                    <p
                      className={cn(
                        'text-xs leading-relaxed text-paper/75',
                        !criteriaExpanded && 'line-clamp-2'
                      )}
                    >
                      {ai.curationPrompt}
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => selectTab('controls')}
                  className="mt-auto w-full rounded-full border border-paper/25 bg-paper/5 px-4 py-2.5 text-center text-xs font-bold text-paper transition-colors hover:bg-paper/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tomato"
                >
                  Open AI controls
                </button>
              </article>

              {/* CARD 2: Classification cache */}
              <article
                className="flex h-full min-w-0 flex-col gap-4 rounded-3xl border-[1.5px] border-ink p-5 shadow-editorial-card transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundImage:
                    'linear-gradient(180deg, #fbfaf6 0%, rgba(243, 241, 234, 0.72) 100%)',
                }}
              >
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Classification cache
                  </p>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-5xl font-bold leading-none tracking-tight tabular-nums text-ink">
                      {total.toLocaleString()}
                    </span>
                    <span className="text-sm font-medium text-muted-foreground">titles</span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div
                    role="progressbar"
                    aria-label="AI vs Fallback classification ratio"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={aiPct}
                    className="flex h-3 w-full overflow-hidden rounded-full border-[1.5px] border-ink bg-paper"
                  >
                    <div className="h-full bg-tomato transition-all duration-500" style={{ width: `${aiPct}%` }} />
                    <div
                      className={cn(
                        'h-full bg-butter transition-all duration-500',
                        aiPct > 0 && fbPct > 0 && 'border-l border-ink'
                      )}
                      style={{ width: `${fbPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-tomato">{aiPct}% AI</span>
                    <span className="font-semibold text-ink/70">{fbPct}% fallback</span>
                  </div>
                </div>

                <dl className="flex flex-col divide-y divide-ink/10 text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="inline-flex items-center gap-2 text-ink/80">
                      <span className="size-2.5 shrink-0 rounded-full bg-tomato" aria-hidden="true" />
                      AI classified
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {llm.toLocaleString()} {total > 0 ? `(${aiPct}%)` : ''}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="inline-flex items-center gap-2 text-ink/80">
                      <span className="size-2.5 shrink-0 rounded-full bg-butter" aria-hidden="true" />
                      Fallback classifier
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {classifier.toLocaleString()} {total > 0 ? `(${fbPct}%)` : ''}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">AI-scored titles</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {(overview.indexStats?.scoredTitles ?? 0).toLocaleString()}
                      {overview.indexStats?.avgScore !== null &&
                      overview.indexStats?.avgScore !== undefined
                        ? ` (avg ${overview.indexStats.avgScore})`
                        : ''}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Streaming index</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {(overview.indexStats?.uniquePoolTitles ?? 0).toLocaleString()}
                      {overview.indexStats?.providerScopes
                        ? ` · ${overview.indexStats.providerScopes} feeds`
                        : ''}
                    </dd>
                  </div>
                </dl>

                <div className="mt-auto flex flex-col gap-2.5 rounded-2xl border border-ink/10 bg-paper p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-ink">Top genres</span>
                    <span className="text-[11px] text-muted-foreground">Cached index</span>
                  </div>
                  {overview.indexStats && overview.indexStats.topCategories.length > 0 ? (
                    <div className="flex flex-col gap-2 text-xs">
                      {overview.indexStats.topCategories.map((entry, idx) => {
                        const pct = Math.max(8, Math.round((entry.count / topGenresMax) * 100));
                        const shade =
                          idx === 0
                            ? 'bg-ink'
                            : idx === 1
                              ? 'bg-ink/80'
                              : idx === 2
                                ? 'bg-ink/65'
                                : 'bg-ink/50';
                        return (
                          <div key={entry.category} className="flex items-center justify-between gap-2">
                            <span className="w-20 truncate font-medium text-ink/85">{entry.category}</span>
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10">
                              <div className={cn('h-full rounded-full', shade)} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-9 text-right font-mono font-semibold tabular-nums text-ink">
                              {entry.count.toLocaleString()}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      AI-classified titles populate genre and AI Recommended rows.
                    </p>
                  )}
                </div>
              </article>

              {/* CARD 3: AI classification calls */}
              <article
                className="flex h-full min-w-0 flex-col gap-4 rounded-3xl border-[1.5px] border-ink p-5 shadow-editorial-card transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundImage:
                    'linear-gradient(180deg, #fbfaf6 0%, rgba(243, 241, 234, 0.72) 100%)',
                }}
              >
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    AI classification calls
                  </p>
                  <div className="mt-2 flex flex-wrap items-baseline gap-2">
                    <span className="font-display text-5xl font-bold leading-none tracking-tight tabular-nums text-ink">
                      {callsTotal.toLocaleString()}
                    </span>
                    <span className="text-sm font-medium text-muted-foreground">calls</span>
                    <span
                      className={cn(
                        'ml-auto rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                        callsOkPct >= 80
                          ? 'bg-mint-soft text-forest'
                          : 'bg-tomato/15 text-brick'
                      )}
                    >
                      {callsOkPct}% ok
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div
                    role="progressbar"
                    aria-label="Successful vs failed AI calls"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={callsOkPct}
                    className="flex h-3 w-full overflow-hidden rounded-full border-[1.5px] border-ink bg-paper"
                  >
                    <div
                      className="h-full bg-forest transition-all duration-500"
                      style={{ width: `${callsTotal > 0 ? callsOkRatio : 0}%` }}
                    />
                    <div
                      className={cn(
                        'h-full bg-tomato transition-all duration-500',
                        callsOkRatio > 0 && callsFailRatio > 0 && 'border-l border-ink'
                      )}
                      style={{ width: `${callsTotal > 0 ? callsFailRatio : 0}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="font-semibold text-forest">
                      {callsOk} ok {callsTotal > 0 ? `(${callsOkRatio}%)` : ''}
                    </span>
                    <span className={cn('font-semibold', callsFail > 0 ? 'text-tomato' : 'text-muted-foreground')}>
                      {callsFail} failed {callsTotal > 0 ? `(${callsFailRatio}%)` : ''}
                    </span>
                  </div>
                </div>

                <dl className="flex flex-col divide-y divide-ink/10 text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Successful</dt>
                    <dd className="font-mono font-semibold tabular-nums text-forest">
                      {callsOk.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Failed</dt>
                    <dd
                      className={cn(
                        'font-mono font-semibold tabular-nums',
                        callsFail > 0 ? 'text-tomato' : 'text-ink'
                      )}
                    >
                      {callsFail.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Background queue</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {overview.worker.queued} pending{overview.worker.running ? ', running' : ''}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted-foreground">Tokens today</dt>
                      <dd className="font-mono font-semibold tabular-nums text-ink">
                        {tokensDaily.toLocaleString()}
                        {tokenBudget > 0 ? ` / ${tokenBudget.toLocaleString()}` : ''}
                      </dd>
                    </div>
                    {tokenBudget > 0 && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
                        <div
                          className="h-full rounded-full bg-ink transition-all duration-500"
                          style={{ width: `${tokenBudgetPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Total tokens</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {(overview.tokens?.total ?? 0).toLocaleString()}
                    </dd>
                  </div>
                  {overview.worker.pendingRetry > 0 && (
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Waiting retry</dt>
                      <dd className="font-mono font-semibold tabular-nums text-ink">
                        {overview.worker.pendingRetry}
                      </dd>
                    </div>
                  )}
                </dl>

                {lastLlm ? (
                  <div className="mt-auto flex flex-col gap-1.5 rounded-2xl border border-ink/10 bg-paper p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">Last call</span>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                          lastLlm.ok ? 'bg-mint-soft text-forest' : 'bg-brick-soft text-brick'
                        )}
                      >
                        {lastLlm.ok ? 'Success' : 'Failed'}
                      </span>
                    </div>
                    <p className="truncate font-mono text-xs text-ink/80" title={lastLlm.model}>
                      {lastLlm.model}
                    </p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {lastLlm.ok
                        ? `${lastLlm.updated} of ${lastLlm.titles} titles classified in ${lastLlm.durationMs.toLocaleString()} ms`
                        : lastLlm.error ?? `${lastLlm.titles} titles, ${lastLlm.durationMs.toLocaleString()} ms`}
                    </p>
                  </div>
                ) : (
                  <p className="mt-auto pt-3 text-[11px] leading-relaxed text-muted-foreground">
                    No model calls yet. Calls happen automatically when catalog rows need classifying.
                  </p>
                )}
              </article>

              {/* CARD 4: Catalog requests */}
              <article
                className="flex h-full min-w-0 flex-col gap-4 rounded-3xl border-[1.5px] border-ink p-5 shadow-editorial-card transition-transform duration-200 hover:-translate-y-0.5"
                style={{
                  backgroundImage:
                    'linear-gradient(180deg, #fbfaf6 0%, rgba(243, 241, 234, 0.72) 100%)',
                }}
              >
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Catalog requests
                  </p>
                  <div className="mt-2 flex flex-wrap items-baseline gap-2">
                    <span className="font-display text-5xl font-bold leading-none tracking-tight tabular-nums text-ink">
                      {reqTotal.toLocaleString()}
                    </span>
                    <span className="text-sm font-medium text-muted-foreground">requests</span>
                    <span
                      className={cn(
                        'ml-auto rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                        reqOkPct >= 95 ? 'bg-mint-soft text-forest' : 'bg-butter text-ink'
                      )}
                    >
                      {reqOkPct}% ok
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div
                    role="progressbar"
                    aria-label="Recent row mix: AI vs Rank"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={aiRowsPct}
                    className="flex h-3 w-full overflow-hidden rounded-full border-[1.5px] border-ink bg-paper"
                  >
                    <div
                      className="h-full bg-ink transition-all duration-500"
                      style={{ width: `${rowSampleTotal > 0 ? aiRowsPct : 0}%` }}
                    />
                    <div
                      className={cn(
                        'h-full bg-ink/20 transition-all duration-500',
                        aiRowsPct > 0 && aiRowsPct < 100 && 'border-l border-ink'
                      )}
                      style={{ width: `${rowSampleTotal > 0 ? 100 - aiRowsPct : 0}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
                    <span className="font-semibold text-ink">
                      AI {aiServedRows} {rowSampleTotal > 0 ? `(${aiRowsPct}%)` : ''}
                    </span>
                    <span className="font-semibold">
                      Rank {rankOrFallbackRows} {rowSampleTotal > 0 ? `(${100 - aiRowsPct}%)` : ''}
                    </span>
                  </div>
                </div>

                <dl className="flex flex-col divide-y divide-ink/10 text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Items served</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {overview.totals.itemsServed.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Failed requests</dt>
                    <dd
                      className={cn(
                        'font-mono font-semibold tabular-nums',
                        reqErr > 0 ? 'text-brick' : 'text-forest'
                      )}
                    >
                      {reqErr.toLocaleString()}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Avg items / request</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {overview.catalogStats?.avgItemsPerRequest ?? 0}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-muted-foreground">Avg response time</dt>
                    <dd className="font-mono font-semibold tabular-nums text-ink">
                      {(overview.catalogStats?.avgLatencyMs ?? 0).toLocaleString()} ms
                    </dd>
                  </div>
                  {rowSources && overview.catalogStats && overview.catalogStats.sampleSize > 0 && (
                    <div className="flex items-center justify-between py-2">
                      <dt className="text-muted-foreground">Recent row mix</dt>
                      <dd className="font-mono font-semibold tabular-nums text-ink">
                        AI {aiServedRows} · Rank {rankOrFallbackRows}
                      </dd>
                    </div>
                  )}
                </dl>

                {overview.recentCatalogs[0] ? (
                  <div className="mt-auto flex flex-col gap-1.5 rounded-2xl border border-ink/10 bg-paper p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">Last request</span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          SOURCE_META[overview.recentCatalogs[0].source].className
                        )}
                      >
                        {SOURCE_META[overview.recentCatalogs[0].source].label}
                      </span>
                    </div>
                    <p className="truncate text-xs font-semibold text-ink">
                      {catalogLabel(
                        overview.recentCatalogs[0].catalogId,
                        overview.recentCatalogs[0].type
                      )}{' '}
                      ({overview.recentCatalogs[0].country})
                    </p>
                    <p className="font-mono text-xs tabular-nums text-muted-foreground">
                      {overview.recentCatalogs[0].itemCount} items served in{' '}
                      {overview.recentCatalogs[0].durationMs.toLocaleString()} ms
                    </p>
                  </div>
                ) : (
                  <p className="mt-auto pt-3 text-[11px] leading-relaxed text-muted-foreground">
                    Trending/Top use JustWatch rank + IMDb ratings; genre rows depend on AI or fallback.
                  </p>
                )}
              </article>
            </div>

            {/* Recent Catalog & Model Events Preview Card */}
            <section
              aria-label="Recent catalog and model events"
              className="flex flex-col gap-4 rounded-3xl border-[1.5px] border-ink bg-paper-raised p-5 shadow-editorial-card"
            >
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                <div>
                  <h2 className="text-sm font-bold text-ink">Recent catalog &amp; model events</h2>
                  <p className="text-xs text-muted-foreground">
                    Live snapshot of the latest catalog rows and AI batch classifications.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab('activity')}
                  className="inline-flex items-center gap-1.5 self-start rounded-full border border-ink/20 bg-paper px-3.5 py-1.5 text-xs font-bold text-ink transition-colors hover:border-ink sm:self-auto"
                >
                  View all <span className="tabular-nums">{totalActivityCount}</span> events
                  <span aria-hidden="true">&rarr;</span>
                </button>
              </div>

              {overviewPreviewEvents.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground">
                  No catalog or AI calls recorded yet. Open a catalog in Stremio or run AI above to inspect live
                  events.
                </p>
              ) : (
                <div className="divide-y divide-ink/10">
                  {overviewPreviewEvents.map((entry, idx) =>
                    entry.kind === 'catalog' ? (
                      <div
                        key={`cat-${entry.ts}-${idx}`}
                        className="flex flex-col justify-between gap-2 py-2.5 text-xs sm:flex-row sm:items-center"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <SourceBadge source={entry.event.source} />
                          <span className="font-semibold text-ink">
                            {catalogLabel(entry.event.catalogId, entry.event.type)} ({entry.event.country})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                          <span>{entry.event.itemCount} items</span>
                          <span>{entry.event.durationMs.toLocaleString()} ms</span>
                          <span>{formatTime(entry.event.ts)}</span>
                        </div>
                      </div>
                    ) : (
                      <div
                        key={`llm-${entry.ts}-${idx}`}
                        className="flex flex-col justify-between gap-2 py-2.5 text-xs sm:flex-row sm:items-center"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                              entry.event.ok ? 'bg-mint-soft text-forest' : 'bg-brick-soft text-brick'
                            )}
                          >
                            {entry.event.ok ? 'AI batch ok' : 'AI failed'}
                          </span>
                          <span className="truncate font-mono text-xs font-medium text-ink">
                            {entry.event.model}
                          </span>
                          {entry.event.error && (
                            <span className="truncate text-xs text-brick">{entry.event.error}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                          <span>
                            {entry.event.ok
                              ? `${entry.event.updated}/${entry.event.titles} titles`
                              : `${entry.event.titles} sent`}
                          </span>
                          <span>{entry.event.durationMs.toLocaleString()} ms</span>
                          <span>{formatTime(entry.event.ts)}</span>
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
            </section>
              </>
            )}

            {tab === 'controls' && (
            <>
            {/* AI controls — managed from the dashboard only */}
            <section id="ai-controls" className="mt-6 scroll-mt-24">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
                    AI controls
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Provider, model, prompt, ranking, worker and generation settings — editable only from
                    this dashboard.
                  </p>
                </div>
                <span className="rounded-full bg-butter px-3 py-1 text-[11px] font-semibold text-ink">
                  Dashboard only
                </span>
              </div>
              <AiSettingsPanel
                onSaved={() => {
                  void loadOverview(true);
                }}
              />
            </section>
            </>
            )}

            {tab === 'activity' && (
            <div className="flex flex-col gap-5">
              {/* Activity search + status filter toolbar */}
              <div className="flex flex-col justify-between gap-3 rounded-3xl border-[1.5px] border-ink bg-paper-raised p-3.5 shadow-editorial-card md:flex-row md:items-center sm:px-4">
                <div className="relative max-w-md flex-1">
                  <label htmlFor="activity-search" className="sr-only">
                    Search activity logs
                  </label>
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    id="activity-search"
                    type="search"
                    value={activityQuery}
                    onChange={(e) => setActivityQuery(e.target.value)}
                    placeholder="Filter by feed, model, error, or strategy..."
                    className="w-full rounded-full border border-ink/20 bg-paper py-2 pl-10 pr-10 text-xs text-ink outline-none placeholder:text-muted-foreground focus:border-ink"
                  />
                  {!activityQuery && (
                    <kbd
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-ink/20 bg-paper-raised px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground"
                    >
                      /
                    </kbd>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter activity by status">
                  {(
                    [
                      { key: 'all', label: 'All', count: activityCounts.all, dotClass: '' },
                      { key: 'ai', label: 'AI served', count: activityCounts.ai, dotClass: 'bg-tomato' },
                      { key: 'fallback', label: 'Fallback', count: activityCounts.fallback, dotClass: 'bg-butter' },
                      { key: 'failed', label: 'Failed', count: activityCounts.failed, dotClass: 'bg-brick' },
                    ] as const
                  ).map(({ key, label, count, dotClass }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActivityFilter(key)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-tomato',
                        activityFilter === key
                          ? 'bg-ink font-bold text-paper shadow-sm'
                          : 'border border-ink/20 bg-paper font-semibold text-ink/80 hover:border-ink hover:text-ink'
                      )}
                    >
                      {dotClass && <span className={cn('size-2 rounded-full', dotClass)} aria-hidden="true" />}
                      <span>{label}</span>
                      <span
                        className={cn(
                          'font-mono text-[11px]',
                          activityFilter === key ? 'text-paper/75' : 'text-muted-foreground'
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-5 xl:grid-cols-2 xl:items-start">
            {/* Recent catalog requests */}
            <section id="activity" className="min-w-0 scroll-mt-24 overflow-hidden rounded-3xl border-[1.5px] border-ink bg-paper-raised shadow-editorial-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 px-5 py-4 sm:px-6 sm:py-5">
                <div>
                  <h2 className="font-display text-xl font-bold tracking-tight sm:text-2xl">
                    Recent catalog requests
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Exact provenance of the rows Stremio requested, newest first.
                  </p>
                </div>
                <span className="rounded-full bg-butter px-3 py-1 text-[11px] font-bold tabular-nums text-ink">
                  {overview.recentCatalogs.length} recent
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-ink/10 bg-paper/70 px-5 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground sm:px-6">
                <span>
                  Showing <strong className="font-semibold text-ink">{filteredCatalogs.length}</strong>
                </span>
                <span>
                  Avg <strong className="font-semibold text-ink">{formatDurationShort(catAvgMs)}</strong>
                </span>
                <span className={cn(catSlowCount > 0 && 'font-semibold text-brick')}>
                  Slow (&gt;10s): {catSlowCount}
                </span>
                <span>Empty: {catEmptyCount}</span>
              </div>

              {filteredCatalogs.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted-foreground sm:px-6">
                  {overview.recentCatalogs.length === 0
                    ? 'No catalog requests recorded yet. Open Stremio (or fetch a catalog URL) and the provenance will appear here.'
                    : 'No catalog requests match your current filter.'}
                </p>
              ) : (
                <ul className="max-h-[clamp(360px,62vh,700px)] divide-y divide-ink/10 overflow-y-auto">
                  {filteredCatalogs.map((event, index) => {
                    const isSlow = event.durationMs >= 10_000;
                    const strategy = catalogStrategyLabel(event);
                    const badgeStyle =
                      event.source === 'ai' || event.source === 'mixed'
                        ? 'border-tomato/30 bg-tomato/10 text-brick'
                        : event.source === 'classifier'
                          ? 'border-butter/60 bg-butter-soft text-ink'
                          : event.source === 'ratings'
                            ? 'border-cobalt/25 bg-cobalt/10 text-cobalt'
                            : 'border-ink/15 bg-paper text-muted-foreground';
                    return (
                      <li key={`${event.ts}-${index}`}>
                        <details className="group">
                          <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-5 py-3.5 outline-none transition-colors hover:bg-paper/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cobalt sm:px-6 [&::-webkit-details-marker]:hidden">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-ink">
                                  {catalogLabel(event.catalogId, event.type)}
                                </span>
                                <span
                                  className={cn(
                                    'inline-flex shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                                    badgeStyle
                                  )}
                                >
                                  {SOURCE_META[event.source].label}
                                </span>
                                {event.error && (
                                  <span className="text-xs font-semibold text-brick">
                                    Error: {event.error}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                                <span className="font-semibold text-ink/85 tabular-nums">
                                  {event.itemCount} {event.itemCount === 1 ? 'item' : 'items'}
                                  {typeof event.totalItems === 'number' && event.totalItems !== event.itemCount
                                    ? ` of ${event.totalItems}`
                                    : ''}
                                  {typeof event.skip === 'number' && event.skip > 0
                                    ? ` · skip ${event.skip}`
                                    : ''}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{strategy}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px]">
                                  {event.country} · {event.providers.length}{' '}
                                  {event.providers.length === 1 ? 'service' : 'services'}
                                </span>
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                                    isSlow
                                      ? 'border-brick/30 bg-brick-soft text-brick'
                                      : 'border-forest/20 bg-mint-soft/75 text-forest'
                                  )}
                                >
                                  {isSlow && <Clock className="size-3" aria-hidden="true" />}
                                  {formatDurationShort(event.durationMs)}
                                </span>
                                <ChevronDown
                                  className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180"
                                  aria-hidden="true"
                                />
                              </div>
                              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                {formatTime(event.ts)}
                              </span>
                            </div>
                          </summary>

                          <div className="border-t border-ink/10 bg-paper/80 px-5 py-3 text-xs text-muted-foreground sm:px-6">
                            <div className="flex flex-wrap gap-x-5 gap-y-1">
                              <span>
                                Catalog ID: <strong className="font-mono text-ink">{event.catalogId}</strong>
                              </span>
                              <span>
                                Type: <strong className="font-mono text-ink">{event.type}</strong>
                              </span>
                              <span>
                                Provenance: <strong className="text-ink">{event.aiCount} AI</strong> /{' '}
                                <strong className="text-ink">{event.classifierCount} fallback</strong>
                              </span>
                              <span>
                                Providers:{' '}
                                <strong className="font-mono text-ink">
                                  {event.providers.join(', ') || 'none'}
                                </strong>
                              </span>
                            </div>
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Recent LLM calls */}
            <section className="min-w-0 scroll-mt-24 overflow-hidden rounded-3xl border-[1.5px] border-ink bg-paper-raised shadow-editorial-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 px-5 py-4 sm:px-6 sm:py-5">
                <div>
                  <h2 className="font-display text-xl font-bold tracking-tight sm:text-2xl">
                    Recent AI classification calls
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Every batch sent to the model — open a call to inspect prompt, input titles, and AI output.
                  </p>
                </div>
                <span className="rounded-full bg-butter px-3 py-1 text-[11px] font-bold tabular-nums text-ink">
                  {overview.recentLlm.length} recent
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-ink/10 bg-paper/70 px-5 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground sm:px-6">
                <span>
                  <strong className="font-semibold text-forest">{llmOkCount} ok</strong> /{' '}
                  <strong className={cn('font-semibold', llmFailCount > 0 ? 'text-brick' : 'text-ink')}>
                    {llmFailCount} fail
                  </strong>
                </span>
                <span>
                  Avg <strong className="font-semibold text-ink">{formatDurationShort(llmAvgMs)}</strong>
                </span>
                <span>
                  Tokens: <strong className="font-semibold text-ink">{llmTokensSum.toLocaleString()}</strong>
                </span>
              </div>

              {filteredLlm.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted-foreground sm:px-6">
                  {overview.recentLlm.length === 0
                    ? 'No AI calls yet. Once an AI provider is active and a catalog row needs classifying, the calls appear here with model, batch size, duration and errors.'
                    : 'No AI calls match your current filter.'}
                </p>
              ) : (
                <ul className="max-h-[clamp(360px,62vh,700px)] divide-y divide-ink/10 overflow-y-auto">
                  {filteredLlm.map((event, index) => {
                    const outputById = new Map((event.output ?? []).map((entry) => [entry.id, entry]));
                    const batchPct =
                      event.ok && event.titles > 0
                        ? Math.min(100, Math.max(8, Math.round((event.updated / event.titles) * 100)))
                        : 100;
                    const errInfo = !event.ok && event.error ? parseErrorBadge(event.error) : null;
                    return (
                      <li key={`${event.ts}-${index}`}>
                        <details className="group">
                          <summary className="flex cursor-pointer list-none flex-col gap-2.5 px-5 py-4 outline-none transition-colors hover:bg-paper/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cobalt sm:px-6 [&::-webkit-details-marker]:hidden">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <span
                                  className={cn(
                                    'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                                    event.ok ? 'bg-mint-soft text-forest' : 'bg-brick-soft text-brick'
                                  )}
                                >
                                  {event.ok ? (
                                    <CheckCircle2 className="size-3" aria-hidden="true" />
                                  ) : (
                                    <AlertCircle className="size-3" aria-hidden="true" />
                                  )}
                                  {event.ok ? 'Success' : 'Failed'}
                                </span>
                                <span className="truncate rounded-lg border border-ink/15 bg-paper px-2.5 py-0.5 font-mono text-[11px] font-medium text-ink">
                                  {event.model}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2.5">
                                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                  {formatTime(event.ts)}
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full border border-ink/20 bg-paper-raised px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                  Inspect
                                  <ChevronDown
                                    className="size-3 transition-transform group-open:rotate-180"
                                    aria-hidden="true"
                                  />
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2.5">
                                <div
                                  className="h-1.5 w-14 overflow-hidden rounded-full bg-ink/10"
                                  aria-hidden="true"
                                >
                                  <div
                                    className={cn(
                                      'h-full rounded-full',
                                      event.ok ? 'bg-forest' : 'bg-tomato'
                                    )}
                                    style={{ width: `${batchPct}%` }}
                                  />
                                </div>
                                <span className="font-semibold text-ink tabular-nums">
                                  {event.ok
                                    ? `${event.updated} of ${event.titles} titles`
                                    : `${event.titles} titles sent`}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
                                <span>{(event.totalTokens ?? 0).toLocaleString()} tok</span>
                                <strong className="font-semibold text-ink">
                                  {formatDurationShort(event.durationMs)}
                                </strong>
                              </div>
                            </div>

                            {errInfo && (
                              <div className="flex flex-col gap-2.5 rounded-2xl border border-brick/25 bg-brick-soft/65 p-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex min-w-0 items-start gap-2.5">
                                  <span className="shrink-0 rounded-full bg-tomato px-2 py-0.5 font-mono text-[10px] font-bold text-paper">
                                    {errInfo.code}
                                  </span>
                                  <p className="text-xs leading-snug text-brick">{errInfo.message}</p>
                                </div>
                                <button
                                  type="button"
                                  disabled={invokingAi || refreshing}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void invokeRefresh(false);
                                  }}
                                  className="shrink-0 self-start rounded-full bg-ink px-3.5 py-1.5 text-[11px] font-bold text-paper transition-colors hover:bg-tomato hover:text-ink disabled:opacity-50 sm:self-center"
                                >
                                  Retry batch
                                </button>
                              </div>
                            )}
                          </summary>

                          <div className="border-t-2 border-ink/10 bg-paper px-5 py-4 sm:px-6">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              {event.temperature !== undefined && (
                                <span className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-medium text-ink/75">
                                  temperature {event.temperature}
                                </span>
                              )}
                              {event.topP !== undefined && (
                                <span className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-medium text-ink/75">
                                  top-p {event.topP}
                                </span>
                              )}
                              {event.maxOutputTokens !== undefined && event.maxOutputTokens > 0 && (
                                <span className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-medium text-ink/75">
                                  max tokens {event.maxOutputTokens}
                                </span>
                              )}
                              {event.batchSize !== undefined && (
                                <span className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-medium text-ink/75">
                                  batch {event.batchSize}
                                </span>
                              )}
                              <span className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-medium text-ink/75">
                                {event.provider}
                              </span>
                            </div>

                            {event.prompt ? (
                              <div className="mt-4">
                                <p className="text-[11px] font-semibold text-ink/70">
                                  System prompt sent to the AI
                                </p>
                                <pre className="mt-1.5 max-h-64 overflow-y-auto rounded-xl border-2 border-ink/10 bg-paper-raised p-3 font-sans text-[11px] leading-relaxed whitespace-pre-wrap break-words text-ink/80">
                                  {event.prompt}
                                </pre>
                              </div>
                            ) : event.criteria ? (
                              <p className="mt-3 text-[11px] leading-relaxed text-ink/70">
                                Criteria: {event.criteria}
                              </p>
                            ) : null}

                            <div className="mt-4">
                              <p className="text-[11px] font-semibold text-ink/70">
                                Input titles and AI results
                              </p>
                              {event.input && event.input.length > 0 ? (
                                <div className="mt-1.5">
                                  {event.input.map((item) => {
                                    const output = outputById.get(item.id);
                                    return (
                                      <div
                                        key={item.id}
                                        className="flex flex-col gap-1.5 border-b border-ink/10 py-2 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                                      >
                                        <div className="min-w-0">
                                          <span className="text-xs font-semibold">{item.name}</span>{' '}
                                          <span className="font-mono text-[10px] text-muted-foreground">
                                            {item.id}
                                            {typeof item.rating === 'number' && item.rating > 0
                                              ? `, rating ${item.rating}`
                                              : ''}
                                            {item.genres && item.genres.length > 0
                                              ? `, ${item.genres.join(', ')}`
                                              : ''}
                                          </span>
                                        </div>
                                        {output ? (
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {typeof output.score === 'number' && (
                                              <span className="rounded-full bg-butter px-2.5 py-1 text-[10px] font-semibold text-ink">
                                                score {output.score}
                                              </span>
                                            )}
                                            {output.categories.map((category) => (
                                              <span
                                                key={category}
                                                className="rounded-full bg-ink px-2.5 py-1 text-[10px] font-semibold text-paper"
                                              >
                                                {category}
                                              </span>
                                            ))}
                                          </div>
                                        ) : (
                                          <span className="text-[11px] text-muted-foreground">
                                            not returned by AI
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="mt-1.5 text-xs text-muted-foreground">
                                  Detailed input/output was not recorded for this call.
                                </p>
                              )}
                            </div>

                            {event.rawOutput && (
                              <div className="mt-4">
                                <p className="text-[11px] font-semibold text-ink/70">
                                  Raw AI reply snippet
                                </p>
                                <pre className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border-2 border-ink/10 bg-paper-raised p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-ink/80">
                                  {event.rawOutput}
                                </pre>
                              </div>
                            )}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            </div>
            </div>
            )}
          </>
        )}
      </main>

      <footer className="mx-auto flex w-full max-w-7xl flex-col items-start justify-between gap-1.5 border-t border-ink/10 px-4 py-4 text-[11px] text-muted-foreground sm:flex-row sm:items-center sm:px-6 lg:px-8">
        <span className="font-semibold text-ink/75">catalogAi activity dashboard</span>
        <span className="font-mono">Index &amp; activity are persisted on this server in cache/catalogai.db (SQLite)</span>
      </footer>
    </div>
  );
}
