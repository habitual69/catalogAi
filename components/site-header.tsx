'use client';

import Link from 'next/link';
import { Coffee } from 'lucide-react';
import { cn } from '@/lib/utils';

export const KOFI_URL = 'https://ko-fi.com/arbindsingh';

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt';

export type NavSection = 'home' | 'profiles' | 'dashboard';

export function SiteHeader({
  active = 'home',
  onSignOut,
}: {
  active?: NavSection;
  onSignOut?: () => void;
}) {
  const aiSetupHref = active === 'home' ? '#ai-setup' : '/#ai-setup';
  const installHref = active === 'home' ? '#install' : '/#install';

  return (
    <header className="sticky top-0 z-30 border-b border-ink/15 bg-paper/90 backdrop-blur-sm">
      <div className="mx-auto flex w-full max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <Link
          href={active === 'home' ? '#top' : '/'}
          aria-label="catalogAi home"
          className={cn(
            'flex items-center gap-2.5 rounded-full transition-opacity hover:opacity-75',
            FOCUS_RING
          )}
        >
          <img
            src="/icon.svg"
            alt=""
            className="size-9 rounded-xl border border-ink/15"
            draggable={false}
          />
          <span className="font-display text-xl font-semibold tracking-tight">catalogAi</span>
        </Link>

        <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-1 sm:gap-2">
          <Link
            href="/"
            className={cn(
              'hidden rounded-full px-3.5 py-2 text-sm transition-colors sm:inline-flex',
              active === 'home'
                ? 'bg-ink font-semibold text-paper'
                : 'font-medium text-ink/75 hover:bg-sage hover:text-ink',
              FOCUS_RING
            )}
          >
            Builder
          </Link>
          <Link
            href="/profiles"
            className={cn(
              'rounded-full px-3.5 py-2 text-sm font-semibold transition-colors',
              active === 'profiles'
                ? 'bg-ink text-paper'
                : 'text-ink hover:bg-butter',
              FOCUS_RING
            )}
          >
            Profiles
          </Link>
          <Link
            href={aiSetupHref}
            className={cn(
              'hidden rounded-full px-3.5 py-2 text-sm font-medium text-ink/75 transition-colors hover:bg-sage hover:text-ink md:inline-flex',
              FOCUS_RING
            )}
          >
            AI setup
          </Link>
          <Link
            href={installHref}
            className={cn(
              'hidden rounded-full px-3.5 py-2 text-sm font-medium text-ink/75 transition-colors hover:bg-sage hover:text-ink sm:inline-flex',
              FOCUS_RING
            )}
          >
            Install
          </Link>
          <Link
            href="/dashboard"
            className={cn(
              'rounded-full border-2 border-ink px-3.5 py-2 text-sm font-semibold transition-colors',
              active === 'dashboard'
                ? 'bg-ink text-paper'
                : 'text-ink hover:bg-ink hover:text-paper',
              FOCUS_RING
            )}
          >
            Dashboard
          </Link>
          <a
            href={KOFI_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'hidden items-center gap-1.5 rounded-full border-2 border-ink px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-paper sm:inline-flex',
              FOCUS_RING
            )}
          >
            <Coffee className="size-4" aria-hidden="true" />
            Ko-fi
          </a>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className={cn(
                'inline-flex items-center justify-center rounded-full border-2 border-ink bg-paper-raised px-3.5 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-paper',
                FOCUS_RING
              )}
            >
              Sign out
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
