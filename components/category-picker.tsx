'use client';

import { Check } from 'lucide-react';
import type { Category } from '@/lib/ai/taxonomy';
import { cn } from '@/lib/utils';

interface CategoryPickerProps {
  categories: readonly Category[];
  selected: Category[];
  onToggle: (category: Category) => void;
}

export function CategoryPicker({ categories, selected, onToggle }: CategoryPickerProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {categories.map(category => {
        const active = selected.includes(category);
        return (
          <button
            key={category}
            type="button"
            aria-pressed={active}
            onClick={() => onToggle(category)}
            className={cn(
              'flex h-11 items-center gap-2 rounded-full border-2 px-4 text-sm font-medium outline-none transition-colors duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt',
              active
                ? 'border-ink bg-ink text-paper'
                : 'border-ink/15 bg-paper-raised text-ink hover:border-ink/45'
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4 items-center justify-center rounded-[5px] border-2 transition-colors',
                active ? 'border-paper bg-tomato text-ink' : 'border-ink/25 bg-transparent'
              )}
            >
              {active && <Check className="size-3" strokeWidth={3} />}
            </span>
            {category}
          </button>
        );
      })}
    </div>
  );
}
