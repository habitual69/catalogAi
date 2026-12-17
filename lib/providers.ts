/**
 * Provider registry - single source of truth for streaming providers.
 * `id` values are JustWatch package short names; SVG `icon` files live in public/logos.
 */

export type MediaType = 'movie' | 'series';

export interface Provider {
  name: string;
  types: MediaType[];
  icon: string;
  /** JustWatch package `shortName` when it differs from our provider key. */
  packageId?: string;
  /** Primary regional JustWatch country code used as fallback when unavailable in another region. */
  homeCountry?: string;
}

export const PROVIDERS: Record<string, Provider> = {
  nfx: { name: 'Netflix', types: ['movie', 'series'], icon: 'logos/nfx.svg' },
  nfk: { name: 'Netflix Kids', types: ['movie', 'series'], icon: 'logos/nfk.svg' },
  hbm: { name: 'HBO Max', types: ['movie', 'series'], icon: 'logos/hbm.svg' },
  dnp: { name: 'Disney+', types: ['movie', 'series'], icon: 'logos/dnp.svg' },
  hlu: { name: 'Hulu', types: ['movie', 'series'], icon: 'logos/hlu.svg', homeCountry: 'US' },
  amp: { name: 'Prime Video', types: ['movie', 'series'], icon: 'logos/amp.svg' },
  pmp: { name: 'Paramount+', types: ['movie', 'series'], icon: 'logos/pmp.svg', homeCountry: 'US' },
  atp: { name: 'Apple TV+', types: ['movie', 'series'], icon: 'logos/atp.svg' },
  pcp: { name: 'Peacock', types: ['movie', 'series'], icon: 'logos/pcp.svg', homeCountry: 'US' },
  cru: { name: 'Crunchyroll', types: ['movie', 'series'], icon: 'logos/cru.svg' },
  jhs: { name: 'JioHotstar', types: ['movie', 'series'], icon: 'logos/jhs.svg', homeCountry: 'IN' },
  zee: { name: 'Zee5', types: ['movie', 'series'], icon: 'logos/zee.svg', homeCountry: 'IN' },
  vil: { name: 'Videoland', types: ['movie', 'series'], icon: 'logos/vil.svg', homeCountry: 'NL' },
  clv: { name: 'Clarovideo', types: ['movie', 'series'], icon: 'logos/clv.svg', homeCountry: 'BR' },
  gop: { name: 'Globoplay', types: ['movie', 'series'], icon: 'logos/gop.svg', homeCountry: 'BR' },
  hay: { name: 'Hayu', types: ['series'], icon: 'logos/hay.svg', homeCountry: 'GB' },
  nlz: { name: 'NLZIET', types: ['movie', 'series'], icon: 'logos/nlz.svg', homeCountry: 'NL' },
  sst: { name: 'SkyShowtime', types: ['movie', 'series'], icon: 'logos/sst.svg', homeCountry: 'NL' },
  mgl: { name: 'MagellanTV', types: ['movie', 'series'], icon: 'logos/mgl.svg' },
  cts: { name: 'Curiosity Stream', types: ['movie', 'series'], icon: 'logos/cts.svg' },
  cpd: { name: 'Canal+', types: ['movie', 'series'], icon: 'logos/cpd.svg', homeCountry: 'FR' },
  stz: { name: 'Starz', types: ['movie', 'series'], icon: 'logos/stz.svg', homeCountry: 'US' },
  dpe: { name: 'Discovery+', types: ['series'], icon: 'logos/dpe.svg' },
  mbi: { name: 'Mubi', types: ['movie'], icon: 'logos/mbi.svg' },
  vki: { name: 'Viki', types: ['movie', 'series'], icon: 'logos/vki.svg' },
  sgo: { name: 'Sky Go', types: ['movie', 'series'], icon: 'logos/sgo.svg', homeCountry: 'DE' },
  sonyliv: {
    name: 'Sony Liv',
    types: ['movie', 'series'],
    icon: 'logos/sonyliv.svg',
    packageId: 'snl',
    homeCountry: 'IN',
  },
  mp9: { name: 'Movistar+', types: ['movie', 'series'], icon: 'logos/mp9.svg', homeCountry: 'ES' },
  shd: { name: 'Shudder', types: ['movie', 'series'], icon: 'logos/shd.svg', homeCountry: 'US' },
  bbo: { name: 'BritBox', types: ['movie', 'series'], icon: 'logos/bbo.svg', homeCountry: 'GB' },
  act: { name: 'Acorn TV', types: ['movie', 'series'], icon: 'logos/act.svg', homeCountry: 'US' },
  itv: { name: 'ITVX', types: ['movie', 'series'], icon: 'logos/itv.svg', homeCountry: 'GB' },
  bbc: { name: 'BBC iPlayer', types: ['movie', 'series'], icon: 'logos/bbc.svg', homeCountry: 'GB' },
  al4: { name: 'Channel 4', types: ['movie', 'series'], icon: 'logos/al4.svg', homeCountry: 'GB' },
  crc: { name: 'Criterion Channel', types: ['movie'], icon: 'logos/crc.svg', homeCountry: 'US' },
  iqi: { name: 'iQIYI', types: ['movie', 'series'], icon: 'logos/iqi.svg' },
  sha: { name: 'Shahid VIP', types: ['movie', 'series'], icon: 'logos/sha.svg' },
};

export const DEFAULT_PROVIDERS = ['nfx', 'dnp', 'amp', 'atp', 'hbm'];

export const DEFAULT_COUNTRY = 'US';
