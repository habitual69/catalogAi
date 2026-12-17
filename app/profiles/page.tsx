'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  Filter,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { SiteHeader } from '@/components/site-header';
import { TitleDoorCard, type TitleCardData } from '@/components/title-door-card';
import { TitleDoorModal } from '@/components/title-door-modal';
import { CATEGORIES, type Category } from '@/lib/ai/taxonomy';
import type { CharacteristicAxis, IrritantParam } from '@/lib/analysis';
import { DEFAULT_PROFILE_SELECTION, PROFILE_GROUPS, type ProfileGroup } from '@/lib/profiles';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, PROVIDERS } from '@/lib/providers';
import { REGION_CODES, detectRegion, regions } from '@/lib/regions';
import { cn } from '@/lib/utils';

interface ProfileSummary {
  slug: string;
  name: string;
  group: ProfileGroup;
  title_count: number;
  description: string;
  previews: { imdb_id: string; title: string; poster: string | null; type: 'movie' | 'tv' }[];
}

interface CustomProfileRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  title_count: number;
  mediaType?: 'movie' | 'series';
  includeGenres?: Category[];
  excludeGenres?: Category[];
  countries?: string[];
  minRating?: number;
  yearFrom?: number;
  yearTo?: number;
  maxAge?: number;
  text?: string;
  characteristics?: Partial<Record<CharacteristicAxis, [number, number]>>;
  maxIrritants?: Partial<Record<IrritantParam, number>>;
  sort?: 'ai' | 'rating' | 'popularity' | 'blended';
}

const STORAGE_PROFILES_KEY = 'catalogai.selectedProfiles';
const STORAGE_COUNTRY_KEY = 'catalogai.country';
const STORAGE_PROVIDERS_KEY = 'catalogai.providers';

const AXIS_CONTROLS: { axis: CharacteristicAxis; label: string; low: string; high: string }[] = [
  { axis: 'tone', label: 'Tone', low: 'Warm (1)', high: 'Dark (5)' },
  { axis: 'pacing', label: 'Pacing', low: 'Slow (1)', high: 'Non-stop (5)' },
  { axis: 'humor', label: 'Humour', low: 'None (1)', high: 'Absurd (5)' },
  { axis: 'intellectual_demand', label: 'Complexity', low: 'Easy (1)', high: 'Dense (5)' },
];

const IRRITANT_CONTROLS: { param: IrritantParam; label: string }[] = [
  { param: 'bleakness', label: 'Heavy / bleak mood' },
  { param: 'fear_factor', label: 'Scares & dread' },
  { param: 'graphic_violence', label: 'Graphic violence' },
  { param: 'open_ending', label: 'Open ending' },
  { param: 'sexual_content', label: 'Sexual content' },
  { param: 'strong_language', label: 'Strong language' },
];

export default function ProfilesPage() {
  const [country, setCountry] = useState('United States');
  const [providers, setProviders] = useState<string[]>(DEFAULT_PROVIDERS);
  const [selectedProfiles, setSelectedProfiles] = useState<string[]>(DEFAULT_PROFILE_SELECTION);
  const [hydrated, setHydrated] = useState(false);

  const [tab, setTab] = useState<'ready' | 'custom'>('ready');
  const [groupFilter, setGroupFilter] = useState<'all' | ProfileGroup>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [poolTotal, setPoolTotal] = useState(0);
  const [loadingProfiles, setLoadingProfiles] = useState(true);

  const [customProfiles, setCustomProfiles] = useState<CustomProfileRecord[]>([]);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Discover / Custom profile builder state
  const [customName, setCustomName] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [mediaType, setMediaType] = useState<'all' | 'movie' | 'series'>('all');
  const [includeGenres, setIncludeGenres] = useState<Category[]>([]);
  const [excludeGenres, setExcludeGenres] = useState<Category[]>([]);
  const [countriesInput, setCountriesInput] = useState('');
  const [minRating, setMinRating] = useState<string>('6.5');
  const [yearFrom, setYearFrom] = useState<string>('');
  const [yearTo, setYearTo] = useState<string>('');
  const [maxAge, setMaxAge] = useState<string>('');
  const [textQuery, setTextQuery] = useState('');
  const [sortBy, setSortBy] = useState<'ai' | 'rating' | 'popularity' | 'blended'>('ai');
  const [charBounds, setCharBounds] = useState<Partial<Record<CharacteristicAxis, [number, number]>>>({});
  const [maxIrritants, setMaxIrritants] = useState<Partial<Record<IrritantParam, number>>>({});

  const [discoverResults, setDiscoverResults] = useState<TitleCardData[]>([]);
  const [discoverTotal, setDiscoverTotal] = useState(0);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [savingCustom, setSavingCustom] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');

  const [activeTitle, setActiveTitle] = useState<TitleCardData | null>(null);
  const [installUrl, setInstallUrl] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const discoverSeq = useRef(0);

  useEffect(() => {
    try {
      const savedCountry = localStorage.getItem(STORAGE_COUNTRY_KEY);
      if (savedCountry && Object.hasOwn(regions, savedCountry)) {
        setCountry(savedCountry);
      } else {
        setCountry(detectRegion());
      }
      const savedProviders = localStorage.getItem(STORAGE_PROVIDERS_KEY);
      if (savedProviders) {
        const parsed = JSON.parse(savedProviders) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          setProviders(parsed.filter((p): p is string => typeof p === 'string' && Object.hasOwn(PROVIDERS, p)));
        }
      }
      const savedProfiles = localStorage.getItem(STORAGE_PROFILES_KEY);
      if (savedProfiles) {
        const parsed = JSON.parse(savedProfiles) as unknown;
        if (Array.isArray(parsed)) {
          setSelectedProfiles(parsed.filter((p): p is string => typeof p === 'string'));
        }
      }
      const savedPublic = localStorage.getItem('catalogai.publicUrl');
      if (savedPublic) setPublicUrl(savedPublic);
    } catch {
      setCountry(detectRegion());
    }
    fetch('/api/public-config', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { publicUrl?: string }) => {
        setPublicUrl((curr) => curr || data.publicUrl || '');
      })
      .catch(() => {});
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_COUNTRY_KEY, country);
      localStorage.setItem(STORAGE_PROVIDERS_KEY, JSON.stringify(providers));
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(selectedProfiles));
    } catch {
      // Ignore storage quota errors.
    }
  }, [hydrated, country, providers, selectedProfiles]);

  const countryCode = REGION_CODES[country] ?? DEFAULT_COUNTRY;

  const fetchProfiles = useCallback(
    async (opts: { forceRefresh?: boolean; silent?: boolean } = {}) => {
      if (!hydrated) return;
      if (!opts.silent) setLoadingProfiles(true);
      try {
        const qs = new URLSearchParams({
          country: countryCode,
          providers: providers.join(','),
          t: String(Date.now()),
        });
        if (opts.forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/v1/profiles?${qs.toString()}`, { cache: 'no-store' });
        const data = (await res.json()) as { profiles?: ProfileSummary[]; pool_total?: number };
        setProfiles(data.profiles ?? []);
        setPoolTotal(data.pool_total ?? 0);
      } catch {
        if (!opts.silent) setProfiles([]);
      } finally {
        if (!opts.silent) setLoadingProfiles(false);
      }
    },
    [hydrated, countryCode, providers]
  );

  const fetchCustomProfiles = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!hydrated) return;
      if (!opts.silent) setLoadingCustom(true);
      try {
        const qs = new URLSearchParams({
          country: countryCode,
          providers: providers.join(','),
          t: String(Date.now()),
        });
        const res = await fetch(`/api/v1/me/profiles?${qs.toString()}`, { cache: 'no-store' });
        const data = (await res.json()) as { profiles?: CustomProfileRecord[] };
        setCustomProfiles(data.profiles ?? []);
      } catch {
        if (!opts.silent) setCustomProfiles([]);
      } finally {
        if (!opts.silent) setLoadingCustom(false);
      }
    },
    [hydrated, countryCode, providers]
  );

  useEffect(() => {
    void fetchProfiles();
    void fetchCustomProfiles();
  }, [fetchProfiles, fetchCustomProfiles]);

  const runDiscover = useCallback(
    async (opts: { forceRefresh?: boolean; silent?: boolean } = {}) => {
      if (!hydrated) return;
      const seq = ++discoverSeq.current;
      if (!opts.silent) setLoadingDiscover(true);
      try {
        const qs = new URLSearchParams({
          country: countryCode,
          providers: providers.join(','),
          sort_by: sortBy,
          limit: '16',
          t: String(Date.now()),
        });
        if (opts.forceRefresh) qs.set('refresh', '1');
        if (mediaType !== 'all') qs.set('media_type', mediaType === 'series' ? 'tv' : 'movie');
        if (includeGenres.length > 0) qs.set('with_genres', includeGenres.join(','));
        if (excludeGenres.length > 0) qs.set('exclude_genres', excludeGenres.join(','));
        if (countriesInput.trim()) qs.set('with_origin_country', countriesInput.trim());
        if (minRating.trim()) qs.set('base_rating.gte', minRating.trim());
        if (yearFrom.trim()) qs.set('primary_release_date.gte', yearFrom.trim());
        if (yearTo.trim()) qs.set('primary_release_date.lte', yearTo.trim());
        if (maxAge.trim()) qs.set('age_min.lte', maxAge.trim());
        if (textQuery.trim()) qs.set('with_text', textQuery.trim());

        const paramTokens: string[] = [];
        for (const [axis, bounds] of Object.entries(charBounds)) {
          if (bounds) paramTokens.push(`${axis}:${bounds[0]}-${bounds[1]}`);
        }
        for (const [param, maxLvl] of Object.entries(maxIrritants)) {
          if (maxLvl !== undefined) paramTokens.push(`${param}:0-${maxLvl}`);
        }
        if (paramTokens.length > 0) qs.set('with_params', paramTokens.join(','));

        const res = await fetch(`/api/v1/discover?${qs.toString()}`, { cache: 'no-store' });
        const data = (await res.json()) as { results?: TitleCardData[]; total_results?: number };
        if (seq !== discoverSeq.current) return;
        setDiscoverResults(data.results ?? []);
        setDiscoverTotal(data.total_results ?? 0);
      } catch {
        if (seq === discoverSeq.current && !opts.silent) {
          setDiscoverResults([]);
          setDiscoverTotal(0);
        }
      } finally {
        if (seq === discoverSeq.current && !opts.silent) setLoadingDiscover(false);
      }
    },
    [
      hydrated,
      countryCode,
      providers,
      sortBy,
      mediaType,
      includeGenres,
      excludeGenres,
      countriesInput,
      minRating,
      yearFrom,
      yearTo,
      maxAge,
      textQuery,
      charBounds,
      maxIrritants,
    ]
  );

  useEffect(() => {
    if (tab !== 'custom') return;
    const timer = window.setTimeout(() => {
      void runDiscover();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [tab, runDiscover]);

  // Real-time SSE updates when background AI classifications or custom profiles update.
  useEffect(() => {
    if (!hydrated || typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/v1/stream');
    source.addEventListener('open', () => setLiveConnected(true));
    source.addEventListener('update', () => {
      setLiveConnected(true);
      void fetchProfiles({ silent: true });
      void fetchCustomProfiles({ silent: true });
      if (tab === 'custom') void runDiscover({ silent: true });
    });
    source.addEventListener('error', () => setLiveConnected(false));
    return () => {
      source.close();
      setLiveConnected(false);
    };
  }, [hydrated, tab, fetchProfiles, fetchCustomProfiles, runDiscover]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        fetchProfiles({ forceRefresh: true }),
        fetchCustomProfiles(),
        tab === 'custom' ? runDiscover({ forceRefresh: true }) : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleProfileSelection = (slug: string) => {
    setSelectedProfiles((current) =>
      current.includes(slug) ? current.filter((s) => s !== slug) : [...current, slug]
    );
  };

  const toggleProvider = (id: string) => {
    setProviders((current) => {
      if (current.includes(id)) {
        return current.length > 1 ? current.filter((p) => p !== id) : current;
      }
      return [...current, id];
    });
  };

  const saveCustom = async () => {
    if (!customName.trim()) {
      setSaveMessage('Give your custom profile a name first.');
      return;
    }
    setSavingCustom(true);
    setSaveMessage('');
    try {
      const payload = {
        name: customName.trim(),
        description: customDesc.trim(),
        mediaType: mediaType === 'all' ? undefined : mediaType,
        includeGenres,
        excludeGenres,
        countries: countriesInput
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        minRating: minRating.trim() ? Number(minRating) : undefined,
        yearFrom: yearFrom.trim() ? Number(yearFrom) : undefined,
        yearTo: yearTo.trim() ? Number(yearTo) : undefined,
        maxAge: maxAge.trim() ? Number(maxAge) : undefined,
        text: textQuery.trim() || undefined,
        characteristics: Object.keys(charBounds).length > 0 ? charBounds : undefined,
        maxIrritants: Object.keys(maxIrritants).length > 0 ? maxIrritants : undefined,
        sort: sortBy,
      };
      const res = await fetch('/api/v1/me/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { profile?: { slug: string; name: string }; error?: string };
      if (!res.ok || !data.profile) {
        setSaveMessage(data.error ?? 'Failed to save profile.');
        return;
      }
      setSaveMessage(`Saved "${data.profile.name}".`);
      setCustomName('');
      setCustomDesc('');
      if (!selectedProfiles.includes(data.profile.slug)) {
        setSelectedProfiles((prev) => [...prev, data.profile!.slug]);
      }
      await fetchCustomProfiles();
    } catch {
      setSaveMessage('Failed to save profile.');
    } finally {
      setSavingCustom(false);
    }
  };

  const removeCustom = async (id: string, slug: string) => {
    try {
      await fetch(`/api/v1/me/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setSelectedProfiles((prev) => prev.filter((s) => s !== slug));
      await fetchCustomProfiles();
    } catch {
      // Ignore delete error
    }
  };

  const loadCustomIntoEditor = (p: CustomProfileRecord) => {
    setCustomName(p.name);
    setCustomDesc(p.description ?? '');
    setMediaType(p.mediaType ?? 'all');
    setIncludeGenres(p.includeGenres ?? []);
    setExcludeGenres(p.excludeGenres ?? []);
    setCountriesInput((p.countries ?? []).join(', '));
    setMinRating(p.minRating !== undefined ? String(p.minRating) : '');
    setYearFrom(p.yearFrom !== undefined ? String(p.yearFrom) : '');
    setYearTo(p.yearTo !== undefined ? String(p.yearTo) : '');
    setMaxAge(p.maxAge !== undefined ? String(p.maxAge) : '');
    setTextQuery(p.text ?? '');
    setSortBy(p.sort ?? 'ai');
    setCharBounds(p.characteristics ?? {});
    setMaxIrritants(p.maxIrritants ?? {});
  };

  const buildStremioInstallUrl = () => {
    const categories = ['Action', 'Comedy', 'Drama'];
    const parts = [providers.join(','), countryCode, categories.join(','), '', Date.now()];
    if (selectedProfiles.length > 0) parts.push(selectedProfiles.join(','));
    const encoded = btoa(parts.join(':'));
    const base =
      publicUrl.trim().replace(/\/+$/, '') ||
      process.env.NEXT_PUBLIC_APP_URL ||
      window.location.origin;
    const url = `${base}/${encodeURIComponent(encoded)}/manifest.json`;
    setInstallUrl(url);
    setCopied(false);
    return url;
  };

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles.filter((p) => {
      if (groupFilter !== 'all' && p.group !== groupFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q)
      );
    });
  }, [profiles, groupFilter, searchQuery]);

  return (
    <div className="min-h-svh bg-paper pb-28 text-ink">
      <SiteHeader active="profiles" />

      <main className="mx-auto w-full max-w-[1440px] px-4 pt-5 sm:px-6 lg:px-8">
        {/* Hero */}
        <section className="rounded-[2rem] border-2 border-ink bg-ink p-6 text-paper sm:p-9">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-paper/20 px-3 py-1 text-xs font-medium text-paper/85">
              <span className="size-1.5 rounded-full bg-tomato" />
              Mood, Theme &amp; Format Profiles · Local Engine
            </span>
            <a
              href="/api/v1/openapi.json"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full border border-paper/25 px-3 py-1 font-mono text-xs text-paper/85 transition-colors hover:bg-paper hover:text-ink"
            >
              OpenAPI v1 JSON ↗
            </a>
          </div>

          <h1 className="mt-5 font-display text-3xl font-semibold tracking-tight sm:text-5xl">
            Curated profiles &amp; Door analysis.
            <span className="mt-2 inline-block bg-tomato px-3 py-0.5 text-ink">Zero external APIs.</span>
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-paper/75 sm:text-[15px]">
            Browse {profiles.length || 53} ready-made mood, theme, format and year profiles computed directly
            from your JustWatch + Cinemeta pool and AI scores, inspect every title&apos;s age guidance, mood axes
            and irritants, or build custom taste profiles to export into Stremio.
          </p>

          {/* Storefront controls */}
          <div className="mt-6 flex flex-col gap-3 rounded-2xl bg-ink-soft p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="profiles-country" className="text-xs font-semibold text-paper/70">
                Country
              </label>
              <select
                id="profiles-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="h-9 rounded-xl border border-paper/25 bg-ink px-3 text-xs font-medium text-paper outline-none focus:border-butter"
              >
                {Object.keys(regions).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <span className="ml-2 text-xs text-paper/60">
                {loadingProfiles ? 'Loading pool...' : `${poolTotal} titles in pool`}
              </span>
              {liveConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-forest/30 px-2 py-0.5 text-[10px] font-semibold text-mint">
                  <span className="size-1.5 animate-pulse rounded-full bg-mint" />
                  Live
                </span>
              )}
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleManualRefresh()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-paper/30 bg-ink px-3 text-[11px] font-semibold text-paper transition-colors hover:border-butter hover:text-butter disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3', refreshing && 'animate-spin')} />
                Refresh
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Object.entries(PROVIDERS).map(([id, p]) => {
                const active = providers.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleProvider(id)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      active
                        ? 'border-butter bg-butter text-ink font-semibold'
                        : 'border-paper/20 bg-transparent text-paper/70 hover:border-paper/50'
                    )}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Mode Tabs */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-full border-2 border-ink bg-paper-raised p-1">
            <button
              type="button"
              onClick={() => setTab('ready')}
              className={cn(
                'inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors',
                tab === 'ready' ? 'bg-ink text-paper' : 'text-ink/75 hover:text-ink'
              )}
            >
              <Sparkles className="size-4" />
              Ready-made profiles ({profiles.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('custom')}
              className={cn(
                'inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors',
                tab === 'custom' ? 'bg-ink text-paper' : 'text-ink/75 hover:text-ink'
              )}
            >
              <SlidersHorizontal className="size-4" />
              Your profiles &amp; Discover ({customProfiles.length})
            </button>
          </div>
        </div>

        {tab === 'ready' ? (
          <section className="mt-5">
            {/* Group filter + Search */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setGroupFilter('all')}
                  className={cn(
                    'rounded-full border-2 px-3.5 py-1.5 text-xs font-semibold transition-colors',
                    groupFilter === 'all'
                      ? 'border-ink bg-ink text-paper'
                      : 'border-ink/20 bg-paper-raised text-ink hover:border-ink/50'
                  )}
                >
                  All ({profiles.length})
                </button>
                {PROFILE_GROUPS.map((g) => {
                  const count = profiles.filter((p) => p.group === g.id).length;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGroupFilter(g.id)}
                      className={cn(
                        'rounded-full border-2 px-3.5 py-1.5 text-xs font-semibold transition-colors',
                        groupFilter === g.id
                          ? 'border-ink bg-ink text-paper'
                          : 'border-ink/20 bg-paper-raised text-ink hover:border-ink/50'
                      )}
                    >
                      {g.label} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter profiles..."
                  className="h-10 w-full rounded-full border-2 border-ink/20 bg-paper-raised pl-10 pr-4 text-sm text-ink outline-none focus:border-ink"
                />
              </div>
            </div>

            {loadingProfiles ? (
              <div className="mt-10 flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 className="size-5 animate-spin" /> Loading ready-made profiles from pool...
              </div>
            ) : (
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProfiles.map((profile) => {
                  const isSelected = selectedProfiles.includes(profile.slug);
                  const qs = new URLSearchParams({
                    country: countryCode,
                    providers: providers.join(','),
                  }).toString();
                  return (
                    <article
                      key={profile.slug}
                      className={cn(
                        'flex flex-col justify-between rounded-3xl border-2 bg-paper-raised p-5 transition-colors',
                        isSelected ? 'border-ink ring-2 ring-tomato/50' : 'border-ink/20 hover:border-ink'
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="inline-block rounded-full bg-sage px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink">
                              {profile.group}
                            </span>
                            <h2 className="mt-2 font-display text-xl font-semibold tracking-tight text-ink">
                              {profile.name}
                            </h2>
                          </div>
                          <span className="rounded-full border border-ink/15 bg-paper px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                            {profile.title_count} titles
                          </span>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                          {profile.description}
                        </p>

                        {profile.previews.length > 0 ? (
                          <div className="mt-4 flex gap-2">
                            {profile.previews.map((prev) => (
                              <Link
                                key={`${prev.type}-${prev.imdb_id}`}
                                href={`/profiles/${profile.slug}?${qs}`}
                                className="h-20 w-14 overflow-hidden rounded-xl border border-ink/20 bg-ink"
                                title={prev.title}
                              >
                                {prev.poster ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={prev.poster}
                                    alt={prev.title}
                                    loading="lazy"
                                    className="h-full w-full object-cover"
                                  />
                                ) : null}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-4 text-[11px] italic text-muted-foreground">
                            No matches in current provider pool — try adding more services.
                          </p>
                        )}
                      </div>

                      <div className="mt-5 flex items-center justify-between gap-2 border-t border-ink/10 pt-4">
                        <button
                          type="button"
                          onClick={() => toggleProfileSelection(profile.slug)}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-xs font-semibold transition-colors',
                            isSelected
                              ? 'border-ink bg-ink text-paper'
                              : 'border-ink/25 bg-paper text-ink hover:border-ink'
                          )}
                        >
                          {isSelected ? <Check className="size-3.5" /> : <Plus className="size-3.5" />}
                          {isSelected ? 'In Stremio' : 'Add to Stremio'}
                        </button>
                        <Link
                          href={`/profiles/${profile.slug}?${qs}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-ink hover:text-tomato"
                        >
                          Explore <ArrowRight className="size-3.5" />
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <section className="mt-5 grid gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
            {/* Left: Custom Profile Builder + Saved Custom Profiles */}
            <div className="flex flex-col gap-5">
              {/* Saved custom profiles */}
              <div className="rounded-3xl border-2 border-ink bg-paper-raised p-5">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold">Your saved profiles</h2>
                  {loadingCustom && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                </div>
                {customProfiles.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Save a custom filter below to reuse it here, via <code className="font-mono">/api/v1/discover</code>, or as a Stremio shelf.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {customProfiles.map((cp) => {
                      const active = selectedProfiles.includes(cp.slug);
                      const qs = new URLSearchParams({
                        country: countryCode,
                        providers: providers.join(','),
                      }).toString();
                      return (
                        <div
                          key={cp.id}
                          className="rounded-2xl border border-ink/20 bg-paper p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <Link
                                href={`/profiles/${cp.slug}?${qs}`}
                                className="font-display text-sm font-semibold hover:text-tomato"
                              >
                                {cp.name}
                              </Link>
                              <p className="text-[11px] text-muted-foreground">
                                {cp.title_count} matching titles
                              </p>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleProfileSelection(cp.slug)}
                                className={cn(
                                  'rounded-full border px-2.5 py-1 text-[11px] font-semibold',
                                  active
                                    ? 'border-ink bg-ink text-paper'
                                    : 'border-ink/25 bg-paper-raised text-ink'
                                )}
                              >
                                {active ? 'In Stremio' : '+ Stremio'}
                              </button>
                              <button
                                type="button"
                                onClick={() => loadCustomIntoEditor(cp)}
                                className="rounded-full border border-ink/20 px-2.5 py-1 text-[11px] font-medium hover:border-ink"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeCustom(cp.id, cp.slug)}
                                aria-label={`Delete ${cp.name}`}
                                className="rounded-full p-1 text-muted-foreground hover:text-brick"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Filter & Save Builder */}
              <div className="rounded-3xl border-2 border-ink bg-paper-raised p-5">
                <div className="flex items-center gap-2">
                  <Filter className="size-4 text-tomato" />
                  <h2 className="font-display text-lg font-semibold">Discover &amp; Profile Builder</h2>
                </div>

                <div className="mt-4 space-y-4 text-xs">
                  <div>
                    <label className="font-semibold">Media type</label>
                    <div className="mt-1.5 flex gap-1.5">
                      {(['all', 'movie', 'series'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setMediaType(t)}
                          className={cn(
                            'rounded-full border px-3 py-1 font-semibold capitalize',
                            mediaType === t ? 'border-ink bg-ink text-paper' : 'border-ink/20 bg-paper'
                          )}
                        >
                          {t === 'all' ? 'All' : t === 'movie' ? 'Movies' : 'Series'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="discover-text" className="font-semibold">
                      Keywords / title text
                    </label>
                    <input
                      id="discover-text"
                      value={textQuery}
                      onChange={(e) => setTextQuery(e.target.value)}
                      placeholder="e.g. time, detective, robot, heist..."
                      className="mt-1.5 h-9 w-full rounded-xl border border-ink/20 bg-paper px-3 outline-none focus:border-ink"
                    />
                  </div>

                  <div>
                    <span className="font-semibold">Include genres</span>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {CATEGORIES.map((cat) => {
                        const on = includeGenres.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() =>
                              setIncludeGenres((prev) =>
                                on ? prev.filter((c) => c !== cat) : [...prev, cat]
                              )
                            }
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                              on ? 'border-ink bg-ink text-paper' : 'border-ink/15 bg-paper'
                            )}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="font-semibold">Exclude genres</span>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {CATEGORIES.map((cat) => {
                        const on = excludeGenres.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() =>
                              setExcludeGenres((prev) =>
                                on ? prev.filter((c) => c !== cat) : [...prev, cat]
                              )
                            }
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                              on ? 'border-brick bg-brick-soft text-brick font-semibold' : 'border-ink/15 bg-paper'
                            )}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mood & Pace Axes */}
                  <div className="space-y-2.5 border-t border-ink/10 pt-3">
                    <span className="block font-semibold">Mood &amp; Pace axes (1–5)</span>
                    {AXIS_CONTROLS.map(({ axis, label, low, high }) => {
                      const bounds = charBounds[axis];
                      return (
                        <div key={axis} className="rounded-xl border border-ink/10 bg-paper p-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-medium">{label}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {bounds ? `${bounds[0]}–${bounds[1]}` : 'Any'}
                            </span>
                          </div>
                          <div className="mt-1.5 grid grid-cols-2 gap-2">
                            <select
                              aria-label={`${label} min`}
                              value={bounds?.[0] ?? ''}
                              onChange={(e) => {
                                const v = e.target.value ? Number(e.target.value) : null;
                                setCharBounds((prev) => {
                                  if (v === null && !prev[axis]) return prev;
                                  const next = { ...prev };
                                  if (v === null) delete next[axis];
                                  else next[axis] = [v, Math.max(v, prev[axis]?.[1] ?? 5)];
                                  return next;
                                });
                              }}
                              className="h-8 rounded-lg border border-ink/20 bg-paper-raised px-2 text-[11px]"
                            >
                              <option value="">Min: {low}</option>
                              {[1, 2, 3, 4, 5].map((n) => (
                                <option key={n} value={n}>
                                  Min {n}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label={`${label} max`}
                              value={bounds?.[1] ?? ''}
                              onChange={(e) => {
                                const v = e.target.value ? Number(e.target.value) : null;
                                setCharBounds((prev) => {
                                  if (v === null && !prev[axis]) return prev;
                                  const next = { ...prev };
                                  if (v === null) delete next[axis];
                                  else next[axis] = [Math.min(v, prev[axis]?.[0] ?? 1), v];
                                  return next;
                                });
                              }}
                              className="h-8 rounded-lg border border-ink/20 bg-paper-raised px-2 text-[11px]"
                            >
                              <option value="">Max: {high}</option>
                              {[1, 2, 3, 4, 5].map((n) => (
                                <option key={n} value={n}>
                                  Max {n}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Irritants */}
                  <div className="space-y-2 border-t border-ink/10 pt-3">
                    <span className="block font-semibold">Irritant tolerance (max level)</span>
                    {IRRITANT_CONTROLS.map(({ param, label }) => (
                      <div key={param} className="flex items-center justify-between gap-2">
                        <span className="text-ink/80">{label}</span>
                        <select
                          aria-label={`Max ${label}`}
                          value={maxIrritants[param] ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMaxIrritants((prev) => {
                              const next = { ...prev };
                              if (val === '') delete next[param];
                              else next[param] = Number(val);
                              return next;
                            });
                          }}
                          className="h-8 rounded-lg border border-ink/20 bg-paper px-2 text-[11px]"
                        >
                          <option value="">Any</option>
                          <option value="0">None (0)</option>
                          <option value="1">≤ Mild (1)</option>
                          <option value="2">≤ Noticeable (2)</option>
                        </select>
                      </div>
                    ))}
                  </div>

                  {/* Rating, Year, Age, Country */}
                  <div className="grid grid-cols-2 gap-2.5 border-t border-ink/10 pt-3">
                    <div>
                      <label className="font-semibold">Min IMDb</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="10"
                        value={minRating}
                        onChange={(e) => setMinRating(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5"
                      />
                    </div>
                    <div>
                      <label className="font-semibold">Max age</label>
                      <select
                        value={maxAge}
                        onChange={(e) => setMaxAge(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5"
                      >
                        <option value="">Any</option>
                        <option value="6">6+</option>
                        <option value="12">12+</option>
                        <option value="16">16+</option>
                        <option value="18">18+</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-semibold">Year from</label>
                      <input
                        type="number"
                        placeholder="e.g. 2015"
                        value={yearFrom}
                        onChange={(e) => setYearFrom(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5"
                      />
                    </div>
                    <div>
                      <label className="font-semibold">Year to</label>
                      <input
                        type="number"
                        placeholder="e.g. 2026"
                        value={yearTo}
                        onChange={(e) => setYearTo(e.target.value)}
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="font-semibold">Origin countries (ISO, e.g. US, GB, JP, KR)</label>
                      <input
                        value={countriesInput}
                        onChange={(e) => setCountriesInput(e.target.value)}
                        placeholder="US, GB, JP"
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5 font-mono"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="font-semibold">Sort order</label>
                      <select
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                        className="mt-1 h-9 w-full rounded-xl border border-ink/20 bg-paper px-2.5"
                      >
                        <option value="ai">AI score / Door score</option>
                        <option value="rating">IMDb rating</option>
                        <option value="popularity">Streaming popularity</option>
                        <option value="blended">Blended</option>
                      </select>
                    </div>
                  </div>

                  {/* Save as Custom Profile */}
                  <div className="space-y-2 border-t-2 border-ink/15 pt-4">
                    <label className="font-semibold">Save as custom profile</label>
                    <input
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Profile name, e.g. Cozy Sci-Fi"
                      className="h-9 w-full rounded-xl border border-ink/25 bg-paper px-3 outline-none focus:border-ink"
                    />
                    <input
                      value={customDesc}
                      onChange={(e) => setCustomDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      className="h-9 w-full rounded-xl border border-ink/25 bg-paper px-3 outline-none focus:border-ink"
                    />
                    <button
                      type="button"
                      disabled={savingCustom}
                      onClick={() => void saveCustom()}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border-2 border-ink bg-tomato px-4 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-paper disabled:opacity-50"
                    >
                      {savingCustom ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                      Save custom profile &amp; add to Stremio
                    </button>
                    {saveMessage && <p className="text-[11px] font-medium text-forest">{saveMessage}</p>}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Live Discover Results */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-ink/15 bg-paper-raised px-4 py-3">
                <p className="text-sm font-semibold">
                  Live matches: <span className="font-mono">{discoverTotal}</span> titles
                </p>
                {loadingDiscover && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" /> Updating...
                  </span>
                )}
              </div>

              {discoverResults.length === 0 && !loadingDiscover ? (
                <div className="mt-4 rounded-3xl border-2 border-dashed border-ink/20 p-10 text-center text-sm text-muted-foreground">
                  No titles match this combination in your current pool. Relax one of the filters or enable more streaming services.
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
                  {discoverResults.map((item) => (
                    <TitleDoorCard
                      key={`${item.type}-${item.imdb_id}`}
                      item={item}
                      onSelect={setActiveTitle}
                    />
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Sticky Stremio Selection Bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-ink bg-paper-raised/95 px-4 py-3 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm">
            <strong className="font-semibold">{selectedProfiles.length}</strong> profile
            {selectedProfiles.length === 1 ? '' : 's'} selected for Stremio ({selectedProfiles.length * 2} rows)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {installUrl && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(installUrl);
                    setCopied(true);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border-2 border-ink bg-butter px-4 text-xs font-semibold text-ink"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? 'Copied URL' : 'Copy install URL'}
              </button>
            )}
            <Link
              href="/"
              className="inline-flex h-10 items-center gap-1.5 rounded-full border-2 border-ink bg-paper px-4 text-xs font-semibold text-ink transition-colors hover:bg-sage"
            >
              Back to Builder
            </Link>
            <button
              type="button"
              onClick={() => {
                const url = buildStremioInstallUrl();
                window.location.href = url.replace(/^https?:\/\//, 'stremio://');
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border-2 border-ink bg-tomato px-4 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-paper"
            >
              <Download className="size-3.5" />
              Install in Stremio
            </button>
          </div>
        </div>
      </div>

      <TitleDoorModal
        item={activeTitle}
        country={countryCode}
        providers={providers}
        onClose={() => setActiveTitle(null)}
        onSelectTitle={setActiveTitle}
      />
    </div>
  );
}
