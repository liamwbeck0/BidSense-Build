import * as cheerio from 'cheerio';
import type {
  CompPriceType,
  ComparableSale,
  ItemCompsResult,
  ResaleConditionTier,
  SearchSoldCompsCandidateInput,
} from './src/types.ts';
import {
  isFacilityFixtureItem,
  isUnknownContentsContainerItem,
} from './src/utils/inventoryRules.ts';

const SEARCH_TIMEOUT_MS = 7500;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface RawLiveComp {
  title: string;
  description: string;
  priceCAD: number;
  originalPrice?: number;
  originalCurrency?: string;
  priceType: CompPriceType;
  sourceName: string;
  sourceLink: string;
  saleDate?: string;
  location?: string;
  conditionOverride?: ResaleConditionTier;
}

let cachedUsdToCad: { rate: number; fetchedAt: number } | null = null;

async function getUsdToCadRate(): Promise<number> {
  if (cachedUsdToCad && Date.now() - cachedUsdToCad.fetchedAt < 3600_000) {
    return cachedUsdToCad.rate;
  }
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=CAD', {
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      const data = (await res.json()) as { rates?: { CAD?: number } };
      if (typeof data?.rates?.CAD === 'number' && data.rates.CAD > 0.5) {
        cachedUsdToCad = { rate: data.rates.CAD, fetchedAt: Date.now() };
        return data.rates.CAD;
      }
    }
  } catch {
    // Fallback below if FX endpoint is temporarily unreachable
  }
  return cachedUsdToCad?.rate || 1.4;
}

function cleanSpaces(val: string): string {
  return val.replace(/\s+/g, ' ').trim();
}

function safeHttpsUrl(raw: string, base?: string): string | null {
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parsePriceNumber(raw: string): number | null {
  if (!raw) return null;
  if (/free|please contact|swap|trade|obo only|contact/i.test(raw)) return null;
  const match = raw.match(/(?:C\$|CAD\s*\$?|\$)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!match) return null;
  const num = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(num) || num <= 0 || num > 100000) return null;
  return Math.round(num * 100) / 100;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'unit',
  'item',
  'generic',
  'unknown',
  'unidentified',
  'possibly',
  'likely',
  'maybe',
  'appears',
  'visible',
  'partly',
  'obscured',
  'white',
  'black',
  'gray',
  'grey',
  'silver',
  'brown',
  'beige',
  'blue',
  'red',
  'green',
  'metal',
  'plastic',
  'wood',
  'wooden',
  'large',
  'small',
  'medium',
  'tall',
  'heavy',
  'duty',
  'standard',
  'residential',
  'single',
  'style',
  'type',
  'or',
  'of',
  'in',
  'on',
]);

function buildQueryProfile(candidate: SearchSoldCompsCandidateInput): {
  isClosedContainer: boolean;
  brand: string;
  model: string;
  coreKeywords: string[];
  primaryQuery: string;
  genericQuery: string;
  isFurniture: boolean;
  isAudioOrInstrument: boolean;
  isMajorAppliance: boolean;
  isSetOrPair: boolean;
  isPartItself: boolean;
} {
  const rawName = cleanSpaces(candidate.itemName || '');
  const lowerName = rawName.toLowerCase();
  const brand =
    candidate.brand && candidate.brand.toLowerCase() !== 'unknown'
      ? cleanSpaces(candidate.brand)
      : '';
  const model =
    candidate.model && candidate.model.toLowerCase() !== 'unknown'
      ? cleanSpaces(candidate.model)
      : '';

  const isClosedContainer =
    isUnknownContentsContainerItem({
      itemName: rawName,
      brand: candidate.brand,
      model: candidate.model,
      visualClue: candidate.visualClue,
    }) ||
    /\b(contents unknown|unknown contents|closed box|closed tote|unopened box|sealed tote|wrapped furniture|wrapped object|unidentified object)\b/i.test(
      lowerName
    );

  // Strip parenthetical alternatives like "(or dryer)" or "(white)"
  const strippedName = rawName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\/|]/g, ' ')
    .replace(/[^a-zA-Z0-9.\- ]+/g, ' ');

  const tokens = cleanSpaces(strippedName)
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t.toLowerCase()));

  // Normalize appliance synonym tokens for better marketplace hit rates
  const normalizedTokens = tokens.map((t) => {
    const tl = t.toLowerCase();
    if (tl === 'washing') return 'washer';
    if (tl === 'front-loading' || tl === 'front-load') return 'front load';
    if (tl === 'top-loading' || tl === 'top-load') return 'top load';
    if (tl === 'freestanding') return '';
    if (tl === 'banquet') return 'folding';
    return t;
  });

  const dedupedTokens: string[] = [];
  const seenTok = new Set<string>();
  for (const part of normalizedTokens.join(' ').split(/\s+/)) {
    const lp = part.toLowerCase();
    if (!lp || STOP_WORDS.has(lp) || seenTok.has(lp)) continue;
    seenTok.add(lp);
    dedupedTokens.push(part);
  }

  // Keep up to 4 descriptive keywords
  const coreTokens = dedupedTokens.slice(0, 4);
  const genericQuery = cleanSpaces(coreTokens.join(' ')) || cleanSpaces(rawName);

  const primaryParts: string[] = [];
  if (brand && !genericQuery.toLowerCase().includes(brand.toLowerCase())) {
    primaryParts.push(brand);
  }
  if (model && !genericQuery.toLowerCase().includes(model.toLowerCase())) {
    primaryParts.push(model);
  }
  if (!brand && !model && candidate.visionCandidateMatch) {
    const cleanHint = cleanSpaces(candidate.visionCandidateMatch)
      .replace(/[^a-zA-Z0-9.\- ]+/g, ' ')
      .trim();
    const hintTokens = cleanHint.split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
    if (hintTokens && hintTokens.length >= 3) {
      primaryParts.push(hintTokens);
    } else {
      primaryParts.push(genericQuery);
    }
  } else {
    primaryParts.push(genericQuery);
  }
  const primaryQuery = cleanSpaces(primaryParts.join(' '));

  const isMajorAppliance =
    /\b(washer|washing|dryer|refrigerator|fridge|freezer|range|stove|oven|dishwasher)\b/i.test(
      lowerName
    );
  const isFurniture =
    /\b(chair|table|desk|dresser|cabinet|shelf|shelving|bookcase|sofa|couch|bench|stool|nightstand|lamp|mirror)\b/i.test(
      lowerName
    );
  const isAudioOrInstrument =
    /\b(guitar|amp|amplifier|speaker|stereo|receiver|turntable|keyboard|piano|drum|microphone|mixer|subwoofer)\b/i.test(
      lowerName
    );
  const isSetOrPair = /\b(set|pair|chairs|lot|collection)\b/i.test(lowerName);
  const isPartItself =
    /\b(part|hose|knob|filter|cord|cable|manual|shelf|rack|motor|pump|valve|tire|wheel)\b/i.test(
      lowerName
    );

  // Determine required core noun matches for filtering results
  const coreKeywords = coreTokens
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 3);

  return {
    isClosedContainer,
    brand,
    model,
    coreKeywords,
    primaryQuery,
    genericQuery,
    isFurniture,
    isAudioOrInstrument,
    isMajorAppliance,
    isSetOrPair,
    isPartItself,
  };
}

function isRelevantListing(
  title: string,
  description: string,
  url: string,
  priceCAD: number,
  profile: ReturnType<typeof buildQueryProfile>
): boolean {
  const combined = `${title} ${description}`.toLowerCase();
  const titleLower = title.toLowerCase();
  const candidateLower = profile.genericQuery.toLowerCase();

  const isCandidateTool = /\b(tool|drill|saw|wrench|socket|pliers|jack|case|toolkit|toolset|mastercraft|dewalt|makita|craftsman|milwaukee|stanley|socket set)\b/i.test(candidateLower);
  const isCandidatePlush = /\b(plush|doll|toy|stuffed|teddy|bear|figure|action figure|lego|playset)\b/i.test(candidateLower);
  const isCandidateConsole = /\b(switch|nintendo|playstation|xbox|console|controller)\b/i.test(candidateLower);

  if (isCandidateTool) {
    if (/\b(nintendo|switch|playstation|xbox|iphone|ipad|tablet|laptop|plush|doll|stuffed animal|teddy|shirt|pants|jacket|shoes)\b/i.test(titleLower)) {
      return false;
    }
  }
  if (isCandidatePlush) {
    if (/\b(tool|drill|saw|wrench|socket|case|mastercraft|dewalt|washer|dryer|refrigerator|stove)\b/i.test(titleLower)) {
      return false;
    }
  }
  if (isCandidateConsole) {
    if (/\b(tool|drill|saw|wrench|socket|case|mastercraft|dewalt|washer|dryer|refrigerator|stove|plush|doll)\b/i.test(titleLower)) {
      return false;
    }
  }

  // Reject Kijiji non-goods categories
  if (
    /\/v-(apartments-condos|room-rental|real-estate|house-rental|cars-trucks|services|skilled-trades|jobs|community)\//i.test(
      url
    )
  ) {
    return false;
  }

  // Reject rentals, wanted ads, and repair services
  if (
    /\b(bedroom|br\b|apt|apartment|condo|for rent|lease|wanted|iso\b|looking for|we buy|appliance repair|repair service|hauling|junk removal)\b/i.test(
      combined
    )
  ) {
    return false;
  }

  // Reject placeholder $1-$4 ads and toy/dollhouse miniatures unless candidate is a toy
  if (priceCAD < 5) {
    return false;
  }
  if (
    !/\b(barbie|doll|dollhouse|miniature|toy|lego|playset)\b/i.test(profile.genericQuery) &&
    /\b(barbie|dollhouse|miniature|doll\s+house|playset|1:12|1:6)\b/i.test(titleLower)
  ) {
    return false;
  }

  // Reject TV mounts/stands/installation services/remotes when candidate is a television
  if (/\b(tv|television)\b/i.test(profile.genericQuery)) {
    if (
      /\b(wall mount|mounting|installation|install|bracket|tv stand|media console|tv console|cabinet|remote control|universal remote|stand only|legs only|box only|antenna|fire stick|roku|chromecast)\b/i.test(
        titleLower
      )
    ) {
      return false;
    }
  }

  // Reject obvious spare parts / manuals when candidate is a full item
  if (!profile.isPartItself) {
    if (
      /\b(shock absorber|drain pump|door boot|door latch|lid lock|control board|timer knob|heater element|heating element|burner bowl|drip pan|user manual|owner'?s manual|service manual|replacement knob|water valve|drive belt|thermostat|thermocouple|power cord|inlet hose|drain hose|stainless washers|lock washer|flat washer|fender washer|m8|m6|m10|1\/4"|3\/8"|pressure washer|capacitor|shelves\s*&|toaster oven|countertop oven|convection toaster)\b/i.test(
        titleLower
      )
    ) {
      // Allow "pressure washer" ONLY if candidate itself is a pressure washer
      if (!profile.genericQuery.toLowerCase().includes('pressure')) {
        return false;
      }
    }
    if (profile.isMajorAppliance && priceCAD < 20) {
      return false;
    }
    if (profile.isMajorAppliance && /\b(for dryer|dryer door|washer door|pedestal only)\b/i.test(titleLower)) {
      return false;
    }
  }

  // Avoid multi-appliance pairs, bulk lots, or full dining sets distorting a single-item range
  if (!profile.isSetOrPair) {
    if (
      /\b(washer\s*(?:&|and|\/|\+)\s*dryer|dryer\s*(?:&|and|\/|\+)\s*washer|laundry pair|matching set)\b/i.test(
        titleLower
      )
    ) {
      return false;
    }
    if (
      profile.coreKeywords.includes('chair') &&
      /\b(dining set|dining room set|table\s*(?:\+|&|and|with)\s*(?:\d+|four|six|eight)?\s*chair|set of \d+|pair of chairs|matching chairs|\d+\s+chairs|cribbage)\b/i.test(
        titleLower
      )
    ) {
      return false;
    }
    if (
      profile.coreKeywords.includes('chair') &&
      !/\b(wheelchair|high chair|highchair|car seat|barber|salon)\b/i.test(profile.genericQuery) &&
      /\b(wheelchair|high\s*chair|car\s*seat|barber\s*chair|salon\s*chair|massage\s*chair\s*cover|chair\s*cover|slipcover|cushion\s*only)\b/i.test(
        titleLower
      )
    ) {
      return false;
    }
    if (
      profile.coreKeywords.includes('table') &&
      /^\s*(?:[2-9]|\d{2,})\s+(?!ft\b|foot\b|inch\b|in\b)[a-z]+\s+(?:folding|banquet|dining|wood)?\s*tables?\b/i.test(
        titleLower
      )
    ) {
      return false;
    }
  }

  // Ensure at least the primary noun / synonym appears in the title
  const primaryNounChecks: Array<{ trigger: RegExp; match: RegExp }> = [
    { trigger: /\b(washer|washing)\b/, match: /\b(washer|washing machine|laundry)\b/ },
    { trigger: /\b(dryer)\b/, match: /\b(dryer)\b/ },
    { trigger: /\b(range|stove)\b/, match: /\b(range|stove|cooktop)\b/ },
    { trigger: /\b(oven)\b/, match: /\b(range|stove|oven|cooktop)\b/ },
    { trigger: /\b(refrigerator|fridge|freezer)\b/, match: /\b(refrigerator|fridge|freezer)\b/ },
    { trigger: /\b(dishwasher)\b/, match: /\b(dishwasher)\b/ },
    { trigger: /\b(chair)\b/, match: /\b(chair|armchair|seating)\b/ },
    { trigger: /\b(table)\b/, match: /\b(table|desk)\b/ },
    { trigger: /\b(microwave)\b/, match: /\b(microwave)\b/ },
    { trigger: /\b(bicycle|bike)\b/, match: /\b(bicycle|bike|ebike|e-bike)\b/ },
    { trigger: /\b(tv|television|monitor)\b/, match: /\b(tv|television|monitor|oled|qled)\b/ },
  ];

  let matchedSpecificRule = false;
  for (const rule of primaryNounChecks) {
    if (rule.trigger.test(profile.genericQuery.toLowerCase())) {
      matchedSpecificRule = true;
      if (!rule.match.test(titleLower)) {
        return false;
      }
    }
  }

  if (!matchedSpecificRule && profile.coreKeywords.length > 0) {
    const hasAnyCoreKeyword = profile.coreKeywords.some((kw) => titleLower.includes(kw));
    if (!hasAnyCoreKeyword) {
      return false;
    }
  }

  return true;
}

function classifyCondition(
  title: string,
  description: string,
  priceType: CompPriceType,
  override?: ResaleConditionTier
): ResaleConditionTier {
  if (override) return override;
  if (priceType === 'retail') return 'like_new_unopened';

  const text = `${title} ${description}`.toLowerCase();
  if (
    /\b(for parts|parts only|broken|not working|doesn'?t work|does not work|needs repair|repairable|faulty|error code|leaking|won'?t turn on|won'?t start|won'?t spin|cracked|damaged|as[- ]is|salvage|not heating|not cooling|not tested|untested|powers on only|unknown condition|unverified working|untested condition)\b/i.test(
      text
    )
  ) {
    return 'broken_incomplete';
  }
  if (
    /\b(brand new|new in box|bnib|nib|factory sealed|unopened|still sealed|never used|never opened|new with tags|nwt|brand-new)\b/i.test(
      text
    )
  ) {
    return 'like_new_unopened';
  }
  return 'working_complete';
}

async function fetchKijijiListings(
  query: string,
  profile: ReturnType<typeof buildQueryProfile>,
  conditionOverride?: ResaleConditionTier
): Promise<{ items: RawLiveComp[]; error?: string }> {
  const slug = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!slug) return { items: [] };

  const searchUrl = `https://www.kijiji.ca/b-canada/${encodeURIComponent(slug)}/k0l0`;
  try {
    const res = await fetch(searchUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-CA,en;q=0.9',
      },
    });
    if (!res.ok) {
      return { items: [], error: `Kijiji returned HTTP ${res.status}` };
    }
    const html = await res.text();
    const $ = cheerio.load(html);
    const items: RawLiveComp[] = [];

    $('[data-testid="listing-card"]').each((_, el) => {
      if (items.length >= 10) return;
      const title = cleanSpaces($(el).find('[data-testid="listing-title"]').text());
      const priceStr = cleanSpaces($(el).find('[data-testid="listing-price"]').text());
      const description = cleanSpaces($(el).find('[data-testid="listing-description"]').text());
      const location = cleanSpaces($(el).find('[data-testid="listing-location"]').text());
      const rawHref = $(el).find('a[href]').first().attr('href') || '';
      const sourceLink = safeHttpsUrl(rawHref, 'https://www.kijiji.ca');
      const priceCAD = parsePriceNumber(priceStr);

      if (!title || !sourceLink || priceCAD === null) return;
      if (!isRelevantListing(title, description, sourceLink, priceCAD, profile)) return;

      items.push({
        title,
        description,
        priceCAD,
        originalPrice: priceCAD,
        originalCurrency: 'CAD',
        priceType: 'asking',
        sourceName: 'Kijiji Canada',
        sourceLink,
        location: location || undefined,
        conditionOverride,
      });
    });

    return { items };
  } catch (err) {
    return {
      items: [],
      error: `Kijiji search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function fetchCraigslistCity(
  cityHost: 'ottawa.craigslist.org' | 'toronto.craigslist.org',
  query: string,
  profile: ReturnType<typeof buildQueryProfile>
): Promise<{ items: RawLiveComp[]; error?: string }> {
  const searchUrl = `https://${cityHost}/search/sss?query=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(searchUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-CA,en;q=0.9',
      },
    });
    if (!res.ok) {
      return { items: [], error: `${cityHost} returned HTTP ${res.status}` };
    }
    const html = await res.text();
    const $ = cheerio.load(html);
    const items: RawLiveComp[] = [];
    const cityLabel = cityHost.startsWith('ottawa') ? 'Ottawa' : 'Toronto';

    $('.cl-static-search-result, li.cl-search-result').each((_, el) => {
      if (items.length >= 6) return;
      const anchor = $(el).find('a').first();
      const rawHref = anchor.attr('href') || '';
      const sourceLink = safeHttpsUrl(rawHref, `https://${cityHost}`);
      const title =
        cleanSpaces($(el).find('.title').text()) ||
        cleanSpaces(anchor.text());
      const priceStr = cleanSpaces($(el).find('.price').text());
      const location = cleanSpaces($(el).find('.location').text()) || cityLabel;
      const priceCAD = parsePriceNumber(priceStr);

      if (!title || !sourceLink || priceCAD === null) return;
      if (!isRelevantListing(title, '', sourceLink, priceCAD, profile)) return;

      items.push({
        title,
        description: `Craigslist ${cityLabel} active listing`,
        priceCAD,
        originalPrice: priceCAD,
        originalCurrency: 'CAD',
        priceType: 'asking',
        sourceName: `Craigslist ${cityLabel}`,
        sourceLink,
        location,
      });
    });

    return { items };
  } catch (err) {
    return {
      items: [],
      error: `${cityHost} search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function fetchPoshmarkSoldListings(
  query: string,
  profile: ReturnType<typeof buildQueryProfile>
): Promise<{ items: RawLiveComp[]; error?: string }> {
  // Poshmark focuses on apparel, home decor, small kitchenware, electronics/accessories, not large appliances
  if (profile.isMajorAppliance) {
    return { items: [] };
  }
  const searchUrl = `https://poshmark.ca/search?query=${encodeURIComponent(query)}&availability=sold_out`;
  try {
    const res = await fetch(searchUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-CA,en;q=0.9',
      },
    });
    if (!res.ok) {
      return { items: [], error: `Poshmark.ca returned HTTP ${res.status}` };
    }
    const html = await res.text();
    const $ = cheerio.load(html);
    const items: RawLiveComp[] = [];

    $('.card--small').each((_, el) => {
      if (items.length >= 6) return;
      const card = $(el);
      const cardText = cleanSpaces(card.text());
      if (!/\bsold\b/i.test(cardText)) return;

      const link = card.find('a[href*="/listing/"]').first();
      const rawHref = link.attr('href') || '';
      const sourceLink = safeHttpsUrl(rawHref, 'https://poshmark.ca');
      if (!sourceLink) return;

      const titleFromDom = cleanSpaces(card.find('.tile__title').text());
      const slugTitle = rawHref
        .replace(/^\/listing\//, '')
        .replace(/-[a-f0-9]{20,}$/i, '')
        .replace(/-/g, ' ');
      const title = titleFromDom || cleanSpaces(slugTitle);
      if (!title) return;

      const priceText = cleanSpaces(card.find('.p--t--1, [class*="price"]').first().text());
      const priceCAD = parsePriceNumber(priceText);
      if (priceCAD === null) return;

      if (!isRelevantListing(title, cardText, sourceLink, priceCAD, profile)) return;

      items.push({
        title,
        description: 'Poshmark Canada completed sold listing',
        priceCAD,
        originalPrice: priceCAD,
        originalCurrency: 'CAD',
        priceType: 'sold',
        sourceName: 'Poshmark Canada',
        sourceLink,
      });
    });

    return { items };
  } catch (err) {
    return {
      items: [],
      error: `Poshmark.ca search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function fetchHiBidAuctionResults(
  query: string,
  profile: ReturnType<typeof buildQueryProfile>
): Promise<{ items: RawLiveComp[]; error?: string }> {
  const searchUrl = `https://ontario.hibid.com/lots?q=${encodeURIComponent(query)}&status=closed`;
  try {
    const res = await fetch(searchUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-CA,en;q=0.9',
      },
    });
    if (!res.ok) {
      return { items: [], error: `HiBid Ontario returned HTTP ${res.status}` };
    }
    const html = await res.text();
    const items: RawLiveComp[] = [];

    // Parse Apollo state objects embedded in HiBid HTML ("Lot:<id>":{...})
    const lotPattern = /"Lot:(\d+)":(\{"__typename":"Lot"[\s\S]*?"lotState":\{[^}]+\})/g;
    let match: RegExpExecArray | null;
    while ((match = lotPattern.exec(html)) !== null && items.length < 6) {
      const lotId = match[1];
      const block = match[2];
      const leadMatch = block.match(/"lead":"([^"]+)"/);
      const isClosedMatch = block.match(/"isClosed":(true|false)/);
      const priceRealizedMatch = block.match(/"priceRealized":(\d+(?:\.\d+)?)/);
      const buyNowMatch = block.match(/"buyNow":(\d+(?:\.\d+)?)/);
      const title = cleanSpaces((leadMatch?.[1] || '').replace(/\\"/g, '"'));
      if (!title) continue;

      const isClosed = isClosedMatch?.[1] === 'true';
      const priceRealized = priceRealizedMatch ? Number(priceRealizedMatch[1]) : 0;
      const buyNow = buyNowMatch ? Number(buyNowMatch[1]) : 0;

      // STRICT RULE: Only label as 'sold' when closed AND priceRealized > 0. Never use open current bids.
      let priceType: CompPriceType | null = null;
      let priceCAD = 0;
      if (isClosed && priceRealized > 0) {
        priceType = 'sold';
        priceCAD = Math.round(priceRealized * 100) / 100;
      } else if (!isClosed && buyNow > 0) {
        priceType = 'asking';
        priceCAD = Math.round(buyNow * 100) / 100;
      }

      if (!priceType || priceCAD <= 0) continue;

      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const sourceLink = `https://ontario.hibid.com/lot/${lotId}/${slug}`;

      if (!isRelevantListing(title, '', sourceLink, priceCAD, profile)) continue;

      items.push({
        title,
        description:
          priceType === 'sold'
            ? 'HiBid Ontario closed auction realized price'
            : 'HiBid Ontario Buy Now auction lot',
        priceCAD,
        originalPrice: priceCAD,
        originalCurrency: 'CAD',
        priceType,
        sourceName: 'HiBid Ontario',
        sourceLink,
      });
    }

    return { items };
  } catch (err) {
    return {
      items: [],
      error: `HiBid Ontario search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function fetchIkeaRetailListings(
  query: string,
  profile: ReturnType<typeof buildQueryProfile>
): Promise<{ items: RawLiveComp[]; error?: string }> {
  if (!profile.isFurniture) return { items: [] };

  const apiUrl = `https://sik.search.blue.cdtapps.com/ca/en/search-result-page?q=${encodeURIComponent(query)}&size=5`;
  try {
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return { items: [], error: `IKEA Canada returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      searchResultPage?: {
        products?: {
          main?: {
            items?: Array<{
              product?: {
                name?: string;
                typeName?: string;
                pipUrl?: string;
                salesPrice?: { numeral?: number; currencyCode?: string };
              };
            }>;
          };
        };
      };
    };

    const rawItems = json?.searchResultPage?.products?.main?.items || [];
    const items: RawLiveComp[] = [];
    for (const entry of rawItems) {
      if (items.length >= 4) break;
      const p = entry.product;
      if (!p) continue;
      const title = cleanSpaces(`${p.name || ''} ${p.typeName || ''}`);
      const priceCAD = typeof p.salesPrice?.numeral === 'number' ? p.salesPrice.numeral : 0;
      const sourceLink = p.pipUrl ? safeHttpsUrl(p.pipUrl) : null;
      if (!title || priceCAD <= 0 || !sourceLink) continue;
      if (!isRelevantListing(title, 'Brand new retail', sourceLink, priceCAD, profile)) continue;

      items.push({
        title,
        description: 'IKEA Canada retail product',
        priceCAD: Math.round(priceCAD * 100) / 100,
        originalPrice: Math.round(priceCAD * 100) / 100,
        originalCurrency: p.salesPrice?.currencyCode || 'CAD',
        priceType: 'retail',
        sourceName: 'IKEA Canada',
        sourceLink,
        conditionOverride: 'like_new_unopened',
      });
    }
    return { items };
  } catch (err) {
    return {
      items: [],
      error: `IKEA Canada search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

async function fetchReverbListings(
  query: string,
  profile: ReturnType<typeof buildQueryProfile>
): Promise<{ items: RawLiveComp[]; error?: string }> {
  if (!profile.isAudioOrInstrument) return { items: [] };
  const apiUrl = `https://reverb.com/api/listings/all?query=${encodeURIComponent(query)}&per_page=5`;
  try {
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/hal+json,application/json',
      },
    });
    if (!res.ok) {
      return { items: [], error: `Reverb returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      listings?: Array<{
        title?: string;
        condition?: { display_name?: string };
        price?: { amount?: string; currency?: string };
        _links?: { web?: { href?: string } };
      }>;
    };
    const usdToCad = await getUsdToCadRate();
    const items: RawLiveComp[] = [];
    for (const l of json.listings || []) {
      if (items.length >= 4) break;
      const title = cleanSpaces(l.title || '');
      const origAmount = Number(l.price?.amount || 0);
      const currency = (l.price?.currency || 'USD').toUpperCase();
      const sourceLink = l._links?.web?.href ? safeHttpsUrl(l._links.web.href) : null;
      if (!title || !Number.isFinite(origAmount) || origAmount <= 0 || !sourceLink) continue;

      const priceCAD =
        currency === 'CAD'
          ? Math.round(origAmount * 100) / 100
          : Math.round(origAmount * usdToCad * 100) / 100;
      const condDisplay = cleanSpaces(l.condition?.display_name || '');

      if (!isRelevantListing(title, condDisplay, sourceLink, priceCAD, profile)) continue;

      let conditionOverride: ResaleConditionTier | undefined;
      if (/brand new|mint/i.test(condDisplay)) {
        conditionOverride = /brand new/i.test(condDisplay) ? 'like_new_unopened' : 'working_complete';
      } else if (/non[- ]functioning|poor/i.test(condDisplay)) {
        conditionOverride = 'broken_incomplete';
      }

      items.push({
        title,
        description: condDisplay ? `Reverb condition: ${condDisplay}` : 'Reverb listing',
        priceCAD,
        originalPrice: origAmount,
        originalCurrency: currency,
        priceType: 'asking',
        sourceName: 'Reverb',
        sourceLink,
        conditionOverride,
      });
    }
    return { items };
  } catch (err) {
    return {
      items: [],
      error: `Reverb search failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export async function searchLiveCandidateComps(
  candidate: SearchSoldCompsCandidateInput
): Promise<ItemCompsResult> {
  const profile = buildQueryProfile(candidate);

  if (isFacilityFixtureItem(candidate)) {
    return {
      itemId: candidate.id,
      compsFound: false,
      sales: [],
      sourcesSearched: [],
      sourceErrors: [],
      suggestedDetailToVerify:
        'Facility fixtures (installed roll-up door, tracks, walls, ceiling lights, fixed hardware) are excluded from inventory and comparable searches.',
    };
  }

  if (profile.isClosedContainer) {
    return {
      itemId: candidate.id,
      compsFound: false,
      sales: [],
      sourcesSearched: [],
      sourceErrors: [],
      suggestedDetailToVerify:
        'Cardboard box / closed container contents are unknown. Printed packaging is a clue only; open and inspect contents before researching comparables.',
    };
  }

  const sourcesSearched: string[] = [];
  const sourceErrors: string[] = [];
  const allRaw: RawLiveComp[] = [];

  const searchQuerySpecific = profile.primaryQuery || profile.genericQuery;
  const tasks: Array<{ name: string; run: () => Promise<{ items: RawLiveComp[]; error?: string }> }> = [
    {
      name: 'Kijiji Canada',
      run: () => fetchKijijiListings(searchQuerySpecific, profile),
    },
    {
      name: 'Craigslist Ottawa',
      run: () => fetchCraigslistCity('ottawa.craigslist.org', searchQuerySpecific, profile),
    },
    {
      name: 'Craigslist Toronto',
      run: () => fetchCraigslistCity('toronto.craigslist.org', searchQuerySpecific, profile),
    },
    {
      name: 'HiBid Ontario',
      run: () => fetchHiBidAuctionResults(searchQuerySpecific, profile),
    },
  ];

  const isBulkOrFashionMismatch =
    profile.isMajorAppliance ||
    profile.isFurniture ||
    /\b(mattress|tv|television|mirror|panel|bumper|tire)\b/i.test(profile.genericQuery);

  if (!isBulkOrFashionMismatch) {
    tasks.push({
      name: 'Poshmark Canada (Sold)',
      run: () => fetchPoshmarkSoldListings(searchQuerySpecific, profile),
    });
  }
  if (profile.isFurniture) {
    tasks.push({
      name: 'IKEA Canada Retail',
      run: () => fetchIkeaRetailListings(searchQuerySpecific, profile),
    });
  }
  if (profile.isAudioOrInstrument) {
    tasks.push({
      name: 'Reverb',
      run: () => fetchReverbListings(searchQuerySpecific, profile),
    });
  }

  const primaryOutcomes = await Promise.all(
    tasks.map(async (t) => {
      sourcesSearched.push(t.name);
      return { name: t.name, result: await t.run() };
    })
  );

  for (const outcome of primaryOutcomes) {
    if (outcome.result.error) {
      sourceErrors.push(outcome.result.error);
    }
    allRaw.push(...outcome.result.items);
  }

  // If primary query had brand/model/Lens hint and returned < 2 results, fall back to generic query across markets
  if (allRaw.length < 2 && searchQuerySpecific.toLowerCase() !== profile.genericQuery.toLowerCase()) {
    const [kijijiFallback, hibidFallback, clOttFallback] = await Promise.all([
      fetchKijijiListings(profile.genericQuery, profile),
      fetchHiBidAuctionResults(profile.genericQuery, profile),
      fetchCraigslistCity('ottawa.craigslist.org', profile.genericQuery, profile),
    ]);
    for (const fb of [kijijiFallback, hibidFallback, clOttFallback]) {
      if (fb.error) sourceErrors.push(fb.error);
      allRaw.push(...fb.items);
    }
  }

  // Run targeted broken/parts and brand-new queries on Kijiji to populate broken_incomplete & like_new_unopened tiers
  const hasBrokenSoFar = allRaw.some(
    (r) => classifyCondition(r.title, r.description, r.priceType, r.conditionOverride) === 'broken_incomplete'
  );
  const hasNewSoFar = allRaw.some(
    (r) => classifyCondition(r.title, r.description, r.priceType, r.conditionOverride) === 'like_new_unopened'
  );

  const secondaryTasks: Array<Promise<{ items: RawLiveComp[]; error?: string }>> = [];
  if (!hasBrokenSoFar) {
    secondaryTasks.push(
      fetchKijijiListings(`${profile.genericQuery} for parts`, profile),
      fetchKijijiListings(`${profile.genericQuery} not working`, profile)
    );
  }
  if (!hasNewSoFar && !profile.isFurniture) {
    secondaryTasks.push(fetchKijijiListings(`${profile.genericQuery} brand new`, profile));
  }

  if (secondaryTasks.length > 0) {
    const secOutcomes = await Promise.all(secondaryTasks);
    for (const sec of secOutcomes) {
      if (sec.error) sourceErrors.push(sec.error);
      allRaw.push(...sec.items);
    }
  }

  // Deduplicate by sourceLink and normalize to ComparableSale
  const seenUrls = new Set<string>();
  const dedupedSales: ComparableSale[] = [];
  const tierCounts: Record<ResaleConditionTier, number> = {
    broken_incomplete: 0,
    working_wear: 0,
    working_complete: 0,
    like_new_unopened: 0,
  };

  // Sort sold first, then asking, then retail
  const priorityWeight: Record<CompPriceType, number> = {
    sold: 0,
    asking: 1,
    retail: 2,
  };
  allRaw.sort((a, b) => priorityWeight[a.priceType] - priorityWeight[b.priceType]);

  for (const raw of allRaw) {
    if (seenUrls.has(raw.sourceLink)) continue;
    seenUrls.add(raw.sourceLink);

    const condition = classifyCondition(raw.title, raw.description, raw.priceType, raw.conditionOverride);
    if (tierCounts[condition] >= 5) continue;
    tierCounts[condition] += 1;

    const titleLower = raw.title.toLowerCase();
    const matchesBrand = profile.brand ? titleLower.includes(profile.brand.toLowerCase()) : false;
    const matchesModel = profile.model ? titleLower.includes(profile.model.toLowerCase()) : false;
    const matchType: 'exact_model' | 'similar_model' =
      matchesBrand && matchesModel ? 'exact_model' : 'similar_model';

    const noteParts: string[] = [];
    noteParts.push(
      raw.priceType === 'sold'
        ? `Sold on ${raw.sourceName}`
        : raw.priceType === 'retail'
          ? `Retail on ${raw.sourceName}`
          : `Active asking on ${raw.sourceName}`
    );
    if (raw.location) noteParts.push(raw.location);
    if (raw.originalCurrency && raw.originalCurrency !== 'CAD' && raw.originalPrice) {
      noteParts.push(`Orig: ${raw.originalPrice.toFixed(2)} ${raw.originalCurrency}`);
    }

    dedupedSales.push({
      id: `live-${candidate.id}-${dedupedSales.length + 1}`,
      itemOrModel: raw.title,
      condition,
      soldPriceCAD: raw.priceCAD,
      priceType: raw.priceType,
      sourceName: raw.sourceName,
      originalPrice: raw.originalPrice,
      originalCurrency: raw.originalCurrency || 'CAD',
      sourceLink: raw.sourceLink,
      saleDate: raw.saleDate,
      matchType,
      notes: noteParts.join(' · '),
    });
  }

  let suggestedDetailToVerify: string | undefined;
  if (!profile.model) {
    suggestedDetailToVerify =
      'Check the manufacturer rating plate/sticker (door frame, back panel, or underside) for the exact model number to refine comps.';
  } else if (dedupedSales.length === 0) {
    suggestedDetailToVerify = `No accessible marketplace matches found for "${profile.primaryQuery}". Verify exact model spelling or enter a manual comp.`;
  }

  return {
    itemId: candidate.id,
    compsFound: dedupedSales.length > 0,
    sales: dedupedSales,
    sourcesSearched,
    sourceErrors: sourceErrors.length > 0 ? [...new Set(sourceErrors)] : undefined,
    suggestedDetailToVerify,
  };
}
