import { useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, ChevronDown, Eye, Loader2, XCircle } from 'lucide-react';
import { UnitInventorySection } from './UnitInventorySection';
import type {
  AnalysisFailureRecord,
  AnalysisFailureStage,
  AnalysisProgress,
  AnalysisRequestTrace,
  AnalyzedPhotoResult,
  BrandModelConfidence,
  ComparableSale,
  ConfidenceLevel,
  ConsolidatedInventoryItem,
  PhotoDeliveryStatus,
  ResaleConditionTier,
  VerificationGuidance,
  VisionLookupSummary,
} from '../types';

interface PhotoAnalysisSectionProps {
  importedPhotoCount: number;
  isAnalyzing: boolean;
  isReconciling: boolean;
  reconcileError: string | null;
  isSearchingComps?: boolean;
  compsError?: string | null;
  compsSourcesQueried?: string[];
  visionSummary?: VisionLookupSummary | null;
  lastExcludedItem?: { itemId: string; itemName: string } | null;
  unitInventory: ConsolidatedInventoryItem[];
  geminiKeyStatus: 'present' | 'missing' | null;
  analysisTrace: AnalysisRequestTrace | null;
  progress: AnalysisProgress | null;
  deliveries: PhotoDeliveryStatus[];
  failures: AnalysisFailureRecord[];
  results: AnalyzedPhotoResult[];
  onAnalyzePhotoOne: () => void;
  onAnalyzePhotos: () => void;
  onRerunReconcile: () => void;
  onRefreshComps?: () => void;
  onMergeInventoryItems: (itemIds: string[]) => void;
  onSplitInventoryAll: (itemId: string) => void;
  onSplitInventoryObservation: (itemId: string, observationId: string) => void;
  onUpdateInventoryItem: (
    itemId: string,
    updates: { itemName: string; brand: string; model: string; sellingCostCAD?: number }
  ) => void;
  onToggleInventoryOmitValuation: (itemId: string) => void;
  onUndoLastExclusion?: () => void;
  onDismissUndoBanner?: () => void;
  onConfirmInventoryReviewed: (itemId: string) => void;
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

function getConfidenceTextClass(confidence: ConfidenceLevel | BrandModelConfidence): string {
  if (confidence === 'high') return 'text-green-700 font-semibold';
  if (confidence === 'medium') return 'text-amber-700 font-semibold';
  if (confidence === 'low') return 'text-slate-600 font-medium';
  return 'text-slate-400 font-normal';
}

function formatConfidenceLabel(confidence: ConfidenceLevel | BrandModelConfidence): string {
  if (confidence === 'high') return 'High';
  if (confidence === 'medium') return 'Medium';
  if (confidence === 'low') return 'Low';
  return 'None';
}

function formatStageLabel(stage: AnalysisFailureStage): string {
  if (stage === 'image_download') return 'Image download';
  if (stage === 'gemini_request') return 'Gemini request';
  return 'Response processing';
}

export function PhotoAnalysisSection({
  importedPhotoCount,
  isAnalyzing,
  isReconciling,
  reconcileError,
  isSearchingComps,
  compsError,
  compsSourcesQueried,
  visionSummary,
  lastExcludedItem,
  unitInventory,
  geminiKeyStatus,
  analysisTrace,
  progress,
  deliveries,
  failures,
  results,
  onAnalyzePhotoOne,
  onAnalyzePhotos,
  onRerunReconcile,
  onRefreshComps,
  onMergeInventoryItems,
  onSplitInventoryAll,
  onSplitInventoryObservation,
  onUpdateInventoryItem,
  onToggleInventoryOmitValuation,
  onUndoLastExclusion,
  onDismissUndoBanner,
  onConfirmInventoryReviewed,
  onAddComparableSale,
  onDeleteComparableSale,
  onExcludeComparableSale,
  onRestoreComparableSale,
  onSetPhotographedCondition,
  onSetVerificationGuidance,
  onMarkBoxUnknown,
  onSanitizeInventory,
}: PhotoAnalysisSectionProps) {
  if (importedPhotoCount === 0) {
    return null;
  }

  const [showObservations, setShowObservations] = useState(false);
  const totalObservations = results.reduce((sum, r) => sum + r.items.length, 0);

  const hasObservations = results.some((r) => r.items.length > 0);
  const sentDeliveries = deliveries.filter((d) => d.status === 'sent');
  const failedDeliveries = deliveries.filter((d) => d.status === 'failed');

  const isVisionPhase = progress?.phase === 'vision_lookup';
  const progressPercent = isVisionPhase
    ? progress.visionTotal && progress.visionTotal > 0
      ? Math.round(((progress.visionCompleted ?? 0) / progress.visionTotal) * 100)
      : 0
    : progress && progress.totalCount > 0
      ? Math.round((progress.completedCount / progress.totalCount) * 100)
      : 0;

  const succeededPhotosCount =
    progress?.succeededCount ?? results.length;
  const failedPhotosCount =
    progress?.failedCount ?? failures.length;

  return (
    <div className="pt-5 border-t border-[#E3D8C3] space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-semibold text-[#1C1612]">Whole-Unit Scan &amp; Valuation</h3>
          <p className="mt-0.5 text-xs text-[#6E6053]">
            One-click scan across all photos, merges repeat sightings, checks up to 50 qualifying
            items with Google Lens, chooses top 10 candidates, and searches live CAD comparables.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onAnalyzePhotoOne}
            disabled={isAnalyzing}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#2A221B] bg-white border border-[#CBBBA0] hover:bg-[#FAF4E7] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
          >
            {isAnalyzing && progress?.mode === 'single' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Analyzing Photo 1...</span>
              </>
            ) : (
              <span>Analyze Photo 1</span>
            )}
          </button>

          <button
            type="button"
            onClick={onAnalyzePhotos}
            disabled={isAnalyzing}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#1B1511] bg-[#DFBA67] hover:bg-[#ECC978] disabled:opacity-60 border border-[#9A6F27]/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-wait shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
          >
            {isAnalyzing && progress?.mode === 'all' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>
                  {progress.phase === 'reconciling_inventory'
                    ? 'Consolidating Unit...'
                    : progress.phase === 'vision_lookup'
                      ? `Lens Lookup (${progress.visionCompleted ?? 0}/${progress.visionTotal ?? '?'})...`
                      : progress.phase === 'searching_comps'
                        ? 'Searching Top 10 Comps...'
                        : `Analyzing (${progress.completedCount}/${progress.totalCount})...`}
                </span>
              </>
            ) : (
              <>
                <Eye className="w-4 h-4" aria-hidden="true" />
                <span>Analyze Unit</span>
              </>
            )}
          </button>
        </div>
      </div>

      {isAnalyzing && progress && (
        <div
          role="status"
          aria-live="polite"
          className="p-4 border border-[#DFD2B8] bg-[#FAF5EA] rounded-lg space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <span className="font-medium text-[#1C1612]">
              {progress.phase === 'reconciling_inventory'
                ? 'Merging repeat sightings across analyzed photos...'
                : progress.phase === 'vision_lookup'
                  ? progress.visionPass === 2
                    ? `Google Lens Pass 2 (second-angle crops for promising items)${progress.visionCurrentItem ? ` · ${progress.visionCurrentItem}` : ''}...`
                    : `Google Lens Pass 1 (up to 50 qualifying items, clearest crop)${progress.visionCurrentItem ? ` · ${progress.visionCurrentItem}` : ''}...`
                  : progress.phase === 'searching_comps'
                    ? 'Looking up live market & auction comps for Top 10 Lens-selected candidates...'
                    : progress.mode === 'single'
                      ? 'Analyzing Photo 1...'
                      : `Scanning photos (max 2 concurrent) · Photo ${progress.currentPhotoNumber} of ${progress.totalCount}...`}
            </span>
            <span className="font-mono tabular-nums text-[#5A4C3E]">
              {progress.phase === 'vision_lookup' ? (
                <>
                  {progress.visionCompleted ?? 0} / {progress.visionTotal ?? 0} Lens lookups
                  {progress.visionMatchesFound ? ` · ${progress.visionMatchesFound} matches` : ''}
                  {progress.visionCachedCount ? ` · ${progress.visionCachedCount} cached` : ''}
                  {progress.visionQuotaReached ? ' · Quota reached (keeping results)' : ''}
                </>
              ) : (
                <>
                  {progress.completedCount} / {progress.totalCount} done · {succeededPhotosCount} succeeded
                  {failedPhotosCount > 0 ? ` · ${failedPhotosCount} failed` : ''}
                </>
              )}
            </span>
          </div>
          <div className="h-1.5 w-full bg-[#E3D8C3] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#9A6F27] transition-transform duration-200 origin-left"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {!isAnalyzing && (results.length > 0 || failures.length > 0) && progress?.mode === 'all' && (
        <div className="px-4 py-2.5 border border-[#DFD2B8] bg-white rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${
                failedPhotosCount > 0 ? 'text-[#8C6214]' : 'text-[#2E5D3E]'
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-[#1C1612]">
              Unit Scan Coverage: {succeededPhotosCount} of {progress.totalCount} photos succeeded
              {failedPhotosCount > 0 ? ` (${failedPhotosCount} failed)` : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
            <span>{totalObservations} raw observations</span>
            {visionSummary && (
              <span className="text-slate-700 font-semibold">
                · Lens lookups: {visionSummary.lookupsAttempted}
                {typeof visionSummary.totalQualified === 'number'
                  ? `/${visionSummary.totalQualified}`
                  : ''}
                {visionSummary.cachedReused ? ` (${visionSummary.cachedReused} cached)` : ''}
                {visionSummary.secondCropsAttempted
                  ? ` · ${visionSummary.secondCropsAttempted} 2nd crops`
                  : ''}
                {visionSummary.matchesFound > 0
                  ? ` · ${visionSummary.matchesFound} matched`
                  : visionSummary.keyStatus === 'missing'
                    ? ' (key missing)'
                    : ''}
                {visionSummary.quotaReached ? ' · Quota reached (completed kept)' : ''}
              </span>
            )}
          </div>
        </div>
      )}

      {failures.length > 0 && (
        <div
          role="alert"
          className="p-4 border border-red-200 bg-red-50/70 rounded-lg space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-red-900">
                {failures.length === 1
                  ? `Photo ${failures[0].photoNumber} failed during ${formatStageLabel(
                      failures[0].stage
                    ).toLowerCase()}`
                  : `${failures.length} photos failed during analysis`}
              </p>
              <ul className="mt-1.5 space-y-1 text-xs text-red-800">
                {failures.map((f) => (
                  <li key={`${f.photoNumber}-${f.stage}`} className="font-mono break-words">
                    Photo {f.photoNumber} · Stage: {formatStageLabel(f.stage)}
                    {f.model ? ` · Model: ${f.model}` : ''}
                    {f.geminiUpstreamStatus ? ` · Gemini: ${f.geminiUpstreamStatus}` : ''} —{' '}
                    {f.message}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {(deliveries.length > 0 || analysisTrace) && (
        <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-slate-50/40">
          <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-white rounded-t-lg">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                Server Fetch &amp; Gemini Input Status
              </span>
              {geminiKeyStatus && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`font-mono ${
                      geminiKeyStatus === 'present' ? 'text-slate-600' : 'text-red-700 font-medium'
                    }`}
                  >
                    GEMINI_API_KEY: {geminiKeyStatus}
                  </span>
                </>
              )}
              {analysisTrace?.geminiUpstreamStatus && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`font-mono ${
                      analysisTrace.geminiUpstreamStatus.startsWith('200')
                        ? 'text-green-700 font-medium'
                        : 'text-red-700 font-medium'
                    }`}
                  >
                    Gemini Upstream: {analysisTrace.geminiUpstreamStatus}
                  </span>
                </>
              )}
            </div>
            {deliveries.length > 0 && (
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-green-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{sentDeliveries.length} sent</span>
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${
                    failedDeliveries.length > 0 ? 'text-red-700' : 'text-slate-500'
                  }`}
                >
                  {failedDeliveries.length > 0 && (
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{failedDeliveries.length} download failed</span>
                </span>
              </div>
            )}
          </div>

          {analysisTrace && (
            <div className="px-4 py-2.5 bg-slate-50/70 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-600">
              <span className="truncate max-w-full" title={analysisTrace.requestUrl}>
                POST {analysisTrace.requestUrl}
              </span>
              {analysisTrace.model && <span>Model: {analysisTrace.model}</span>}
              <span>
                HTTP:{' '}
                {analysisTrace.httpStatus !== null
                  ? `${analysisTrace.httpStatus}${
                      analysisTrace.httpStatusText ? ` ${analysisTrace.httpStatusText}` : ''
                    }`
                  : analysisTrace.httpStatusText}
              </span>
              <span>Content-Type: {analysisTrace.contentType}</span>
            </div>
          )}

          <div className="px-4 py-3 flex flex-wrap gap-x-5 gap-y-2 text-xs font-mono tabular-nums">
            {deliveries.map((item) => (
              <div key={item.photoNumber} className="inline-flex items-center gap-1.5">
                {item.status === 'sent' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-green-600 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" aria-hidden="true" />
                )}
                <span
                  className={
                    item.status === 'sent' ? 'text-slate-800 font-medium' : 'text-red-700 font-medium'
                  }
                >
                  Photo {item.photoNumber}
                </span>
                <span className="text-slate-400">
                  {item.status === 'sent'
                    ? item.sizeBytes
                      ? `(${Math.max(1, Math.round(item.sizeBytes / 1024))} KB)`
                      : 'Sent'
                    : 'Download failed'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <UnitInventorySection
        items={unitInventory}
        isReconciling={isReconciling}
        reconcileError={reconcileError}
        isSearchingComps={isSearchingComps}
        compsError={compsError}
        compsSourcesQueried={compsSourcesQueried}
        visionSummary={visionSummary}
        lastExcludedItem={lastExcludedItem}
        hasObservations={hasObservations}
        onRerunReconcile={onRerunReconcile}
        onRefreshComps={onRefreshComps}
        onMergeItems={onMergeInventoryItems}
        onSplitAll={onSplitInventoryAll}
        onSplitObservation={onSplitInventoryObservation}
        onUpdateItem={onUpdateInventoryItem}
        onToggleOmitValuation={onToggleInventoryOmitValuation}
        onUndoLastExclusion={onUndoLastExclusion}
        onDismissUndoBanner={onDismissUndoBanner}
        onConfirmReviewed={onConfirmInventoryReviewed}
        onAddComparableSale={onAddComparableSale}
        onDeleteComparableSale={onDeleteComparableSale}
        onExcludeComparableSale={onExcludeComparableSale}
        onRestoreComparableSale={onRestoreComparableSale}
        onSetPhotographedCondition={onSetPhotographedCondition}
        onSetVerificationGuidance={onSetVerificationGuidance}
        onMarkBoxUnknown={onMarkBoxUnknown}
        onSanitizeInventory={onSanitizeInventory}
      />

      {results.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 border border-slate-200 rounded-lg">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold text-slate-900">Per-Photo Observations</h4>
              <span className="text-xs font-mono tabular-nums text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                {results.length} {results.length === 1 ? 'photo' : 'photos'} · {totalObservations}{' '}
                {totalObservations === 1 ? 'observation' : 'observations'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowObservations((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  showObservations ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
              <span>{showObservations ? 'Hide Observations' : 'Show Source Observations'}</span>
            </button>
          </div>

          {showObservations && (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
              {results.map((photoResult) => (
                <div key={photoResult.photoNumber} className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <h5 className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                      Photo {photoResult.photoNumber}
                    </h5>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {photoResult.tooUnclear || photoResult.items.length === 0
                        ? 'Unclear'
                        : `${photoResult.items.length} ${
                            photoResult.items.length === 1 ? 'item' : 'items'
                          } identified`}
                    </span>
                  </div>

                  {photoResult.tooUnclear || photoResult.items.length === 0 ? (
                    <p className="text-sm text-slate-600">
                      {photoResult.unclearNote ||
                        'Too unclear to identify any items confidently in this photo.'}
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                            <th className="py-2 pr-3 font-medium w-16">ID</th>
                            <th className="py-2 pr-4 font-medium">Item, Brand &amp; Model</th>
                            <th className="py-2 pr-4 font-medium">Supporting Evidence</th>
                            <th className="py-2 text-right font-medium">Confidences</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                          {photoResult.items.map((item, idx) => (
                            <tr key={idx} className="align-top">
                              <td className="py-2.5 pr-3 font-mono tabular-nums text-xs font-semibold text-blue-700 whitespace-nowrap">
                                p{photoResult.photoNumber}-i{idx + 1}
                              </td>
                              <td className="py-2.5 pr-4 space-y-1">
                                <div className="font-medium text-slate-900">{item.itemName}</div>
                                <div className="text-xs font-mono text-slate-600 space-y-0.5">
                                  <div>
                                    Brand:{' '}
                                    <span
                                      className={
                                        item.brand === 'Unknown'
                                          ? 'text-slate-500'
                                          : 'font-semibold text-slate-900'
                                      }
                                    >
                                      {item.brand}
                                    </span>{' '}
                                    · Model:{' '}
                                    <span
                                      className={
                                        item.model === 'Unknown'
                                          ? 'text-slate-500'
                                          : 'font-semibold text-slate-900'
                                      }
                                    >
                                      {item.model}
                                    </span>
                                  </div>
                                  {item.legibleLabelText && (
                                    <div className="text-slate-700">
                                      Label text: &ldquo;{item.legibleLabelText}&rdquo;
                                    </div>
                                  )}
                                  {item.partialLabelFragment && (
                                    <div className="text-amber-800">
                                      Readable fragment: &ldquo;{item.partialLabelFragment}&rdquo;
                                    </div>
                                  )}
                                  {item.suggestedCloseup && (
                                    <div className="inline-flex items-start gap-1 text-slate-500 font-sans">
                                      <Camera
                                        className="w-3 h-3 shrink-0 mt-0.5"
                                        aria-hidden="true"
                                      />
                                      <span>Close-up: {item.suggestedCloseup}</span>
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 pr-4 space-y-1 text-xs">
                                <div className="font-medium text-slate-800">
                                  Photo {photoResult.photoNumber} · {item.whereAppears}
                                </div>
                                <div className="text-slate-600">{item.visualClue}</div>
                              </td>
                              <td className="py-2.5 text-right whitespace-nowrap text-xs font-mono space-y-0.5">
                                <div>
                                  <span className="text-slate-500">Item: </span>
                                  <span className={getConfidenceTextClass(item.confidence)}>
                                    {formatConfidenceLabel(item.confidence)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Brand: </span>
                                  <span className={getConfidenceTextClass(item.brandConfidence)}>
                                    {formatConfidenceLabel(item.brandConfidence)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Model: </span>
                                  <span className={getConfidenceTextClass(item.modelConfidence)}>
                                    {formatConfidenceLabel(item.modelConfidence)}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
