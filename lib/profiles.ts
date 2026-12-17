/**
 * Built-in curated Profiles — CineSense-compatible ready-made mood, theme,
 * format, year and quality profiles computed entirely inside catalogAi from the
 * local pool, Cinemeta metadata, local Door/Analysis engine and AI scores.
 * No external API is called.
 */

import type { Category } from './ai/taxonomy';
import {
  analyzeTitle,
  type AnalyzedTitle,
  type CharacteristicAxis,
  type ClassificationHint,
  type IrritantParam,
} from './analysis';
import type { MediaType } from './providers';
import type { PoolItem } from './services/pool';

export type ProfileGroup = 'year' | 'mood' | 'theme' | 'format' | 'quality';
export type ProfileSort = 'ai' | 'rating' | 'popularity' | 'blended';

export interface ProfileDefinition {
  slug: string;
  name: string;
  group: ProfileGroup;
  description: string;
  types?: MediaType[];
  includeAny?: Category[];
  excludeAny?: Category[];
  countriesAny?: string[];
  minRating?: number;
  maxRating?: number;
  yearFrom?: number;
  yearTo?: number;
  /** Lower-case regex alternatives tested against title name, genres and description. */
  keywords?: string[];
  /** Matches if title has any of these semantic tags (OR combined with keywords when both exist). */
  tagsAny?: string[];
  /** Optional 1-5 characteristic axis bounds `[min, max]`. */
  characteristics?: Partial<Record<CharacteristicAxis, [number, number]>>;
  /** Optional 0-3 maximum irritant tolerances. */
  maxIrritants?: Partial<Record<IrritantParam, number>>;
  sort: ProfileSort;
}

export const PROFILE_GROUPS: readonly { id: ProfileGroup; label: string }[] = [
  { id: 'mood', label: 'Mood' },
  { id: 'theme', label: 'Theme' },
  { id: 'format', label: 'Format' },
  { id: 'year', label: 'Year' },
  { id: 'quality', label: 'Quality' },
];

export const PROFILES: readonly ProfileDefinition[] = [
  // Year
  {
    slug: 'top-2026',
    name: 'Top 2026',
    group: 'year',
    description: 'Best-scoring movies and series released in 2026.',
    yearFrom: 2026,
    sort: 'blended',
  },
  {
    slug: 'top-2025',
    name: 'Top 2025',
    group: 'year',
    description: 'Best-scoring movies and series released in 2025.',
    yearFrom: 2025,
    yearTo: 2025,
    sort: 'blended',
  },

  // Mood (10)
  {
    slug: 'mind-benders',
    name: 'Mind-benders',
    group: 'mood',
    description: 'Twisty, cerebral sci-fi, mystery and thrillers that challenge reality.',
    includeAny: ['Sci-Fi', 'Mystery', 'Thriller'],
    keywords: ['time|dream|mind|reality|space|alien|future|simulation|memory|paradox|twist|dimension|puzzle'],
    tagsAny: ['mind-twist', 'time-travel', 'time-loop', 'unreliable-narrator'],
    sort: 'ai',
  },
  {
    slug: 'slow-cinema',
    name: 'Slow cinema',
    group: 'mood',
    description: 'Patient, character-driven drama, documentary and romance.',
    includeAny: ['Drama', 'Documentary', 'Romance'],
    excludeAny: ['Action', 'Thriller', 'Crime', 'Horror'],
    characteristics: { pacing: [1, 3] },
    sort: 'rating',
  },
  {
    slug: 'no-grit',
    name: 'Nothing grim',
    group: 'mood',
    description: 'Light, easy-going watches without heavy bleakness, horror or crime.',
    excludeAny: ['Horror', 'Crime', 'Thriller', 'Documentary', 'Mystery'],
    minRating: 6.5,
    maxIrritants: { bleakness: 1, graphic_violence: 1, fear_factor: 1 },
    sort: 'rating',
  },
  {
    slug: 'feel-good',
    name: 'Feel-good',
    group: 'mood',
    description: 'Warm comedy, family, animation and romance picks.',
    includeAny: ['Comedy', 'Family', 'Romance', 'Animation'],
    excludeAny: ['Horror', 'Crime', 'Thriller'],
    minRating: 6,
    maxIrritants: { bleakness: 1, fear_factor: 1 },
    sort: 'ai',
  },
  {
    slug: 'funny-strange',
    name: 'Funny and strange',
    group: 'mood',
    description: 'Offbeat comedies with a weird, fantastic or sci-fi edge.',
    includeAny: ['Comedy', 'Fantasy', 'Sci-Fi', 'Animation', 'Mystery'],
    keywords: ['weird|absurd|strange|robot|alien|talking|ghost|vampire|monster|time|quirky|bizarre|surreal'],
    tagsAny: ['absurd-quirky'],
    sort: 'rating',
  },
  {
    slug: 'non-stop',
    name: 'Non-stop',
    group: 'mood',
    description: 'High-momentum action, adventure, crime and thrillers.',
    includeAny: ['Action', 'Adventure', 'Thriller', 'Crime', 'Sci-Fi'],
    minRating: 5.5,
    characteristics: { pacing: [4, 5] },
    sort: 'popularity',
  },
  {
    slug: 'pure-absurd',
    name: 'Pure absurdity',
    group: 'mood',
    description: 'Goofy, surreal and absurd comedy picks.',
    includeAny: ['Comedy', 'Animation', 'Fantasy'],
    keywords: ['absurd|parody|spoof|zombie|robot|dog|cat|animal|toy|game|loop|alien|surreal|chaotic'],
    tagsAny: ['absurd-quirky'],
    sort: 'rating',
  },
  {
    slug: 'genuinely-scary',
    name: 'Genuinely scary',
    group: 'mood',
    description: 'Dread-soaked horror and supernatural terror that actually unsettles.',
    includeAny: ['Horror', 'Mystery', 'Thriller'],
    excludeAny: ['Comedy', 'Family'],
    minRating: 6,
    keywords: ['haunt|demon|ghost|nightmare|terror|curse|possess|exorcis|creep|dread|cult'],
    tagsAny: ['scary-horror', 'eerie-mystery'],
    sort: 'rating',
  },
  {
    slug: 'visually-daring',
    name: 'Visually daring',
    group: 'mood',
    description: 'Striking cinematography, dreamscapes and bold visual worlds.',
    includeAny: ['Sci-Fi', 'Fantasy', 'Animation', 'Drama', 'Mystery'],
    minRating: 6.8,
    keywords: ['visual|dream|neon|surreal|odyssey|labyrinth|cosmos|galaxy|future|aesthetic|painterly'],
    tagsAny: ['visceral-visuals', 'sci-fi-blockbuster', 'fantasy-epic'],
    sort: 'ai',
  },
  {
    slug: 'pitch-black',
    name: 'Pitch black',
    group: 'mood',
    description: 'Dark, bleak, uncompromising crime, thriller and horror stories.',
    includeAny: ['Crime', 'Thriller', 'Horror', 'Drama'],
    excludeAny: ['Family', 'Animation'],
    characteristics: { tone: [4, 5] },
    keywords: ['dark|bleak|grim|killer|murder|brutal|noir|revenge|corrupt|sinister|night'],
    tagsAny: ['dark-gritty', 'neo-noir'],
    sort: 'rating',
  },

  // Theme (18)
  {
    slug: 'time-travel',
    name: 'Time travel',
    group: 'theme',
    description: 'Stories built around journeys across the past or future.',
    includeAny: ['Sci-Fi', 'Fantasy', 'Adventure', 'Mystery', 'Drama'],
    keywords: ['time[- ]travel|time machine|from the future|back in time|temporal|timeline|century'],
    tagsAny: ['time-travel'],
    sort: 'rating',
  },
  {
    slug: 'time-loop',
    name: 'Time loop',
    group: 'theme',
    description: 'Characters trapped reliving the same day or moment over and over.',
    keywords: ['time[- ]loop|same day|relive|loop|groundhog|repeat|over and over|reset'],
    tagsAny: ['time-loop'],
    sort: 'rating',
  },
  {
    slug: 'neo-noir',
    name: 'Neo-noir',
    group: 'theme',
    description: 'Shadowy modern detective stories, moral ambiguity and neon crime.',
    includeAny: ['Crime', 'Mystery', 'Thriller', 'Drama'],
    keywords: ['noir|detective|private eye|neon|corrupt|femme fatale|underworld|shadow|hardboiled'],
    tagsAny: ['neo-noir'],
    sort: 'rating',
  },
  {
    slug: 'in-the-courtroom',
    name: 'In the courtroom',
    group: 'theme',
    description: 'Legal dramas, high-stakes trials, juries and courtroom battles.',
    includeAny: ['Drama', 'Crime', 'Mystery', 'Thriller', 'Documentary'],
    keywords: ['courtroom|trial|jury|verdict|lawyer|attorney|prosecutor|judge|legal|testimony'],
    tagsAny: ['courtroom'],
    sort: 'rating',
  },
  {
    slug: 'found-footage',
    name: 'Found footage',
    group: 'theme',
    description: 'First-person camera recordings, mockumentaries and recovered tapes.',
    includeAny: ['Horror', 'Mystery', 'Thriller', 'Sci-Fi', 'Comedy'],
    keywords: ['found footage|camcorder|tape|mockumentary|documentary crew|camera|recorded|footage'],
    tagsAny: ['found-footage'],
    sort: 'rating',
  },
  {
    slug: 'mother-vs-evil',
    name: 'Mother against evil',
    group: 'theme',
    description: 'Fierce mothers fighting monsters, killers or impossible odds for their kids.',
    includeAny: ['Thriller', 'Horror', 'Drama', 'Action', 'Mystery'],
    keywords: ['mother|mom|daughter|son|child|protect|missing'],
    tagsAny: ['mother-vs-evil'],
    sort: 'ai',
  },
  {
    slug: 'about-food',
    name: 'About food',
    group: 'theme',
    description: 'Chefs, kitchens, restaurants and stories steeped in culinary craft.',
    includeAny: ['Drama', 'Comedy', 'Documentary', 'Romance'],
    keywords: ['chef|kitchen|restaurant|cook|culinary|food|bake|wine|menu|taste|dinner'],
    tagsAny: ['food'],
    sort: 'rating',
  },
  {
    slug: 'just-life',
    name: 'Just life',
    group: 'theme',
    description: 'Grounded slice-of-life dramas about ordinary people and quiet moments.',
    includeAny: ['Drama', 'Comedy', 'Romance'],
    excludeAny: ['Horror', 'Sci-Fi', 'Action', 'Fantasy'],
    minRating: 6.5,
    maxIrritants: { graphic_violence: 1, fear_factor: 1 },
    characteristics: { pacing: [1, 3] },
    sort: 'rating',
  },
  {
    slug: 'survival-games',
    name: 'Survival games',
    group: 'theme',
    description: 'Deadly contests, arenas and high-stakes tests where only few survive.',
    includeAny: ['Thriller', 'Sci-Fi', 'Action', 'Horror', 'Mystery'],
    keywords: ['survival|game|contest|arena|squid|battle royale|island|eliminat|trapped|deadly'],
    tagsAny: ['survival-games'],
    sort: 'popularity',
  },
  {
    slug: 'all-in-one-day',
    name: 'All in one day',
    group: 'theme',
    description: 'Stories unfolding across a single pressure-cooker day or night.',
    keywords: ['one day|one night|24 hours|single night|single day|before dawn|tonight|overnight|clock'],
    tagsAny: ['one-day'],
    sort: 'rating',
  },
  {
    slug: 'unreliable-narrator',
    name: 'Unreliable narrator',
    group: 'theme',
    description: 'Fractured memories, illusions and perspectives you cannot fully trust.',
    includeAny: ['Mystery', 'Thriller', 'Drama', 'Sci-Fi', 'Horror'],
    keywords: ['memory|amnesia|hallucinat|illusion|delusion|dream|twin|identity|truth|confess|twist'],
    tagsAny: ['unreliable-narrator', 'mind-twist'],
    sort: 'rating',
  },
  {
    slug: 'after-the-end',
    name: 'After the end',
    group: 'theme',
    description: 'Post-apocalyptic worlds, ruined civilizations and fragile survivors.',
    includeAny: ['Sci-Fi', 'Drama', 'Action', 'Adventure', 'Horror'],
    keywords: ['apocalypse|post-apocalyptic|wasteland|ruin|survivor|pandemic|extinction|collapse|bunker|fallout'],
    tagsAny: ['post-apocalyptic'],
    sort: 'rating',
  },
  {
    slug: 'teacher-and-class',
    name: 'Teacher and a tough class',
    group: 'theme',
    description: 'A teacher or mentor changing the lives of difficult students.',
    includeAny: ['Drama', 'Comedy'],
    keywords: ['teacher|professor|school|classroom|student|academy|mentor|coach|college'],
    tagsAny: ['teacher'],
    sort: 'rating',
  },
  {
    slug: 'danger-on-board',
    name: 'Danger on board',
    group: 'theme',
    description: 'Trapped on a plane, train, ship or submarine with danger aboard.',
    includeAny: ['Thriller', 'Action', 'Mystery', 'Horror'],
    keywords: ['plane|flight|train|ship|submarine|aboard|passengers|hijack|ocean|boat|vessel'],
    tagsAny: ['trapped-vehicle'],
    sort: 'popularity',
  },
  {
    slug: 'vacation-gone-wrong',
    name: 'Vacation gone wrong',
    group: 'theme',
    description: 'Holidays, resorts and family getaways that spiral out of control.',
    includeAny: ['Comedy', 'Thriller', 'Horror', 'Mystery', 'Drama'],
    keywords: ['vacation|holiday|resort|island|trip|honeymoon|hotel|summer|camp|beach|cabin'],
    tagsAny: ['vacation'],
    sort: 'popularity',
  },
  {
    slug: 'trust-no-one',
    name: 'Trust no one',
    group: 'theme',
    description: 'Tense, paranoid mysteries where anybody could be lying or guilty.',
    includeAny: ['Thriller', 'Mystery', 'Crime', 'Sci-Fi'],
    keywords: ['paranoi|conspiracy|suspect|betray|spy|agent|secret|double|lie|murder|impostor|trust'],
    tagsAny: ['paranoia'],
    sort: 'rating',
  },
  {
    slug: 'christmas-little-kids',
    name: 'Christmas with little kids',
    group: 'theme',
    description: 'Santa Claus, winter magic and gentle holiday fun for young kids.',
    includeAny: ['Family', 'Animation', 'Comedy', 'Fantasy'],
    excludeAny: ['Horror', 'Crime', 'Thriller'],
    keywords: ['christmas|santa|elf|elves|north pole|reindeer|holiday|snowman|grinch'],
    tagsAny: ['christmas'],
    sort: 'rating',
  },
  {
    slug: 'christmas-older-kids',
    name: 'Christmas with older kids and grown-ups',
    group: 'theme',
    description: 'Festive comedies, romances, mysteries and classics set around Christmas.',
    excludeAny: ['Horror'],
    keywords: ['christmas|xmas|holiday|santa|eve|december|winter|scrooge'],
    tagsAny: ['christmas'],
    sort: 'rating',
  },

  // Format (21)
  {
    slug: 'anime',
    name: 'Anime',
    group: 'format',
    description: 'Japanese animated series and films across action, fantasy and drama.',
    includeAny: ['Animation'],
    countriesAny: ['JP'],
    keywords: ['anime|shonen|seinen|isekai|manga|studio ghibli|tokyo|samurai|ninja'],
    tagsAny: ['anime'],
    sort: 'rating',
  },
  {
    slug: 'superheroes',
    name: 'Superheroes',
    group: 'format',
    description: 'Masked vigilantes, superpowers, comic universes and origin stories.',
    includeAny: ['Action', 'Adventure', 'Sci-Fi', 'Fantasy', 'Animation'],
    keywords: ['superhero|superpower|superhuman|vigilante|marvel|dc|mutant|hero|avenger|batman|spider|cape'],
    tagsAny: ['superhero'],
    sort: 'popularity',
  },
  {
    slug: 'fantasy-epics',
    name: 'Fantasy epics',
    group: 'format',
    description: 'Sweeping realms, magic systems, quests and mythical worlds.',
    includeAny: ['Fantasy', 'Adventure'],
    keywords: ['kingdom|realm|dragon|magic|wizard|sorcerer|quest|throne|sword|prophecy|myth|elf'],
    tagsAny: ['fantasy-epic'],
    sort: 'rating',
  },
  {
    slug: 'sci-fi-blockbusters',
    name: 'Sci-fi blockbusters',
    group: 'format',
    description: 'Big-scale space odysseys, alien encounters and futuristic spectacles.',
    includeAny: ['Sci-Fi'],
    keywords: ['space|galaxy|planet|alien|interstellar|mars|cyber|android|starship|future|empire|dune'],
    tagsAny: ['sci-fi-blockbuster'],
    sort: 'popularity',
  },
  {
    slug: 'crime-and-capers',
    name: 'Crime and capers',
    group: 'format',
    description: 'Slick heists, con artists, gangsters and clever criminal schemes.',
    includeAny: ['Crime'],
    keywords: ['heist|robbery|con artist|gangster|mafia|cartel|thief|vault|caper|scam|smuggl'],
    tagsAny: ['caper'],
    sort: 'rating',
  },
  {
    slug: 'spies-and-action',
    name: 'Spies and action',
    group: 'format',
    description: 'Espionage missions, covert operatives and explosive set pieces.',
    includeAny: ['Action', 'Thriller'],
    keywords: ['spy|espionage|agent|cia|mi6|assassin|covert|mission|operative|intelligence|mercenary'],
    tagsAny: ['spy'],
    sort: 'popularity',
  },
  {
    slug: 'psychological-thrillers',
    name: 'Psychological thrillers',
    group: 'format',
    description: 'Mind games, obsession, manipulation and creeping paranoia.',
    includeAny: ['Thriller', 'Mystery'],
    keywords: ['psychological|obsession|stalker|mind|manipulat|secret|paranoid|trauma|suspect'],
    tagsAny: ['psychological-thriller', 'paranoia'],
    sort: 'rating',
  },
  {
    slug: 'eerie-mysteries',
    name: 'Eerie mysteries',
    group: 'format',
    description: 'Strange disappearances, small-town secrets and atmospheric chills.',
    includeAny: ['Mystery', 'Horror', 'Sci-Fi', 'Thriller'],
    keywords: ['eerie|disappear|missing|secret|strange|supernatural|occult|curse|fog|forest|unexplained'],
    tagsAny: ['eerie-mystery'],
    sort: 'rating',
  },
  {
    slug: 'historical-epics',
    name: 'Historical epics',
    group: 'format',
    description: 'Period dramas, empires, wars and sweeping historical portraits.',
    includeAny: ['Drama', 'Action', 'Adventure', 'Documentary'],
    keywords: ['century|empire|war|king|queen|royal|ancient|medieval|victorian|historical|19th|revolution'],
    tagsAny: ['historical-epic'],
    sort: 'rating',
  },
  {
    slug: 'family-animation',
    name: 'Family animation',
    group: 'format',
    description: 'Animated adventures crafted for kids and parents together.',
    includeAny: ['Animation'],
    excludeAny: ['Horror'],
    maxIrritants: { graphic_violence: 1, sexual_content: 0, fear_factor: 1 },
    tagsAny: ['family-animation'],
    sort: 'rating',
  },
  {
    slug: 'kids-series',
    name: 'Kids series',
    group: 'format',
    description: 'Shows made for younger viewers, animation and gentle family adventures.',
    types: ['series'],
    includeAny: ['Family', 'Animation'],
    excludeAny: ['Horror', 'Crime', 'Thriller'],
    maxIrritants: { graphic_violence: 0, fear_factor: 1, strong_language: 0 },
    tagsAny: ['kids-series'],
    sort: 'rating',
  },
  {
    slug: 'fairy-tales',
    name: 'Fairy tales',
    group: 'format',
    description: 'Enchanted stories, folklore, witches, princes and timeless fables.',
    includeAny: ['Fantasy', 'Animation', 'Family'],
    keywords: ['fairy|princess|prince|witch|enchanted|curse|kingdom|magic|fable|forest|beast|giant'],
    tagsAny: ['fairy-tale'],
    sort: 'rating',
  },
  {
    slug: 'sitcoms',
    name: 'Sitcoms',
    group: 'format',
    description: 'Half-hour comedy series, ensemble hangouts and workplace laughs.',
    types: ['series'],
    includeAny: ['Comedy'],
    excludeAny: ['Horror', 'Crime', 'Thriller'],
    tagsAny: ['sitcom'],
    sort: 'popularity',
  },
  {
    slug: 'binge-series',
    name: 'Binge-worthy series',
    group: 'format',
    description: 'Serialized thrillers, mysteries and gripping dramas built to binge.',
    types: ['series'],
    includeAny: ['Drama', 'Thriller', 'Mystery', 'Crime', 'Sci-Fi'],
    minRating: 7.2,
    tagsAny: ['binge-series'],
    sort: 'ai',
  },
  {
    slug: 'romantic-comedies',
    name: 'Romantic comedies',
    group: 'format',
    description: 'Charming banter, awkward chemistry and feel-good rom-coms.',
    includeAny: ['Romance', 'Comedy'],
    excludeAny: ['Horror'],
    keywords: ['romance|romantic|love|wedding|date|dating|crush|couple|marriage|ex-'],
    tagsAny: ['rom-com'],
    sort: 'rating',
  },
  {
    slug: 'love-stories',
    name: 'Love stories',
    group: 'format',
    description: 'Heartfelt romances, bittersweet affairs and sweeping devotion.',
    includeAny: ['Romance'],
    excludeAny: ['Horror'],
    tagsAny: ['love-story'],
    sort: 'rating',
  },
  {
    slug: 'nordic-crime',
    name: 'Nordic Crime',
    group: 'format',
    description: 'Cold-climate Scandinavian mysteries, detectives and noir series.',
    includeAny: ['Crime', 'Mystery', 'Thriller'],
    countriesAny: ['DK', 'SE', 'NO', 'FI', 'IS'],
    keywords: ['nordic|scandinavian|swedish|danish|norwegian|icelandic|oslo|stockholm|copenhagen|reykjavik'],
    tagsAny: ['nordic-crime'],
    sort: 'rating',
  },
  {
    slug: 'coming-of-age',
    name: 'Coming of age',
    group: 'format',
    description: 'Growing up, teenage summers, first loves and finding your voice.',
    includeAny: ['Drama', 'Comedy', 'Romance', 'Animation'],
    excludeAny: ['Horror'],
    keywords: ['teen|high school|growing up|adolescen|youth|summer|graduation|college|coming of age|young'],
    tagsAny: ['coming-of-age'],
    sort: 'rating',
  },
  {
    slug: 'inspiring-dramas',
    name: 'Inspiring dramas',
    group: 'format',
    description: 'Uplifting human stories of resilience, courage and second chances.',
    includeAny: ['Drama', 'Documentary'],
    excludeAny: ['Horror'],
    minRating: 7.0,
    maxIrritants: { bleakness: 1, fear_factor: 1 },
    keywords: ['inspir|triumph|true story|courage|hope|dream|music|sport|championship|overcome|coach'],
    tagsAny: ['inspiring'],
    sort: 'rating',
  },
  {
    slug: 'comedy-classics',
    name: 'Comedy classics',
    group: 'format',
    description: 'Beloved older comedies with enduring laughs and high ratings.',
    includeAny: ['Comedy'],
    yearTo: 2012,
    minRating: 6.8,
    sort: 'rating',
  },
  {
    slug: 'popcorn-horror',
    name: 'Popcorn horror',
    group: 'format',
    description: 'Fun, energetic creature features, slashers and horror-comedies.',
    includeAny: ['Horror'],
    keywords: ['zombie|vampire|monster|slasher|funny|comedy|shark|creature|party|campy|halloween'],
    tagsAny: ['popcorn-horror'],
    sort: 'popularity',
  },

  // Quality (2)
  {
    slug: 'acclaimed',
    name: 'Acclaimed',
    group: 'quality',
    description: 'Highest IMDb-rated titles in your pool.',
    minRating: 8,
    sort: 'rating',
  },
  {
    slug: 'hidden-gems',
    name: 'Hidden gems',
    group: 'quality',
    description: 'Well-rated titles that are not topping the popularity charts.',
    minRating: 7.2,
    sort: 'rating',
  },
];

export const DEFAULT_PROFILE_SELECTION = ['top-2026', 'mind-benders', 'feel-good'];

const PROFILE_MAP = new Map(PROFILES.map((profile) => [profile.slug, profile]));

export function isProfileSlug(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_MAP.has(value);
}

export function getProfile(slug: string): ProfileDefinition | undefined {
  return PROFILE_MAP.get(slug);
}

/**
 * Check whether a PoolItem satisfies a ProfileDefinition using precomputed or
 * on-demand local analysis (Door, characteristics, irritants, tags, countries).
 */
export function matchesProfileDefinition(
  item: PoolItem,
  profile: ProfileDefinition,
  classification?: ClassificationHint,
  precomputed?: AnalyzedTitle
): boolean {
  if (profile.types && profile.types.length > 0 && !profile.types.includes(item.type)) {
    return false;
  }

  const analyzed = precomputed ?? analyzeTitle(item, classification);
  const mapped = new Set<string>(analyzed.categories);

  if (profile.includeAny && !profile.includeAny.some((category) => mapped.has(category))) {
    return false;
  }
  if (profile.excludeAny && profile.excludeAny.some((category) => mapped.has(category))) {
    return false;
  }

  const rating = item.imdbRating ?? Number.NEGATIVE_INFINITY;
  if (profile.minRating !== undefined && (!Number.isFinite(rating) || rating < profile.minRating)) {
    return false;
  }
  if (profile.maxRating !== undefined && (!Number.isFinite(rating) || rating > profile.maxRating)) {
    return false;
  }

  if (profile.yearFrom !== undefined && (!item.year || item.year < profile.yearFrom)) return false;
  if (profile.yearTo !== undefined && (!item.year || item.year > profile.yearTo)) return false;

  if (profile.characteristics) {
    for (const [axis, bounds] of Object.entries(profile.characteristics) as [
      CharacteristicAxis,
      [number, number],
    ][]) {
      if (!bounds) continue;
      const val = analyzed.analysis.characteristics[axis];
      if (val < bounds[0] || val > bounds[1]) return false;
    }
  }

  if (profile.maxIrritants) {
    for (const [param, maxLevel] of Object.entries(profile.maxIrritants) as [IrritantParam, number][]) {
      if (maxLevel === undefined) continue;
      if (analyzed.analysis.irritants[param] > maxLevel) return false;
    }
  }

  // Country / keyword / semantic tag matching:
  // If countriesAny, keywords, or tagsAny are set, matching ANY of them counts
  // as a positive thematic/format match.
  const hasKeywordRule = Boolean(profile.keywords && profile.keywords.length > 0);
  const hasTagRule = Boolean(profile.tagsAny && profile.tagsAny.length > 0);
  const hasCountryRule = Boolean(profile.countriesAny && profile.countriesAny.length > 0);

  if (hasKeywordRule || hasTagRule || hasCountryRule) {
    let matchedSignal = false;
    if (hasCountryRule && profile.countriesAny!.some((c) => analyzed.countries.includes(c))) {
      matchedSignal = true;
    }
    if (!matchedSignal && hasTagRule && profile.tagsAny!.some((t) => analyzed.tags.includes(t))) {
      matchedSignal = true;
    }
    if (!matchedSignal && hasKeywordRule) {
      const haystack = `${item.name} ${item.genres.join(' ')} ${item.description ?? ''}`.toLowerCase();
      if (new RegExp(profile.keywords!.join('|'), 'i').test(haystack)) {
        matchedSignal = true;
      }
    }
    if (!matchedSignal) return false;
  }

  return true;
}
