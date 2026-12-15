import axios from 'axios';

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';
const TIMEOUT_MS = 5000;

/**
 * Fetch metadata from Cinemeta. Never throws: network errors, timeouts and
 * 404s all resolve to null.
 */
export async function fetchMeta(imdbId, type, title) {
  const cinemetaType = type === 'movie' || type === 'MOVIE' ? 'movie' : 'series';

  try {
    const res = await axios.get(`${CINEMETA_BASE}/${cinemetaType}/${imdbId}.json`, {
      timeout: TIMEOUT_MS,
      validateStatus: (status) => status < 500,
    });

    if (res.status === 200 && res.data?.meta) {
      const meta = res.data.meta;
      return {
        id: imdbId,
        name: meta.name || title,
        genres: meta.genres || [],
        year: meta.year ?? null,
        imdbRating: Number(meta.imdbRating) || null,
        poster: meta.poster || null,
      };
    }
  } catch (e) {
    if (e.code !== 'ECONNABORTED' && e.response?.status !== 404) {
      console.error(`[cinemeta] fetch failed for ${imdbId}:`, e.message);
    }
  }

  return null;
}

/**
 * Basic metadata fallback when Cinemeta is unavailable.
 */
export function getBasicMeta(imdbId, title, type) {
  return {
    id: imdbId,
    name: title,
    type: type === 'MOVIE' || type === 'movie' ? 'movie' : 'series',
    poster: `https://live.metahub.space/poster/medium/${imdbId}/img`,
    posterShape: 'poster',
  };
}
