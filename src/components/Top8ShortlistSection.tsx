import { useState } from 'react';
import {
  AlertCircle,
  Award,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Globe,
  HelpCircle,
  RefreshCw,
  Undo2,
  X,
} from 'lucide-react';
import type {
  ComparableSale,
  ConsolidatedInventoryItem,
  ResaleConditionTier,
  ShortlistItemPricing,
  ShortlistSummary,
  VisionLookupSummary,
} from '../types';
import { RESALE_CONDITION_LABELS, getActiveItemSales, getExcludedItemSales } from '../types';
import { calculateConditionTierPricing } from './ResaleEstimateSection';
import {
  isGenericChairItem,
  scoreItemForLensPriority,
  scoreVisionMatchStrength,
} from '../utils/visionCrop';
import {
  isFacilityFixtureItem,
  isUnknownContentsContainerItem,
} from '../utils/inventoryRules';

interface Top8ShortlistSectionProps {
  items: ConsolidatedInventoryItem[];
  isSearchingComps?: boolean;
  compsError?: string | null;
  compsSourcesQueried?: string[];
  visionSummary?: VisionLookupSummary | null;
  lastExcludedItem?: { itemId: string; itemName: string } | null;
  onRefreshComps?: () => void;
  onSelectCandidateItem?: (itemId: string) => void;
  onExcludeFromResale?: (itemId: string) => void;
  onRestoreFromResale?: (itemId: string) => void;
  onUndoLastExclusion?: () => void;
  onDismissUndoBanner?: () => void;
  onAddComparableSale: (itemId: string, sale: Omit<ComparableSale, 'id'>) => void;
  onExcludeComparableSale: (itemId: string, saleId: string) => void;
  onRestoreComparableSale: (itemId: string, saleId: string) => void;
  onSetPhotographedCondition: (
    itemId: string,
    condition: ResaleConditionTier | 'unverified'
  ) => void;
}

const DISPLAY_TIERS: { tier: ResaleConditionTier; shortLabel: string }[] = [
  { tier: 'broken_incomplete', shortLabel: 'Broken / Incomplete' },
  { tier: 'working_complete', shortLabel: 'Working & Complete' },
  { tier: 'like_new_unopened', shortLabel: 'Brand New / Sealed' },
];

const HIGH_VALUE_LENS_BRANDS_REGEX =
  /\b(herman miller|steelcase|knoll|eames|ekornes|stressless|dyson|miele|bosch|kitchenaid|vitamix|breville|le creuset|dewalt|milwaukee|makita|festool|snap-?on|fender|gibson|martin|taylor|yamaha|roland|korg|bose|sonos|marantz|mcintosh|technics|pioneer|nikon|canon|sony|leica|peloton|trek|specialized|cannondale|mid[- ]century|antique|vintage)\b/i;

function scoreShortlistCandidate(item: ConsolidatedInventoryItem): number {
  if (isFacilityFixtureItem(item) || isUnknownContentsContainerItem(item)) return -100;
  const baseEval = scoreItemForLensPriority(item);
  if (!baseEval.eligible) {
    // Allow non-fixture, non-box items entered manually or saved without photo URLs to qualify
    if (baseEval.skipReason === 'No source photo available') {
      let manualScore = 18;
      if (item.brand && item.brand !== 'Unknown') manualScore += 24;
      if (item.model && item.model !== 'Unknown') manualScore += 28;
      if (item.legibleLabelText) manualScore += 15;
      return manualScore;
    }
    return -100;
  }

  let score = baseEval.score;

  // Boost strongly from Google Lens / Cloud Vision Web Detection clues
  if (item.visionLookup?.status === 'matched' && item.visionLookup.candidateMatch) {
    score += scoreVisionMatchStrength(item.visionLookup) + 25;
    if (HIGH_VALUE_LENS_BRANDS_REGEX.test(item.visionLookup.candidateMatch)) {
      score += 40;
    }
    if (item.visionLookup.secondCropMatch) {
      score += 10;
    }
  }

  // Generic unbranded chairs stay conservative unless comparable chairs already support high value
  if (isGenericChairItem(item)) {
    const chairSales = (item.comparableSales || []).filter(
      (s) => (s.priceType === 'sold' || s.priceType === 'asking') && s.soldPriceCAD >= 50
    );
    const hasSoldChairSupport = chairSales.some((s) => (s.priceType || 'sold') === 'sold');
    const maxSupportedChair = chairSales.reduce((m, s) => Math.max(m, s.soldPriceCAD), 0);

    if (hasSoldChairSupport && maxSupportedChair >= 75) {
      score += 45;
    } else if (chairSales.length >= 2 && maxSupportedChair >= 100) {
      score += 25;
    } else {
      // Keep generic chair below identified/higher-potential items until comps prove its value
      score = Math.min(score, 22);
    }
  }

  return score;
}

export function selectAndRankTopCandidates(
  items: ConsolidatedInventoryItem[],
  baselineTier: ResaleConditionTier = 'working_complete',
  maxCandidates = 10
): {
  rankedCandidates: ShortlistItemPricing[];
  summary: ShortlistSummary;
} {
  // 1. Exclude items omitted from resale valuation, facility fixtures, or unknown-contents cardboard boxes
  const eligibleItems = items.filter(
    (item) =>
      !item.omitFromFutureValuation &&
      !item.isExcluded &&
      !isFacilityFixtureItem(item) &&
      !isUnknownContentsContainerItem(item)
  );

  interface PricedCandidateInternal extends ShortlistItemPricing {
    candidateScore: number;
    netTotalMidpointCAD: number;
    evidenceStrengthScore: number;
    soldCompCount: number;
    totalCompCount: number;
    exactMatchCount: number;
  }

  interface UnpricedCandidateInternal extends ShortlistItemPricing {
    candidateScore: number;
  }

  const allPricedCandidates: PricedCandidateInternal[] = [];
  const allUnpricedCandidates: UnpricedCandidateInternal[] = [];

  for (const item of eligibleItems) {
    const candidateScore = scoreShortlistCandidate(item);
    const sales = getActiveItemSales(item);
    const confirmedCondition = item.photographedCondition || 'unverified';
    const isGenericChair = isGenericChairItem(item);

    let rankPricing = calculateConditionTierPricing(
      sales,
      confirmedCondition !== 'unverified' ? confirmedCondition : baselineTier
    );

    // When condition is unverified, prefer relevant SOLD comps across tiers before falling back to asking/retail
    if (confirmedCondition === 'unverified' && rankPricing.evidenceKind !== 'sold') {
      const soldCandidateTiers: ResaleConditionTier[] = [
        'working_complete',
        'working_wear',
        'broken_incomplete',
        'like_new_unopened',
      ];
      for (const tier of soldCandidateTiers) {
        const check = calculateConditionTierPricing(sales, tier);
        if (check.evidenceKind === 'sold' && check.minPriceCAD !== null) {
          rankPricing = check;
          break;
        }
      }
      if (rankPricing.status === 'none') {
        const brokenCheck = calculateConditionTierPricing(sales, 'broken_incomplete');
        const newCheck = calculateConditionTierPricing(sales, 'like_new_unopened');
        if (brokenCheck.status !== 'none') rankPricing = brokenCheck;
        else if (newCheck.status !== 'none') rankPricing = newCheck;
      }
    }

    if (rankPricing.status !== 'none' && rankPricing.minPriceCAD !== null) {
      const itemSellingCost = Math.max(0, item.sellingCostCAD ?? 0);
      const minPrice = Math.max(0, Math.round((rankPricing.minPriceCAD - itemSellingCost) * 100) / 100);
      const maxPrice = Math.max(
        0,
        Math.round(((rankPricing.maxPriceCAD ?? rankPricing.minPriceCAD) - itemSellingCost) * 100) / 100
      );
      const midpoint = Math.round(((minPrice + maxPrice) / 2) * 100) / 100;
      const qty = item.quantity > 0 ? item.quantity : 1;
      const netTotalMidpointCAD = Math.round(midpoint * qty * 100) / 100;
      const isProvisional = rankPricing.evidenceKind !== 'sold';
      const rankingBasisLabel =
        rankPricing.evidenceKind === 'sold'
          ? 'Sold-backed'
          : rankPricing.evidenceKind === 'asking'
            ? 'Provisional · Asking only'
            : 'Provisional · Retail only';

      const evidenceStrengthScore =
        rankPricing.evidenceKind === 'sold'
          ? 3
          : rankPricing.evidenceKind === 'asking'
            ? 2
            : 1;
      const soldCompCount = rankPricing.soldCount;
      const totalCompCount = rankPricing.salesCount;
      const exactMatchCount = rankPricing.sales.filter(
        (s) => s.matchType === 'exact_model'
      ).length;

      const netRangeText =
        itemSellingCost > 0
          ? minPrice === maxPrice
            ? `$${minPrice.toFixed(2)} CAD (net)`
            : `$${minPrice.toFixed(2)} – $${maxPrice.toFixed(2)} CAD (net)`
          : rankPricing.displayText;

      allPricedCandidates.push({
        item,
        rank: 0,
        midpointCAD: midpoint,
        minPriceCAD: minPrice,
        maxPriceCAD: maxPrice,
        rangeDisplayText: netRangeText,
        evidenceKind: rankPricing.evidenceKind,
        evidenceLabel: rankPricing.evidenceLabel,
        isProvisional,
        rankingBasisLabel,
        isGenericChair,
        status: 'priced',
        confirmedCondition,
        baselineCondition: rankPricing.tier,
        sellingCostCAD: itemSellingCost > 0 ? itemSellingCost : undefined,
        netMidpointCAD: netTotalMidpointCAD,
        evidenceStrength: evidenceStrengthScore,
        candidateScore,
        netTotalMidpointCAD,
        evidenceStrengthScore,
        soldCompCount,
        totalCompCount,
        exactMatchCount,
      });
    } else if (candidateScore > 0) {
      allUnpricedCandidates.push({
        item,
        rank: 0,
        midpointCAD: null,
        minPriceCAD: null,
        maxPriceCAD: null,
        rangeDisplayText: 'Needs verification',
        evidenceKind: 'none',
        evidenceLabel: 'Needs verification',
        isProvisional: true,
        rankingBasisLabel: 'Needs verification',
        isGenericChair,
        status: 'needs_verification',
        needsVerificationReason:
          item.suggestedDetailToVerify ||
          'Check rating plate or model label to narrow down exact comparable listings.',
        confirmedCondition,
        baselineCondition: baselineTier,
        candidateScore,
      });
    }
  }

  // Rank priced items by supported net resale value after any known item-specific selling costs,
  // with stronger comparable evidence (sold > asking > retail, comp counts, exact match) breaking ties.
  allPricedCandidates.sort((a, b) => {
    const aUnsupportedGenericChair =
      a.isGenericChair && a.isProvisional && a.netTotalMidpointCAD < 60;
    const bUnsupportedGenericChair =
      b.isGenericChair && b.isProvisional && b.netTotalMidpointCAD < 60;
    if (aUnsupportedGenericChair !== bUnsupportedGenericChair) {
      return aUnsupportedGenericChair ? 1 : -1;
    }

    const netDiff = b.netTotalMidpointCAD - a.netTotalMidpointCAD;
    if (Math.abs(netDiff) > 0.005) {
      return netDiff;
    }

    if (b.evidenceStrengthScore !== a.evidenceStrengthScore) {
      return b.evidenceStrengthScore - a.evidenceStrengthScore;
    }
    if (b.soldCompCount !== a.soldCompCount) {
      return b.soldCompCount - a.soldCompCount;
    }
    if (b.totalCompCount !== a.totalCompCount) {
      return b.totalCompCount - a.totalCompCount;
    }
    if (b.exactMatchCount !== a.exactMatchCount) {
      return b.exactMatchCount - a.exactMatchCount;
    }
    return b.candidateScore - a.candidateScore;
  });

  allUnpricedCandidates.sort((a, b) => b.candidateScore - a.candidateScore);

  const selectedPriced = allPricedCandidates.slice(0, maxCandidates);
  const remainingSlots = Math.max(0, maxCandidates - selectedPriced.length);
  const selectedUnpriced = allUnpricedCandidates.slice(0, remainingSlots);

  let rankCounter = 1;
  const finalRanked: ShortlistItemPricing[] = [];

  for (const pc of selectedPriced) {
    const {
      candidateScore: _c,
      netTotalMidpointCAD: _n,
      evidenceStrengthScore: _e,
      soldCompCount: _sc,
      totalCompCount: _tc,
      exactMatchCount: _ec,
      ...clean
    } = pc;
    finalRanked.push({ ...clean, rank: rankCounter++ });
  }
  for (const upc of selectedUnpriced) {
    const { candidateScore: _omit, ...clean } = upc;
    finalRanked.push({ ...clean, rank: rankCounter++ });
  }

  // Calculate supported subtotal across shortlisted priced candidates
  let subtotalMinCAD = 0;
  let subtotalMaxCAD = 0;
  let subtotalMidpointCAD = 0;
  let soldPricedCount = 0;
  let askingOnlyCount = 0;
  let retailOnlyCount = 0;

  for (const pc of selectedPriced) {
    const qty = pc.item.quantity > 0 ? pc.item.quantity : 1;
    const minP = pc.minPriceCAD ?? 0;
    const maxP = pc.maxPriceCAD ?? minP;
    subtotalMinCAD += minP * qty;
    subtotalMaxCAD += maxP * qty;
    subtotalMidpointCAD += ((minP + maxP) / 2) * qty;

    if (pc.evidenceKind === 'sold') soldPricedCount += 1;
    else if (pc.evidenceKind === 'asking') askingOnlyCount += 1;
    else if (pc.evidenceKind === 'retail') retailOnlyCount += 1;
  }

  return {
    rankedCandidates: finalRanked,
    summary: {
      pricedCount: selectedPriced.length,
      soldPricedCount,
      askingOnlyCount,
      retailOnlyCount,
      totalCandidateCount: finalRanked.length,
      subtotalMinCAD: Math.round(subtotalMinCAD * 100) / 100,
      subtotalMaxCAD: Math.round(subtotalMaxCAD * 100) / 100,
      subtotalMidpointCAD: Math.round(subtotalMidpointCAD * 100) / 100,
    },
  };
}

export function Top8ShortlistSection({
  items,
  isSearchingComps,
  compsError,
  compsSourcesQueried,
  visionSummary,
  lastExcludedItem,
  onRefreshComps,
  onSelectCandidateItem,
  onExcludeFromResale,
  onRestoreFromResale,
  onUndoLastExclusion,
  onDismissUndoBanner,
  onExcludeComparableSale,
  onRestoreComparableSale,
  onSetPhotographedCondition,
}: Top8ShortlistSectionProps) {
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [showExcludedInShortlist, setShowExcludedInShortlist] = useState(false);

  const baselineCondition: ResaleConditionTier = 'working_complete';
  const { rankedCandidates, summary } = selectAndRankTopCandidates(items, baselineCondition, 10);
  const excludedResaleItems = items.filter(
    (item) => item.omitFromFutureValuation && !item.isExcluded && !isFacilityFixtureItem(item)
  );

  if (rankedCandidates.length === 0 && excludedResaleItems.length === 0 && !lastExcludedItem) {
    return null;
  }

  const toggleExpand = (itemId: string) => {
    setExpandedItemId((prev) => (prev === itemId ? null : itemId));
  };

  return (
    <div className="border border-[#C9B99B] rounded-xl bg-[#FFFDFA] shadow-sm overflow-hidden">
      {/* Header Banner */}
      <div className="px-5 py-4 bg-[#241B15] text-[#FBF5E8] border-b border-[#5A4837] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-[#9A6F27]/25 border border-[#DFBA67]/40 text-[#DFBA67]">
              <Award className="w-5 h-5" aria-hidden="true" />
            </span>
            <h3 className="font-display text-lg font-bold tracking-tight">
              Top {rankedCandidates.length} by Resale Potential
            </h3>
            <span className="text-xs font-mono text-[#D6C7B2]">
              · Working &amp; Complete Baseline
            </span>
          </div>
          <p className="mt-1 text-xs text-[#D6C7B2]">
            Selected from up to 50 Google Lens-checked items. Ranked by sold comps first;
            asking-only rankings are labeled provisional.
          </p>
          {compsSourcesQueried && compsSourcesQueried.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#C7B599] font-mono">
              <Globe className="w-3 h-3 text-[#DFBA67] shrink-0" aria-hidden="true" />
              <span>Live sources queried: {compsSourcesQueried.join(', ')}</span>
            </div>
          )}
          {visionSummary && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#E6D9C5] font-mono">
              <span>
                Lens lookups: {visionSummary.lookupsAttempted}
                {typeof visionSummary.totalQualified === 'number'
                  ? ` of ${visionSummary.totalQualified} qualifying`
                  : ''}
                {visionSummary.cachedReused
                  ? ` · ${visionSummary.cachedReused} cached`
                  : ''}
                {visionSummary.secondCropsAttempted
                  ? ` · ${visionSummary.secondCropsAttempted} 2nd crops`
                  : ''}
                {visionSummary.matchesFound > 0
                  ? ` · ${visionSummary.matchesFound} candidate ${
                      visionSummary.matchesFound === 1 ? 'match' : 'matches'
                    }`
                  : ''}
              </span>
              {visionSummary.quotaReached && (
                <span className="text-[#E7BE6B]">
                  · Quota reached (completed results kept)
                </span>
              )}
              {visionSummary.error && !visionSummary.quotaReached && (
                <span className="text-[#E7BE6B]">{visionSummary.error}</span>
              )}
            </div>
          )}
        </div>

        {/* Shortlist Resale Subtotal Box */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="bg-[#18120E] px-4 py-2.5 rounded-lg border border-[#9A6F27]/70 text-right min-w-[220px]">
            <span className="block text-[11px] uppercase tracking-wider text-[#DEC183] font-semibold">
              Estimated Shortlist Subtotal
            </span>
            <div className="flex items-baseline justify-end gap-1.5 mt-0.5">
              {isSearchingComps ? (
                <span className="text-xs font-mono text-[#D6C7B2]">
                  Searching live markets...
                </span>
              ) : summary.pricedCount > 0 ? (
                <>
                  <span className="font-mono font-bold text-lg text-[#DFBA67] tabular-nums">
                    ${summary.subtotalMinCAD.toFixed(2)} – ${summary.subtotalMaxCAD.toFixed(2)}
                  </span>
                  <span className="text-xs font-mono text-[#D6C7B2] font-semibold">CAD</span>
                </>
              ) : (
                <span className="text-xs font-mono text-[#E7BE6B]">
                  No live comps matched yet
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#C7B599] font-mono mt-0.5">
              {summary.pricedCount} of {summary.totalCandidateCount} priced
              {summary.pricedCount > 0 && (
                <>
                  {' '}
                  · {summary.soldPricedCount} sold, {summary.askingOnlyCount} asking
                  {summary.retailOnlyCount > 0 ? `, ${summary.retailOnlyCount} retail` : ''}
                </>
              )}
            </div>
          </div>

          {onRefreshComps && (
            <button
              type="button"
              onClick={onRefreshComps}
              disabled={isSearchingComps}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#342820] hover:bg-[#43342A] border border-[#9A6F27]/60 rounded-lg transition-colors cursor-pointer text-[#FBF5E8] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67]"
              title="Re-run live marketplace & auction search for Top candidates"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSearchingComps ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isSearchingComps ? 'Searching...' : 'Refresh Comps'}</span>
            </button>
          )}
        </div>
      </div>

      {compsError && (
        <div
          role="alert"
          className="px-4 py-3 bg-[#FDF2F2] border-b border-[#C66C6C] flex items-start gap-2.5 text-xs text-[#741D1D]"
        >
          <AlertCircle className="w-4 h-4 text-[#9B2C2C] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="font-mono break-words">
            Live comparable search error: {compsError}. Inventory rows are preserved below and manual
            comp entry remains available.
          </div>
        </div>
      )}

      {/* Undo Banner for Recent Exclude from Resale Action */}
      {lastExcludedItem && onUndoLastExclusion && (
        <div className="px-4 py-2.5 bg-[#FAF4E7] border-b border-[#DFCEA8] flex flex-wrap items-center justify-between gap-2 text-xs text-[#3C3024]">
          <div className="flex items-center gap-2 min-w-0">
            <Ban className="w-3.5 h-3.5 text-[#8B4A14] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Excluded <span className="font-semibold">{lastExcludedItem.itemName}</span> from resale calculations.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onUndoLastExclusion}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#1B1511] bg-[#DFBA67] hover:bg-[#ECC978] rounded cursor-pointer transition-colors"
            >
              <Undo2 className="w-3 h-3" aria-hidden="true" />
              <span>Undo</span>
            </button>
            {onDismissUndoBanner && (
              <button
                type="button"
                onClick={onDismissUndoBanner}
                aria-label="Dismiss undo notice"
                className="p-1 text-[#6E6053] hover:text-[#1C1612] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {rankedCandidates.length === 0 ? (
        <div className="p-4 text-xs text-[#5A4C3E]">
          No eligible items remain in the resale shortlist. Restore an excluded item below to include it in resale calculations.
        </div>
      ) : (
      <div className="divide-y divide-[#E3D8C3]">
        {rankedCandidates.map((candidate) => {
          const item = candidate.item;
          const isExpanded = expandedItemId === item.id;
          const isPriced = candidate.status === 'priced';
          const sales = getActiveItemSales(item);
          const excludedSales = getExcludedItemSales(item);

          const brokenPricing = calculateConditionTierPricing(sales, 'broken_incomplete');
          const workingPricing = calculateConditionTierPricing(sales, 'working_complete');
          const newPricing = calculateConditionTierPricing(sales, 'like_new_unopened');
          const tierLookup: Record<ResaleConditionTier, ReturnType<typeof calculateConditionTierPricing>> = {
            broken_incomplete: brokenPricing,
            working_wear: calculateConditionTierPricing(sales, 'working_wear'),
            working_complete: workingPricing,
            like_new_unopened: newPricing,
          };

          return (
            <div
              key={item.id}
              className={`p-4 space-y-3 transition-colors ${
                isPriced ? 'hover:bg-slate-50/70' : 'bg-amber-50/20 hover:bg-amber-50/40'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  {/* Rank Badge */}
                  <div
                    className={`flex items-center justify-center w-8 h-8 rounded-lg font-mono font-bold text-sm shrink-0 border ${
                      isPriced
                        ? candidate.rank <= 3
                          ? 'bg-[#2A211B] text-[#DFBA67] border-[#9A6F27] shadow-xs'
                          : 'bg-[#FAF0DB] text-[#5C340C] border-[#C99B49]'
                        : 'bg-[#F5EFE3] text-[#6E6053] border-[#D8CBB3]'
                    }`}
                  >
                    #{candidate.rank}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h4 className="text-sm font-bold text-slate-900 truncate">
                        {item.itemName}
                      </h4>

                      {/* Brand and Model */}
                      {(item.brand !== 'Unknown' || item.model !== 'Unknown') && (
                        <span className="text-xs font-mono font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                          {item.brand !== 'Unknown' ? item.brand : ''}
                          {item.brand !== 'Unknown' && item.model !== 'Unknown' ? ' · ' : ''}
                          {item.model !== 'Unknown' ? item.model : ''}
                        </span>
                      )}

                      {/* Quantity */}
                      <span className="text-xs font-mono text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200">
                        Qty: {item.quantity || 1}
                      </span>

                      {/* Unified Sightings */}
                      {item.observations.length > 1 && (
                        <span className="text-xs font-mono text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200">
                          {item.observations.length} views unified
                        </span>
                      )}

                      {/* Photographed Condition Badge (never blocks pricing) */}
                      {candidate.confirmedCondition === 'unverified' ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded">
                          <HelpCircle className="w-3 h-3 text-amber-600" aria-hidden="true" />
                          <span>Condition: Unverified</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 px-1.5 py-0.2 rounded">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                          <span>{RESALE_CONDITION_LABELS[candidate.confirmedCondition]}</span>
                        </span>
                      )}
                    </div>

                    {/* Source Photos & Visual Evidence */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-600">Source:</span>
                      {item.observations.map((obs) => (
                        <span
                          key={obs.observationId}
                          className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200/80"
                        >
                          {obs.photoUrl ? (
                            <a
                              href={obs.photoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-700 hover:underline inline-flex items-center gap-0.5"
                            >
                              <span>Photo {obs.photoNumber}</span>
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          ) : (
                            <span>Photo {obs.photoNumber}</span>
                          )}
                        </span>
                      ))}
                      {item.itemIdReason && (
                        <span className="text-slate-600 truncate max-w-md" title={item.itemIdReason}>
                          · {item.itemIdReason}
                        </span>
                      )}
                    </div>

                    {/* Cloud Vision Web Detection Candidate Match & Source Link */}
                    {item.visionLookup && (
                      <div className="flex flex-wrap items-center gap-2 text-xs pt-0.5">
                        {item.visionLookup.status === 'matched' && item.visionLookup.candidateMatch ? (
                          <div className="inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-950">
                            <span className="font-semibold text-[11px]">Lens candidate match:</span>
                            <span className="font-mono font-semibold text-[11px]">
                              {item.visionLookup.candidateMatch}
                            </span>
                            <span className="text-[10px] text-indigo-700 font-mono">
                              (Photo {item.visionLookup.photoNumber} crop
                              {item.visionLookup.secondCropChecked && item.visionLookup.secondCropPhotoNumber
                                ? ` · 2nd crop Photo ${item.visionLookup.secondCropPhotoNumber}`
                                : item.visionLookup.secondCropChecked
                                  ? ' · 2nd crop checked'
                                  : ''}
                              {item.visionLookup.cached ? ' · cached' : ''})
                            </span>
                            {item.visionLookup.sourceLink && (
                              <a
                                href={item.visionLookup.sourceLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold text-blue-700 hover:underline ml-1"
                              >
                                <span>Source</span>
                                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        ) : item.visionLookup.status === 'no_match' ? (
                          <span className="text-[11px] font-mono text-slate-500">
                            Lens lookup (Photo {item.visionLookup.photoNumber} crop
                            {item.visionLookup.cached ? ', cached' : ''}): No useful match found
                          </span>
                        ) : item.visionLookup.status === 'error' ? (
                          <span className="text-[11px] font-mono text-amber-800">
                            Lens lookup (Photo {item.visionLookup.photoNumber} crop):{' '}
                            {item.visionLookup.error || 'Unavailable'}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right side: Primary Baseline Price & Actions */}
                <div className="flex flex-col sm:items-end gap-1.5 shrink-0 pl-11 sm:pl-0">
                  {isPriced ? (
                    <div className="text-left sm:text-right">
                      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                        {candidate.isProvisional ? (
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border bg-amber-50 text-amber-900 border-amber-300">
                            {candidate.rankingBasisLabel || 'Provisional · Asking only'}
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border bg-emerald-100 text-emerald-800 border-emerald-300">
                            {candidate.rankingBasisLabel || candidate.evidenceLabel}
                          </span>
                        )}
                        <span className="font-mono font-bold text-base text-slate-900 tabular-nums">
                          {candidate.rangeDisplayText}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {RESALE_CONDITION_LABELS[candidate.baselineCondition]} · Midpoint $
                        {(candidate.midpointCAD ?? 0).toFixed(2)} CAD
                        {candidate.sellingCostCAD ? ` (after $${candidate.sellingCostCAD.toFixed(2)} selling cost)` : ''}
                        {' '}· {sales.length} {sales.length === 1 ? 'comp' : 'comps'}
                        {candidate.isGenericChair && candidate.isProvisional && (candidate.midpointCAD ?? 0) < 60
                          ? ' · Held down (needs comparable chairs)'
                          : ''}
                      </div>
                    </div>
                  ) : (
                    <div className="text-left sm:text-right">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                        <span>
                          {item.compsStatus === 'searching' || isSearchingComps
                            ? 'Needs verification · Searching comps...'
                            : 'Needs verification'}
                        </span>
                      </span>
                      {candidate.needsVerificationReason && (
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5 max-w-xs">
                          {candidate.needsVerificationReason}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => toggleExpand(item.id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#7A5920] hover:text-[#4F3912] cursor-pointer"
                    >
                      <span>{isExpanded ? 'Hide Comps' : `View Comps (${sales.length})`}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {onSelectCandidateItem && (
                      <button
                        type="button"
                        onClick={() => onSelectCandidateItem(item.id)}
                        className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
                      >
                        Inspect in Inventory
                      </button>
                    )}

                    {onExcludeFromResale && (
                      <button
                        type="button"
                        onClick={() => onExcludeFromResale(item.id)}
                        title="Exclude this entire item from resale calculations and promote the next eligible item"
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-[#741D1D] bg-[#FDF2F2] hover:bg-[#F9E1E1] border border-[#E2B4B4] rounded cursor-pointer transition-colors"
                      >
                        <Ban className="w-3 h-3" aria-hidden="true" />
                        <span>Exclude from Resale</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Visual Crops (Full Item + Distinctive Feature), Search Query & Maker/Age Verification */}
              {(item.visionLookup?.fullCropDataUrl ||
                item.visionLookup?.featureCropDataUrl ||
                item.searchQueryUsed ||
                item.distinctiveFeature ||
                item.makerAgeStatus) && (
                <div className="pl-11 space-y-2 text-xs">
                  {(item.visionLookup?.fullCropDataUrl || item.visionLookup?.featureCropDataUrl) && (
                    <div className="flex flex-wrap items-start gap-3 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
                      {item.visionLookup?.fullCropDataUrl && (
                        <div className="flex items-center gap-2">
                          <img
                            src={item.visionLookup.fullCropDataUrl}
                            alt={`${item.itemName} full crop`}
                            className="w-16 h-16 rounded border border-slate-200 object-contain bg-white shrink-0"
                          />
                          <div className="text-[11px] leading-snug">
                            <div className="font-semibold text-slate-800">Full item crop</div>
                            <div className="font-mono text-slate-500">
                              Photo {item.visionLookup.photoNumber}
                            </div>
                          </div>
                        </div>
                      )}
                      {item.visionLookup?.featureCropDataUrl && (
                        <div className="flex items-center gap-2">
                          <img
                            src={item.visionLookup.featureCropDataUrl}
                            alt={`${item.itemName} distinctive feature crop`}
                            className="w-16 h-16 rounded border border-slate-200 object-contain bg-white shrink-0"
                          />
                          <div className="text-[11px] leading-snug max-w-[220px]">
                            <div className="font-semibold text-slate-800">Feature crop</div>
                            <div className="text-slate-600 line-clamp-2">
                              {item.visionLookup.secondCropReason ||
                                item.distinctiveFeature ||
                                'Distinctive detail'}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(item.searchQueryUsed || item.makerAgeStatus || item.visibleDetails?.replaceablePartsNote) && (
                    <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1 text-[11px]">
                      {item.searchQueryUsed && (
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="font-semibold text-slate-700">Search query:</span>
                          <span className="font-mono text-slate-900">
                            &ldquo;{item.searchQueryUsed}&rdquo;
                          </span>
                          {item.broadenedQueriesUsed && item.broadenedQueriesUsed.length > 0 && (
                            <span className="font-mono text-slate-500">
                              (plus {item.broadenedQueriesUsed.join(', ')})
                            </span>
                          )}
                        </div>
                      )}
                      {item.visibleDetails?.replaceablePartsNote && (
                        <div className="text-slate-600">
                          <span className="font-medium text-slate-700">Clue priority: </span>
                          {item.visibleDetails.replaceablePartsNote}
                        </div>
                      )}
                      {item.makerAgeStatus && (
                        <div className="text-amber-900 font-medium">{item.makerAgeStatus}</div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 3 Condition CAD Price Ranges visible directly on every shortlist candidate */}
              <div className="pl-11 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                {DISPLAY_TIERS.map(({ tier, shortLabel }) => {
                  const tp = tierLookup[tier];
                  return (
                    <div
                      key={tier}
                      className={`px-2.5 py-2 rounded-md border flex flex-col gap-0.5 ${
                        tp.status === 'none'
                          ? 'bg-slate-50/70 border-slate-200/80 text-slate-500'
                          : tp.evidenceKind === 'sold'
                            ? 'bg-emerald-50/50 border-emerald-200 text-emerald-950'
                            : tp.evidenceKind === 'asking'
                              ? 'bg-blue-50/50 border-blue-200 text-blue-950'
                              : 'bg-purple-50/50 border-purple-200 text-purple-950'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-700">
                          {shortLabel}
                        </span>
                        {tp.status !== 'none' && (
                          <span className="text-[10px] font-mono font-semibold opacity-80">
                            {tp.evidenceLabel}
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-bold text-xs tabular-nums">
                        {tp.status === 'none' ? 'No comps found' : tp.displayText}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Top 3 Closest Comparable Results with Matching & Differing Feature Explanations */}
              {sales.length > 0 && (
                <div className="pl-11 space-y-1.5 text-xs">
                  <div className="text-[11px] font-semibold text-slate-700">
                    Closest Comparable Results ({Math.min(3, sales.length)} of {sales.length})
                  </div>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                    {sales.slice(0, 3).map((sale, cIdx) => {
                      const pType = sale.priceType || 'sold';
                      return (
                        <div key={sale.id} className="p-2.5 space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="min-w-0 flex flex-wrap items-baseline gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-slate-500">
                                {cIdx + 1}.
                              </span>
                              <span className="font-medium text-slate-900">
                                {sale.itemOrModel}
                              </span>
                              <span className="font-mono text-[10px] uppercase text-slate-500">
                                · {pType}
                                {sale.sourceName ? ` · ${sale.sourceName}` : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                ${sale.soldPriceCAD.toFixed(2)} CAD
                              </span>
                              {sale.sourceLink && (
                                <a
                                  href={sale.sourceLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 font-mono text-[11px] text-blue-700 hover:underline"
                                >
                                  <span>Link</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => onExcludeComparableSale(item.id, sale.id)}
                                className="inline-flex items-center gap-0.5 text-slate-600 hover:text-amber-800 bg-white hover:bg-amber-50 px-1.5 py-0.5 rounded border border-slate-300 text-[10px] font-medium cursor-pointer"
                                title="Exclude this comparable listing from pricing"
                                aria-label={`Exclude comp ${sale.itemOrModel}`}
                              >
                                <span>Exclude Comp</span>
                              </button>
                            </div>
                          </div>
                          {sale.matchingFeatures && sale.matchingFeatures.length > 0 && (
                            <p className="text-[11px] text-emerald-800">
                              <span className="font-semibold">Matches: </span>
                              {sale.matchingFeatures.join(' · ')}
                            </p>
                          )}
                          {sale.differingFeatures && sale.differingFeatures.length > 0 && (
                            <p className="text-[11px] text-slate-600">
                              <span className="font-semibold">Differs: </span>
                              {sale.differingFeatures.join(' · ')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Expanded Comps & Details */}
              {isExpanded && (
                <div className="ml-11 mt-2 pt-3 border-t border-slate-200/80 space-y-3 text-xs bg-slate-50/70 p-3 rounded-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 text-[11px] uppercase tracking-wide">
                      Live &amp; Manual Comparables for Candidate #{candidate.rank} ({sales.length})
                    </span>
                    <span className="text-[11px] text-slate-500 font-mono">
                      Sold evidence prioritized over Asking / Retail
                    </span>
                  </div>

                  {sales.length > 0 ? (
                    <div className="space-y-1.5">
                      {sales.map((sale) => {
                        const pType = sale.priceType || 'sold';
                        return (
                          <div
                            key={sale.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2 bg-white rounded border border-slate-200"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[10px] font-mono font-semibold uppercase px-1.5 py-0.2 rounded border ${
                                    pType === 'sold'
                                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                      : pType === 'asking'
                                        ? 'bg-blue-100 text-blue-800 border-blue-200'
                                        : 'bg-purple-100 text-purple-800 border-purple-200'
                                  }`}
                                >
                                  {pType}
                                </span>
                                <span className="font-semibold text-slate-900 font-mono">
                                  {sale.itemOrModel}
                                </span>
                                <span className="text-[10px] text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded">
                                  {RESALE_CONDITION_LABELS[sale.condition]}
                                </span>
                                {sale.sourceName && (
                                  <span className="text-[10px] text-slate-500 font-mono">
                                    · {sale.sourceName}
                                  </span>
                                )}
                              </div>
                              {sale.notes && (
                                <p className="text-slate-500 text-[11px]">{sale.notes}</p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                              {sale.saleDate && (
                                <span className="text-slate-500 font-mono text-[11px]">
                                  {sale.saleDate}
                                </span>
                              )}
                              <span className="font-mono font-bold text-slate-900 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                                ${sale.soldPriceCAD.toFixed(2)} CAD
                              </span>
                              {sale.sourceLink && (
                                <a
                                  href={sale.sourceLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[11px] text-blue-700 hover:underline"
                                >
                                  <span>Source</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => onExcludeComparableSale(item.id, sale.id)}
                                className="inline-flex items-center gap-0.5 text-slate-600 hover:text-amber-800 bg-white hover:bg-amber-50 px-1.5 py-0.5 rounded border border-slate-300 text-[11px] font-medium cursor-pointer"
                                title="Exclude this comparable listing from pricing"
                                aria-label={`Exclude comp ${sale.itemOrModel}`}
                              >
                                <span>Exclude Comp</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50/50 border border-amber-200/80 rounded-md text-amber-900 space-y-1">
                      <p className="font-semibold">No live comparables matched automatically.</p>
                      <p className="text-slate-600 text-[11px]">
                        {candidate.needsVerificationReason ||
                          'Use Inspect in Inventory below to add a manual comparable sale or refine the brand/model.'}
                      </p>
                    </div>
                  )}

                  {/* Excluded Comps Section */}
                  {excludedSales.length > 0 && (
                    <div className="border border-amber-200 bg-amber-50/50 rounded-md p-2 text-xs space-y-1.5 mt-2">
                      <div className="font-semibold text-amber-900">
                        Excluded comps ({excludedSales.length})
                      </div>
                      <ul className="space-y-1">
                        {excludedSales.map((sale) => (
                          <li key={sale.id} className="flex items-center justify-between gap-2 p-1 bg-white rounded border border-amber-200 text-xs">
                            <span className="font-semibold text-slate-800 truncate">{sale.itemOrModel} (${sale.soldPriceCAD.toFixed(2)} CAD)</span>
                            <button
                              type="button"
                              onClick={() => onRestoreComparableSale(item.id, sale.id)}
                              className="px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[11px] font-medium cursor-pointer shrink-0"
                            >
                              Restore (Undo)
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Quick condition confirm button if unverified */}
                  {candidate.confirmedCondition === 'unverified' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-slate-600 font-medium">Confirm actual condition:</span>
                      <button
                        type="button"
                        onClick={() => onSetPhotographedCondition(item.id, 'working_complete')}
                        className="px-2 py-1 text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 rounded cursor-pointer"
                      >
                        Confirm Working &amp; Complete
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetPhotographedCondition(item.id, 'broken_incomplete')}
                        className="px-2 py-1 text-[11px] font-medium bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                      >
                        Confirm Broken / Incomplete
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      {/* Collapsed Excluded Items footer inside Shortlist when items were excluded from resale */}
      {excludedResaleItems.length > 0 && onRestoreFromResale && (
        <div className="border-t border-[#E3D8C3] bg-[#FAF4E7] px-4 py-2.5 text-xs">
          <button
            type="button"
            aria-expanded={showExcludedInShortlist}
            onClick={() => setShowExcludedInShortlist((prev) => !prev)}
            className="flex items-center justify-between w-full font-semibold text-[#5A4C3E] hover:text-[#1C1612] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              {showExcludedInShortlist ? (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Excluded Items ({excludedResaleItems.length})</span>
            </span>
            <span className="text-[11px] font-normal text-[#6E6053]">
              Excluded from resale · still tracked in cleanout checklist
            </span>
          </button>

          {showExcludedInShortlist && (
            <ul className="mt-2.5 space-y-1.5 pt-2 border-t border-[#DFD2B8]">
              {excludedResaleItems.map((exItem) => (
                <li
                  key={exItem.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white rounded border border-[#DFD2B8]"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-semibold text-[#1C1612]">{exItem.itemName}</span>
                    {exItem.brand !== 'Unknown' && (
                      <span className="ml-1.5 font-mono text-[11px] text-[#6E6053]">
                        ({exItem.brand})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreFromResale(exItem.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#2E5D3E] bg-[#EEF6F0] hover:bg-[#DFEFE4] border border-[#B3D1BC] rounded cursor-pointer shrink-0"
                  >
                    <Undo2 className="w-3 h-3" aria-hidden="true" />
                    <span>Restore</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
