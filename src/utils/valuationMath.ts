import { calculateConditionTierPricing } from '../components/ResaleEstimateSection';
import type {
  AuctionTermsState,
  BidCalculationSummary,
  BidCalculatorState,
  BidScenarioType,
  ChecklistTask,
  ConsolidatedInventoryItem,
  CostFieldValue,
  ImportedListing,
  ItemDimensionOverride,
  ItemFitAssessment,
  PickupCostsState,
  ResaleConditionTier,
  ScenarioRevenueResult,
  ScenarioSettings,
  TransportProfile,
} from '../types';
import { getActiveItemSales } from '../types';
import {
  isFacilityFixtureItem,
  isUnknownContentsContainerItem,
} from './inventoryRules';

export const DEFAULT_SCENARIO_SETTINGS: ScenarioSettings = {
  quickSaleMarkdownPct: 10,
  quickSaleSellingFeesPct: 0,
  patientSaleAdjustmentPct: 0,
  patientSaleSellingFeesPct: 0,
  includeAskingComps: true,
  includeRetailComps: false,
};

export function createDefaultPickupCosts(listing: ImportedListing | null = null): PickupCostsState {
  const facilityLoc =
    listing && listing.location && listing.location !== 'Not specified'
      ? listing.location
      : '';
  const cleanout =
    listing && listing.cleanoutTerms && listing.cleanoutTerms !== 'Not specified'
      ? listing.cleanoutTerms
      : '';

  return {
    startingLocation: '',
    facilityLocation: facilityLoc,
    roundTripKmPerLoad: null,
    roundTripDistanceSource: 'unknown',
    extraKm: 0,
    selectedProfileId: null,
    estimatedLoads: 1,
    cleanoutDeadline: cleanout,
    helperCount: 0,
    labourCost: { amount: 0, status: 'confirmed_zero' },
    rentalCost: { amount: 0, status: 'confirmed_zero' },
    distanceCostMode: 'fuel',
    fuelRatePerKm: { amount: 0.22, status: 'estimated' },
    mileageRatePerKm: { amount: 0.65, status: 'estimated' },
    disposalCost: { amount: null, status: 'unknown' },
    otherCost: { amount: 0, status: 'confirmed_zero' },
  };
}

export function extractAuctionTermsFromListing(listing: ImportedListing | null): AuctionTermsState {
  if (!listing) {
    return {
      buyersPremiumPct: { amount: null, status: 'unknown' },
      auctionAdminFee: { amount: null, status: 'unknown' },
      salesTaxPct: { amount: null, status: 'unknown' },
      taxAppliesTo: 'bid_and_fees',
      refundableDeposit: { amount: null, status: 'unknown' },
      expectToLoseDeposit: false,
    };
  }

  let salesTaxPct: CostFieldValue = { amount: null, status: 'unknown' };
  const taxMatch = listing.salesTax.match(/(\d+(?:\.\d+)?)\s*%/);
  if (taxMatch) {
    const val = parseFloat(taxMatch[1]);
    if (!Number.isNaN(val) && val >= 0) {
      salesTaxPct = { amount: val, status: val === 0 ? 'confirmed_zero' : 'confirmed' };
    }
  } else if (/\b(none|no tax|exempt|0)\b/i.test(listing.salesTax)) {
    salesTaxPct = { amount: 0, status: 'confirmed_zero' };
  }

  let refundableDeposit: CostFieldValue = { amount: null, status: 'unknown' };
  const depNumMatch = listing.deposit.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
  if (depNumMatch) {
    const val = parseFloat(depNumMatch[1].replace(/,/g, ''));
    if (!Number.isNaN(val) && val >= 0) {
      refundableDeposit = { amount: val, status: val === 0 ? 'confirmed_zero' : 'confirmed' };
    }
  } else if (/\b(none|no deposit|0)\b/i.test(listing.deposit)) {
    refundableDeposit = { amount: 0, status: 'confirmed_zero' };
  }

  let buyersPremiumPct: CostFieldValue = { amount: null, status: 'unknown' };
  const combinedTerms = `${listing.buyersPremium || ''} ${listing.notes || ''} ${
    listing.cleanoutTerms || ''
  } ${listing.bidShown || ''}`;
  const bpPctFirst = combinedTerms.match(
    /(\d+(?:\.\d+)?)\s*%\s*(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium|bp)\b/i
  );
  const bpLabelFirst = combinedTerms.match(
    /(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium)\s*(?::|is|of)?\s*(\d+(?:\.\d+)?)\s*%/i
  );
  const bpMatchedStr = bpPctFirst?.[1] || bpLabelFirst?.[1];
  if (bpMatchedStr) {
    const val = parseFloat(bpMatchedStr);
    if (!Number.isNaN(val) && val >= 0) {
      buyersPremiumPct = { amount: val, status: val === 0 ? 'confirmed_zero' : 'confirmed' };
    }
  } else if (listing.buyersPremium && /\b(none|no\s+buyer|0%|exempt)\b/i.test(listing.buyersPremium)) {
    buyersPremiumPct = { amount: 0, status: 'confirmed_zero' };
  }

  let auctionAdminFee: CostFieldValue = { amount: null, status: 'unknown' };
  const adminDollarFirst = combinedTerms.match(
    /\$\s*(\d+(?:\.\d+)?)\s*(?:admin|administration|processing|facility)\s*fee/i
  );
  const adminLabelFirst = combinedTerms.match(
    /(?:admin|administration|processing|facility)\s*fee\s*(?::|is|of)?\s*\$\s*(\d+(?:\.\d+)?)/i
  );
  const adminMatchedStr = adminDollarFirst?.[1] || adminLabelFirst?.[1];
  if (adminMatchedStr) {
    const val = parseFloat(adminMatchedStr);
    if (!Number.isNaN(val) && val >= 0) {
      auctionAdminFee = { amount: val, status: val === 0 ? 'confirmed_zero' : 'confirmed' };
    }
  }

  return {
    buyersPremiumPct,
    auctionAdminFee,
    salesTaxPct,
    taxAppliesTo: 'bid_and_fees',
    refundableDeposit,
    expectToLoseDeposit: false,
  };
}

export function createDefaultBidState(listing: ImportedListing | null = null): BidCalculatorState {
  let proposedBid = 100;
  if (listing?.bidShown) {
    const m = listing.bidShown.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
    if (m) {
      const parsed = parseFloat(m[1].replace(/,/g, ''));
      if (!Number.isNaN(parsed) && parsed > 0) {
        proposedBid = parsed;
      }
    }
  }
  return {
    proposedBid,
    targetProfit: 150,
    activeScenario: 'quick_sale',
    scenarioSettings: { ...DEFAULT_SCENARIO_SETTINGS },
  };
}

export function inchesToFeetInches(totalInches: number | null): { feet: number; inches: number } {
  if (totalInches === null || !Number.isFinite(totalInches) || totalInches <= 0) {
    return { feet: 0, inches: 0 };
  }
  const rounded = Math.round(totalInches * 10) / 10;
  const feet = Math.floor(rounded / 12);
  const inches = Math.round((rounded - feet * 12) * 10) / 10;
  return { feet, inches };
}

export function feetInchesToTotalInches(feet: number, inches: number): number {
  const f = Number.isFinite(feet) ? Math.max(0, feet) : 0;
  const i = Number.isFinite(inches) ? Math.max(0, inches) : 0;
  return Math.round((f * 12 + i) * 100) / 100;
}

export function inchesToCm(inches: number | null): number | null {
  if (inches === null || !Number.isFinite(inches) || inches <= 0) return null;
  return Math.round(inches * 2.54 * 10) / 10;
}

export function cmToInches(cm: number | null): number | null {
  if (cm === null || !Number.isFinite(cm) || cm <= 0) return null;
  return Math.round((cm / 2.54) * 100) / 100;
}

export function formatInchesDisplay(
  inches: number | null,
  unitSystem: 'imperial' | 'metric'
): string {
  if (inches === null || !Number.isFinite(inches) || inches <= 0) return 'Not set';
  if (unitSystem === 'metric') {
    const cm = Math.round(inches * 2.54);
    return cm >= 100 ? `${(cm / 100).toFixed(2)} m (${cm} cm)` : `${cm} cm`;
  }
  const { feet, inches: rem } = inchesToFeetInches(inches);
  return rem > 0 ? `${feet}' ${rem}"` : `${feet}'`;
}

const BULKY_ITEM_REGEX =
  /\b(sofa|couch|sectional|loveseat|mattress|box\s*spring|bed\s*frame|headboard|refrigerator|fridge|freezer|washer|dryer|washing\s*machine|stove|range|oven|dishwasher|dining\s*table|table|dresser|armoire|wardrobe|credenza|sideboard|bookcase|bookshelf|shelving|cabinet|vending\s*machine|treadmill|elliptical|bicycle|bike|toolbox|tool\s*chest|lawn\s*mower|lawnmower|snowblower|generator|compressor|piano|organ|recliner|armchair|desk|ladder|kayak|canoe|patio\s*set)\b/i;

function parseDimensionInchesFromText(text: string): {
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
} {
  // Match patterns like "72 x 36 x 30 in", "6 ft x 3 ft", "180 x 90 cm"
  const threeDimIn = text.match(/(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)/i);
  if (threeDimIn) {
    return {
      lengthIn: parseFloat(threeDimIn[1]),
      widthIn: parseFloat(threeDimIn[2]),
      heightIn: parseFloat(threeDimIn[3]),
    };
  }

  const threeDimFt = text.match(/(\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)(?:\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet))?/i);
  if (threeDimFt) {
    return {
      lengthIn: parseFloat(threeDimFt[1]) * 12,
      widthIn: parseFloat(threeDimFt[2]) * 12,
      heightIn: threeDimFt[3] ? parseFloat(threeDimFt[3]) * 12 : null,
    };
  }

  const threeDimCm = text.match(/(\d+(?:\.\d+)?)\s*(?:cm)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:cm)(?:\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:cm))?/i);
  if (threeDimCm) {
    return {
      lengthIn: cmToInches(parseFloat(threeDimCm[1])),
      widthIn: cmToInches(parseFloat(threeDimCm[2])),
      heightIn: threeDimCm[3] ? cmToInches(parseFloat(threeDimCm[3])) : null,
    };
  }

  // Single explicit length mention like "12 ft ladder" or "72 inch workbench"
  const singleFt = text.match(/(\d+(?:\.\d+)?)\s*(?:'|ft|foot|feet)\b/i);
  if (singleFt) {
    const val = parseFloat(singleFt[1]);
    if (val >= 3 && val <= 40) {
      return { lengthIn: val * 12, widthIn: null, heightIn: null };
    }
  }
  const singleIn = text.match(/(\d+(?:\.\d+)?)\s*(?:in|inch|inches|")\b/i);
  if (singleIn) {
    const val = parseFloat(singleIn[1]);
    if (val >= 20 && val <= 240) {
      return { lengthIn: val, widthIn: null, heightIn: null };
    }
  }

  return { lengthIn: null, widthIn: null, heightIn: null };
}

export function detectBulkyItemsAndFitChecks(
  items: ConsolidatedInventoryItem[],
  profile: TransportProfile | null,
  itemDimensions: Record<string, ItemDimensionOverride>
): ItemFitAssessment[] {
  const assessments: ItemFitAssessment[] = [];

  for (const item of items) {
    if (
      item.isExcluded ||
      isFacilityFixtureItem(item) ||
      isUnknownContentsContainerItem(item) ||
      (item.omitFromFutureValuation && item.needsMoveOrDisposal === false)
    ) {
      continue;
    }

    const combinedText = `${item.itemName} ${item.distinctiveFeature || ''} ${item.observations
      .map((o) => `${o.visualClue} ${o.itemName}`)
      .join(' ')}`;

    const override = itemDimensions[item.id];
    const parsedFromText = parseDimensionInchesFromText(combinedText);
    const lengthIn = override?.lengthIn ?? parsedFromText.lengthIn;
    const widthIn = override?.widthIn ?? parsedFromText.widthIn;
    const heightIn = override?.heightIn ?? parsedFromText.heightIn;

    const hasAnyDim = Boolean(lengthIn || widthIn || heightIn);
    const isBulky = BULKY_ITEM_REGEX.test(combinedText) || hasAnyDim;
    if (!isBulky) continue;

    const dimParts: string[] = [];
    if (lengthIn) dimParts.push(`L ${formatInchesDisplay(lengthIn, profile?.unitSystem || 'imperial')}`);
    if (widthIn) dimParts.push(`W ${formatInchesDisplay(widthIn, profile?.unitSystem || 'imperial')}`);
    if (heightIn) dimParts.push(`H ${formatInchesDisplay(heightIn, profile?.unitSystem || 'imperial')}`);
    const knownDimensionsLabel = dimParts.length > 0 ? dimParts.join(' × ') : undefined;

    const excludedSuffix = item.omitFromFutureValuation
      ? ' (Excluded from resale — still requires haul/disposal.)'
      : '';

    if (!profile) {
      assessments.push({
        itemId: item.id,
        itemName: item.itemName,
        status: 'measure_before_pickup',
        reason: `${
          hasAnyDim
            ? 'Select or save a transport profile to verify dimensions against your cargo space.'
            : 'Measure before pickup — bulky item with no verified transport dimensions yet.'
        }${excludedSuffix}`,
        knownDimensionsLabel,
      });
      continue;
    }

    const issues: string[] = [];
    const pLen = profile.usableLengthIn;
    const pWid = profile.usableWidthIn;
    const pH = profile.usableHeightIn;

    if (lengthIn && widthIn) {
      const fitsStraight = lengthIn <= pLen && widthIn <= pWid;
      const fitsRotated = widthIn <= pLen && lengthIn <= pWid;
      if (!fitsStraight && !fitsRotated) {
        issues.push(
          `Floor footprint (${formatInchesDisplay(lengthIn, profile.unitSystem)} × ${formatInchesDisplay(
            widthIn,
            profile.unitSystem
          )}) exceeds usable cargo area (${formatInchesDisplay(pLen, profile.unitSystem)} × ${formatInchesDisplay(
            pWid,
            profile.unitSystem
          )}).`
        );
      }
    } else if (lengthIn && lengthIn > Math.max(pLen, pWid)) {
      issues.push(
        `Length (${formatInchesDisplay(lengthIn, profile.unitSystem)}) exceeds usable cargo length (${formatInchesDisplay(
          pLen,
          profile.unitSystem
        )}).`
      );
    }

    if (heightIn && pH && heightIn > pH) {
      issues.push(
        `Height (${formatInchesDisplay(heightIn, profile.unitSystem)}) exceeds interior height (${formatInchesDisplay(
          pH,
          profile.unitSystem
        )}).`
      );
    }

    if (profile.hasTrailer && profile.trailerStyle === 'enclosed') {
      if (profile.doorWidthIn && widthIn && lengthIn) {
        const minHorizontal = Math.min(widthIn, lengthIn);
        if (minHorizontal > profile.doorWidthIn) {
          issues.push(
            `Narrowest side (${formatInchesDisplay(minHorizontal, profile.unitSystem)}) exceeds enclosed door width (${formatInchesDisplay(
              profile.doorWidthIn,
              profile.unitSystem
            )}).`
          );
        }
      } else if (profile.doorWidthIn && widthIn && widthIn > profile.doorWidthIn) {
        issues.push(
          `Width (${formatInchesDisplay(widthIn, profile.unitSystem)}) exceeds enclosed door width (${formatInchesDisplay(
            profile.doorWidthIn,
            profile.unitSystem
          )}).`
        );
      }

      if (profile.doorHeightIn && heightIn && heightIn > profile.doorHeightIn) {
        issues.push(
          `Height (${formatInchesDisplay(heightIn, profile.unitSystem)}) exceeds enclosed door opening (${formatInchesDisplay(
            profile.doorHeightIn,
            profile.unitSystem
          )}).`
        );
      }
    }

    if (issues.length > 0) {
      assessments.push({
        itemId: item.id,
        itemName: item.itemName,
        status: 'possible_fit_issue',
        reason: issues.join(' '),
        knownDimensionsLabel,
      });
      continue;
    }

    const needsMeasurement =
      !lengthIn ||
      !widthIn ||
      (profile.hasTrailer && profile.trailerStyle === 'enclosed' && (!heightIn || !profile.doorHeightIn || !profile.doorWidthIn));

    if (needsMeasurement) {
      assessments.push({
        itemId: item.id,
        itemName: item.itemName,
        status: 'measure_before_pickup',
        reason: hasAnyDim
          ? 'Measure before pickup — partial dimensions recorded; confirm exact width/height clearance before loading.'
          : 'Measure before pickup — exact item dimensions are uncertain.',
        knownDimensionsLabel,
      });
    } else {
      assessments.push({
        itemId: item.id,
        itemName: item.itemName,
        status: 'fits',
        reason: `Fits within ${profile.name} usable interior${
          profile.hasTrailer && profile.trailerStyle === 'enclosed' ? ' and door opening' : ''
        }.`,
        knownDimensionsLabel,
      });
    }
  }

  return assessments;
}

const UNKNOWN_CONTENTS_REGEX =
  /\b(contents unknown|unknown contents|closed box|closed tote|unopened box|sealed tote|wrapped object|wrapped bundle)\b/i;

function getItemBestPricingForScenario(
  item: ConsolidatedInventoryItem,
  settings: ScenarioSettings
) {
  const sales = getActiveItemSales(item);
  if (sales.length === 0) return null;

  const confirmed = item.photographedCondition || 'unverified';
  let result =
    confirmed !== 'unverified'
      ? calculateConditionTierPricing(sales, confirmed)
      : calculateConditionTierPricing(sales, 'working_complete');

  if (confirmed === 'unverified' && result.evidenceKind !== 'sold') {
    const tiers: ResaleConditionTier[] = [
      'working_complete',
      'working_wear',
      'broken_incomplete',
      'like_new_unopened',
    ];
    for (const tier of tiers) {
      const candidate = calculateConditionTierPricing(sales, tier);
      if (candidate.evidenceKind === 'sold' && candidate.minPriceCAD !== null) {
        result = candidate;
        break;
      }
    }
    if (result.status === 'none') {
      for (const tier of tiers) {
        const candidate = calculateConditionTierPricing(sales, tier);
        if (candidate.status !== 'none' && candidate.minPriceCAD !== null) {
          result = candidate;
          break;
        }
      }
    }
  }

  if (result.status === 'none' || result.minPriceCAD === null) {
    return null;
  }

  if (result.evidenceKind === 'asking' && !settings.includeAskingComps) {
    return null;
  }
  if (result.evidenceKind === 'retail' && !settings.includeRetailComps) {
    return null;
  }

  const minPrice = result.minPriceCAD;
  const maxPrice = result.maxPriceCAD ?? minPrice;
  const midpoint = (minPrice + maxPrice) / 2;

  return {
    minPrice,
    maxPrice,
    midpoint,
    evidenceKind: result.evidenceKind,
  };
}

export function calculateScenarioRevenue(
  items: ConsolidatedInventoryItem[],
  scenario: BidScenarioType,
  settings: ScenarioSettings
): ScenarioRevenueResult {
  const eligible = items.filter((item) => !item.omitFromFutureValuation && !item.isExcluded);

  let grossCompRevenueCAD = 0;
  let pricedItemsCount = 0;
  let soldPricedCount = 0;
  let askingOnlyCount = 0;
  let retailOnlyCount = 0;
  let unpricedItemsCount = 0;
  let unknownContentsCount = 0;

  for (const item of eligible) {
    if (isFacilityFixtureItem(item)) {
      continue;
    }
    if (UNKNOWN_CONTENTS_REGEX.test(item.itemName) || isUnknownContentsContainerItem(item)) {
      unknownContentsCount += 1;
      continue;
    }

    const pricing = getItemBestPricingForScenario(item, settings);
    if (!pricing) {
      unpricedItemsCount += 1;
      continue;
    }

    const qty = item.quantity > 0 ? item.quantity : 1;
    const itemSellingCost = Math.max(0, item.sellingCostCAD ?? 0);
    const rawBaseUnitValue = scenario === 'quick_sale' ? pricing.minPrice : pricing.midpoint;
    const baseUnitValue = Math.max(0, rawBaseUnitValue - itemSellingCost);
    grossCompRevenueCAD += baseUnitValue * qty;
    pricedItemsCount += 1;

    if (pricing.evidenceKind === 'sold') soldPricedCount += 1;
    else if (pricing.evidenceKind === 'asking') askingOnlyCount += 1;
    else if (pricing.evidenceKind === 'retail') retailOnlyCount += 1;
  }

  grossCompRevenueCAD = Math.round(grossCompRevenueCAD * 100) / 100;

  const isQuick = scenario === 'quick_sale';
  const markdownPct = isQuick ? Math.max(0, settings.quickSaleMarkdownPct) : 0;
  const patientAdjPct = !isQuick ? settings.patientSaleAdjustmentPct : 0;
  const sellingFeesPct = isQuick
    ? Math.max(0, settings.quickSaleSellingFeesPct)
    : Math.max(0, settings.patientSaleSellingFeesPct);

  const afterPriceAdjustment = isQuick
    ? grossCompRevenueCAD * (1 - markdownPct / 100)
    : grossCompRevenueCAD * (1 + patientAdjPct / 100);
  const netProceedsCAD = Math.max(
    0,
    Math.round(afterPriceAdjustment * (1 - sellingFeesPct / 100) * 100) / 100
  );

  const isProvisional = askingOnlyCount > 0 || retailOnlyCount > 0;
  const hasUsableEvidence = pricedItemsCount > 0 && netProceedsCAD > 0;

  const assumptions: string[] = [];
  if (isQuick) {
    assumptions.push(
      `Starts from lowest usable comp per priced item, minus ${markdownPct}% quick-liquidation discount.`
    );
  } else {
    assumptions.push(
      `Starts from midpoint of usable comps per priced item${
        patientAdjPct !== 0 ? ` (${patientAdjPct > 0 ? '+' : ''}${patientAdjPct}% adjustment)` : ''
      }.`
    );
  }
  if (sellingFeesPct > 0) {
    assumptions.push(`Deducts ${sellingFeesPct}% marketplace/selling fees.`);
  }
  if (askingOnlyCount > 0) {
    assumptions.push(
      `Includes ${askingOnlyCount} ${
        askingOnlyCount === 1 ? 'item' : 'items'
      } backed by asking prices only (Provisional).`
    );
  }
  if (unpricedItemsCount > 0 || unknownContentsCount > 0) {
    assumptions.push(
      `Leaves ${unpricedItemsCount} unpriced items and ${unknownContentsCount} unknown-contents entries at $0.`
    );
  }

  return {
    scenario,
    label: isQuick ? 'Quick Sale' : 'Patient Sale',
    hasUsableEvidence,
    grossCompRevenueCAD,
    netProceedsCAD,
    pricedItemsCount,
    soldPricedCount,
    askingOnlyCount,
    retailOnlyCount,
    unpricedItemsCount,
    unknownContentsCount,
    isProvisional,
    assumptions,
  };
}

function resolveCostAmount(field: CostFieldValue): number {
  if (field.status === 'unknown' || field.status === 'confirmed_zero') return 0;
  return field.amount !== null && Number.isFinite(field.amount) ? Math.max(0, field.amount) : 0;
}

export function calculateBidSummary(
  pickupCosts: PickupCostsState,
  auctionTerms: AuctionTermsState,
  bidState: BidCalculatorState,
  items: ConsolidatedInventoryItem[]
): BidCalculationSummary {
  const quickSale = calculateScenarioRevenue(items, 'quick_sale', bidState.scenarioSettings);
  const patientSale = calculateScenarioRevenue(items, 'patient_sale', bidState.scenarioSettings);
  const activeScenario = bidState.activeScenario === 'quick_sale' ? quickSale : patientSale;

  const proposedBid = Math.max(0, Number.isFinite(bidState.proposedBid) ? bidState.proposedBid : 0);
  const targetProfit = Math.max(0, Number.isFinite(bidState.targetProfit) ? bidState.targetProfit : 0);

  const loads = Math.max(1, Math.round(pickupCosts.estimatedLoads || 1));
  const roundTripKm =
    pickupCosts.roundTripKmPerLoad !== null && Number.isFinite(pickupCosts.roundTripKmPerLoad)
      ? Math.max(0, pickupCosts.roundTripKmPerLoad)
      : 0;
  const extraKm = Number.isFinite(pickupCosts.extraKm) ? Math.max(0, pickupCosts.extraKm) : 0;
  const transportDistanceTotalKm = Math.round((roundTripKm * loads + extraKm) * 100) / 100;

  const activeDistanceRate =
    pickupCosts.distanceCostMode === 'mileage'
      ? resolveCostAmount(pickupCosts.mileageRatePerKm)
      : resolveCostAmount(pickupCosts.fuelRatePerKm);
  const transportDistanceCost = Math.round(transportDistanceTotalKm * activeDistanceRate * 100) / 100;

  const labour = resolveCostAmount(pickupCosts.labourCost);
  const rental = resolveCostAmount(pickupCosts.rentalCost);
  const disposal = resolveCostAmount(pickupCosts.disposalCost);
  const other = resolveCostAmount(pickupCosts.otherCost);

  const totalTransportAndCleanoutCost =
    Math.round((transportDistanceCost + labour + rental + disposal + other) * 100) / 100;

  const bpPct = resolveCostAmount(auctionTerms.buyersPremiumPct);
  const adminFeeAmount = resolveCostAmount(auctionTerms.auctionAdminFee);
  const taxPct = resolveCostAmount(auctionTerms.salesTaxPct);

  const p = bpPct / 100;
  const t = taxPct / 100;

  const buyersPremiumAmount = Math.round(proposedBid * p * 100) / 100;

  let taxAmount = 0;
  let bidMultiplier = 1;
  let fixedAdminWithTax = adminFeeAmount;

  if (auctionTerms.taxAppliesTo === 'bid_and_fees') {
    taxAmount = (proposedBid + buyersPremiumAmount + adminFeeAmount) * t;
    bidMultiplier = (1 + p) * (1 + t);
    fixedAdminWithTax = adminFeeAmount * (1 + t);
  } else if (auctionTerms.taxAppliesTo === 'bid_only') {
    taxAmount = proposedBid * t;
    bidMultiplier = 1 + p + t;
    fixedAdminWithTax = adminFeeAmount;
  } else {
    taxAmount = (buyersPremiumAmount + adminFeeAmount) * t;
    bidMultiplier = 1 + p * (1 + t);
    fixedAdminWithTax = adminFeeAmount * (1 + t);
  }
  taxAmount = Math.round(taxAmount * 100) / 100;

  const depositAmount = resolveCostAmount(auctionTerms.refundableDeposit);
  const depositLossCost = auctionTerms.expectToLoseDeposit ? depositAmount : 0;

  const allInCost =
    Math.round(
      (proposedBid +
        buyersPremiumAmount +
        adminFeeAmount +
        taxAmount +
        totalTransportAndCleanoutCost +
        depositLossCost) *
        100
    ) / 100;

  const cashNeededUpfront =
    Math.round(
      (proposedBid +
        buyersPremiumAmount +
        adminFeeAmount +
        taxAmount +
        totalTransportAndCleanoutCost +
        depositAmount) *
        100
    ) / 100;

  const unknownFields: string[] = [];
  const estimatedFields: string[] = [];

  const checkCostField = (label: string, field: CostFieldValue) => {
    if (field.status === 'unknown') unknownFields.push(label);
    else if (field.status === 'estimated') estimatedFields.push(label);
  };

  checkCostField("Buyer's Premium %", auctionTerms.buyersPremiumPct);
  checkCostField('Auction Admin Fee', auctionTerms.auctionAdminFee);
  checkCostField('Sales Tax %', auctionTerms.salesTaxPct);
  checkCostField('Refundable Deposit', auctionTerms.refundableDeposit);
  if (pickupCosts.roundTripKmPerLoad === null) {
    unknownFields.push('Round-trip Distance (km)');
  }
  if (pickupCosts.distanceCostMode === 'mileage') {
    checkCostField('All-in Mileage Rate', pickupCosts.mileageRatePerKm);
  } else {
    checkCostField('Fuel Rate', pickupCosts.fuelRatePerKm);
  }
  checkCostField('Helper Labour', pickupCosts.labourCost);
  checkCostField('Truck/Trailer Rental', pickupCosts.rentalCost);
  checkCostField('Disposal / Dump Fees', pickupCosts.disposalCost);
  checkCostField('Other Cleanout Costs', pickupCosts.otherCost);

  const insufficientEvidence = !activeScenario.hasUsableEvidence;

  let estimatedProfit: number | null = null;
  let maxBid: number | null = null;
  let noBidMeetsTarget = false;

  if (!insufficientEvidence) {
    estimatedProfit = Math.round((activeScenario.netProceedsCAD - allInCost) * 100) / 100;
    const nonBidFixedCosts =
      fixedAdminWithTax + totalTransportAndCleanoutCost + depositLossCost;
    const rawMaxBid =
      (activeScenario.netProceedsCAD - targetProfit - nonBidFixedCosts) /
      Math.max(1, bidMultiplier);
    if (rawMaxBid < 0) {
      noBidMeetsTarget = true;
      maxBid = null;
    } else {
      maxBid = Math.floor(rawMaxBid * 100) / 100;
    }
  }

  return {
    activeScenario,
    quickSale,
    patientSale,
    proposedBid,
    targetProfit,
    buyersPremiumAmount,
    adminFeeAmount,
    taxAmount,
    totalTransportAndCleanoutCost,
    transportDistanceTotalKm,
    transportDistanceCost,
    depositAmount,
    depositLossCost,
    allInCost,
    cashNeededUpfront,
    estimatedProfit,
    maxBid,
    noBidMeetsTarget,
    insufficientEvidence,
    unknownFields,
    estimatedFields,
  };
}

export function buildAutoChecklistTasks(
  fitAssessments: ItemFitAssessment[],
  pickupCosts: PickupCostsState,
  selectedProfile: TransportProfile | null,
  existingTasks: ChecklistTask[],
  unitInventory: ConsolidatedInventoryItem[] = []
): ChecklistTask[] {
  const existingDoneById = new Map(existingTasks.map((t) => [t.id, t.done]));
  const customTasks = existingTasks.filter((t) => t.category === 'custom');

  const autoTasks: ChecklistTask[] = [];

  // 1. Bulky items to measure
  const measureItems = fitAssessments.filter(
    (a) => a.status === 'measure_before_pickup' || a.status === 'possible_fit_issue'
  );
  for (const m of measureItems) {
    const id = `auto-measure-${m.itemId}`;
    autoTasks.push({
      id,
      category: 'measure',
      label:
        m.status === 'possible_fit_issue'
          ? `Verify fit for ${m.itemName}: ${m.reason}`
          : `Measure ${m.itemName} before loading`,
      done: existingDoneById.get(id) ?? false,
    });
  }

  // 2. Cardboard boxes & unknown-contents containers (handling & cargo space note)
  const unknownBoxes = unitInventory.filter(
    (item) =>
      !item.omitFromFutureValuation &&
      !item.isExcluded &&
      !isFacilityFixtureItem(item) &&
      (isUnknownContentsContainerItem(item) || UNKNOWN_CONTENTS_REGEX.test(item.itemName))
  );
  if (unknownBoxes.length > 0) {
    const countLabels = unknownBoxes
      .map((b) => (b.countRange && b.countRange !== '1' ? b.countRange : `${b.quantity || 1}`))
      .join(' + ');
    autoTasks.push({
      id: 'auto-boxes-handling',
      category: 'crew_equipment',
      label: `Handling & cargo space: ${unknownBoxes.length} cardboard box ${
        unknownBoxes.length === 1 ? 'group' : 'groups'
      } (${countLabels} boxes — contents unknown; unpriced until opened on-site)`,
      done: existingDoneById.get('auto-boxes-handling') ?? false,
    });
  }

  // 2b. Physical items excluded from resale that still must be moved or disposed of
  const excludedForCleanout = unitInventory.filter(
    (item) =>
      item.omitFromFutureValuation &&
      !item.isExcluded &&
      !isFacilityFixtureItem(item) &&
      item.needsMoveOrDisposal !== false
  );
  for (const exItem of excludedForCleanout) {
    const id = `auto-excluded-cleanout-${exItem.id}`;
    const qtySuffix = (exItem.quantity || 1) > 1 ? ` (×${exItem.quantity})` : '';
    autoTasks.push({
      id,
      category: 'disposal',
      label: `Move or dispose: ${exItem.itemName}${qtySuffix} — excluded from resale, still must clear unit`,
      done: existingDoneById.get(id) ?? false,
    });
  }

  // 3. People or equipment needed
  const helperText =
    pickupCosts.helperCount > 0
      ? `${pickupCosts.helperCount} ${pickupCosts.helperCount === 1 ? 'helper' : 'helpers'} confirmed`
      : 'Solo pickup (check if heavy items need a second pair of hands)';
  const equipText = selectedProfile
    ? `Bring ${selectedProfile.name}, ratchet straps, moving blankets, and appliance dolly`
    : 'Bring tie-down straps, moving blankets, and hand truck / dolly';
  autoTasks.push({
    id: 'auto-crew-1',
    category: 'crew_equipment',
    label: `Crew & Equipment: ${helperText} · ${equipText}`,
    done: existingDoneById.get('auto-crew-1') ?? false,
  });

  // 4. Pickup deadline
  autoTasks.push({
    id: 'auto-deadline-1',
    category: 'deadline',
    label: pickupCosts.cleanoutDeadline
      ? `Complete broom-sweep cleanout within deadline (${pickupCosts.cleanoutDeadline})`
      : 'Confirm cleanout deadline with facility manager upon winning',
    done: existingDoneById.get('auto-deadline-1') ?? false,
  });

  // 5. Disposal stops
  const disposalAmt =
    pickupCosts.disposalCost.status !== 'unknown' && pickupCosts.disposalCost.amount
      ? `$${pickupCosts.disposalCost.amount.toFixed(2)} budgeted`
      : 'confirm dump hours/fees';
  autoTasks.push({
    id: 'auto-disposal-1',
    category: 'disposal',
    label:
      pickupCosts.extraKm > 0
        ? `Plan disposal / transfer station stop (+${pickupCosts.extraKm} km · ${disposalAmt})`
        : `Arrange off-site disposal if clutter exceeds curbside (${disposalAmt})`,
    done: existingDoneById.get('auto-disposal-1') ?? false,
  });

  return [...autoTasks, ...customTasks];
}
