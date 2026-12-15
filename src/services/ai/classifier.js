import { mapGenre, CATEGORY_PRIORITY } from './taxonomy.js';

const KEYWORDS = [
  [/love|romance|wedding|dating/i, 'Romance'],
  [/space|alien|robot|future|cyber|sci[- ]?fi/i, 'Sci-Fi'],
  [/zombie|haunt|ghost|demon|killer|blood/i, 'Horror'],
  [/detective|murder|crime|heist|police/i, 'Crime'],
  [/comic|stand[- ]?up|funny|parody/i, 'Comedy'],
  [/kids?|family|junior/i, 'Family'],
  [/anime|animated/i, 'Animation'],
  [/dragon|magic|kingdom|fantasy/i, 'Fantasy'],
];

/**
 * Deterministically classify a title into at most 2 canonical categories,
 * primary first. Genres are mapped through the taxonomy; the title name is
 * used as a keyword fallback when genres are missing or unmapped.
 * @param {{ name?: string, genres?: string[], type?: string }} title
 * @returns {string[]}
 */
export function classify({ name = '', genres = [], type }) {
  const found = new Set(genres.map(mapGenre).filter(Boolean));
  for (const [pattern, category] of KEYWORDS) {
    if (pattern.test(name)) found.add(category);
  }
  return [...found]
    .sort((a, b) => CATEGORY_PRIORITY.indexOf(a) - CATEGORY_PRIORITY.indexOf(b))
    .slice(0, 2);
}
