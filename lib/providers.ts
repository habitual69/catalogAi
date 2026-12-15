/**
 * Provider registry - single source of truth for streaming providers.
 * `id` values are JustWatch package short names; `icon` files live in public.
 */

export type MediaType = 'movie' | 'series';

export interface Provider {
  name: string;
  types: MediaType[];
  icon: string;
}

export const PROVIDERS: Record<string, Provider> = {
  nfx: { name: 'Netflix', types: ['movie', 'series'], icon: 'netflix.webp' },
  nfk: { name: 'Netflix Kids', types: ['movie', 'series'], icon: 'netflixkids.webp' },
  hbm: { name: 'HBO Max', types: ['movie', 'series'], icon: 'hbo.webp' },
  dnp: { name: 'Disney+', types: ['movie', 'series'], icon: 'disney.webp' },
  hlu: { name: 'Hulu', types: ['movie', 'series'], icon: 'hulu.webp' },
  amp: { name: 'Prime Video', types: ['movie', 'series'], icon: 'prime.webp' },
  pmp: { name: 'Paramount+', types: ['movie', 'series'], icon: 'paramount.webp' },
  atp: { name: 'Apple TV+', types: ['movie', 'series'], icon: 'apple.webp' },
  pcp: { name: 'Peacock', types: ['movie', 'series'], icon: 'peacock.webp' },
  cru: { name: 'Crunchyroll', types: ['movie', 'series'], icon: 'crunchyroll.webp' },
  jhs: { name: 'JioHotstar', types: ['movie', 'series'], icon: 'jiohotstar.webp' },
  zee: { name: 'Zee5', types: ['movie', 'series'], icon: 'zee5.webp' },
  vil: { name: 'Videoland', types: ['movie', 'series'], icon: 'videoland.webp' },
  clv: { name: 'Clarovideo', types: ['movie', 'series'], icon: 'claro.webp' },
  gop: { name: 'Globoplay', types: ['movie', 'series'], icon: 'globo.webp' },
  hay: { name: 'Hayu', types: ['series'], icon: 'hayu.webp' },
  nlz: { name: 'NLZIET', types: ['movie', 'series'], icon: 'nlziet.webp' },
  sst: { name: 'SkyShowtime', types: ['movie', 'series'], icon: 'skyshowtime.webp' },
  mgl: { name: 'MagellanTV', types: ['movie', 'series'], icon: 'magellan.webp' },
  cts: { name: 'Curiosity Stream', types: ['movie', 'series'], icon: 'curiositystream.webp' },
  cpd: { name: 'Canal+', types: ['movie', 'series'], icon: 'canal-plus.webp' },
  stz: { name: 'Starz', types: ['movie', 'series'], icon: 'starz.webp' },
  dpe: { name: 'Discovery+', types: ['series'], icon: 'discovery-plus.webp' },
  mbi: { name: 'Mubi', types: ['movie'], icon: 'mubi.webp' },
  vki: { name: 'Viki', types: ['movie', 'series'], icon: 'viki.webp' },
  sgo: { name: 'Sky Go', types: ['movie', 'series'], icon: 'skygo.webp' },
  sonyliv: { name: 'Sony Liv', types: ['movie', 'series'], icon: 'sonyliv.webp' },
  mp9: { name: 'Movistar+', types: ['movie', 'series'], icon: 'movistar.webp' },
  shd: { name: 'Shudder', types: ['movie', 'series'], icon: 'shudder.webp' },
  bbo: { name: 'BritBox', types: ['movie', 'series'], icon: 'britbox.webp' },
  act: { name: 'Acorn TV', types: ['movie', 'series'], icon: 'acorntv.webp' },
  itv: { name: 'ITVX', types: ['movie', 'series'], icon: 'itvx.webp' },
  bbc: { name: 'BBC iPlayer', types: ['movie', 'series'], icon: 'bbciplayer.webp' },
  al4: { name: 'Channel 4', types: ['movie', 'series'], icon: 'channel4.webp' },
  crc: { name: 'Criterion Channel', types: ['movie'], icon: 'criterion.webp' },
  iqi: { name: 'iQIYI', types: ['movie', 'series'], icon: 'iqiyi.webp' },
  sha: { name: 'Shahid VIP', types: ['movie', 'series'], icon: 'shahid.webp' },
};

export const DEFAULT_PROVIDERS = ['nfx', 'dnp', 'amp', 'atp', 'hbm'];

export const DEFAULT_COUNTRY = 'US';
