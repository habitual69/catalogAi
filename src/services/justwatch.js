import axios from 'axios';

const JUSTWATCH_URL = 'https://apis.justwatch.com/graphql';

export const COUNTRY_LANGUAGES = {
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

export function languageForCountry(country) {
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

export function buildQuery({ provider, type = 'movie', country = 'US', language = languageForCountry(country), limit = 100 }) {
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
        packages: [provider],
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

function posterUrlFor(justwatchPosterUrl, imdbId) {
  const posterId = justwatchPosterUrl?.match(/\/poster\/([0-9]+)\//)?.pop();
  return posterId
    ? `https://images.justwatch.com/poster/${posterId}/s332/img`
    : `https://live.metahub.space/poster/medium/${imdbId}/img`;
}

export async function getTrending({ provider, type = 'movie', country = 'US', language = languageForCountry(country), limit = 100 }) {
  try {
    const res = await axios.post(JUSTWATCH_URL, buildQuery({ provider, type, country, language, limit }), { timeout: 20000 });
    const edges = res.data?.data?.popularTitles?.edges || [];

    return edges
      .map((edge, index) => {
        const content = edge?.node?.content;
        const imdbId = content?.externalIds?.imdbId;
        if (!imdbId) return null;
        return {
          imdbId,
          title: content.title,
          rank: index,
          posterUrl: posterUrlFor(content.posterUrl, imdbId),
        };
      })
      .filter(Boolean);
  } catch (e) {
    console.error(`[justwatch] ${provider}/${type} ${country} failed:`, e.message);
    return [];
  }
}
