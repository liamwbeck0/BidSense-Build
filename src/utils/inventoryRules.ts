import type { ConsolidatedInventoryItem } from '../types';

const LOOSE_DOOR_EXCEPTION_REGEX =
  /\b(leaning\s+(?:against|on|by)|not\s+installed|unmounted|detached|unattached|removed|salvaged|loose|spare|extra|propped|standing\s+against|interior\s+wood(?:en)?\s+door|hollow[- ]core\s+door|solid[- ]core\s+door|closet\s+door|bedroom\s+door|cabinet\s+door|bi-?fold\s+door|french\s+door|screen\s+door|storm\s+door|patio\s+door|pre-?hung\s+door|barn\s+door|sliding\s+door\s+slab|door\s+slab)\b/i;

const FACILITY_FIXTURE_REGEX =
  /\b(roll[- ]?up\s+(?:door|metal\s+door|steel\s+door|shutter)|overhead\s+(?:garage\s+)?door|garage\s+door|storage\s+unit\s+door|unit\s+door|corrugated\s+(?:metal\s+)?door|pull[- ]?down\s+door|door\s+tracks?|door\s+rails?|guide\s+rails?|door\s+spring|tension\s+drum|latch\s+bracket|padlock\s+hasp|hasp\s+bracket|unit\s+walls?|cinder\s*block\s+walls?|drywall|corrugated\s+(?:metal\s+|steel\s+)?walls?|partition\s+wall|building\s+wall|ceiling\s+(?:lights?|fixtures?|beams?|joists?|rafters?)|fluorescent\s+(?:light|tube|fixture)|overhead\s+(?:light|lighting|fixture)|shop\s+light\s+mounted|sprinkler\s+(?:head|pipe|line)|fire\s+sprinkler|electrical\s+conduit|conduit\s+pipe|junction\s+box|wall\s+outlet|light\s+switch|concrete\s+floor|unit\s+floor|fixed\s+hardware|wall\s+anchor|mounted\s+security\s+camera)\b/i;

const GENERIC_INSTALLED_DOOR_REGEX =
  /\b(metal\s+door|steel\s+door|corrugated\s+door|shutter\s+door|unit\s+entrance)\b/i;

const BOX_OR_CARTON_NOUN_REGEX =
  /\b(cardboard\s+box(?:es)?|moving\s+box(?:es)?|shipping\s+box(?:es)?|packing\s+box(?:es)?|corrugated\s+box(?:es)?|storage\s+box(?:es)?|banker\s*s?\s+box(?:es)?|cardboard\s+carton(?:s)?|carton(?:s)?|tv\s+box(?:es)?|television\s+box(?:es)?|monitor\s+box(?:es)?|appliance\s+box(?:es)?|electronics\s+box(?:es)?|u-?haul\s+box(?:es)?|home\s+depot\s+box(?:es)?|amazon\s+box(?:es)?|brown\s+box(?:es)?|sealed\s+box(?:es)?|closed\s+box(?:es)?|unopened\s+box(?:es)?|stacked\s+box(?:es)?|product\s+box(?:es)?|packaging\s+box(?:es)?|retail\s+box(?:es)?)\b/i;

const OPEN_BOX_VISIBLE_CONTENTS_REGEX =
  /\b(open\s+box\s+(?:with|containing|showing|revealing)|inside\s+(?:an?\s+)?open\s+box|visible\s+inside\s+(?:the\s+)?box|peeking\s+out\s+of\s+box|unboxed\s+item|box\s+open\s+with)\b/i;

const EXPLICIT_UNKNOWN_BOX_NAME_REGEX =
  /^\s*cardboard\s+boxes?\s*[—\-–]\s*contents\s+unknown/i;

const UNKNOWN_CONTENTS_LABEL_REGEX =
  /\b(contents\s+unknown|unknown\s+contents|closed\s+box|closed\s+tote|unopened\s+box|sealed\s+tote|wrapped\s+object|wrapped\s+bundle)\b/i;

export function isFacilityFixtureText(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  if (LOOSE_DOOR_EXCEPTION_REGEX.test(cleaned)) {
    // Unless it explicitly says installed wall/ceiling/track/conduit as well
    if (
      !/\b(door\s+tracks?|door\s+rails?|ceiling\s+(?:light|fixture)|sprinkler|electrical\s+conduit|roll[- ]?up\s+door)\b/i.test(
        cleaned
      )
    ) {
      return false;
    }
  }
  return FACILITY_FIXTURE_REGEX.test(cleaned) || GENERIC_INSTALLED_DOOR_REGEX.test(cleaned);
}

export function isFacilityFixtureItem(item: {
  itemName: string;
  itemIdReason?: string;
  distinctiveFeature?: string;
  observations?: Array<{ itemName?: string; visualClue?: string; whereAppears?: string }>;
}): boolean {
  const nameText = item.itemName || '';
  if (LOOSE_DOOR_EXCEPTION_REGEX.test(nameText)) {
    return false;
  }

  const obsClues = (item.observations || [])
    .map((o) => `${o.itemName || ''} ${o.visualClue || ''}`)
    .join(' ');
  const combined = `${nameText} ${item.distinctiveFeature || ''} ${obsClues}`;

  if (LOOSE_DOOR_EXCEPTION_REGEX.test(combined)) {
    return false;
  }

  return isFacilityFixtureText(nameText) || FACILITY_FIXTURE_REGEX.test(combined);
}

export function isUnknownContentsContainerItem(item: {
  itemName: string;
  brand?: string;
  model?: string;
  itemIdReason?: string;
  visualClue?: string;
  observations?: Array<{ itemName?: string; visualClue?: string }>;
}): boolean {
  const name = (item.itemName || '').trim();
  if (!name) return false;

  if (EXPLICIT_UNKNOWN_BOX_NAME_REGEX.test(name) || UNKNOWN_CONTENTS_LABEL_REGEX.test(name)) {
    return true;
  }

  // If the box is explicitly open with an identified item visible inside, do not demote it to unknown-contents
  const obsClues = (item.observations || [])
    .map((o) => `${o.itemName || ''} ${o.visualClue || ''}`)
    .join(' ');
  const context = `${name} ${item.itemIdReason || ''} ${item.visualClue || ''} ${obsClues}`;
  if (OPEN_BOX_VISIBLE_CONTENTS_REGEX.test(context) && !/\bcontents\s+unknown\b/i.test(name)) {
    return false;
  }

  // Printed branding/photos/labels on a closed box are clues only — e.g. "Samsung 65\" TV Box" is STILL an unknown-contents box
  if (BOX_OR_CARTON_NOUN_REGEX.test(name)) {
    return true;
  }

  // Also catch patterns like "Boxed Samsung TV (sealed box)" or "Box labeled Sony"
  if (/\b(?:closed|sealed|taped|unopened|stack\s+of|pile\s+of)\s+(?:cardboard\s+)?box(?:es)?\b/i.test(name)) {
    return true;
  }

  return false;
}

function buildPackagingClueSummary(item: ConsolidatedInventoryItem): string {
  const clues: string[] = [];
  if (item.brand && item.brand !== 'Unknown') clues.push(item.brand);
  if (item.model && item.model !== 'Unknown') clues.push(item.model);
  if (item.legibleLabelText) clues.push(`"${item.legibleLabelText}"`);
  if (
    item.itemName &&
    !EXPLICIT_UNKNOWN_BOX_NAME_REGEX.test(item.itemName) &&
    !/^cardboard\s+box(?:es)?$/i.test(item.itemName.trim())
  ) {
    clues.push(`orig. described as "${item.itemName}"`);
  }

  if (clues.length > 0) {
    return `Printed box markings/packaging (${clues.join(' · ')}) are clues only — contents may be empty or different. Left unpriced and excluded from comps & Max Bid.`;
  }
  return 'Closed cardboard box(es) — contents unknown. Kept in cleanout notes for handling/space, left unpriced and excluded from comps & Max Bid.';
}

export function sanitizeConsolidatedInventory(
  items: ConsolidatedInventoryItem[]
): ConsolidatedInventoryItem[] {
  return items.map((item) => {
    if (isFacilityFixtureItem(item)) {
      return {
        ...item,
        isExcluded: true,
        omitFromFutureValuation: true,
        exclusionReason:
          item.exclusionReason && !/none/i.test(item.exclusionReason)
            ? item.exclusionReason
            : 'Facility fixture (installed door, tracks, walls, lighting, or fixed hardware) excluded from unit inventory and resale estimate.',
        isShortlistCandidate: false,
        shortlistRank: undefined,
        comparableSales: [],
        compsStatus: 'no_comps',
      };
    }

    if (isUnknownContentsContainerItem(item)) {
      const note = buildPackagingClueSummary(item);
      const countText =
        item.countRange && item.countRange !== '1'
          ? item.countRange
          : item.quantity > 1
            ? `${item.quantity}`
            : '';
      return {
        ...item,
        itemName: 'Cardboard boxes — contents unknown',
        brand: 'Unknown',
        model: 'Unknown',
        brandConfidence: 'none',
        modelConfidence: 'none',
        itemIdReason: countText
          ? `${note} Visible count/range: ${countText}.`
          : note,
        makerAgeStatus: 'Contents unknown — printed box labels are clues only',
        isExcluded: false,
        omitFromFutureValuation: false,
        isShortlistCandidate: false,
        shortlistRank: undefined,
        comparableSales: [],
        excludedComparableIds: [],
        compsStatus: 'no_comps',
        suggestedDetailToVerify:
          'Inspect open or unsealed boxes in person; closed cardboard boxes remain unpriced until contents are verified.',
      };
    }

    return item;
  });
}

export function markItemAsUnknownContentsBox(
  item: ConsolidatedInventoryItem
): ConsolidatedInventoryItem {
  const clueNote = buildPackagingClueSummary(item);
  return {
    ...item,
    itemName: 'Cardboard boxes — contents unknown',
    brand: 'Unknown',
    model: 'Unknown',
    brandConfidence: 'none',
    modelConfidence: 'none',
    itemIdReason: clueNote,
    makerAgeStatus: 'Contents unknown — printed box labels are clues only',
    isExcluded: false,
    omitFromFutureValuation: false,
    isShortlistCandidate: false,
    shortlistRank: undefined,
    comparableSales: [],
    excludedComparableIds: [],
    compsStatus: 'no_comps',
    userEdited: true,
    suggestedDetailToVerify:
      'Packaging/box only — contents unknown until opened and inspected.',
  };
}
