/**
 * Local title Door & multi-axis Analysis engine.
 *
 * Computes CineSense-style mood axes, irritant levels, age guidance, theme/format
 * tags and recommendation score purely inside catalogAi from Cinemeta metadata,
 * JustWatch signals and catalogAi's own AI classifications/scores. No external
 * API is called.
 */

import { mapGenre, type Category } from './ai/taxonomy';
import type { PoolItem } from './services/pool';

export type CharacteristicAxis = 'tone' | 'humor' | 'pacing' | 'intellectual_demand';
export type IrritantParam =
  | 'bleakness'
  | 'fear_factor'
  | 'graphic_violence'
  | 'sexual_content'
  | 'strong_language'
  | 'open_ending'
  | 'absurdism'
  | 'complexity_overload'
  | 'vulgar_humor';

export interface DoorAge {
  rating: string;
  minAge: number;
  reason: string | null;
}

export interface DoorMood {
  axis: CharacteristicAxis;
  key: string;
  text: string;
}

export interface DoorIrritant {
  param: IrritantParam;
  key: string;
  text: string;
  level: number;
  level_text: string;
}

export interface Door {
  age: DoorAge | null;
  mood: DoorMood[];
  main_irritant: DoorIrritant | null;
  score: number | null;
}

export interface Analysis {
  criteria: Record<string, number>;
  characteristics: Record<CharacteristicAxis, number>;
  irritants: Record<IrritantParam, number>;
  range: null;
}

export interface ClassificationHint {
  categories?: string[];
  source?: string;
  score?: number;
}

export interface AnalyzedTitle {
  door: Door;
  analysis: Analysis;
  tags: string[];
  countries: string[];
  categories: Category[];
}

const COUNTRY_TO_ISO: Record<string, string> = {
  'united states': 'US',
  usa: 'US',
  'united states of america': 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  'great britain': 'GB',
  england: 'GB',
  canada: 'CA',
  australia: 'AU',
  'new zealand': 'NZ',
  ireland: 'IE',
  france: 'FR',
  germany: 'DE',
  'west germany': 'DE',
  spain: 'ES',
  italy: 'IT',
  portugal: 'PT',
  netherlands: 'NL',
  belgium: 'BE',
  switzerland: 'CH',
  austria: 'AT',
  denmark: 'DK',
  sweden: 'SE',
  norway: 'NO',
  finland: 'FI',
  iceland: 'IS',
  poland: 'PL',
  'czech republic': 'CZ',
  czechia: 'CZ',
  hungary: 'HU',
  romania: 'RO',
  greece: 'GR',
  bulgaria: 'BG',
  ukraine: 'UA',
  russia: 'RU',
  turkey: 'TR',
  israel: 'IL',
  japan: 'JP',
  'south korea': 'KR',
  'republic of korea': 'KR',
  korea: 'KR',
  china: 'CN',
  'hong kong': 'HK',
  taiwan: 'TW',
  india: 'IN',
  thailand: 'TH',
  indonesia: 'ID',
  brazil: 'BR',
  mexico: 'MX',
  argentina: 'AR',
  colombia: 'CO',
  chile: 'CL',
  'south africa': 'ZA',
};

export function parseCountries(raw?: string): string[] {
  if (!raw) return [];
  const codes: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^[A-Z]{2}$/.test(trimmed)) {
      codes.push(trimmed);
      continue;
    }
    const iso = COUNTRY_TO_ISO[trimmed.toLowerCase()];
    if (iso) codes.push(iso);
  }
  return [...new Set(codes)];
}

const MOOD_LABELS: Record<CharacteristicAxis, readonly [string, string, string, string, string]> = {
  tone: ['Warm', 'Light', 'Balanced', 'Serious', 'Dark'],
  pacing: ['Meditative', 'Slow burn', 'Steady pace', 'Brisk', 'Non-stop'],
  intellectual_demand: ['Easy watch', 'Engaging', 'Layered', 'Puzzle-like', 'Dense'],
  humor: ['No humour', 'Some humour', 'Witty', 'Very funny', 'Absurd'],
};

const IRRITANT_LABELS: Record<IrritantParam, string> = {
  bleakness: 'Heavy, sombre mood',
  fear_factor: 'Intense scares & dread',
  graphic_violence: 'Graphic violence',
  sexual_content: 'Sexual content',
  strong_language: 'Strong language',
  open_ending: 'Ending left open',
  absurdism: 'Surreal / absurd style',
  complexity_overload: 'Dense, demanding plot',
  vulgar_humor: 'Crude or vulgar humour',
};

const LEVEL_TEXT = ['none', 'mild', 'noticeable', 'strong'] as const;

const TAG_PATTERNS: readonly [string, RegExp][] = [
  ['time-travel', /\btime[- ]travel|time machine|from the future|back in time|temporal\b/i],
  ['time-loop', /\btime[- ]loop|relives? the same day|same day over|stuck in a loop|groundhog\b/i],
  ['neo-noir', /\bnoir|hard[- ]?boiled|neon[- ]lit|private eye|femme fatale|corrupt city\b/i],
  ['courtroom', /\bcourtroom|trial|jury|verdict|prosecutor|defense attorney|lawyer|judge\b/i],
  ['found-footage', /\bfound footage|camcorder|bodycam|dashcam|mockumentary|lost tape\b/i],
  ['mother-vs-evil', /\b(mother|mom)\b.*\b(protect|save|rescue|demon|killer|evil|monster|daughter|son)\b|\bprotect her (child|son|daughter|family)\b/i],
  ['food', /\bchef|restaurant|kitchen|culinary|cooking|bake|bakery|food|wine|michelin\b/i],
  ['slice-of-life', /\beveryday life|quiet life|small town|ordinary|neighbours|neighbors|slice of life\b/i],
  ['survival-games', /\bsurvival game|deadly game|battle royale|contestants|last one standing|squid|arena\b/i],
  ['one-day', /\bone day|single night|over one night|24 hours|one night|single day|before dawn\b/i],
  ['unreliable-narrator', /\bunreliable|hallucinat|amnesia|memory loss|split personality|delusion|illusion|perception\b/i],
  ['post-apocalyptic', /\bpost-apocalyptic|apocalypse|after the end|wasteland|extinction|survivors of a|collapse of civilization\b/i],
  ['teacher', /\bteacher|professor|classroom|students|mentor|high school class|academy\b/i],
  ['trapped-vehicle', /\b(plane|flight|train|submarine|bus|ship|cruise)\b.*\b(hijack|killer|trapped|bomb|hostage|aboard|on board)\b|\bon board\b/i],
  ['vacation', /\bvacation|holiday|resort|getaway|honeymoon|tropical island|camping trip\b/i],
  ['paranoia', /\bparanoi|trust no one|conspiracy|double agent|infiltrat|impostor|who is the killer|suspect each other\b/i],
  ['christmas', /\bchristmas|santa claus|north pole|holiday spirit|eve\b/i],
  ['anime', /\banime|shonen|seinen|isekai|studio ghibli|manga\b/i],
  ['superhero', /\bsuperhero|superpower|superhuman|vigilante|marvel|dc comics|mutant|avenger|justice league\b/i],
  ['fantasy-epic', /\bkingdom|realm|dragon|prophecy|quest|sorcerer|wizard|magic|mythical|throne\b/i],
  ['sci-fi-blockbuster', /\bgalaxy|spaceship|interstellar|planet|mars|cyberpunk|android|dystopia|portal|multiverse\b/i],
  ['caper', /\bheist|robbery|con artist|caper|scam|vault|gangster|cartel|mafia\b/i],
  ['spy', /\bspy|espionage|cia|mi6|mossad|secret agent|assassin|covert|operative\b/i],
  ['psychological-thriller', /\bpsychological|obsession|stalker|mind games|manipulat|gaslight|paranoia\b/i],
  ['eerie-mystery', /\beerie|haunt|occult|curse|disappearance|unexplained|supernatural|creepy|cult\b/i],
  ['historical-epic', /\bcentury|empire|war|ancient|victorian|medieval|king|queen|historical|19th|18th|world war\b/i],
  ['fairy-tale', /\bfairy tale|princess|enchanted|folklore|fable|cursed|witch|goblin\b/i],
  ['sitcom', /\bsitcom|roommates|workplace comedy|dysfunctional family|misadventures\b/i],
  ['rom-com', /\bromantic comedy|rom-com|meet-cute|fake dating|awkward romance|love triangle\b/i],
  ['love-story', /\bfall in love|true love|soulmate|heartbreak|forbidden love|passionate affair|romance\b/i],
  ['coming-of-age', /\bcoming[- ]of[- ]age|teenager|high school|growing up|adolescen|graduation|first love\b/i],
  ['inspiring', /\binspiring|triumph|against all odds|true story|underdog|courage|hope|resilience\b/i],
  ['visceral-visuals', /\bvisual|dreamscape|surreal|neon|cinematography|avant-garde|hallucinatory|odyssey|labyrinth\b/i],
  ['mind-twist', /\btimeline|dream|simulation|paradox|twist|reality|dimension|memory|subconscious|puzzle\b/i],
  ['absurd-quirky', /\babsurd|bizarre|eccentric|quirky|offbeat|surreal|deadpan|satire|spoof|parody\b/i],
  ['dark-gritty', /\bgrim|bleak|brutal|relentless|serial killer|torture|nihilist|harrowing|darkness\b/i],
  ['gore-violence', /\bblood|gore|massacre|slaughter|brutal murder|cartel|shootout|slasher|violence\b/i],
  ['scary-horror', /\bterrifying|nightmare|demon|possession|ghost|poltergeist|haunted|terror|dread|exorcis\b/i],
];

const NORDIC_COUNTRIES = new Set(['DK', 'SE', 'NO', 'FI', 'IS']);

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function runtimeMinutes(runtime?: string): number | undefined {
  if (!runtime) return undefined;
  const match = runtime.match(/(\d+)/);
  return match ? Number(match[1]) : undefined;
}

/**
 * Compute full Door, Analysis, tags and origin countries for a catalog title.
 */
export function analyzeTitle(item: PoolItem, hint?: ClassificationHint): AnalyzedTitle {
  const categories = new Set<Category>();
  for (const c of hint?.categories ?? []) {
    const mapped = mapGenre(c);
    if (mapped) categories.add(mapped);
  }
  for (const g of item.genres) {
    const mapped = mapGenre(g);
    if (mapped) categories.add(mapped);
  }

  const countries = parseCountries(item.country);
  const haystack = `${item.name} ${item.genres.join(' ')} ${item.description ?? ''}`.toLowerCase();
  const tags = new Set<string>();

  for (const [tag, pattern] of TAG_PATTERNS) {
    if (pattern.test(haystack)) tags.add(tag);
  }
  if (categories.has('Animation') && (countries.includes('JP') || /\banime\b/i.test(haystack))) {
    tags.add('anime');
  }
  if (
    (categories.has('Crime') || categories.has('Mystery') || categories.has('Thriller')) &&
    countries.some((c) => NORDIC_COUNTRIES.has(c))
  ) {
    tags.add('nordic-crime');
  }
  if (categories.has('Animation') && categories.has('Family')) {
    tags.add('family-animation');
  }
  if (item.type === 'series' && categories.has('Family') && !categories.has('Horror')) {
    tags.add('kids-series');
  }
  if (item.type === 'series' && categories.has('Comedy') && !categories.has('Drama')) {
    tags.add('sitcom');
  }
  if (item.type === 'series' && (categories.has('Thriller') || categories.has('Mystery') || categories.has('Crime') || categories.has('Sci-Fi'))) {
    tags.add('binge-series');
  }
  if (categories.has('Comedy') && categories.has('Romance')) {
    tags.add('rom-com');
  }
  if (categories.has('Comedy') && (item.year ?? 9999) < 2012 && (item.imdbRating ?? 0) >= 6.8) {
    tags.add('comedy-classic');
  }
  if (categories.has('Horror') && !tags.has('dark-gritty') && (categories.has('Comedy') || categories.has('Action') || categories.has('Adventure'))) {
    tags.add('popcorn-horror');
  }

  // Characteristics (1..5)
  let tone = 3;
  if (categories.has('Horror') || categories.has('Crime') || categories.has('Thriller')) tone += 1;
  if (tags.has('dark-gritty') || tags.has('neo-noir') || tags.has('post-apocalyptic')) tone += 1;
  if (categories.has('Comedy') || categories.has('Family') || categories.has('Animation')) tone -= 1;
  if (categories.has('Romance') || tags.has('fairy-tale') || tags.has('christmas')) tone -= 1;
  if (tags.has('scary-horror') && tone < 5) tone = Math.max(tone, 4);
  tone = clampInt(tone, 1, 5);

  let humor = 1;
  if (categories.has('Comedy')) humor = 4;
  else if (categories.has('Animation') || categories.has('Family') || categories.has('Romance')) humor = 2;
  if (tags.has('absurd-quirky')) humor = Math.max(humor, 4);
  if (categories.has('Comedy') && tags.has('absurd-quirky')) humor = 5;
  if (categories.has('Horror') && !categories.has('Comedy')) humor = Math.min(humor, 1);
  if (categories.has('Documentary') && !categories.has('Comedy')) humor = 1;
  humor = clampInt(humor, 1, 5);

  let pacing = 3;
  const mins = runtimeMinutes(item.runtime);
  if (categories.has('Action') || categories.has('Adventure')) pacing += 1;
  if (categories.has('Thriller') || tags.has('one-day') || tags.has('survival-games')) pacing += 1;
  if (categories.has('Drama') && !categories.has('Action') && !categories.has('Thriller')) pacing -= 1;
  if (categories.has('Documentary')) pacing -= 1;
  if (mins && mins >= 145 && !categories.has('Action')) pacing -= 1;
  pacing = clampInt(pacing, 1, 5);

  let demand = 2;
  if (categories.has('Sci-Fi') || categories.has('Mystery')) demand += 1;
  if (categories.has('Documentary') || categories.has('Drama')) demand += 1;
  if (tags.has('mind-twist') || tags.has('unreliable-narrator') || tags.has('time-loop') || tags.has('time-travel')) {
    demand = Math.max(demand, 4);
  }
  if (categories.has('Family') || tags.has('popcorn-horror') || tags.has('sitcom')) demand = Math.min(demand, 2);
  if (tags.has('kids-series')) demand = 1;
  demand = clampInt(demand, 1, 5);

  // Irritants (0..3)
  const bleakness = clampInt(
    (tone >= 5 ? 2 : tone === 4 ? 1 : 0) + (tags.has('dark-gritty') || tags.has('post-apocalyptic') ? 1 : 0),
    0,
    3
  );
  const fear_factor = clampInt(
    (categories.has('Horror') ? 2 : categories.has('Thriller') ? 1 : 0) + (tags.has('scary-horror') || tags.has('eerie-mystery') ? 1 : 0),
    0,
    3
  );
  const graphic_violence = clampInt(
    (categories.has('Action') || categories.has('Crime') || categories.has('Horror') ? 1 : 0) +
      (tags.has('gore-violence') || tags.has('survival-games') ? 2 : 0),
    0,
    3
  );
  const sexual_content = clampInt(
    /\berotic|sensual|affair|seduction|nudity|stripper|prostitut\b/i.test(haystack) ? 2 : categories.has('Romance') && tone >= 4 ? 1 : 0,
    0,
    3
  );
  const strong_language = clampInt(
    categories.has('Crime') || tags.has('caper') || tags.has('dark-gritty') ? 2 : categories.has('Thriller') || categories.has('Action') ? 1 : 0,
    0,
    3
  );
  const open_ending = clampInt(
    tags.has('mind-twist') || tags.has('unreliable-narrator') || tags.has('eerie-mystery') ? 2 : categories.has('Mystery') ? 1 : 0,
    0,
    3
  );
  const absurdism = clampInt(
    tags.has('absurd-quirky') ? (humor >= 4 ? 3 : 2) : categories.has('Fantasy') && categories.has('Comedy') ? 1 : 0,
    0,
    3
  );
  const complexity_overload = clampInt(demand >= 5 ? 3 : demand === 4 ? 2 : demand === 3 ? 1 : 0, 0, 3);
  const vulgar_humor = clampInt(/\bvulgar|raunchy|crude|hangover|frat|stoner\b/i.test(haystack) ? 2 : 0, 0, 3);

  const irritants: Record<IrritantParam, number> = {
    bleakness,
    fear_factor,
    graphic_violence,
    sexual_content,
    strong_language,
    open_ending,
    absurdism,
    complexity_overload,
    vulgar_humor,
  };

  // Pick main irritant (highest level >= 1)
  let mainIrritant: DoorIrritant | null = null;
  let maxLevel = 0;
  for (const param of Object.keys(irritants) as IrritantParam[]) {
    const level = irritants[param];
    if (level > maxLevel) {
      maxLevel = level;
      mainIrritant = {
        param,
        key: `irritants.${param}`,
        text: IRRITANT_LABELS[param],
        level,
        level_text: LEVEL_TEXT[level],
      };
    }
  }

  // Age rating & rationale
  let minAge = 6;
  const reasons: string[] = [];
  if (graphic_violence >= 2 || fear_factor >= 3 || sexual_content >= 3) {
    minAge = 18;
  } else if (fear_factor >= 2 || bleakness >= 2 || strong_language >= 2 || graphic_violence >= 1 || sexual_content >= 2) {
    minAge = 16;
  } else if (tone >= 4 || demand >= 4 || categories.has('Action') || categories.has('Sci-Fi') || categories.has('Mystery')) {
    minAge = 12;
  }
  if (categories.has('Family') && minAge > 12 && fear_factor === 0 && graphic_violence === 0) {
    minAge = 6;
  }
  if (graphic_violence >= 2) reasons.push('graphic violence');
  else if (graphic_violence === 1) reasons.push('action violence');
  if (fear_factor >= 2) reasons.push('intense frightening scenes');
  if (bleakness >= 2) reasons.push('a heavy, sombre tone');
  if (strong_language >= 2) reasons.push('strong language');
  if (sexual_content >= 2) reasons.push('mature sexual themes');
  if (demand >= 4) reasons.push('puzzle-like plot complexity');

  const ageRating = `${minAge}+`;
  const ageReason =
    reasons.length > 0
      ? `Rated ${ageRating} for ${reasons.join(', ')}.`
      : minAge <= 6
        ? 'Suitable for all ages and family viewing.'
        : `Rated ${ageRating} for mild thematic tension.`;

  // Score (1..9) combining AI recommendation score (if LLM-classified) and IMDb rating
  const imdb = typeof item.imdbRating === 'number' && item.imdbRating > 0 ? item.imdbRating : undefined;
  const aiScore = hint?.source === 'llm' && typeof hint.score === 'number' ? hint.score : undefined;
  let score: number | null = null;
  if (aiScore !== undefined && imdb !== undefined) {
    score = clampInt((aiScore / 100) * 4.5 + (imdb / 10) * 4.5, 1, 9);
  } else if (imdb !== undefined) {
    score = clampInt(imdb - 0.3, 1, 9);
  } else if (aiScore !== undefined) {
    score = clampInt((aiScore / 100) * 9, 1, 9);
  }

  const mood: DoorMood[] = [
    { axis: 'tone', key: `moodWords.tone.${tone}`, text: MOOD_LABELS.tone[tone - 1] },
    { axis: 'pacing', key: `moodWords.pacing.${pacing}`, text: MOOD_LABELS.pacing[pacing - 1] },
    {
      axis: 'intellectual_demand',
      key: `moodWords.intellectual_demand.${demand}`,
      text: MOOD_LABELS.intellectual_demand[demand - 1],
    },
    { axis: 'humor', key: `moodWords.humor.${humor}`, text: MOOD_LABELS.humor[humor - 1] },
  ];

  // Criteria (1..3)
  const baseQuality = imdb ? (imdb >= 7.8 ? 3 : imdb >= 6.4 ? 2 : 1) : 2;
  const criteria: Record<string, number> = {
    plot_logic: clampInt(demand >= 4 ? Math.max(2, baseQuality) : baseQuality, 1, 3),
    originality: clampInt(tags.has('mind-twist') || tags.has('absurd-quirky') || tags.has('visceral-visuals') ? 3 : baseQuality, 1, 3),
    acting_quality: baseQuality,
    emotional_impact: clampInt(categories.has('Drama') || categories.has('Romance') || tags.has('inspiring') ? Math.max(2, baseQuality) : baseQuality, 1, 3),
    visual_production: clampInt(categories.has('Sci-Fi') || categories.has('Fantasy') || tags.has('visceral-visuals') ? 3 : baseQuality, 1, 3),
    thematic_value: clampInt(demand >= 3 ? Math.max(2, baseQuality) : baseQuality, 1, 3),
  };

  return {
    door: {
      age: { rating: ageRating, minAge, reason: ageReason },
      mood,
      main_irritant: mainIrritant,
      score,
    },
    analysis: {
      criteria,
      characteristics: {
        tone,
        humor,
        pacing,
        intellectual_demand: demand,
      },
      irritants,
      range: null,
    },
    tags: [...tags],
    countries,
    categories: [...categories],
  };
}

/**
 * Similarity score (0..1) between two analyzed titles for `/discover?like=...`.
 */
export function similarityScore(
  target: AnalyzedTitle,
  candidate: AnalyzedTitle,
  by: 'meaning' | 'tags' | 'analysis' = 'meaning'
): number {
  const sharedCategories = target.categories.filter((c) => candidate.categories.includes(c)).length;
  const catUnion = new Set([...target.categories, ...candidate.categories]).size || 1;
  const catSim = sharedCategories / catUnion;

  const sharedTags = target.tags.filter((t) => candidate.tags.includes(t)).length;
  const tagUnion = new Set([...target.tags, ...candidate.tags]).size || 1;
  const tagSim = sharedTags / tagUnion;

  const axes: CharacteristicAxis[] = ['tone', 'humor', 'pacing', 'intellectual_demand'];
  const axisDiff =
    axes.reduce(
      (sum, axis) =>
        sum + Math.abs(target.analysis.characteristics[axis] - candidate.analysis.characteristics[axis]),
      0
    ) /
    (axes.length * 4);
  const axisSim = 1 - axisDiff;

  if (by === 'tags') return tagSim * 0.7 + catSim * 0.3;
  if (by === 'analysis') return axisSim * 0.75 + catSim * 0.25;
  return catSim * 0.4 + tagSim * 0.35 + axisSim * 0.25;
}
