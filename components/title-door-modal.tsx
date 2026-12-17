'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Sparkles, X } from 'lucide-react';
import type { Analysis } from '@/lib/analysis';
import { cn } from '@/lib/utils';
import type { TitleCardData } from './title-door-card';

interface TitleDetailData extends TitleCardData {
  analysis: Analysis;
}

const CHARACTERISTIC_LABELS: Record<string, string> = {
  tone: 'Tone (Warm → Dark)',
  pacing: 'Pacing (Slow → Non-stop)',
  intellectual_demand: 'Complexity (Easy → Dense)',
  humor: 'Humour (None → Absurd)',
};

const IRRITANT_LABELS: Record<string, string> = {
  bleakness: 'Heavy / bleak mood',
  fear_factor: 'Scares & dread',
  graphic_violence: 'Graphic violence',
  sexual_content: 'Sexual content',
  strong_language: 'Strong language',
  open_ending: 'Open ending',
  absurdism: 'Absurd / surreal style',
  complexity_overload: 'Dense complexity',
  vulgar_humor: 'Vulgar humour',
};

const CRITERIA_LABELS: Record<string, string> = {
  plot_logic: 'Plot logic',
  originality: 'Originality',
  acting_quality: 'Acting',
  emotional_impact: 'Emotional impact',
  visual_production: 'Visuals',
  thematic_value: 'Thematic depth',
};

const LEVEL_NAMES = ['None', 'Mild', 'Noticeable', 'Strong'];

export function TitleDoorModal({
  item,
  country,
  providers,
  onClose,
  onSelectTitle,
}: {
  item: TitleCardData | null;
  country: string;
  providers: string[];
  onClose: () => void;
  onSelectTitle: (item: TitleCardData) => void;
}) {
  const [detail, setDetail] = useState<TitleDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [similarBy, setSimilarBy] = useState<'meaning' | 'tags' | 'analysis'>('meaning');
  const [similar, setSimilar] = useState<TitleCardData[]>([]);
  const [loadingSimilar, setLoadingSimilar] = useState(false);

  useEffect(() => {
    if (!item) {
      setDetail(null);
      setSimilar([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const qs = new URLSearchParams({
      country,
      providers: providers.join(','),
      type: item.type,
    });
    fetch(`/api/v1/titles/${encodeURIComponent(item.imdb_id)}?${qs.toString()}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { title?: TitleDetailData }) => {
        if (!cancelled && data.title) setDetail(data.title);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, country, providers]);

  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    setLoadingSimilar(true);
    const qs = new URLSearchParams({
      country,
      providers: providers.join(','),
      like: item.imdb_id,
      similar_by: similarBy,
      limit: '6',
    });
    fetch(`/api/v1/discover?${qs.toString()}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { results?: TitleCardData[] }) => {
        if (!cancelled) setSimilar(data.results ?? []);
      })
      .catch(() => {
        if (!cancelled) setSimilar([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSimilar(false);
      });
    return () => {
      cancelled = true;
    };
  }, [item, similarBy, country, providers]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;
  const active = detail ?? item;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${active.title} Door & Analysis`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="max-h-[90svh] w-full max-w-3xl overflow-y-auto rounded-[2rem] border-2 border-ink bg-paper p-6 text-ink shadow-xl sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {active.door.score !== null && (
              <span className="rounded-full border-2 border-ink bg-tomato px-3 py-1 font-mono text-xs font-bold text-ink">
                Score {active.door.score}/9
              </span>
            )}
            {active.door.age && (
              <span className="rounded-full border-2 border-ink bg-butter px-3 py-1 font-mono text-xs font-bold text-ink">
                {active.door.age.rating}
              </span>
            )}
            <span className="rounded-full border border-ink/20 bg-paper-raised px-2.5 py-1 text-xs font-medium text-muted-foreground">
              {active.type === 'tv' ? 'Series' : 'Movie'} · {active.year ?? '—'}
            </span>
            {active.imdb_rating ? (
              <span className="rounded-full border border-ink/20 bg-paper-raised px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                IMDb {active.imdb_rating.toFixed(1)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close breakdown"
            className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-paper-raised text-ink transition-colors hover:bg-ink hover:text-paper"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-5 grid gap-6 sm:grid-cols-[160px_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-2xl border-2 border-ink bg-ink">
            {active.poster ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={active.poster} alt={active.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex aspect-[2/3] items-center justify-center p-3 text-center text-xs text-paper/60">
                {active.title}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              {active.title}
            </h2>
            {active.description && (
              <p className="text-sm leading-relaxed text-ink/80">{active.description}</p>
            )}
            {active.door.age?.reason && (
              <p className="rounded-xl border border-ink/15 bg-paper-raised px-3 py-2 text-xs text-ink/80">
                <strong className="font-semibold">Age guidance:</strong> {active.door.age.reason}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {active.door.mood.map((m) => (
                <span
                  key={m.axis}
                  className="rounded-full border border-ink/20 bg-sage px-3 py-1 text-xs font-semibold text-ink"
                >
                  {m.text}
                </span>
              ))}
              {active.countries.map((c) => (
                <span
                  key={c}
                  className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-1 font-mono text-[11px] font-medium text-muted-foreground"
                >
                  {c}
                </span>
              ))}
            </div>
            {active.door.main_irritant && (
              <div className="flex items-center gap-2 rounded-xl border-2 border-ink/20 bg-butter-soft px-3 py-2 text-xs">
                <AlertTriangle className="size-4 shrink-0 text-ink" />
                <span>
                  Main irritant: <strong>{active.door.main_irritant.text}</strong> ({active.door.main_irritant.level_text})
                </span>
              </div>
            )}
          </div>
        </div>

        {loading && !detail ? (
          <div className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading full multi-axis analysis...
          </div>
        ) : detail?.analysis ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border-2 border-ink/15 bg-paper-raised p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Mood &amp; Pace Axes (1–5)
              </h3>
              <div className="mt-3 space-y-2.5">
                {Object.entries(detail.analysis.characteristics).map(([axis, val]) => (
                  <div key={axis}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{CHARACTERISTIC_LABELS[axis] ?? axis}</span>
                      <span className="font-mono font-semibold">{val}/5</span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-ink/10">
                      <div
                        className="h-full rounded-full bg-ink"
                        style={{ width: `${(val / 5) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Quality Criteria (1–3)
              </h3>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {Object.entries(detail.analysis.criteria).map(([key, val]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between rounded-xl border border-ink/10 bg-paper px-2.5 py-1.5 text-xs"
                  >
                    <span className="text-ink/80">{CRITERIA_LABELS[key] ?? key}</span>
                    <span className="font-mono font-semibold">{val}/3</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border-2 border-ink/15 bg-paper-raised p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Irritant Levels (0–3)
              </h3>
              <div className="mt-3 space-y-2">
                {Object.entries(detail.analysis.irritants).map(([param, level]) => (
                  <div key={param} className="flex items-center justify-between text-xs">
                    <span className={cn(level >= 2 ? 'font-semibold text-ink' : 'text-ink/75')}>
                      {IRRITANT_LABELS[param] ?? param}
                    </span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold',
                        level === 0
                          ? 'bg-mint-soft text-forest'
                          : level === 1
                            ? 'bg-sage text-ink'
                            : level === 2
                              ? 'bg-butter text-ink'
                              : 'bg-tomato text-ink'
                      )}
                    >
                      {LEVEL_NAMES[level] ?? level}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {active.tags.length > 0 && (
          <div className="mt-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Detected themes &amp; tags
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {active.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-ink/15 bg-paper-raised px-2.5 py-0.5 font-mono text-[11px] text-ink/80"
                >
                  #{tag}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 border-t-2 border-ink/10 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="size-4 text-tomato" />
              Similar titles in your pool
            </div>
            <div className="flex gap-1">
              {(
                [
                  ['meaning', 'Meaning'],
                  ['tags', 'Tags'],
                  ['analysis', 'Mood & Pace'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSimilarBy(mode)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                    similarBy === mode
                      ? 'border-ink bg-ink text-paper'
                      : 'border-ink/20 bg-paper-raised text-ink hover:border-ink/50'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loadingSimilar ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Finding matches...
            </div>
          ) : similar.length === 0 ? (
            <p className="mt-3 text-xs text-muted-foreground">
              No close matches found in the currently loaded streaming pool.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {similar.map((sim) => (
                <button
                  key={`${sim.type}-${sim.imdb_id}`}
                  type="button"
                  onClick={() => onSelectTitle(sim)}
                  className="flex items-center gap-2.5 rounded-xl border border-ink/15 bg-paper-raised p-2 text-left transition-colors hover:border-ink"
                >
                  {sim.poster ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={sim.poster}
                      alt={sim.title}
                      className="h-12 w-8 shrink-0 rounded-md object-cover"
                    />
                  ) : (
                    <div className="h-12 w-8 shrink-0 rounded-md bg-ink/10" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink">{sim.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {sim.year ?? '—'} {sim.door.score ? `· ${sim.door.score}/9` : ''}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
