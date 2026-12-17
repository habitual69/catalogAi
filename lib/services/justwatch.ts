import axios from 'axios';
import { PROVIDERS, type MediaType } from '../providers';

const JUSTWATCH_URL = 'https://apis.justwatch.com/graphql';
const HOME_COUNTRY_FALLBACK_THRESHOLD = 5;

export function justwatchPackageId(provider: string): string {
  return PROVIDERS[provider]?.packageId ?? provider;
}

export const COUNTRY_LANGUAGES: Record<string, string> = {
  BR: 'pt',
  FR: 'fr',
  DE: 'de',
  ES: 'es',
  NL: 'nl',
  IT: 'it',
  PT: 'pt',
  MX: 'es',
  AR: 'es',
  JP: 'ja',
  KR: 'ko',
  TR: 'tr',
  PL: 'pl',
  SE: 'sv',
  DK: 'da',
  NO: 'no',
  FI: 'fi',
  RU: 'ru',
  IN: 'en',
};

export function languageForCountry(country: string): string {
  return Object.hasOwn(COUNTRY_LANGUAGES, country) ? COUNTRY_LANGUAGES[country] : 'en';
}

const POPULAR_TITLES_QUERY = `query GetPopularTitles(
  $country: Country!
  $popularTitlesFilter: TitleFilter
  $popularAfterCursor: String
  $popularTitlesSortBy: PopularTitlesSorting! = POPULAR
  $first: Int!
  $language: Language!
  $offset: Int = 0
  $sortRandomSeed: Int! = 0
  $profile: PosterProfile
  $backdropProfile: BackdropProfile
  $format: ImageFormat
) {
  popularTitles(
    country: $country
    filter: $popularTitlesFilter
    offset: $offset
    after: $popularAfterCursor
    sortBy: $popularTitlesSortBy
    first: $first
    sortRandomSeed: $sortRandomSeed
  ) {
    totalCount
    pageInfo {
      startCursor
      endCursor
      hasPreviousPage
      hasNextPage
      __typename
    }
    edges {
      ...PopularTitleGraphql
      __typename
    }
    __typename
  }
}

fragment PopularTitleGraphql on PopularTitlesEdge {
  cursor
  node {
    id
    objectId
    objectType
    content(country: $country, language: $language) {
      externalIds {
        imdbId
      }
      title
      fullPath
      scoring {
        imdbScore
        __typename
      }
      posterUrl(profile: $profile, format: $format)
      ... on ShowContent {
        backdrops(profile: $backdropProfile, format: $format) {
          backdropUrl
          __typename
        }
        __typename
      }
      __typename
    }
    __typename
  }
  __typename
}`;

export interface TrendingOptions {
  provider: string;
  type: MediaType;
  country: string;
  language?: string;
  limit?: number;
}

export interface TrendingTitle {
  imdbId: string;
  title: string;
  rank: number;
  posterUrl?: string;
}

export function buildQuery({
  provider,
  type = 'movie',
  country = 'US',
  language = languageForCountry(country),
  limit = 100,
}: TrendingOptions): { operationName: string; variables: Record<string, unknown>; query: string } {
  return {
    operationName: 'GetPopularTitles',
    variables: {
      popularTitlesSortBy: 'TRENDING',
      first: limit,
      platform: 'WEB',
      sortRandomSeed: 0,
      popularAfterCursor: '',
      offset: null,
      popularTitlesFilter: {
        ageCertifications: [],
        excludeGenres: [],
        excludeProductionCountries: [],
        genres: [],
        objectTypes: [type === 'movie' ? 'MOVIE' : 'SHOW'],
        productionCountries: [],
        packages: [justwatchPackageId(provider)],
        excludeIrrelevantTitles: false,
        presentationTypes: [],
        monetizationTypes: [],
      },
      language,
      country,
    },
    query: POPULAR_TITLES_QUERY,
  };
}

function posterUrlFor(justwatchPosterUrl: string | undefined, imdbId: string): string {
  const posterId = justwatchPosterUrl?.match(/\/poster\/([0-9]+)\//)?.pop();
  return posterId
    ? `https://images.justwatch.com/poster/${posterId}/s332/img`
    : `https://live.metahub.space/poster/medium/${imdbId}/img`;
}

interface PopularTitlesResponse {
  data?: {
    popularTitles?: {
      edges?: {
        node?: {
          content?: {
            externalIds?: { imdbId?: string };
            title: string;
            posterUrl?: string;
          };
        };
      }[];
    };
  };
}

async function fetchTrendingPage({
  provider,
  type = 'movie',
  country = 'US',
  language = languageForCountry(country),
  limit = 100,
}: TrendingOptions): Promise<TrendingTitle[]> {
  const res = await axios.post<PopularTitlesResponse>(
    JUSTWATCH_URL,
    buildQuery({ provider, type, country, language, limit }),
    { timeout: 20000 }
  );
  const edges = res.data?.data?.popularTitles?.edges || [];

  return edges
    .map((edge, index): TrendingTitle | null => {
      const content = edge?.node?.content;
      if (!content) return null;
      const imdbId = content.externalIds?.imdbId;
      if (!imdbId) return null;
      return {
        imdbId,
        title: content.title,
        rank: index,
        posterUrl: posterUrlFor(content.posterUrl, imdbId),
      };
    })
    .filter((t): t is TrendingTitle => t !== null);
}

export async function getTrending({
  provider,
  type = 'movie',
  country = 'US',
  language = languageForCountry(country),
  limit = 100,
}: TrendingOptions): Promise<TrendingTitle[]> {
  try {
    const primary = await fetchTrendingPage({ provider, type, country, language, limit });
    const homeCountry = PROVIDERS[provider]?.homeCountry;
    if (
      primary.length < HOME_COUNTRY_FALLBACK_THRESHOLD &&
      homeCountry &&
      homeCountry !== country
    ) {
      const fallback = await fetchTrendingPage({
        provider,
        type,
        country: homeCountry,
        language: languageForCountry(homeCountry),
        limit,
      });
      if (fallback.length > primary.length) return fallback;
    }
    return primary;
  } catch (e) {
    console.error(`[justwatch] ${provider}/${type} ${country} failed:`, e instanceof Error ? e.message : e);
    return [];
  }
}
