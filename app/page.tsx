'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Sparkles,
} from 'lucide-react';
import { CategoryPicker } from '@/components/category-picker';
import { ProviderGrid } from '@/components/provider-grid';
import { KOFI_URL, SiteHeader } from '@/components/site-header';
import { AI_PROVIDERS } from '@/lib/ai/providers';
import { CATEGORIES, type Category } from '@/lib/ai/taxonomy';
import {
  DEFAULT_PROFILE_SELECTION,
  PROFILES,
  getProfile,
} from '@/lib/profiles';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS, PROVIDERS } from '@/lib/providers';
import { REGION_CODES, detectRegion, regions } from '@/lib/regions';
import { cn } from '@/lib/utils';

const DEFAULT_CATEGORY_SELECTION: Category[] = ['Action', 'Comedy', 'Drama'];

const ROW_COLORS = ['#ff5a36', '#f5c84b', '#b9e3c6', '#a9b8ff'];

const FIELD_PAPER =
  'h-12 w-full rounded-xl border-2 border-ink/20 bg-paper px-3.5 text-sm text-ink outline-none transition-colors placeholder:text-muted-foreground/80 hover:border-ink/35 focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt';

const FOCUS_RING =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt';

function StepNumber({ children }: { children: string }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink font-mono text-xs font-medium text-paper">
      {children}
    </span>
  );
}

export default function Home() {
  const [country, setCountry] = useState('Any');
  const [providers, setProviders] = useState<string[]>(DEFAULT_PROVIDERS);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORY_SELECTION);
  const [selectedProfiles, setSelectedProfiles] = useState<string[]>(DEFAULT_PROFILE_SELECTION);
  const [customProfiles, setCustomProfiles] = useState<{ slug: string; name: string }[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [rpdbKey, setRpdbKey] = useState('');
  const [publicUrl, setPublicUrl] = useState('');
  const [detectedOrigin, setDetectedOrigin] = useState('');
  const [installUrl, setInstallUrl] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [aiStatus, setAiStatus] = useState<{
    loaded: boolean;
    active: boolean;
    providerName: string;
  }>({
    loaded: false,
    active: false,
    providerName: '',
  });

  // Region & profile sync runs after hydration: the server cannot know the viewer's timezone or saved picks.
  useEffect(() => {
    try {
      const savedCountry = localStorage.getItem('catalogai.country');
      setCountry(savedCountry && Object.hasOwn(regions, savedCountry) ? savedCountry : detectRegion());
      const savedProviders = localStorage.getItem('catalogai.providers');
      if (savedProviders) {
        const parsed = JSON.parse(savedProviders) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter((p): p is string => typeof p === 'string' && Object.hasOwn(PROVIDERS, p));
          if (valid.length > 0) setProviders(valid);
        }
      }
      const savedProfiles = localStorage.getItem('catalogai.selectedProfiles');
      if (savedProfiles) {
        const parsed = JSON.parse(savedProfiles) as unknown;
        if (Array.isArray(parsed)) {
          setSelectedProfiles(parsed.filter((p): p is string => typeof p === 'string'));
        }
      }
      const savedPublicUrl = localStorage.getItem('catalogai.publicUrl');
      if (savedPublicUrl) setPublicUrl(savedPublicUrl);
    } catch {
      setCountry(detectRegion());
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    fetch('/api/public-config', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { publicUrl?: string; detectedOrigin?: string }) => {
        if (data.detectedOrigin) setDetectedOrigin(data.detectedOrigin);
        setPublicUrl((current) => current || data.publicUrl || '');
      })
      .catch(() => {
        setDetectedOrigin(window.location.origin);
      });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem('catalogai.country', country);
      localStorage.setItem('catalogai.providers', JSON.stringify(providers));
      localStorage.setItem('catalogai.selectedProfiles', JSON.stringify(selectedProfiles));
      if (publicUrl.trim()) localStorage.setItem('catalogai.publicUrl', publicUrl.trim());
      else localStorage.removeItem('catalogai.publicUrl');
    } catch {
      // ignore storage errors
    }
  }, [hydrated, country, providers, selectedProfiles, publicUrl]);

  // Read-only AI status + custom profiles synced in real time and on tab focus.
  useEffect(() => {
    let cancelled = false;
    const syncHome = async () => {
      try {
        const [aiRes, customRes] = await Promise.all([
          fetch(`/api/ai-config?t=${Date.now()}`, { cache: 'no-store' }),
          fetch(`/api/v1/me/profiles?t=${Date.now()}`, { cache: 'no-store' }),
        ]);
        const aiData = (await aiRes.json()) as {
          settings?: { active?: boolean; provider?: string };
        };
        const customData = (await customRes.json()) as {
          profiles?: { slug: string; name: string }[];
        };
        if (cancelled) return;
        const providerId = aiData.settings?.provider;
        const preset =
          providerId && Object.hasOwn(AI_PROVIDERS, providerId)
            ? AI_PROVIDERS[providerId as keyof typeof AI_PROVIDERS]
            : null;
        setAiStatus({
          loaded: true,
          active: Boolean(aiData.settings?.active),
          providerName: preset?.name ?? '',
        });
        if (Array.isArray(customData.profiles)) {
          setCustomProfiles(customData.profiles.map((p) => ({ slug: p.slug, name: p.name })));
        }
      } catch {
        if (!cancelled) setAiStatus(current => ({ ...current, loaded: true }));
      }
    };

    void syncHome();

    const onFocus = () => {
      if (document.visibilityState === 'visible') void syncHome();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    let source: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      source = new EventSource('/api/v1/stream');
      source.addEventListener('update', () => {
        void syncHome();
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      source?.close();
    };
  }, []);

  const toggleProvider = (id: string) =>
    setProviders(current =>
      current.includes(id) ? current.filter(provider => provider !== id) : [...current, id]
    );

  const toggleCategory = (category: Category) =>
    setCategories(current =>
      current.includes(category)
        ? current.filter(selected => selected !== category)
        : [...current, category]
    );

  const toggleProfile = (slug: string) =>
    setSelectedProfiles(current =>
      current.includes(slug) ? current.filter(selected => selected !== slug) : [...current, slug]
    );

  const install = () => {
    if (!providers.length || !categories.length) {
      setError('Choose at least one service and one genre before installing.');
      return;
    }
    setError('');
    // Mirrors encodeConfig in lib/config.ts, which is server-only.
    const countryCode = REGION_CODES[country] ?? DEFAULT_COUNTRY;
    const parts = [providers.join(','), countryCode, categories.join(','), rpdbKey, Date.now()];
    if (selectedProfiles.length > 0) parts.push(selectedProfiles.join(','));
    let encoded: string;
    try {
      encoded = btoa(parts.join(':'));
    } catch {
      setError('The poster key can only contain plain ASCII characters.');
      return;
    }
    const rawBase =
      publicUrl.trim().replace(/\/+$/, '') ||
      process.env.NEXT_PUBLIC_APP_URL ||
      detectedOrigin ||
      window.location.origin;
    let base = rawBase;
    try {
      const parsed = new URL(rawBase);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setError('Public domain URL must start with https:// or http://.');
        return;
      }
      base = parsed.origin;
    } catch {
      setError('Enter a valid public domain URL (e.g. https://catalog.yourdomain.com).');
      return;
    }
    const url = `${base}/${encodeURIComponent(encoded)}/manifest.json`;
    setInstallUrl(url);
    setCopied(false);
    window.location.href = url.replace(/^https?:\/\//, 'stremio://');
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
    } catch {
      // Clipboard access can be denied - the URL stays selectable in the input.
    }
  };

  const providerRowCount = providers.reduce(
    (sum, id) => sum + (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id].types.length : 0),
    0
  );
  const rowCount = 6 + providerRowCount + categories.length * 2 + selectedProfiles.length * 2;
  const visibleCategories = categories.slice(0, 6);
  const extraCategoryCount = categories.length - visibleCategories.length;
  const visibleProfiles = selectedProfiles.slice(0, 2);
  const hiddenProfileCount = Math.max(0, selectedProfiles.length - visibleProfiles.length);
  const visibleProviders = providers.filter((id) => Object.hasOwn(PROVIDERS, id)).slice(0, 3);
  const visibleProviderRows = visibleProviders.flatMap((id) =>
    PROVIDERS[id].types.map((type) => ({
      key: `${id}:${type}`,
      label: `${PROVIDERS[id].name} ${type === 'movie' ? 'Movies' : 'Series'}`,
    }))
  );
  const hiddenProviderCount = Math.max(0, providers.length - visibleProviders.length);

  return (
    <div className="min-h-svh bg-paper text-ink">
      <SiteHeader active="home" />

      <main id="top" className="mx-auto w-full max-w-[1440px] px-4 pb-6 pt-5 sm:px-6 lg:px-8">
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] lg:gap-8">
          {/* Identity / live summary */}
          <section
            aria-labelledby="hero-title"
            className="flex flex-col overflow-hidden rounded-[2rem] bg-ink p-7 text-paper sm:p-9 lg:sticky lg:top-6 lg:min-h-[calc(100svh-6.5rem)] lg:max-h-[calc(100svh-3rem)] lg:overflow-y-auto lg:p-10"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-paper/20 px-3 py-1.5 text-xs font-medium text-paper/80">
                <span className="size-1.5 rounded-full bg-tomato" aria-hidden="true" />
                Stremio addon
              </span>
              {!aiStatus.loaded ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sage px-3 py-1.5 text-xs font-semibold text-ink">
                  Checking AI
                </span>
              ) : aiStatus.active ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-tomato px-3 py-1.5 text-xs font-semibold text-ink">
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  AI: {aiStatus.providerName}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-butter px-3 py-1.5 text-xs font-semibold text-ink">
                  Fallback mode
                </span>
              )}
            </div>

            <h1
              id="hero-title"
              className="mt-8 font-display text-[clamp(2.9rem,5.4vw,5rem)] font-semibold leading-[0.93] tracking-[-0.04em] text-paper"
            >
              All your streams.
              <span className="mt-3 inline-block bg-tomato px-3 pb-1 pt-0.5 text-ink">One smart shelf.</span>
            </h1>

            <p className="mt-6 max-w-md text-[15px] leading-relaxed text-paper/70">
              Turn what&apos;s trending on your streaming services into Stremio catalogs. AI sorts every title
              into genres; IMDb ratings take over whenever it&apos;s offline.
            </p>

            <div className="mt-auto pt-9">
              <div className="rounded-3xl bg-ink-soft p-5 sm:p-6">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-paper/60">Your addon</p>
                    <p className="mt-1.5 font-display text-3xl font-semibold leading-none text-paper">
                      {rowCount}{' '}
                      <span className="font-sans text-base font-normal text-paper/65">catalog rows</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-5 text-right">
                    <div>
                      <div className="font-display text-3xl font-semibold leading-none text-paper">
                        {providers.length}
                      </div>
                      <div className="mt-1.5 text-[11px] text-paper/60">services</div>
                    </div>
                    <div>
                      <div className="font-display text-3xl font-semibold leading-none text-paper">
                        {categories.length}
                      </div>
                      <div className="mt-1.5 text-[11px] text-paper/60">genres</div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 border-t border-paper/10 pt-4">
                  <p className="text-[11px] font-medium text-paper/55">Rows in Stremio</p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {[
                      'AI Recommended Movies',
                      'AI Recommended Series',
                      'Trending Movies',
                      'Trending Series',
                      'Top Movies',
                      'Top Series',
                    ].map(row => (
                      <span
                        key={row}
                        className="rounded-full bg-paper/10 px-2.5 py-1 text-[11px] font-medium text-paper/85"
                      >
                        {row}
                      </span>
                    ))}
                    {visibleProviderRows.map(row => (
                      <span
                        key={row.key}
                        className="rounded-full bg-sage px-2.5 py-1 text-[11px] font-semibold text-ink"
                      >
                        {row.label}
                      </span>
                    ))}
                    {hiddenProviderCount > 0 && (
                      <span className="rounded-full bg-paper/10 px-2.5 py-1 text-[11px] font-medium text-paper/85">
                        +{hiddenProviderCount} more providers
                      </span>
                    )}
                    {visibleProfiles.map(slug => {
                      const label =
                        getProfile(slug)?.name ??
                        customProfiles.find(cp => cp.slug === slug)?.name ??
                        slug;
                      return (
                        <span
                          key={`profile-${slug}`}
                          className="rounded-full bg-butter px-2.5 py-1 text-[11px] font-semibold text-ink"
                        >
                          {label} Movies + Series
                        </span>
                      );
                    })}
                    {hiddenProfileCount > 0 && (
                      <span className="rounded-full bg-paper/10 px-2.5 py-1 text-[11px] font-medium text-paper/85">
                        +{hiddenProfileCount} more profiles
                      </span>
                    )}
                    {visibleCategories.map((category, index) => (
                      <span
                        key={category}
                        className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-ink"
                        style={{ backgroundColor: ROW_COLORS[index % ROW_COLORS.length] }}
                      >
                        {category} Movies + Series
                      </span>
                    ))}
                    {extraCategoryCount > 0 && (
                      <span className="rounded-full bg-paper/10 px-2.5 py-1 text-[11px] font-medium text-paper/85">
                        +{extraCategoryCount} more
                      </span>
                    )}
                  </div>
                  {categories.length === 0 && (
                    <p className="mt-2 text-xs text-paper/60">
                      Pick at least one genre to add its movie and series rows.
                    </p>
                  )}
                  <p className="mt-3 text-[11px] leading-relaxed text-paper/50">
                    AI Recommended rows surface titles {aiStatus.active ? `curated by ${aiStatus.providerName}` : 'ranked by IMDb ratings until AI is connected'}.
                    Genre rows use{' '}
                    {aiStatus.active
                      ? 'AI classification'
                      : 'the deterministic genre fallback'}
                    ; provider rows list each chosen service by its own rank; curated profiles combine built-in
                    rules with AI scores; Trending and Top use JustWatch rank + IMDb ratings.
                  </p>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-paper/60">
                <span>No account. Your choices live in the install link.</span>
                <span className="flex flex-wrap items-center gap-4">
                  <a
                    href="/dashboard"
                    className={cn(
                      'rounded-full font-medium text-paper underline decoration-butter decoration-2 underline-offset-4 transition-colors hover:text-butter',
                      'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-butter'
                    )}
                  >
                    AI dashboard
                  </a>
                  <a
                    href={KOFI_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      'rounded-full font-medium text-paper underline decoration-tomato decoration-2 underline-offset-4 transition-colors hover:text-tomato',
                      'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-tomato'
                    )}
                  >
                    Support on Ko-fi
                  </a>
                </span>
              </div>
            </div>
          </section>

          {/* Configuration workspace */}
          <section
            aria-label="Addon configuration"
            className="overflow-hidden rounded-[2rem] border-2 border-ink bg-paper-raised"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink px-6 py-5 sm:px-8 sm:py-6">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
                  Build your addon
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Four quick choices, then install it in Stremio.
                </p>
              </div>
              <span className="rounded-full bg-butter px-3 py-1 text-xs font-semibold text-ink">
                Takes a minute
              </span>
            </div>

            {/* Step 01 */}
            <section className="border-b-2 border-ink p-6 sm:p-8">
              <div className="mb-5 flex items-center gap-3">
                <StepNumber>01</StepNumber>
                <h2 className="font-display text-2xl font-semibold tracking-tight">Pick your services</h2>
              </div>

              <div className="grid gap-5">
                <div>
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                    <label htmlFor="country" className="text-sm font-semibold">
                      Country
                    </label>
                    <span className="text-xs text-muted-foreground">Sets the streaming storefront</span>
                  </div>
                  <div className="relative">
                    <select
                      id="country"
                      value={country}
                      onChange={event => setCountry(event.target.value)}
                      className={cn(
                        'h-12 w-full cursor-pointer appearance-none rounded-2xl border-2 border-ink/20 bg-paper px-4 pr-11 text-sm font-medium text-ink outline-none transition-colors hover:border-ink/40 focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                      )}
                    >
                      {Object.keys(regions).map(name => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-ink/60"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">Streaming services</span>
                    <span className="text-xs text-muted-foreground">
                      {providers.length} of {Object.keys(PROVIDERS).length} selected
                    </span>
                  </div>
                  <ProviderGrid
                    providers={PROVIDERS}
                    selected={providers}
                    onToggle={toggleProvider}
                    onSelectPopular={() => setProviders(DEFAULT_PROVIDERS)}
                    onSelectAll={() => setProviders(Object.keys(PROVIDERS))}
                    onClear={() => setProviders([])}
                  />
                </div>
              </div>
            </section>

            {/* Step 02 */}
            <section className="border-b-2 border-ink p-6 sm:p-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <StepNumber>02</StepNumber>
                  <h2 className="font-display text-2xl font-semibold tracking-tight">Choose your shelves</h2>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCategories(
                        categories.length === CATEGORIES.length ? DEFAULT_CATEGORY_SELECTION : [...CATEGORIES]
                      )
                    }
                    className="h-7 rounded-full border border-ink/20 bg-paper px-2.5 text-[11px] font-semibold text-ink transition-colors hover:border-ink hover:bg-butter-soft"
                  >
                    {categories.length === CATEGORIES.length ? 'Reset to 3' : 'Select all'}
                  </button>
                  <span className="text-xs text-muted-foreground">
                    {categories.length} of {CATEGORIES.length} selected
                  </span>
                </div>
              </div>
              <p className="mb-4 max-w-lg text-sm leading-relaxed text-muted-foreground">
                Every genre adds a movie row and a series row. Trending and Top are always included.
              </p>
              <CategoryPicker categories={CATEGORIES} selected={categories} onToggle={toggleCategory} />

              <div className="mt-5 rounded-2xl border-2 border-ink/10 bg-sage/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold">Curated &amp; custom profiles</span>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      {selectedProfiles.length} selected
                    </span>
                    <a
                      href="/profiles"
                      className="rounded-full border border-ink bg-paper px-3 py-1 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-paper"
                    >
                      Browse all {PROFILES.length} + custom →
                    </a>
                  </div>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Mood, theme, format, year &amp; custom taste profiles powered by local Door analysis and AI
                  scores. Each profile adds a Movies row and a Series row.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {PROFILES.filter(
                    (profile, index) => index < 11 || selectedProfiles.includes(profile.slug)
                  ).map(profile => {
                    const active = selectedProfiles.includes(profile.slug);
                    return (
                      <button
                        key={profile.slug}
                        type="button"
                        aria-pressed={active}
                        title={profile.description}
                        onClick={() => toggleProfile(profile.slug)}
                        className={cn(
                          'inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-xs font-medium outline-none transition-colors duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                          active
                            ? 'border-ink bg-ink text-paper'
                            : 'border-ink/15 bg-paper-raised text-ink hover:border-ink/40'
                        )}
                      >
                        {profile.name}
                        <span
                          className={cn(
                            'text-[10px] font-semibold',
                            active ? 'text-paper/55' : 'text-muted-foreground'
                          )}
                        >
                          {profile.group}
                        </span>
                      </button>
                    );
                  })}
                  {customProfiles.map(cp => {
                    const active = selectedProfiles.includes(cp.slug);
                    return (
                      <button
                        key={cp.slug}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleProfile(cp.slug)}
                        className={cn(
                          'inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 px-3 py-1.5 text-xs font-medium outline-none transition-colors duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                          active
                            ? 'border-ink bg-ink text-paper'
                            : 'border-ink/15 bg-butter-soft text-ink hover:border-ink/40'
                        )}
                      >
                        {cp.name}
                        <span
                          className={cn(
                            'text-[10px] font-semibold',
                            active ? 'text-paper/55' : 'text-muted-foreground'
                          )}
                        >
                          custom
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Step 03 */}
            <section id="ai-setup" className="scroll-mt-4 border-b-2 border-ink p-6 sm:p-8">
              <div className="mb-3 flex items-center gap-3">
                <StepNumber>03</StepNumber>
                <h2 className="font-display text-2xl font-semibold tracking-tight">AI curator</h2>
              </div>
              <p className="mb-5 max-w-xl text-sm leading-relaxed text-muted-foreground">
                AI provider, API key, model, prompts, ranking control, worker and generation settings are now
                managed in the password-protected dashboard so configuration stays in one secure place.
              </p>
              <div className="rounded-2xl border-2 border-ink bg-butter-soft p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold">
                        {aiStatus.loaded && aiStatus.active
                          ? `AI active: ${aiStatus.providerName}`
                          : aiStatus.loaded
                            ? 'Fallback mode'
                            : 'Checking AI status...'}
                      </p>
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          aiStatus.active
                            ? 'bg-forest text-paper'
                            : 'border border-ink/15 bg-paper-raised text-ink/70'
                        )}
                      >
                        {aiStatus.active ? 'AI' : 'Ratings / classifier'}
                      </span>
                    </div>
                    <p className="mt-1.5 max-w-xl text-xs leading-relaxed text-ink/70">
                      Change the curation prompt, temperature, ranking weights, batch size, retries, or connect
                      a new provider inside the dashboard. The addon keeps working in fallback mode until AI is
                      configured there.
                    </p>
                  </div>
                  <a
                    href="/dashboard#ai-controls"
                    className={cn(
                      'inline-flex h-11 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-ink px-4 text-sm font-semibold text-paper transition-colors hover:bg-tomato hover:text-ink',
                      FOCUS_RING
                    )}
                  >
                    Open AI controls
                  </a>
                </div>
              </div>
            </section>

            {/* Step 04 */}
            <section id="install" className="scroll-mt-4 p-6 sm:p-8">
              <div className="mb-3 flex items-center gap-3">
                <StepNumber>04</StepNumber>
                <h2 className="font-display text-2xl font-semibold tracking-tight">Install in Stremio</h2>
              </div>
              <p className="mb-5 max-w-xl text-sm leading-relaxed text-muted-foreground">
                Your services, genres and poster key travel inside the install link. Nothing else is stored on
                the server.
              </p>

              <div className="flex flex-col gap-4">
                <div>
                  <label htmlFor="public-url" className="text-sm font-semibold">
                    Public domain / Proxy / Cloudflare Tunnel{' '}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <input
                    id="public-url"
                    type="url"
                    value={publicUrl}
                    onChange={event => setPublicUrl(event.target.value)}
                    placeholder={detectedOrigin || 'https://catalog.yourdomain.com'}
                    autoComplete="off"
                    spellCheck={false}
                    className={cn(FIELD_PAPER, 'mt-2 font-mono text-[13px]')}
                  />
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Detected from your reverse proxy / tunnel headers or <code className="font-mono">PUBLIC_APP_URL</code>.
                    Override here when installing behind Nginx, Caddy, or Cloudflare Tunnel.
                  </p>
                </div>

                <div>
                  <label htmlFor="rpdb-key" className="text-sm font-semibold">
                    Poster key <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <input
                    id="rpdb-key"
                    type="text"
                    value={rpdbKey}
                    onChange={event => setRpdbKey(event.target.value)}
                    placeholder="RatingPosterDB key, e.g. t0-abc123"
                    autoComplete="off"
                    spellCheck={false}
                    className={cn(FIELD_PAPER, 'mt-2 font-mono text-[13px]')}
                  />
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Adds RatingPosterDB artwork to every catalog poster.
                  </p>
                </div>

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={install}
                    className={cn(
                      'flex h-13 w-full items-center justify-center gap-2 rounded-full border-2 border-ink bg-tomato px-6 text-base font-semibold text-ink transition-colors duration-150 hover:bg-ink hover:text-paper active:translate-y-px',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt sm:h-14 sm:text-lg'
                    )}
                  >
                    <Download className="size-5" aria-hidden="true" />
                    Install addon
                  </button>
                  {error && (
                    <p
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border-2 border-brick bg-brick-soft px-3.5 py-2.5 text-sm font-medium text-brick"
                    >
                      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      {error}
                    </p>
                  )}
                </div>

                {installUrl && (
                  <div className="rounded-2xl border-2 border-ink bg-ink p-4 text-paper">
                    <div className="mb-2">
                      <label htmlFor="install-url" className="text-xs font-medium text-paper/65">
                        Manual install URL
                      </label>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="install-url"
                        readOnly
                        value={installUrl}
                        className="h-11 min-w-0 flex-1 rounded-xl border-2 border-paper/15 bg-ink-soft px-3 font-mono text-[11px] text-paper outline-none focus:border-paper/60"
                      />
                      <button
                        type="button"
                        onClick={copy}
                        className={cn(
                          'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border-2 border-paper bg-butter px-4 text-sm font-semibold text-ink transition-colors hover:bg-paper active:translate-y-px',
                          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper'
                        )}
                      >
                        {copied ? (
                          <Check className="size-4" aria-hidden="true" />
                        ) : (
                          <Copy className="size-4" aria-hidden="true" />
                        )}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="mt-2.5 text-xs leading-relaxed text-paper/60">
                      If Stremio doesn&apos;t open automatically, paste this URL into Stremio&apos;s addon search.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </section>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-[1440px] flex-col items-start justify-between gap-1.5 px-4 pb-8 pt-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:px-6 lg:px-8">
        <span>catalogAi for Stremio</span>
        <span>Data from JustWatch, Cinemeta and your chosen AI provider.</span>
      </footer>
    </div>
  );
}
