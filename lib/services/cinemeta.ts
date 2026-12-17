import axios from 'axios';
import type { MediaType } from '../providers';

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';
const TIMEOUT_MS = 5000;
const RATE_LIMIT_FALLBACK_MS = 1500;
const RATE_LIMIT_MAX_MS = 5000;

function parseRetryAfterMs(header: unknown): number {
  if (typeof header !== 'string' || !header.trim()) return RATE_LIMIT_FALLBACK_MS;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(RATE_LIMIT_MAX_MS, Math.max(500, Math.round(seconds * 1000)));
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(RATE_LIMIT_MAX_MS, Math.max(500, delta));
  }
  return RATE_LIMIT_FALLBACK_MS;
}

export interface CinemetaMeta {
  id: string;
  name: string;
  genres: string[];
  year?: number;
  imdbRating?: number;
  poster?: string;
  description?: string;
  country?: string;
  runtime?: string;
}

interface CinemetaResponse {
  meta?: {
    name?: string;
    genres?: string[];
    year?: number | string;
    imdbRating?: number | string;
    poster?: string;
    description?: string;
    country?: string;
    runtime?: string;
  };
}

/**
 * Fetch metadata from Cinemeta. Never throws: network errors, timeouts and
 * 404s all resolve to null.
 */
export async function fetchMeta(imdbId: string, type: MediaType, title?: string): Promise<CinemetaMeta | null> {
  const cinemetaType = type === 'movie' ? 'movie' : 'series';

  try {
    const url = `${CINEMETA_BASE}/${cinemetaType}/${imdbId}.json`;
    let res = await axios.get<CinemetaResponse>(url, {
      timeout: TIMEOUT_MS,
      validateStatus: (status) => status < 500,
    });

    if (res.status === 429) {
      const waitMs = parseRetryAfterMs(res.headers?.['retry-after']);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      res = await axios.get<CinemetaResponse>(url, {
        timeout: TIMEOUT_MS,
        validateStatus: (status) => status < 500,
      });
    }

    if (res.status === 200 && res.data?.meta) {
      const meta = res.data.meta;
      return {
        id: imdbId,
        name: meta.name || title || imdbId,
        genres: meta.genres || [],
        year: Number(meta.year) || undefined,
        imdbRating: Number(meta.imdbRating) || undefined,
        poster: meta.poster || undefined,
        description: typeof meta.description === 'string' && meta.description.trim() ? meta.description.trim() : undefined,
        country: typeof meta.country === 'string' && meta.country.trim() ? meta.country.trim() : undefined,
        runtime: typeof meta.runtime === 'string' && meta.runtime.trim() ? meta.runtime.trim() : undefined,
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
