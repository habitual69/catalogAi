'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, Loader2, Plus, RefreshCw, Search } from 'lucide-react';
import { SiteHeader } from '@/components/site-header';
import { TitleDoorCard, type TitleCardData } from '@/components/title-door-card';
import { TitleDoorModal } from '@/components/title-door-modal';
import { DEFAULT_COUNTRY, DEFAULT_PROVIDERS } from '@/lib/providers';
import { cn } from '@/lib/utils';

interface ProfileMeta {
  slug: string;
  name: string;
  group: string;
  title_count: number;
  description: string;
}

const STORAGE_PROFILES_KEY = 'catalogai.selectedProfiles';

function ProfileDetailContent() {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const slug = params?.slug ?? '';

  const country = searchParams.get('country') || DEFAULT_COUNTRY;
  const providersParam = searchParams.get('providers') || DEFAULT_PROVIDERS.join(',');
  const providers = providersParam.split(',').filter(Boolean);

  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [sortBy, setSortBy] = useState<string>('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const [profile, setProfile] = useState<ProfileMeta | null>(null);
  const [results, setResults] = useState<TitleCardData[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [inStremio, setInStremio] = useState(false);
  const [activeTitle, setActiveTitle] = useState<TitleCardData | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
      if (raw) {
        const list = JSON.parse(raw) as unknown;
        if (Array.isArray(list)) setInStremio(list.includes(slug));
      }
    } catch {
      // ignore
    }
  }, [slug]);

  const loadProfile = useCallback(
    async (opts: { forceRefresh?: boolean; silent?: boolean } = {}) => {
      if (!slug) return;
      if (opts.forceRefresh) setRefreshing(true);
      else if (!opts.silent) setLoading(true);
      setError('');
      const qs = new URLSearchParams({
        country,
        providers: providersParam,
        page: String(page),
        limit: '24',
        t: String(Date.now()),
      });
      if (opts.forceRefresh) qs.set('refresh', '1');
      if (typeFilter !== 'all') qs.set('type', typeFilter);
      if (sortBy) qs.set('sort_by', sortBy);
      if (query.trim()) qs.set('q', query.trim());

      try {
        const res = await fetch(`/api/v1/profiles/${encodeURIComponent(slug)}?${qs.toString()}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          profile?: ProfileMeta;
          results?: TitleCardData[];
          total_pages?: number;
          total_results?: number;
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? 'Profile not found.');
          setProfile(null);
          setResults([]);
          return;
        }
        setProfile(data.profile ?? null);
        setResults(data.results ?? []);
        setTotalPages(data.total_pages ?? 1);
        setTotalResults(data.total_results ?? 0);
      } catch {
        if (!opts.silent) setError('Failed to load profile.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [slug, country, providersParam, page, typeFilter, sortBy, query]
  );

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/v1/stream');
    source.addEventListener('update', () => {
      void loadProfile({ silent: true });
    });
    return () => source.close();
  }, [loadProfile]);

  const toggleStremio = () => {
    try {
      const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
      const list = raw ? (JSON.parse(raw) as string[]) : [];
      const next = list.includes(slug) ? list.filter((s) => s !== slug) : [...list, slug];
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(next));
      setInStremio(next.includes(slug));
    } catch {
      setInStremio((v) => !v);
    }
  };

  return (
    <div className="min-h-svh bg-paper pb-12 text-ink">
      <SiteHeader active="profiles" />

      <main className="mx-auto w-full max-w-[1440px] px-4 pt-5 sm:px-6 lg:px-8">
        <div className="mb-4">
          <Link
            href="/profiles"
            className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink/20 bg-paper-raised px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            All profiles
          </Link>
        </div>
        <section className="rounded-[2rem] border-2 border-ink bg-ink p-6 text-paper sm:p-9">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="inline-block rounded-full bg-butter px-3 py-1 text-xs font-semibold uppercase tracking-wide text-ink">
                {profile?.group ?? 'profile'}
              </span>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-5xl">
                {profile?.name ?? slug}
              </h1>
              <p className="mt-3 max-w-2xl text-sm text-paper/75">
                {profile?.description ?? 'Curated profile powered by catalogAi.'}
              </p>
              <p className="mt-2 font-mono text-xs text-paper/60">
                {totalResults} matching titles · Storefront: {country} · Services: {providers.join(', ')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadProfile({ forceRefresh: true })}
                className="inline-flex h-11 items-center gap-2 rounded-full border-2 border-paper/40 bg-transparent px-4 text-xs font-semibold text-paper transition-colors hover:border-paper hover:bg-paper hover:text-ink disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
                Refresh
              </button>
              <button
                type="button"
                onClick={toggleStremio}
                className={cn(
                  'inline-flex h-11 items-center gap-2 rounded-full border-2 px-5 text-sm font-semibold transition-colors',
                  inStremio
                    ? 'border-butter bg-butter text-ink'
                    : 'border-paper bg-transparent text-paper hover:bg-paper hover:text-ink'
                )}
              >
                {inStremio ? <Check className="size-4" /> : <Plus className="size-4" />}
                {inStremio ? 'Selected for Stremio' : 'Add to Stremio'}
              </button>
            </div>
          </div>
        </section>

        {/* Filter bar */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'movie', 'tv'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTypeFilter(t);
                  setPage(1);
                }}
                className={cn(
                  'rounded-full border-2 px-3.5 py-1.5 text-xs font-semibold transition-colors',
                  typeFilter === t
                    ? 'border-ink bg-ink text-paper'
                    : 'border-ink/20 bg-paper-raised text-ink hover:border-ink/50'
                )}
              >
                {t === 'all' ? 'All types' : t === 'movie' ? 'Movies' : 'Series'}
              </button>
            ))}

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              aria-label="Sort titles"
              className="h-9 rounded-full border-2 border-ink/20 bg-paper-raised px-3 text-xs font-semibold outline-none focus:border-ink"
            >
              <option value="">Sort: Profile default</option>
              <option value="score">Sort: Door / AI score</option>
              <option value="rating">Sort: IMDb rating</option>
              <option value="popularity">Sort: Popularity</option>
              <option value="year">Sort: Release year</option>
            </select>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search inside profile..."
              className="h-9 w-full rounded-full border-2 border-ink/20 bg-paper-raised pl-10 pr-4 text-xs text-ink outline-none focus:border-ink"
            />
          </div>
        </div>

        {loading ? (
          <div className="mt-12 flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="size-5 animate-spin" /> Loading titles &amp; Door analysis...
          </div>
        ) : error ? (
          <div className="mt-8 rounded-3xl border-2 border-brick bg-brick-soft p-8 text-center text-sm font-medium text-brick">
            {error}
          </div>
        ) : results.length === 0 ? (
          <div className="mt-8 rounded-3xl border-2 border-dashed border-ink/20 p-10 text-center text-sm text-muted-foreground">
            No titles in your current pool matched this profile.
          </div>
        ) : (
          <>
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {results.map((item) => (
                <TitleDoorCard key={`${item.type}-${item.imdb_id}`} item={item} onSelect={setActiveTitle} />
              ))}
            </div>

            {totalPages > 1 && (
              <div className="mt-8 flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-full border-2 border-ink bg-paper-raised px-4 py-2 text-xs font-semibold disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono text-xs">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-full border-2 border-ink bg-paper-raised px-4 py-2 text-xs font-semibold disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </main>

      <TitleDoorModal
        item={activeTitle}
        country={country}
        providers={providers}
        onClose={() => setActiveTitle(null)}
        onSelectTitle={setActiveTitle}
      />
    </div>
  );
}

export default function ProfileDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-svh items-center justify-center bg-paper text-sm text-muted-foreground">
          Loading profile...
        </div>
      }
    >
      <ProfileDetailContent />
    </Suspense>
  );
}
