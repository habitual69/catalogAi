'use client';

import type { Door } from '@/lib/analysis';
import { cn } from '@/lib/utils';

export interface TitleCardData {
  type: 'movie' | 'tv';
  imdb_id: string;
  title: string;
  year: number | null;
  imdb_rating: number | null;
  genres: string[];
  categories: string[];
  tags: string[];
  countries: string[];
  description: string | null;
  providers: string[];
  poster: string | null;
  door: Door;
}

export function TitleDoorCard({
  item,
  onSelect,
}: {
  item: TitleCardData;
  onSelect: (item: TitleCardData) => void;
}) {
  const { door } = item;

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className={cn(
        'group flex flex-col overflow-hidden rounded-2xl border-2 border-ink bg-paper-raised text-left transition-transform duration-150 hover:-translate-y-0.5',
        'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt'
      )}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden border-b-2 border-ink bg-ink">
        {item.poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.poster}
            alt={item.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs font-medium text-paper/60">
            {item.title}
          </div>
        )}

        <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
          {door.score !== null && (
            <span className="rounded-full border border-ink bg-tomato px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
              {door.score}/9
            </span>
          )}
          {door.age && (
            <span className="rounded-full border border-ink bg-paper px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
              {door.age.rating}
            </span>
          )}
        </div>

        <span className="absolute bottom-2.5 right-2.5 rounded-full bg-ink/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-paper">
          {item.type === 'tv' ? 'Series' : 'Movie'}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <div>
          <h3 className="line-clamp-1 font-display text-base font-semibold leading-tight text-ink">
            {item.title}
          </h3>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{item.year ?? '—'}</span>
            {item.imdb_rating ? (
              <>
                <span>·</span>
                <span className="font-mono font-semibold text-ink">IMDb {item.imdb_rating.toFixed(1)}</span>
              </>
            ) : null}
          </div>
        </div>

        {door.mood.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {door.mood.slice(0, 3).map((m) => (
              <span
                key={m.axis}
                className="rounded-full border border-ink/15 bg-sage/60 px-2 py-0.5 text-[11px] font-medium text-ink"
              >
                {m.text}
              </span>
            ))}
          </div>
        )}

        {door.main_irritant && (
          <p className="mt-auto rounded-xl border border-ink/10 bg-butter-soft px-2.5 py-1.5 text-[11px] leading-snug text-ink/85">
            <span className="font-semibold">{door.main_irritant.text}</span>
            <span className="text-ink/60"> · {door.main_irritant.level_text}</span>
          </p>
        )}
      </div>
    </button>
  );
}
