/**
 * Stremio metadata helpers shared by row assembly and the catalog route.
 */

import type { MediaType } from './providers';

export interface StremioMeta {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  posterShape: 'poster';
  genres?: string[];
  releaseInfo?: string;
  imdbRating?: number;
}

/**
 * Replace posters with RPDB (Rating Poster DB) URLs when a key is configured.
 */
export function replaceRpdbPosters(rpdbKey: string, metas: StremioMeta[]): StremioMeta[] {
  if (!rpdbKey) return metas;

  return metas.map((meta) => ({
    ...meta,
    poster: `https://api.ratingposterdb.com/${rpdbKey}/imdb/poster-default/${meta.id}.jpg`,
  }));
}
