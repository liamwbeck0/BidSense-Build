import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DollarSign,
  ExternalLink,
  HelpCircle,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  ComparableSale,
  CompPriceType,
  ConditionPricingResult,
  ConsolidatedInventoryItem,
  ResaleConditionTier,
  SuggestVerificationResponse,
  VerificationGuidance,
} from '../types';
import { RESALE_CONDITION_LABELS, getActiveItemSales, getExcludedItemSales } from '../types';

interface ResaleEstimateSectionProps {
  item: ConsolidatedInventoryItem;
  onAddComparableSale: (itemId: string, sale: Omit<ComparableSale, 'id'>) => void;
  onDeleteComparableSale: (itemId: string, saleId: string) => void;
  onExcludeComparableSale: (itemId: string, saleId: string) => void;
  onRestoreComparableSale: (itemId: string, saleId: string) => void;
  onSetPhotographedCondition: (
    itemId: string,
    condition: ResaleConditionTier | 'unverified'
  ) => void;
  onSetVerificationGuidance: (itemId: string, guidance: VerificationGuidance) => void;
}

const PRIMARY_CONDITION_TIERS: ResaleConditionTier[] = [
  'broken_incomplete',
  'working_complete',
  'like_new_unopened',
];

const CONDITION_TIERS_ORDER: ResaleConditionTier[] = [
  'broken_incomplete',
  'working_wear',
  'working_complete',
  'like_new_unopened',
];

export function calculateConditionTierPricing(
  sales: ComparableSale[],
  tier: ResaleConditionTier
): ConditionPricingResult {
  const tierSales = sales.filter((s) => s.condition === tier);
  const tierLabel = RESALE_CONDITION_LABELS[tier];

  // Legacy entries without priceType were manual sold comps
  const soldComps = tierSales.filter((s) => (s.priceType || 'sold') === 'sold');
  const askingComps = tierSales.filter((s) => s.priceType === 'asking');
  const retailComps = tierSales.filter((s) => s.priceType === 'retail');

  // Sold evidence takes strict priority over asking and retail
  let activeGroup: ComparableSale[] = [];
  let evidenceKind: 'sold' | 'asking' | 'retail' | 'none' = 'none';
  let evidenceLabel = 'No comps found';

  if (soldComps.length > 0) {
    activeGroup = soldComps;
    evidenceKind = 'sold';
    evidenceLabel = soldComps.length === 1 ? 'One comparable sale' : 'Sold-price range';
  } else if (askingComps.length > 0) {
    activeGroup = askingComps;
    evidenceKind = 'asking';
    evidenceLabel = askingComps.length === 1 ? 'One asking-price comp' : 'Asking-price range';
  } else if (retailComps.length > 0) {
    activeGroup = retailComps;
    evidenceKind = 'retail';
    evidenceLabel = retailComps.length === 1 ? 'One retail comp' : 'Retail-price range';
  }

  if (activeGroup.length === 0) {
    return {
      tier,
      tierLabel,
      status: 'none',
      evidenceKind: 'none',
      evidenceLabel: 'No relevant comps found',
      displayText: 'No relevant comps found',
      minPriceCAD: null,
      maxPriceCAD: null,
      salesCount: 0,
      soldCount: 0,
      askingCount: 0,
      retailCount: 0,
      sales: [],
    };
  }

  const prices = activeGroup.map((s) => s.soldPriceCAD);
  const minPriceCAD = Math.min(...prices);
  const maxPriceCAD = Math.max(...prices);

  let displayText: string;
  if (evidenceKind === 'sold' && activeGroup.length === 1) {
    displayText = `One comparable sale: $${minPriceCAD.toFixed(2)} CAD`;
  } else if (evidenceKind === 'asking' && activeGroup.length === 1) {
    displayText = `One asking-price comp: $${minPriceCAD.toFixed(2)} CAD`;
  } else if (evidenceKind === 'retail' && activeGroup.length === 1) {
    displayText = `One retail comp: $${minPriceCAD.toFixed(2)} CAD`;
  } else if (minPriceCAD === maxPriceCAD) {
    displayText = `$${minPriceCAD.toFixed(2)} CAD`;
  } else {
    displayText = `$${minPriceCAD.toFixed(2)} – $${maxPriceCAD.toFixed(2)} CAD`;
  }

  return {
    tier,
    tierLabel,
    status: activeGroup.length === 1 ? 'single' : 'range',
    evidenceKind,
    evidenceLabel,
    displayText,
    minPriceCAD,
    maxPriceCAD,
    salesCount: tierSales.length,
    soldCount: soldComps.length,
    askingCount: askingComps.length,
    retailCount: retailComps.length,
    sales: tierSales,
  };
}

export function ResaleEstimateSection({
  item,
  onAddComparableSale,
  onDeleteComparableSale,
  onExcludeComparableSale,
  onRestoreComparableSale,
  onSetPhotographedCondition,
  onSetVerificationGuidance,
}: ResaleEstimateSectionProps) {
  const activeSales = getActiveItemSales(item);
  const excludedSales = getExcludedItemSales(item);
  const [showExcludedComps, setShowExcludedComps] = useState(false);
  const currentCondition = item.photographedCondition || 'unverified';
  const isConditionConfirmed = currentCondition !== 'unverified';

  // Add comp form state
  const [showAddForm, setShowAddForm] = useState(false);
  const defaultModelName =
    item.model && item.model !== 'Unknown'
      ? `${item.brand !== 'Unknown' ? item.brand + ' ' : ''}${item.model}`
      : item.brand && item.brand !== 'Unknown'
        ? `${item.brand} ${item.itemName}`
        : item.itemName;

  const [formModel, setFormModel] = useState(defaultModelName);
  const [formCondition, setFormCondition] = useState<ResaleConditionTier>('working_complete');
  const [formPriceType, setFormPriceType] = useState<CompPriceType>('sold');
  const [formPrice, setFormPrice] = useState('');
  const [formLink, setFormLink] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Gemini verification checklist state
  const [isLoadingGuidance, setIsLoadingGuidance] = useState(false);
  const [guidanceError, setGuidanceError] = useState<string | null>(null);
  const [showGuidance, setShowGuidance] = useState(Boolean(item.verificationGuidance));

  const handleOpenAddForm = (initialTier?: ResaleConditionTier) => {
    setFormModel(defaultModelName);
    if (initialTier) {
      setFormCondition(initialTier);
    }
    setFormPriceType('sold');
    setFormPrice('');
    setFormLink('');
    setFormNotes('');
    setFormError(null);
    setShowAddForm(true);
  };

  const handleSubmitAddForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const priceNum = parseFloat(formPrice.trim().replace(/[^0-9.]/g, ''));
    if (isNaN(priceNum) || priceNum <= 0) {
      setFormError('Please enter a valid price in CAD (must be greater than 0).');
      return;
    }

    const trimmedLink = formLink.trim();
    if (!trimmedLink) {
      setFormError('Please provide a source link for this comparable.');
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(trimmedLink);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new Error();
      }
    } catch {
      setFormError('Source link must be a valid web URL (e.g. https://www.kijiji.ca/...).');
      return;
    }

    onAddComparableSale(item.id, {
      itemOrModel: formModel.trim() || item.itemName,
      condition: formCondition,
      soldPriceCAD: Math.round(priceNum * 100) / 100,
      priceType: formPriceType,
      sourceName: 'Manual Entry',
      sourceLink: parsedUrl.toString(),
      notes: formNotes.trim() || undefined,
      dateAdded: new Date().toISOString(),
    });

    setShowAddForm(false);
  };

  const handleFetchGuidance = async () => {
    setIsLoadingGuidance(true);
    setGuidanceError(null);
    try {
      const visualClues = item.observations.map((o) => o.visualClue).join('; ');
      const response = await fetch('/api/suggest-condition-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemName: item.itemName,
          brand: item.brand,
          model: item.model,
          visualClues,
          legibleLabelText: item.legibleLabelText,
        }),
      });

      const data = (await response.json()) as SuggestVerificationResponse;
      if (!data.ok || !data.guidance) {
        setGuidanceError(data.error || 'Failed to generate verification checklist.');
        return;
      }

      onSetVerificationGuidance(item.id, data.guidance);
      setShowGuidance(true);
    } catch (err) {
      setGuidanceError(
        err instanceof Error ? err.message : 'Network error generating verification checklist.'
      );
    } finally {
      setIsLoadingGuidance(false);
    }
  };

  // Calculate the 4 condition tiers
  const tierResults: Record<ResaleConditionTier, ConditionPricingResult> = {
    broken_incomplete: calculateConditionTierPricing(activeSales, 'broken_incomplete'),
    working_wear: calculateConditionTierPricing(activeSales, 'working_wear'),
    working_complete: calculateConditionTierPricing(activeSales, 'working_complete'),
    like_new_unopened: calculateConditionTierPricing(activeSales, 'like_new_unopened'),
  };

  const activeConfirmedTierResult = isConditionConfirmed
    ? tierResults[currentCondition as ResaleConditionTier]
    : null;

  return (
    <div className="ml-7 mt-3 p-3.5 bg-[#FAF5EA] border border-[#D8CBB3] rounded-lg space-y-3.5 text-xs">
      {/* Header with Title and Single-Object Valuation Clarification */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-[#DFD2B8]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-[#1C1612] text-xs">
              <DollarSign className="w-3.5 h-3.5 text-[#2E5D3E]" aria-hidden="true" />
              <span>Resale Estimate (CAD)</span>
            </span>

            {/* Clear Repeated Sighting Note */}
            {item.observations.length > 1 ? (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono bg-emerald-50 text-emerald-800 border border-emerald-200">
                Priced once ({item.observations.length} sightings unified)
              </span>
            ) : (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono bg-slate-100 text-slate-600 border border-slate-200">
                1 physical object
              </span>
            )}

            {activeSales.length > 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono bg-blue-50 text-blue-700 border border-blue-200">
                {activeSales.length} {activeSales.length === 1 ? 'comp' : 'comps'}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Sold prices take priority when available. When only active listings exist, ranges are
            labeled &ldquo;Asking-price range.&rdquo;
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleFetchGuidance}
            disabled={isLoadingGuidance}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            title="Ask Gemini to identify the item and suggest physical checks to inspect condition"
          >
            {isLoadingGuidance ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                <span>Checking...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3 h-3 text-purple-600" aria-hidden="true" />
                <span>Suggest What to Verify</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => handleOpenAddForm()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors cursor-pointer shadow-xs"
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            <span>Add Comparable Sale</span>
          </button>
        </div>
      </div>

      {/* Photographed Item Condition Status & Confirmation Bar */}
      <div
        className={`p-2.5 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
          isConditionConfirmed
            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
            : 'bg-amber-50/70 border-amber-200 text-amber-950'
        }`}
      >
        <div className="flex items-start gap-2">
          {isConditionConfirmed ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">Photographed Item Condition:</span>
              {isConditionConfirmed ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-xs bg-emerald-100 text-emerald-900 border border-emerald-300">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  <span>{RESALE_CONDITION_LABELS[currentCondition as ResaleConditionTier]} (Confirmed)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-xs bg-amber-100 text-amber-900 border border-amber-300">
                  <HelpCircle className="w-3 h-3" aria-hidden="true" />
                  <span>Unverified</span>
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600">
              {isConditionConfirmed
                ? 'Condition confirmed by user based on inspection. Highlighted row below represents active valuation.'
                : 'Photographed condition remains Unverified until confirmed in person. Price ranges across all condition tiers remain visible below.'}
            </p>
          </div>
        </div>

        {/* Condition Selector Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-start sm:self-center">
          <span className="text-[11px] text-slate-600 font-medium mr-1">Confirm as:</span>
          {CONDITION_TIERS_ORDER.map((tier) => {
            const isSelected = currentCondition === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => onSetPhotographedCondition(item.id, tier)}
                className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {tier === 'broken_incomplete' && 'Broken'}
                {tier === 'working_wear' && 'Working (Wear)'}
                {tier === 'working_complete' && 'Fully Working'}
                {tier === 'like_new_unopened' && 'Like New'}
              </button>
            );
          })}
          {isConditionConfirmed && (
            <button
              type="button"
              onClick={() => onSetPhotographedCondition(item.id, 'unverified')}
              className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 rounded transition-colors cursor-pointer"
              title="Reset status to Unverified"
            >
              <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Gemini Verification Guidance Checklist (Inspection Guide) */}
      {(item.verificationGuidance || guidanceError) && (
        <div className="p-3 bg-purple-50/50 border border-purple-200 rounded-md space-y-2">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setShowGuidance((prev) => !prev)}
              className="inline-flex items-center gap-1.5 font-semibold text-purple-900 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-purple-700" aria-hidden="true" />
              <span>
                Gemini Inspection Guide: What to Verify Before Assigning Condition
              </span>
              {showGuidance ? (
                <ChevronDown className="w-3.5 h-3.5 text-purple-600" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-purple-600" aria-hidden="true" />
              )}
            </button>
            <span className="text-[10px] font-mono text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded">
              Physical Checks Only · No Price Generation
            </span>
          </div>

          {guidanceError && (
            <p className="text-red-700 text-xs font-mono">{guidanceError}</p>
          )}

          {showGuidance && item.verificationGuidance && (
            <div className="pt-2 space-y-2.5 border-t border-purple-200/60">
              {item.verificationGuidance.itemSummary && (
                <p className="text-xs text-purple-950 font-medium">
                  {item.verificationGuidance.itemSummary}
                </p>
              )}

              {item.verificationGuidance.verificationPoints?.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {item.verificationGuidance.verificationPoints.map((pt, idx) => (
                    <div
                      key={idx}
                      className="p-2 bg-white rounded border border-purple-200/80 space-y-1"
                    >
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="font-semibold text-slate-900">{pt.title}</span>
                        <span className="text-[10px] text-purple-700 font-medium bg-purple-50 px-1 rounded">
                          {pt.category}
                        </span>
                      </div>
                      <p className="text-slate-600 text-[11px]">{pt.description}</p>
                      <p className="text-purple-800 text-[10px] font-medium pt-0.5">
                        Impact: {pt.conditionImpact}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {item.verificationGuidance.conditionRubric && (
                <div className="p-2 bg-white rounded border border-purple-200/80 space-y-1">
                  <span className="font-semibold text-slate-900 block text-[11px]">
                    Condition Tier Criteria for this Item:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    <div>
                      <span className="font-semibold text-red-800">Broken / Incomplete: </span>
                      <span className="text-slate-600">
                        {item.verificationGuidance.conditionRubric.broken_incomplete}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-amber-800">Working with wear: </span>
                      <span className="text-slate-600">
                        {item.verificationGuidance.conditionRubric.working_wear}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-blue-800">Fully working complete: </span>
                      <span className="text-slate-600">
                        {item.verificationGuidance.conditionRubric.working_complete}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-emerald-800">Like new / unopened: </span>
                      <span className="text-slate-600">
                        {item.verificationGuidance.conditionRubric.like_new_unopened}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Add Comparable Sale Form (Modal / Inline Card) */}
      {showAddForm && (
        <form
          onSubmit={handleSubmitAddForm}
          className="p-3.5 bg-white border border-emerald-300 rounded-lg space-y-3 shadow-xs"
        >
          <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
            <h6 className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              <span>Add Verified Sold Comparable (CAD)</span>
            </h6>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
            >
              ✕ Cancel
            </button>
          </div>

          {formError && (
            <div className="p-2 bg-red-50 border border-red-200 rounded text-red-800 text-xs">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Item or Model Name
              </label>
              <input
                type="text"
                value={formModel}
                onChange={(e) => setFormModel(e.target.value)}
                placeholder="e.g. Kenmore 110.45862400 Front Load Washer"
                required
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600 font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Condition Tier
              </label>
              <select
                value={formCondition}
                onChange={(e) => setFormCondition(e.target.value as ResaleConditionTier)}
                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600 font-medium"
              >
                {CONDITION_TIERS_ORDER.map((tier) => (
                  <option key={tier} value={tier}>
                    {RESALE_CONDITION_LABELS[tier]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Price Type
              </label>
              <select
                value={formPriceType}
                onChange={(e) => setFormPriceType(e.target.value as CompPriceType)}
                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600 font-medium"
              >
                <option value="sold">Sold (Final Sale Price Visible)</option>
                <option value="asking">Asking (Active Listing)</option>
                <option value="retail">Retail (New Store Price)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Price (CAD $)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400 font-mono">
                  $
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={formPrice}
                  onChange={(e) => setFormPrice(e.target.value)}
                  placeholder="175.00"
                  required
                  className="w-full pl-6 pr-12 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600 font-mono font-semibold"
                />
                <span className="absolute inset-y-0 right-0 pr-2 flex items-center pointer-events-none text-slate-400 font-mono text-[10px]">
                  CAD
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Source Link
              </label>
              <input
                type="url"
                value={formLink}
                onChange={(e) => setFormLink(e.target.value)}
                placeholder="https://www.kijiji.ca/..."
                required
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600 font-mono"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Optional Notes (e.g. pickup in Ottawa, model label confirmed)
              </label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Optional comparable details"
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="p-2 bg-blue-50/70 border border-blue-200/70 rounded text-[11px] text-blue-900 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Evidence rule:</strong> Label as Sold only when the final transaction price is
              visible. Active marketplace listings and retail prices are kept separate from sold
              ranges.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer transition-colors shadow-xs"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Comparable</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Condition Tiers (Broken/Incomplete, Working & Complete, Brand New/Sealed, + Working with wear if present) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 uppercase tracking-wider px-1">
          <span>Condition Tier &amp; CAD Price Range</span>
          <span>Evidence Source</span>
        </div>

        <div className="divide-y divide-[#DFD2B8] border border-[#D8CBB3] rounded-lg overflow-hidden bg-white">
          {CONDITION_TIERS_ORDER.filter(
            (tier) =>
              PRIMARY_CONDITION_TIERS.includes(tier) ||
              tierResults[tier].salesCount > 0 ||
              currentCondition === tier
          ).map((tier) => {
            const pricing = tierResults[tier];
            const isConfirmedRow = currentCondition === tier;

            return (
              <div
                key={tier}
                className={`p-3 space-y-2 transition-colors ${
                  isConfirmedRow
                    ? 'bg-[#F2F8F3] ring-1 ring-inset ring-[#2E5D3E]/45'
                    : 'bg-white hover:bg-[#FAF6ED]'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 text-xs">
                          {pricing.tierLabel}
                        </span>

                        {isConfirmedRow && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-900 border border-emerald-300">
                            <Check className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>Confirmed Photographed Condition</span>
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {tier === 'broken_incomplete' &&
                          'Non-functional, damaged components, for parts, or missing essential parts'}
                        {tier === 'working_wear' &&
                          'Functions properly but exhibits visible cosmetic blemishes, wear, or age'}
                        {tier === 'working_complete' &&
                          'Operational, working condition, and complete'}
                        {tier === 'like_new_unopened' &&
                          'Brand new, factory sealed, unopened, or retail new benchmark'}
                      </p>
                    </div>
                  </div>

                  {/* Calculated Price Result in CAD */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                    {pricing.status === 'none' && (
                      <span className="font-mono text-slate-500 italic text-xs bg-slate-100 px-2.5 py-1 rounded border border-slate-200">
                        {pricing.displayText}
                      </span>
                    )}

                    {pricing.status !== 'none' && (
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                            pricing.evidenceKind === 'sold'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : pricing.evidenceKind === 'asking'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-purple-50 text-purple-800 border-purple-200'
                          }`}
                        >
                          {pricing.evidenceLabel}
                        </span>
                        <span
                          className={`font-mono font-bold text-xs px-2.5 py-1 rounded border ${
                            pricing.evidenceKind === 'sold'
                              ? 'text-emerald-900 bg-emerald-50 border-emerald-200'
                              : pricing.evidenceKind === 'asking'
                                ? 'text-blue-950 bg-blue-50/70 border-blue-200'
                                : 'text-purple-950 bg-purple-50/70 border-purple-200'
                          }`}
                        >
                          {pricing.displayText}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenAddForm(tier)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                      title={`Add comparable for ${pricing.tierLabel}`}
                    >
                      <Plus className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>Add Comp</span>
                    </button>
                  </div>
                </div>

                {/* Show the comparables used under each result */}
                {pricing.sales.length > 0 ? (
                  <div className="pt-1.5 pl-2 border-t border-slate-100 space-y-1">
                    <span className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                      Comparables ({pricing.sales.length}
                      {pricing.soldCount > 0 && pricing.askingCount + pricing.retailCount > 0
                        ? ' · range computed from Sold evidence only'
                        : ''}
                      ):
                    </span>
                    <ul className="space-y-1">
                      {pricing.sales.map((sale) => {
                        const pType = sale.priceType || 'sold';
                        return (
                          <li
                            key={sale.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-1.5 bg-slate-50 rounded border border-slate-200/70 text-xs"
                          >
                            <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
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
                              <span className="font-mono font-bold text-slate-900 bg-white px-1.5 py-0.2 rounded border border-slate-200 text-[11px]">
                                ${sale.soldPriceCAD.toFixed(2)} CAD
                              </span>
                              {sale.sourceName && (
                                <span className="text-slate-600 text-[11px]">
                                  {sale.sourceName}
                                </span>
                              )}
                              {sale.saleDate && (
                                <span className="text-slate-500 font-mono text-[11px]">
                                  · {sale.saleDate}
                                </span>
                              )}
                              {sale.notes && !sale.sourceName && (
                                <span className="text-slate-500 italic text-[11px]">
                                  · {sale.notes}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                              <a
                                href={sale.sourceLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-[11px] text-blue-700 hover:underline shrink-0"
                              >
                                <span>Source</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                              <button
                                type="button"
                                onClick={() => onExcludeComparableSale(item.id, sale.id)}
                                className="inline-flex items-center gap-0.5 text-slate-600 hover:text-amber-800 bg-white hover:bg-amber-50 px-1.5 py-0.5 rounded border border-slate-300 text-[11px] font-medium cursor-pointer"
                                title="Exclude this comparable from pricing"
                                aria-label={`Exclude comp ${sale.itemOrModel}`}
                              >
                                <span>Exclude Comp</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteComparableSale(item.id, sale.id)}
                                className="text-slate-400 hover:text-red-600 p-0.5 rounded cursor-pointer"
                                title="Delete this comparable"
                                aria-label={`Delete comparable ${sale.itemOrModel}`}
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  <div className="pl-2 pt-0.5 text-[11px] text-slate-400 italic">
                    No live or manual comparables recorded in this tier.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Excluded Comps Collapsed Section */}
      {excludedSales.length > 0 && (
        <div className="border border-amber-200 bg-amber-50/50 rounded-md p-2.5 text-xs space-y-2">
          <button
            type="button"
            onClick={() => setShowExcludedComps(!showExcludedComps)}
            className="flex items-center justify-between w-full font-semibold text-amber-900 cursor-pointer"
          >
            <span>Excluded comps ({excludedSales.length})</span>
            {showExcludedComps ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {showExcludedComps && (
            <ul className="space-y-1.5 pt-1 border-t border-amber-200/70">
              {excludedSales.map((sale) => (
                <li key={sale.id} className="flex items-center justify-between gap-2 p-1.5 bg-white rounded border border-amber-200 text-xs">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="font-semibold text-slate-800 truncate">{sale.itemOrModel}</span>
                    <span className="font-mono text-slate-600">${sale.soldPriceCAD.toFixed(2)} CAD</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRestoreComparableSale(item.id, sale.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-[11px] font-medium cursor-pointer shrink-0"
                  >
                    <span>Restore (Undo)</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Summary of Active Resale Valuation for Confirmed Condition */}
      {isConditionConfirmed && activeConfirmedTierResult && (
        <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <div>
              <span className="font-semibold text-emerald-950">
                Active Valuation ({RESALE_CONDITION_LABELS[currentCondition as ResaleConditionTier]}):{' '}
              </span>
              <span className="font-mono font-bold text-emerald-900">
                {activeConfirmedTierResult.displayText}
              </span>
            </div>
          </div>
          <span className="text-[11px] font-mono text-emerald-800">
            {activeConfirmedTierResult.salesCount} verified {activeConfirmedTierResult.salesCount === 1 ? 'comp' : 'comps'} in CAD
          </span>
        </div>
      )}
    </div>
  );
}
