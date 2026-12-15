import { mapGenre, CATEGORY_PRIORITY, type Category } from './taxonomy';
import type { MediaType } from '../providers';

const KEYWORDS: [RegExp, Category][] = [
  [/love|romance|wedding|dating/i, 'Romance'],
  [/space|alien|robot|future|cyber|sci[- ]?fi/i, 'Sci-Fi'],
  [/zombie|haunt|ghost|demon|killer|blood/i, 'Horror'],
  [/detective|murder|crime|heist|police/i, 'Crime'],
  [/comic|stand[- ]?up|funny|parody/i, 'Comedy'],
  [/kids?|family|junior/i, 'Family'],
  [/anime|animated/i, 'Animation'],
  [/dragon|magic|kingdom|fantasy/i, 'Fantasy'],
];

export interface ClassifyInput {
  name?: string;
  genres?: string[];
  type: MediaType;
}

/**
 * Deterministically classify a title into at most 2 canonical categories,
 * primary first. Genres are mapped through the taxonomy; the title name is
 * used as a keyword fallback when genres are missing or unmapped.
 */
export function classify({ name = '', genres = [], type }: ClassifyInput): Category[] {
  const found = new Set<Category>(genres.map(mapGenre).filter((c): c is Category => c !== null));
  for (const [pattern, category] of KEYWORDS) {
    if (pattern.test(name)) found.add(category);
  }
  return [...found]
    .sort((a, b) => CATEGORY_PRIORITY.indexOf(a) - CATEGORY_PRIORITY.indexOf(b))
    .slice(0, 2);
}
