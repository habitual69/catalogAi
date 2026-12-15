import axios from 'axios';
import type { MediaType } from '../providers';

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';
const TIMEOUT_MS = 5000;

export interface CinemetaMeta {
  id: string;
  name: string;
  genres: string[];
  year?: number;
  imdbRating?: number;
  poster?: string;
}

interface CinemetaResponse {
  meta?: {
    name?: string;
    genres?: string[];
    year?: number | string;
    imdbRating?: number | string;
    poster?: string;
  };
}

/**
 * Fetch metadata from Cinemeta. Never throws: network errors, timeouts and
 * 404s all resolve to null.
 */
export async function fetchMeta(imdbId: string, type: MediaType, title?: string): Promise<CinemetaMeta | null> {
  const cinemetaType = type === 'movie' ? 'movie' : 'series';

  try {
    const res = await axios.get<CinemetaResponse>(`${CINEMETA_BASE}/${cinemetaType}/${imdbId}.json`, {
      timeout: TIMEOUT_MS,
      validateStatus: (status) => status < 500,
    });

    if (res.status === 200 && res.data?.meta) {
      const meta = res.data.meta;
      return {
        id: imdbId,
        name: meta.name || title || imdbId,
        genres: meta.genres || [],
        year: Number(meta.year) || undefined,
        imdbRating: Number(meta.imdbRating) || undefined,
        poster: meta.poster || undefined,
      };
    }
  } catch (e) {
    const err = e as { code?: string; response?: { status?: number }; message?: string };
    if (err.code !== 'ECONNABORTED' && err.response?.status !== 404) {
      console.error(`[cinemeta] fetch failed for ${imdbId}:`, err.message);
    }
  }

  return null;
}

/**
 * Basic metadata fallback when Cinemeta is unavailable.
 */
export function getBasicMeta(imdbId: string, title: string, type: MediaType): CinemetaMeta {
  return {
    id: imdbId,
    name: title,
    genres: [],
    poster: `https://live.metahub.space/poster/medium/${imdbId}/img`,
  };
}
