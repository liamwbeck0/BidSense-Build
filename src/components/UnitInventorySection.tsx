import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  ExternalLink,
  GitMerge,
  Loader2,
  Package,
  RefreshCw,
  ScanSearch,
  Scissors,
  ShieldCheck,
  Tag,
  Undo2,
  X,
} from 'lucide-react';
import { NumericDraftInput } from './NumericDraftInput';
import { VisualLookupPanel } from './VisualLookupPanel';
import { ResaleEstimateSection, calculateConditionTierPricing } from './ResaleEstimateSection';
import { Top8ShortlistSection } from './Top8ShortlistSection';
import { getActiveItemSales } from '../types';
import {
  isFacilityFixtureItem,
  isUnknownContentsContainerItem,
} from '../utils/inventoryRules';
import type {
  BrandModelConfidence,
  ComparableSale,
  ConfidenceLevel,
  ConsolidatedInventoryItem,
  CrossPhotoMatchConfidence,
  ResaleConditionTier,
  VerificationGuidance,
  VisionLookupSummary,
} from '../types';

interface UnitInventorySectionProps {
  items: ConsolidatedInventoryItem[];
  isReconciling: boolean;
  reconcileError: string | null;
  isSearchingComps?: boolean;
  compsError?: string | null;
  compsSourcesQueried?: string[];
  visionSummary?: VisionLookupSummary | null;
  lastExcludedItem?: { itemId: string; itemName: string } | null;
  hasObservations: boolean;
  onRerunReconcile: () => void;
  onRefreshComps?: () => void;
  onMergeItems: (itemIds: string[]) => void;
  onSplitAll: (itemId: string) => void;
  onSplitObservation: (itemId: string, observationId: string) => void;
  onUpdateItem: (
    itemId: string,
    updates: { itemName: string; brand: string; model: string; sellingCostCAD?: number }
  ) => void;
  onToggleOmitValuation: (itemId: string) => void;
  onUndoLastExclusion?: () => void;
  onDismissUndoBanner?: () => void;
  onConfirmReviewed: (itemId: string) => void;
  onAddComparableSale: (itemId: string, sale: Omit<ComparableSale, 'id'>) => void;
  onDeleteComparableSale: (itemId: string, saleId: string) => void;
  onExcludeComparableSale: (itemId: string, saleId: string) => void;
  onRestoreComparableSale: (itemId: string, saleId: string) => void;
  onSetPhotographedCondition: (
    itemId: string,
    condition: ResaleConditionTier | 'unverified'
  ) => void;
  onSetVerificationGuidance: (itemId: string, guidance: VerificationGuidance) => void;
  onMarkBoxUnknown?: (itemId: string) => void;
  onSanitizeInventory?: () => void;
}

function formatConfidence(conf: ConfidenceLevel | BrandModelConfidence): string {
  if (conf === 'high') return 'High';
  if (conf === 'medium') return 'Medium';
  if (conf === 'low') return 'Low';
  return 'None';
}

function confidenceBadgeClass(conf: ConfidenceLevel | BrandModelConfidence): string {
  if (conf === 'high') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (conf === 'medium') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (conf === 'low') return 'bg-slate-100 text-slate-700 border-slate-200';
  return 'bg-slate-50 text-slate-400 border-slate-200';
}

function formatMatchConfidence(conf: CrossPhotoMatchConfidence): string {
  if (conf === 'high') return 'High';
  if (conf === 'medium') return 'Medium';
  if (conf === 'low') return 'Low';
  return 'Single photo';
}

function matchConfidenceBadgeClass(conf: CrossPhotoMatchConfidence): string {
  if (conf === 'high') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (conf === 'medium') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (conf === 'low') return 'bg-orange-50 text-orange-700 border-orange-200';
  return 'bg-blue-50 text-blue-700 border-blue-200';
}

export function UnitInventorySection({
  items,
  isReconciling,
  reconcileError,
  isSearchingComps,
  compsError,
  compsSourcesQueried,
  visionSummary,
  lastExcludedItem,
  hasObservations,
  onRerunReconcile,
  onRefreshComps,
  onMergeItems,
  onSplitAll,
  onSplitObservation,
  onUpdateItem,
  onToggleOmitValuation,
  onUndoLastExclusion,
  onDismissUndoBanner,
  onConfirmReviewed,
  onAddComparableSale,
  onDeleteComparableSale,
  onExcludeComparableSale,
  onRestoreComparableSale,
  onSetPhotographedCondition,
  onSetVerificationGuidance,
  onMarkBoxUnknown,
  onSanitizeInventory,
}: UnitInventorySectionProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editModel, setEditModel] = useState('');
  const [editSellingCost, setEditSellingCost] = useState<number | null>(null);
  const [visualLookupItemId, setVisualLookupItemId] = useState<string | null>(null);
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<string[]>([]);
  const [showExcludedSection, setShowExcludedSection] = useState(false);

  if (!hasObservations && !isReconciling && !reconcileError && items.length === 0) {
    return null;
  }

  const validSelectedIds = selectedIds.filter((id) => items.some((item) => item.id === id));
  const availableItems = items.filter((item) => !item.omitFromFutureValuation);
  const excludedItems = items.filter((item) => item.omitFromFutureValuation);
  const reviewCount = items.filter((item) => item.needsReview).length;

  // Compute unit-wide distinct object count and range
  let minDistinctCount = 0;
  let maxDistinctCount = 0;
  let ambiguousItemCount = 0;

  for (const item of availableItems) {
    if (item.isCountAmbiguous) {
      ambiguousItemCount += 1;
      const match = item.countRange ? item.countRange.match(/(\d+)\s*[-–]\s*(\d+)/) : null;
      if (match) {
        minDistinctCount += parseInt(match[1], 10) || 1;
        maxDistinctCount += parseInt(match[2], 10) || 2;
      } else {
        minDistinctCount += 1;
        maxDistinctCount += Math.max(2, item.quantity || 1);
      }
    } else {
      const q = item.quantity > 0 ? item.quantity : 1;
      minDistinctCount += q;
      maxDistinctCount += q;
    }
  }

  const toggleSelection = (itemId: string) => {
    setSelectedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const toggleEvidence = (itemId: string) => {
    setExpandedEvidenceIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const startEditing = (item: ConsolidatedInventoryItem) => {
    setEditingItemId(item.id);
    setEditItemName(item.itemName);
    setEditBrand(item.brand);
    setEditModel(item.model);
    setEditSellingCost(item.sellingCostCAD && item.sellingCostCAD > 0 ? item.sellingCostCAD : null);
  };

  const cancelEditing = () => {
    setEditingItemId(null);
    setEditItemName('');
    setEditBrand('');
    setEditModel('');
    setEditSellingCost(null);
  };

  const saveEditing = (itemId: string) => {
    onUpdateItem(itemId, {
      itemName: editItemName.trim(),
      brand: editBrand.trim() || 'Unknown',
      model: editModel.trim() || 'Unknown',
      sellingCostCAD: editSellingCost !== null && editSellingCost > 0 ? editSellingCost : undefined,
    });
    cancelEditing();
  };

  const handleMergeSelected = () => {
    if (validSelectedIds.length < 2) return;
    onMergeItems(validSelectedIds);
    setSelectedIds([]);
  };

  const itemIndexById = new Map<string, number>(items.map((item, idx) => [item.id, idx + 1]));

  const renderItemRow = (item: ConsolidatedInventoryItem, rowNumber: number) => {
    const isSelected = validSelectedIds.includes(item.id);
    const isEditing = editingItemId === item.id;
    const isEvidenceExpanded = expandedEvidenceIds.includes(item.id);
    const isBoxUnknown = isUnknownContentsContainerItem(item);
    const isFixture = isFacilityFixtureItem(item);
    const duplicateTargets = (item.potentialDuplicateIds || [])
      .map((dupId) => ({
        id: dupId,
        rowNumber: itemIndexById.get(dupId),
      }))
      .filter((d): d is { id: string; rowNumber: number } => Boolean(d.rowNumber));

    return (
      <div
        key={item.id}
        id={`inventory-item-${item.id}`}
        className={`p-4 space-y-3 transition-colors ${
          item.omitFromFutureValuation
            ? 'bg-slate-50/60'
            : item.needsReview
              ? 'bg-amber-50/30'
              : 'bg-white'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => toggleSelection(item.id)}
              aria-label={`Select item #${rowNumber} (${item.itemName}) for merge`}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer shrink-0"
            />

            <div className="min-w-0 space-y-1.5 flex-1">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs font-mono tabular-nums text-slate-500 font-semibold">
                  #{rowNumber}
                </span>

                {item.shortlistRank && !item.omitFromFutureValuation && (
                  <span className="inline-flex items-center px-1.5 py-0.2 text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                    Top #{item.shortlistRank}
                  </span>
                )}

                <h5
                  className={`text-sm font-semibold ${
                    item.omitFromFutureValuation
                      ? 'line-through text-slate-500'
                      : 'text-slate-900'
                  }`}
                >
                  {item.itemName}
                </h5>

                {/* Quantity or Count Range */}
                {item.isCountAmbiguous ? (
                  <span className="inline-flex items-center px-2 py-0.5 text-xs font-mono font-semibold bg-amber-100 text-amber-900 border border-amber-300 rounded">
                    Count: {item.countRange || '1–2'} (Ambiguous)
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2 py-0.5 text-xs font-mono font-medium bg-slate-100 text-slate-700 border border-slate-200 rounded">
                    Qty: {item.quantity || 1}
                  </span>
                )}

                {item.observations.length > 1 && (
                  <span className="text-xs font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                    {item.observations.length} views merged
                  </span>
                )}

                {item.userEdited && (
                  <span className="text-xs font-mono text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                    Edited
                  </span>
                )}
              </div>

              {/* ID & Cross-Photo Match Confidences with Reasons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5 text-xs">
                {/* Item ID Confidence & Reason */}
                <div className="flex items-start gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200/70">
                  <div className="shrink-0">
                    <span className="text-slate-500 font-medium mr-1">Item ID:</span>
                    <span
                      className={`inline-block px-1.5 py-0.2 text-[11px] font-mono font-semibold rounded border ${confidenceBadgeClass(
                        item.itemConfidence
                      )}`}
                    >
                      {formatConfidence(item.itemConfidence)}
                    </span>
                  </div>
                  {item.itemIdReason && (
                    <span className="text-slate-600 line-clamp-2" title={item.itemIdReason}>
                      {item.itemIdReason}
                    </span>
                  )}
                </div>

                {/* Cross-Photo Match Confidence & Reason */}
                <div className="flex items-start gap-1.5 bg-slate-50/80 p-2 rounded border border-slate-200/70">
                  <div className="shrink-0">
                    <span className="text-slate-500 font-medium mr-1">Cross-Photo:</span>
                    <span
                      className={`inline-block px-1.5 py-0.2 text-[11px] font-mono font-semibold rounded border ${matchConfidenceBadgeClass(
                        item.crossPhotoMatchConfidence
                      )}`}
                    >
                      {formatMatchConfidence(item.crossPhotoMatchConfidence)}
                    </span>
                  </div>
                  {item.crossPhotoMatchReason && (
                    <span
                      className="text-slate-600 line-clamp-2"
                      title={item.crossPhotoMatchReason}
                    >
                      {item.crossPhotoMatchReason}
                    </span>
                  )}
                </div>
              </div>

              {/* Brand & Model Readability */}
              {!isEditing && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-0.5">
                  <span>
                    <span className="text-slate-500">Brand: </span>
                    <span
                      className={`font-mono ${
                        item.brand === 'Unknown'
                          ? 'text-slate-500 italic'
                          : 'font-semibold text-slate-900'
                      }`}
                    >
                      {item.brand}
                    </span>{' '}
                    <span
                      className={`px-1 py-0.2 text-[10px] font-mono rounded border ${confidenceBadgeClass(
                        item.brandConfidence
                      )}`}
                    >
                      {formatConfidence(item.brandConfidence)}
                    </span>
                  </span>

                  <span>
                    <span className="text-slate-500">Model: </span>
                    <span
                      className={`font-mono ${
                        item.model === 'Unknown'
                          ? 'text-slate-500 italic'
                          : 'font-semibold text-slate-900'
                      }`}
                    >
                      {item.model}
                    </span>{' '}
                    <span
                      className={`px-1 py-0.2 text-[10px] font-mono rounded border ${confidenceBadgeClass(
                        item.modelConfidence
                      )}`}
                    >
                      {formatConfidence(item.modelConfidence)}
                    </span>
                  </span>

                  {item.sellingCostCAD && item.sellingCostCAD > 0 && (
                    <span className="text-[11px] font-mono text-[#7A5920] bg-[#FAF4E7] border border-[#DFCEA8] px-1.5 py-0.2 rounded">
                      Selling cost: -${item.sellingCostCAD.toFixed(2)}
                    </span>
                  )}

                  {item.visionLookup && (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      {item.visionLookup.status === 'matched' && item.visionLookup.candidateMatch ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-950 font-mono text-[11px]">
                          <span className="font-sans font-semibold">Lens Match:</span>
                          <span>{item.visionLookup.candidateMatch}</span>
                          <span className="text-[10px] text-indigo-700">
                            (Photo {item.visionLookup.photoNumber}
                            {item.visionLookup.secondCropChecked && item.visionLookup.secondCropPhotoNumber
                              ? ` · 2nd crop Photo ${item.visionLookup.secondCropPhotoNumber}`
                              : item.visionLookup.secondCropChecked
                                ? ' · 2nd crop'
                                : ''}
                            {item.visionLookup.cached ? ' · cached' : ''})
                          </span>
                          {item.visionLookup.sourceLink && (
                            <a
                              href={item.visionLookup.sourceLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-blue-700 hover:underline font-semibold"
                            >
                              <span>Source</span>
                              <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                            </a>
                          )}
                        </span>
                      ) : item.visionLookup.status === 'no_match' ? (
                        <span className="text-[11px] font-mono text-slate-500">
                          Lens (Photo {item.visionLookup.photoNumber}
                          {item.visionLookup.cached ? ', cached' : ''}): No useful match
                        </span>
                      ) : item.visionLookup.status === 'error' ? (
                        <span className="text-[11px] font-mono text-amber-800">
                          Lens error: {item.visionLookup.error || 'Unavailable'}
                        </span>
                      ) : null}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-7 sm:pl-0">
            {!item.omitFromFutureValuation &&
              !isBoxUnknown &&
              !isFixture &&
              item.observations.some((o) => Boolean(o.photoUrl)) && (
                <button
                  type="button"
                  onClick={() =>
                    setVisualLookupItemId((prev) => (prev === item.id ? null : item.id))
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded-md transition-colors cursor-pointer ${
                    visualLookupItemId === item.id
                      ? 'text-blue-800 bg-blue-50 border-blue-300'
                      : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <ScanSearch className="w-3 h-3" aria-hidden="true" />
                  <span>Visual Lookup</span>
                </button>
              )}

            {!isEditing && (
              <button
                type="button"
                onClick={() => startEditing(item)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                <Edit3 className="w-3 h-3" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}

            {!item.omitFromFutureValuation && !isBoxUnknown && !isFixture && onMarkBoxUnknown && (
              <button
                type="button"
                onClick={() => onMarkBoxUnknown(item.id)}
                title="Convert to 'Cardboard boxes — contents unknown' (unpriced cleanout note, excluded from comps & Max Bid)"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#7A5920] bg-[#FAF4E7] border border-[#DFCEA8] hover:bg-[#F3E7CC] rounded-md transition-colors cursor-pointer"
              >
                <Package className="w-3 h-3" aria-hidden="true" />
                <span>Box Only (Unknown)</span>
              </button>
            )}

            {item.observations.length > 1 && (
              <button
                type="button"
                onClick={() => onSplitAll(item.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                <Scissors className="w-3 h-3" aria-hidden="true" />
                <span>Split All</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onToggleOmitValuation(item.id)}
              title={
                item.omitFromFutureValuation
                  ? 'Restore this item to resale calculations'
                  : 'Exclude this entire item from resale calculations (keeps physical item in cleanout checklist)'
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded-md transition-colors cursor-pointer ${
                item.omitFromFutureValuation
                  ? 'text-emerald-800 bg-emerald-50 border-emerald-300 hover:bg-emerald-100'
                  : 'text-[#741D1D] bg-[#FDF2F2] border-[#E2B4B4] hover:bg-[#F9E1E1]'
              }`}
            >
              {item.omitFromFutureValuation ? (
                <>
                  <Undo2 className="w-3 h-3" aria-hidden="true" />
                  <span>Restore</span>
                </>
              ) : (
                <>
                  <Ban className="w-3 h-3" aria-hidden="true" />
                  <span>Exclude from Resale</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Inline Editing Form */}
        {isEditing && (
          <div className="ml-7 p-3 border border-slate-200 bg-slate-50 rounded-lg grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Item Name</label>
              <input
                type="text"
                value={editItemName}
                onChange={(e) => setEditItemName(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Brand</label>
              <input
                type="text"
                value={editBrand}
                onChange={(e) => setEditBrand(e.target.value)}
                placeholder="Unknown"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Model</label>
              <input
                type="text"
                value={editModel}
                onChange={(e) => setEditModel(e.target.value)}
                placeholder="Unknown"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Selling Cost ($ CAD)
              </label>
              <NumericDraftInput
                value={editSellingCost}
                allowNull
                min={0}
                placeholder="0.00"
                onChangeValue={setEditSellingCost}
                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
            <div className="sm:col-span-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => saveEditing(item.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Changes</span>
              </button>
              <button
                type="button"
                onClick={cancelEditing}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
        )}

        {/* Flagged For Review Notice */}
        {item.needsReview && (
          <div className="ml-7 p-2.5 border border-amber-200 bg-amber-50/70 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <div className="flex items-start gap-2">
              <AlertTriangle
                className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <span className="font-semibold">Flagged for review: </span>
                <span>
                  {item.reviewReason ||
                    'Uncertain cross-photo match or potential duplicate — count estimated as range.'}
                </span>
                {item.isCountAmbiguous && (
                  <span className="font-medium text-amber-900 block mt-0.5">
                    Count range: {item.countRange || '1–2'}. Confirm whether these sightings represent 1 item or distinct items.
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {duplicateTargets.map((dup) => (
                <button
                  key={dup.id}
                  type="button"
                  onClick={() => onMergeItems([item.id, dup.id])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <GitMerge className="w-3 h-3" aria-hidden="true" />
                  <span>Merge with #{dup.rowNumber}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => onConfirmReviewed(item.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3 h-3" aria-hidden="true" />
                <span>Confirm Single Object / Mark Reviewed</span>
              </button>
            </div>
          </div>
        )}

        {/* Excluded Item Notice */}
        {item.omitFromFutureValuation && (
          <div className="ml-7 p-2.5 border border-red-200 bg-red-50/70 rounded-md flex items-start gap-2 text-xs text-red-900">
            <Ban className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-semibold">
                Excluded from inventory and future valuation
              </span>
              {item.exclusionReason ? `: ${item.exclusionReason}` : '.'}
            </div>
          </div>
        )}

        {/* Distinctive Feature, Search Query, Legible Label & Close-up Notes */}
        {(item.distinctiveFeature ||
          item.searchQueryUsed ||
          item.makerAgeStatus ||
          item.legibleLabelText ||
          item.partialLabelFragment ||
          item.suggestedCloseup) && (
          <div className="ml-7 text-xs space-y-1 text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5">
            {item.distinctiveFeature && (
              <div>
                <span className="font-medium text-slate-600">Distinctive feature: </span>
                <span className="text-slate-900">{item.distinctiveFeature}</span>
              </div>
            )}
            {item.searchQueryUsed && (
              <div>
                <span className="font-medium text-slate-600">Search query: </span>
                <span className="font-mono text-slate-900">&ldquo;{item.searchQueryUsed}&rdquo;</span>
              </div>
            )}
            {item.makerAgeStatus && (
              <div className="text-amber-900 font-medium">{item.makerAgeStatus}</div>
            )}
            {item.legibleLabelText && (
              <div>
                <span className="font-medium text-slate-600">Legible label text: </span>
                <span className="font-mono text-slate-900">&ldquo;{item.legibleLabelText}&rdquo;</span>
              </div>
            )}
            {item.partialLabelFragment && (
              <div>
                <span className="font-medium text-slate-600">Partly legible fragment: </span>
                <span className="font-mono text-amber-800">&ldquo;{item.partialLabelFragment}&rdquo;</span>
              </div>
            )}
            {item.suggestedCloseup && (
              <div className="flex items-start gap-1.5 text-slate-600">
                <Camera className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  <span className="font-medium">Suggested close-up: </span>
                  {item.suggestedCloseup}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Collapsible Source Evidence */}
        <div className="ml-7 space-y-1.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => toggleEvidence(item.id)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              {isEvidenceExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              )}
              <span>
                Source Photo Evidence ({item.observations.length}{' '}
                {item.observations.length === 1 ? 'sighting' : 'sightings'})
              </span>
            </button>
          </div>

          {isEvidenceExpanded && (
            <ul className="space-y-1.5 pt-1">
              {item.observations.map((obs) => (
                <li
                  key={obs.observationId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-slate-50/80 border border-slate-200/80 rounded-md px-3 py-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-slate-800 bg-slate-200/70 px-1.5 py-0.2 rounded text-[11px]">
                        ID: {obs.observationId}
                      </span>
                      {obs.photoUrl ? (
                        <a
                          href={obs.photoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-semibold text-blue-700 hover:underline shrink-0"
                        >
                          <span>Photo {obs.photoNumber}</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="font-mono font-semibold text-slate-800">
                          Photo {obs.photoNumber}
                        </span>
                      )}
                      <span className="text-slate-700 font-medium">· {obs.whereAppears}</span>
                    </div>
                    <p className="text-slate-600">
                      {obs.visualClue}
                      {obs.legibleLabelText ? ` · Label: "${obs.legibleLabelText}"` : ''}
                      {obs.partialLabelFragment ? ` · Fragment: "${obs.partialLabelFragment}"` : ''}
                    </p>
                  </div>

                  {item.observations.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onSplitObservation(item.id, obs.observationId)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                    >
                      <Scissors className="w-3 h-3" aria-hidden="true" />
                      <span>Split out</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Resale Estimate Section OR Unknown-Contents Cleanout Note */}
        {!item.omitFromFutureValuation && isBoxUnknown ? (
          <div className="ml-7 p-2.5 border border-[#DFCEA8] bg-[#FAF4E7] rounded-md flex items-start gap-2 text-xs text-[#5A4C3E]">
            <Package className="w-4 h-4 text-[#8C6214] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-semibold text-[#3C3024]">
                Cleanout &amp; space note — contents unknown:{' '}
              </span>
              Printed box markings or labels are clues only. Kept in unit cleanout notes for
              handling and trailer space planning, left unpriced ($0), and excluded from comparable
              searches and Max Bid.
            </div>
          </div>
        ) : !item.omitFromFutureValuation ? (
          <ResaleEstimateSection
            item={item}
            onAddComparableSale={onAddComparableSale}
            onDeleteComparableSale={onDeleteComparableSale}
            onExcludeComparableSale={onExcludeComparableSale}
            onRestoreComparableSale={onRestoreComparableSale}
            onSetPhotographedCondition={onSetPhotographedCondition}
            onSetVerificationGuidance={onSetVerificationGuidance}
          />
        ) : null}

        {/* Visual Lookup (Google Lens manual flow) */}
        {visualLookupItemId === item.id && (
          <VisualLookupPanel item={item} onClose={() => setVisualLookupItemId(null)} />
        )}
      </div>
    );
  };

  const scrollToInventoryItem = (itemId: string) => {
    const el = document.getElementById(`inventory-item-${itemId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="space-y-5">
      {items.length > 0 && (
        <Top8ShortlistSection
          items={items}
          isSearchingComps={isSearchingComps}
          compsError={compsError}
          compsSourcesQueried={compsSourcesQueried}
          visionSummary={visionSummary}
          lastExcludedItem={lastExcludedItem}
          onRefreshComps={onRefreshComps}
          onSelectCandidateItem={scrollToInventoryItem}
          onExcludeFromResale={onToggleOmitValuation}
          onRestoreFromResale={onToggleOmitValuation}
          onUndoLastExclusion={onUndoLastExclusion}
          onDismissUndoBanner={onDismissUndoBanner}
          onAddComparableSale={onAddComparableSale}
          onExcludeComparableSale={onExcludeComparableSale}
          onRestoreComparableSale={onRestoreComparableSale}
          onSetPhotographedCondition={onSetPhotographedCondition}
        />
      )}

      <div className="border border-[#C9B99B] rounded-xl bg-[#FFFDFA] overflow-hidden space-y-0 shadow-sm">
      {/* Header with Title and Unit-Wide Distinct Count */}
      <div className="px-5 py-3.5 border-b border-[#5A4837] bg-[#2A211B] text-[#FBF5E8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h4 className="font-display text-base font-semibold text-[#FBF5E8]">Unit Inventory</h4>
            {items.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-[#DEC183] font-medium">
                ·{' '}
                {minDistinctCount === maxDistinctCount
                  ? `${minDistinctCount} distinct ${minDistinctCount === 1 ? 'object' : 'objects'}`
                  : `${minDistinctCount}–${maxDistinctCount} distinct objects (${ambiguousItemCount} ambiguous)`}
                {excludedItems.length > 0 ? ` · ${excludedItems.length} excluded` : ''}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#C7B599]">
            One row per physical object across all photos. Merged views share visual shape, controls, and placement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {validSelectedIds.length >= 2 && (
            <button
              type="button"
              onClick={handleMergeSelected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1B1511] bg-[#DFBA67] hover:bg-[#ECC978] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Merge Selected ({validSelectedIds.length})</span>
            </button>
          )}

          {validSelectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#FBF5E8] bg-[#3A2E26] border border-[#6E5945] hover:bg-[#493A30] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>Clear</span>
            </button>
          )}

          {onSanitizeInventory && items.length > 0 && (
            <button
              type="button"
              onClick={onSanitizeInventory}
              title="Exclude building fixtures (roll-up doors, walls, ceiling lights) and mark closed/branded cardboard boxes as contents unknown"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#FBF5E8] bg-[#3A2E26] border border-[#6E5945] hover:bg-[#493A30] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#DFBA67]" aria-hidden="true" />
              <span>Re-check Rules</span>
            </button>
          )}

          {hasObservations && (
            <button
              type="button"
              onClick={onRerunReconcile}
              disabled={isReconciling}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#FBF5E8] bg-[#342820] border border-[#9A6F27]/60 hover:bg-[#43342A] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:cursor-wait"
            >
              {isReconciling ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Reconciling...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{items.length > 0 ? 'Re-reconcile' : 'Build Unit Inventory'}</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {reconcileError && (
        <div
          role="alert"
          className="px-4 py-3 bg-red-50/70 border-b border-red-200 flex items-start gap-2.5 text-xs text-red-800"
        >
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="font-mono break-words">Reconciliation failed: {reconcileError}</div>
        </div>
      )}

      {lastExcludedItem && onUndoLastExclusion && (
        <div className="px-4 py-2.5 bg-[#FAF4E7] border-b border-[#DFCEA8] flex flex-wrap items-center justify-between gap-2 text-xs text-[#3C3024]">
          <div className="flex items-center gap-2 min-w-0">
            <Ban className="w-3.5 h-3.5 text-[#8B4A14] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Excluded <span className="font-semibold">{lastExcludedItem.itemName}</span> from resale.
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

      {isReconciling && items.length === 0 ? (
        <div className="p-6 flex items-center justify-center gap-2.5 text-xs text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Reconciling observations across analyzed photos into physical objects...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="p-4 text-xs text-slate-500">
          Click <span className="font-medium text-slate-700">Analyze Unit</span> to scan all photos,
          consolidate the unit inventory, and fetch live comparables, or click{' '}
          <span className="font-medium text-slate-700">Build Unit Inventory</span> above.
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {/* Section 1: Available Inventory (for future valuation) */}
          <div className="bg-slate-50/40 px-4 py-2 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
              Available Inventory &amp; Future Pricing ({availableItems.length} items
              {minDistinctCount !== maxDistinctCount ? `, estimated count: ${minDistinctCount}–${maxDistinctCount}` : ''})
            </span>
            {reviewCount > 0 && (
              <span className="text-xs font-mono text-amber-700 font-medium">
                {reviewCount} flagged for review
              </span>
            )}
          </div>

          {/* Unit-Wide Resale Valuation Summary Card (if any comps exist) */}
          {(() => {
            const unknownBoxCount = availableItems.filter((i) =>
              isUnknownContentsContainerItem(i)
            ).length;
            const availableItemsWithComps = availableItems.filter(
              (i) =>
                !isFacilityFixtureItem(i) &&
                !isUnknownContentsContainerItem(i) &&
                getActiveItemSales(i).length > 0
            );
            if (availableItemsWithComps.length === 0) return null;

            let unitMinCAD = 0;
            let unitMaxCAD = 0;
            let pricedCount = 0;
            let soldEvidenceItems = 0;
            let askingEvidenceItems = 0;
            let unverifiedPricedCount = 0;

            for (const i of availableItemsWithComps) {
              const activeSales = getActiveItemSales(i);
              const cond = i.photographedCondition || 'unverified';
              const targetTier: ResaleConditionTier =
                cond !== 'unverified' ? cond : 'working_complete';

              let res = calculateConditionTierPricing(activeSales, targetTier);
              if (res.status === 'none' && cond === 'unverified') {
                const brokenRes = calculateConditionTierPricing(
                  activeSales,
                  'broken_incomplete'
                );
                const newRes = calculateConditionTierPricing(
                  activeSales,
                  'like_new_unopened'
                );
                if (brokenRes.status !== 'none') res = brokenRes;
                else if (newRes.status !== 'none') res = newRes;
              }

              if (res.minPriceCAD !== null && res.maxPriceCAD !== null) {
                const qty = i.quantity > 0 ? i.quantity : 1;
                unitMinCAD += res.minPriceCAD * qty;
                unitMaxCAD += res.maxPriceCAD * qty;
                pricedCount += 1;
                if (res.evidenceKind === 'sold') soldEvidenceItems += 1;
                else askingEvidenceItems += 1;
                if (cond === 'unverified') unverifiedPricedCount += 1;
              }
            }

            if (pricedCount === 0) return null;

            return (
              <div className="p-3 bg-emerald-50/70 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-start gap-2">
                  <Tag className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-emerald-950">
                        Unit Inventory Resale Range (CAD):
                      </span>
                      <span className="font-mono font-bold text-sm text-emerald-900 bg-white px-2 py-0.5 rounded border border-emerald-300">
                        {unitMinCAD === unitMaxCAD
                          ? `$${unitMinCAD.toFixed(2)} CAD`
                          : `$${unitMinCAD.toFixed(2)} – $${unitMaxCAD.toFixed(2)} CAD`}
                      </span>
                      {askingEvidenceItems > 0 && soldEvidenceItems === 0 && (
                        <span className="text-[10px] font-mono font-semibold bg-blue-100 text-blue-900 border border-blue-200 px-1.5 py-0.5 rounded">
                          Asking-price range
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-emerald-800">
                      Repeated sightings are priced once. Uses confirmed condition where verified
                      and Working &amp; Complete baseline where Unverified (
                      {unverifiedPricedCount} unverified). Evidence: {soldEvidenceItems} sold-backed,{' '}
                      {askingEvidenceItems} asking/retail-backed.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-slate-600 font-mono text-[11px]">
                  <span>
                    {pricedCount} of {availableItems.length - unknownBoxCount} items priced
                  </span>
                  {unknownBoxCount > 0 && <span>· {unknownBoxCount} unpriced boxes</span>}
                  {excludedItems.length > 0 && (
                    <span>· {excludedItems.length} omitted</span>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="divide-y divide-slate-200">
            {availableItems.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 italic">
                All observed items have been marked as excluded.
              </div>
            ) : (
              availableItems.map((item) =>
                renderItemRow(item, itemIndexById.get(item.id) || 1)
              )
            )}
          </div>

          {/* Section 2: Collapsed Excluded Items (omitted from resale calculations) */}
          {excludedItems.length > 0 && (
            <div className="border-t border-red-200/70 bg-red-50/20">
              <button
                type="button"
                aria-expanded={showExcludedSection}
                onClick={() => setShowExcludedSection((prev) => !prev)}
                className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-red-50/40 transition-colors cursor-pointer"
              >
                <span className="text-xs font-semibold text-red-900 uppercase tracking-wider flex items-center gap-1.5">
                  {showExcludedSection ? (
                    <ChevronDown className="w-3.5 h-3.5 text-red-700" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-red-700" aria-hidden="true" />
                  )}
                  <Ban className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
                  <span>Excluded Items ({excludedItems.length})</span>
                </span>
                <span className="text-xs text-red-700 font-mono">
                  {showExcludedSection ? 'Hide' : 'Omitted from resale · Click to restore'}
                </span>
              </button>

              {showExcludedSection && (
                <div className="divide-y divide-slate-200 border-t border-red-200/60">
                  {excludedItems.map((item) =>
                    renderItemRow(item, itemIndexById.get(item.id) || 1)
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
