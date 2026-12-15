/**
 * Canonical category taxonomy - AI assigns within this fixed list only.
 * Includes the raw-genre alias table, priority order and mapping helper.
 */

export const CATEGORIES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Family',
  'Fantasy',
  'Horror',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
] as const;

export type Category = (typeof CATEGORIES)[number];

/**
 * Primary-assignment order: when a title matches several categories,
 * the earliest one in this list wins. Must contain every CATEGORIES entry.
 */
export const CATEGORY_PRIORITY: readonly Category[] = [
  'Documentary',
  'Animation',
  'Family',
  'Horror',
  'Thriller',
  'Crime',
  'Mystery',
  'Sci-Fi',
  'Fantasy',
  'Romance',
  'Comedy',
  'Action',
  'Adventure',
  'Drama',
];

/** Raw genre (lowercase) -> canonical category. */
export const GENRE_ALIASES: Record<string, Category> = {
  action: 'Action',
  adventure: 'Adventure',
  animation: 'Animation',
  animated: 'Animation',
  anime: 'Animation',
  comedy: 'Comedy',
  crime: 'Crime',
  documentary: 'Documentary',
  drama: 'Drama',
  family: 'Family',
  kids: 'Family',
  fantasy: 'Fantasy',
  horror: 'Horror',
  mystery: 'Mystery',
  romance: 'Romance',
  'science fiction': 'Sci-Fi',
  'sci-fi': 'Sci-Fi',
  scifi: 'Sci-Fi',
  thriller: 'Thriller',
};

/**
 * Normalize a raw genre string to a canonical category.
 */
export function mapGenre(genre?: string | null): Category | null {
  if (typeof genre !== 'string') return null;
  return GENRE_ALIASES[genre.trim().toLowerCase()] ?? null;
}
