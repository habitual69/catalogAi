'use client';

import { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { Provider } from '@/lib/providers';
import { cn } from '@/lib/utils';

interface ProviderGridProps {
  providers: Record<string, Provider>;
  selected: string[];
  onToggle: (id: string) => void;
  onSelectPopular?: () => void;
  onSelectAll?: () => void;
  onClear?: () => void;
}

export function ProviderGrid({
  providers,
  selected,
  onToggle,
  onSelectPopular,
  onSelectAll,
  onClear,
}: ProviderGridProps) {
  const [query, setQuery] = useState('');

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = Object.entries(providers);
    if (!q) return all;
    return all.filter(
      ([id, provider]) =>
        provider.name.toLowerCase().includes(q) || id.toLowerCase().includes(q)
    );
  }, [providers, query]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter services (Netflix, Disney+, Mubi...)"
            aria-label="Filter streaming services"
            className="h-9 w-full rounded-xl border-2 border-ink/15 bg-paper pl-8 pr-8 text-xs font-medium text-ink outline-none transition-colors placeholder:text-muted-foreground/75 hover:border-ink/35 focus:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear service filter"
              className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-sage hover:text-ink"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {(onSelectPopular || onSelectAll || onClear) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {onSelectPopular && (
              <button
                type="button"
                onClick={onSelectPopular}
                className="h-8 rounded-full border border-ink/20 bg-paper px-3 text-[11px] font-semibold text-ink transition-colors hover:border-ink hover:bg-butter-soft"
              >
                Top 5
              </button>
            )}
            {onSelectAll && (
              <button
                type="button"
                onClick={onSelectAll}
                className="h-8 rounded-full border border-ink/20 bg-paper px-3 text-[11px] font-semibold text-ink transition-colors hover:border-ink hover:bg-sage"
              >
                All
              </button>
            )}
            {onClear && selected.length > 0 && (
              <button
                type="button"
                onClick={onClear}
                className="h-8 rounded-full border border-ink/15 bg-paper px-3 text-[11px] font-medium text-muted-foreground transition-colors hover:border-ink hover:text-ink"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>

      {entries.length === 0 ? (
        <p className="rounded-2xl border-2 border-dashed border-ink/15 bg-paper px-4 py-6 text-center text-xs text-muted-foreground">
          No streaming services matched &ldquo;{query}&rdquo;.
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6">
          {entries.map(([id, provider]) => {
            const active = selected.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-label={provider.name}
                aria-pressed={active}
                onClick={() => onToggle(id)}
                className={cn(
                  'group relative flex flex-col items-center justify-center gap-1.5 rounded-2xl border-2 px-2 py-2.5 text-center outline-none transition-all duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
                  active
                    ? 'border-ink bg-butter-soft shadow-[0_2px_0_0_#14140f]'
                    : 'border-ink/12 bg-paper hover:border-ink/40 hover:bg-paper-raised'
                )}
              >
                <span
                  className={cn(
                    'flex size-12 items-center justify-center overflow-hidden rounded-[14px] transition-transform duration-150 group-hover:scale-[1.04]',
                    !active && 'opacity-90 group-hover:opacity-100'
                  )}
                >
                  <img
                    src={`/${provider.icon}`}
                    alt=""
                    className="size-full object-contain"
                    draggable={false}
                  />
                </span>
                <span
                  className={cn(
                    'w-full truncate text-[11px] leading-tight tracking-tight',
                    active ? 'font-semibold text-ink' : 'font-medium text-ink/75 group-hover:text-ink'
                  )}
                >
                  {provider.name}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full border border-ink bg-tomato text-ink"
                  >
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
