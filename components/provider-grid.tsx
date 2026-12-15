'use client';

import type { Provider } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface ProviderGridProps {
  providers: Record<string, Provider>;
  selected: string[];
  onToggle: (id: string) => void;
}

export function ProviderGrid({ providers, selected, onToggle }: ProviderGridProps) {
  return (
    <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
      {Object.entries(providers).map(([id, provider]) => {
        const active = selected.includes(id);
        return (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={provider.name}
                aria-pressed={active}
                onClick={() => onToggle(id)}
                className={cn(
                  'flex aspect-square items-center justify-center rounded-lg p-1.5 transition-all outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
                  !active && 'opacity-30 hover:opacity-70'
                )}
              >
                <img src={`/${provider.icon}`} alt="" className="size-full object-contain" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{provider.name}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
