import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Gavel,
  Images,
  Link2,
  Loader2,
  MapPin,
  RotateCcw,
  Truck,
  Upload,
} from 'lucide-react';
import { ListingDetails } from './components/ListingDetails';
import { MaxBidCalculatorSection } from './components/MaxBidCalculatorSection';
import { NumericDraftInput } from './components/NumericDraftInput';
import { PhotoGallery } from './components/PhotoGallery';
import { PickupCostsSection } from './components/PickupCostsSection';
import { SavedUnitsChecklistSection } from './components/SavedUnitsChecklistSection';
import { selectAndRankTopCandidates } from './components/Top8ShortlistSection';
import {
  isFacilityFixtureItem,
  markItemAsUnknownContentsBox,
  sanitizeConsolidatedInventory,
} from './utils/inventoryRules';
import {
  applySavedUnitExclusions,
  clearActiveWorkspace,
  getCanonicalUnitKey,
  loadActiveWorkspace,
  loadSavedUnits,
  loadTransportProfiles,
  saveActiveWorkspace,
  saveTransportProfiles,
  saveUnitExclusionsState,
  saveUnitsList,
} from './utils/storagePersistence';
import {
  buildAutoChecklistTasks,
  calculateBidSummary,
  createDefaultBidState,
  createDefaultPickupCosts,
  detectBulkyItemsAndFitChecks,
  extractAuctionTermsFromListing,
} from './utils/valuationMath';
import {
  cropObservationToJpegBase64,
  getCachedVisionResult,
  scoreVisionMatchStrength,
  selectClearestObservation,
  selectLensCandidates,
  selectSecondCropTarget,
  setCachedVisionResult,
} from './utils/visionCrop';
import type {
  AnalysisFailureRecord,
  AnalysisFailureStage,
  AnalysisProgress,
  AnalysisRequestTrace,
  AnalyzePhotosResponse,
  AnalyzedPhotoResult,
  AuctionTermsState,
  BidCalculatorState,
  ChecklistTask,
  ComparableSale,
  ConsolidatedInventoryItem,
  ImportApiResponse,
  ImportedListing,
  InventorySourceObservation,
  ItemDimensionOverride,
  ManualPhoto,
  PhotoDeliveryStatus,
  PickupCostsState,
  PostAuctionActuals,
  ReconcileInventoryResponse,
  ResaleConditionTier,
  SavedUnitRecord,
  SearchSoldCompsCandidateInput,
  SearchSoldCompsResponse,
  TransportProfile,
  VerificationGuidance,
  VisionLookupApiResponse,
  VisionLookupRequestItem,
  VisionLookupSummary,
} from './types';

function validateClientUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return 'Enter a Bid13 or StorageTreasures listing URL to import.';
  }
  if (trimmed.length > 2048) {
    return 'URL exceeds the maximum allowed length of 2048 characters.';
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Invalid URL format. Use a full HTTPS URL such as https://bid13.com/node/340045 or https://www.storagetreasures.com/auctions/detail/7022255.';
  }
  if (parsed.protocol !== 'https:') {
    return 'Only HTTPS listing URLs are accepted (must start with https://).';
  }
  if (parsed.username || parsed.password) {
    return 'URLs containing embedded credentials are not allowed.';
  }
  if (parsed.port !== '') {
    return 'Custom ports are not allowed.';
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'ibid4storage.com' || host.endsWith('.ibid4storage.com')) {
    return 'Automatic import for iBid4Storage requires written permission. Please use Upload Photos.';
  }
  const isBid13 = host === 'bid13.com' || host === 'www.bid13.com';
  const isStorageTreasures = host === 'storagetreasures.com' || host === 'www.storagetreasures.com';
  if (!isBid13 && !isStorageTreasures) {
    return 'Only listing URLs on bid13.com or storagetreasures.com are accepted.';
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    return 'Enter a specific auction listing path rather than the homepage.';
  }
  if (isStorageTreasures) {
    const segments = parsed.pathname.toLowerCase().replace(/\/+$/, '').split('/').filter(Boolean);
    const isAuctionPath =
      (segments[0] === 'auctions' && segments.length >= 3) ||
      (segments[0] === 'auction' && segments.length >= 2);
    if (!isAuctionPath) {
      return 'Enter an individual StorageTreasures auction URL (for example, https://www.storagetreasures.com/auctions/...).';
    }
  }
  return null;
}

export default function App() {
  const [initialWorkspace] = useState(() => loadActiveWorkspace());
  const [urlInput, setUrlInput] = useState(() => initialWorkspace?.urlInput || '');
  const [isImporting, setIsImporting] = useState(false);
  const [httpStatus, setHttpStatus] = useState<number | null>(() =>
    initialWorkspace?.listing ? 200 : null
  );
  const [httpStatusText, setHttpStatusText] = useState<string>(() =>
    initialWorkspace?.listing ? 'Restored' : ''
  );
  const [hasAttemptedImport, setHasAttemptedImport] = useState(() =>
    Boolean(initialWorkspace?.listing)
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [listing, setListing] = useState<ImportedListing | null>(
    () => initialWorkspace?.listing || null
  );

  const [photosLoadedCount, setPhotosLoadedCount] = useState(0);
  const [photosFailedCount, setPhotosFailedCount] = useState(0);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [isSearchingComps, setIsSearchingComps] = useState(false);
  const [compsError, setCompsError] = useState<string | null>(null);
  const [compsSourcesQueried, setCompsSourcesQueried] = useState<string[]>([]);
  const [visionSummary, setVisionSummary] = useState<VisionLookupSummary | null>(null);
  const [unitInventory, setUnitInventory] = useState<ConsolidatedInventoryItem[]>(() => {
    if (!initialWorkspace?.unitInventory?.length) return [];
    const key = getCanonicalUnitKey(
      initialWorkspace.listing || null,
      initialWorkspace.urlInput || '',
      initialWorkspace.activeSavedUnitId || null
    );
    return applySavedUnitExclusions(
      key,
      sanitizeConsolidatedInventory(initialWorkspace.unitInventory)
    );
  });
  const [lastExcludedItem, setLastExcludedItem] = useState<{
    itemId: string;
    itemName: string;
    prevOmit: boolean;
  } | null>(null);
  const unitInventoryRef = useRef<ConsolidatedInventoryItem[]>(unitInventory);
  const [geminiKeyStatus, setGeminiKeyStatus] = useState<'present' | 'missing' | null>(null);
  const [analysisTrace, setAnalysisTrace] = useState<AnalysisRequestTrace | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null);
  const [analysisDeliveries, setAnalysisDeliveries] = useState<PhotoDeliveryStatus[]>([]);
  const [analysisFailures, setAnalysisFailures] = useState<AnalysisFailureRecord[]>([]);
  const [analysisResults, setAnalysisResults] = useState<AnalyzedPhotoResult[]>(
    () => initialWorkspace?.analysisResults || []
  );

  const [showManualUpload, setShowManualUpload] = useState(false);
  const [manualPhotos, setManualPhotos] = useState<ManualPhoto[]>([]);
  const manualPhotosRef = useRef<ManualPhoto[]>([]);
  const [featuredPhotoIndex, setFeaturedPhotoIndex] = useState(0);

  // Buyer workflow state: Transport profiles, pickup/cleanout costs, auction terms, max bid, checklist, saved lots
  const [transportProfiles, setTransportProfiles] = useState<TransportProfile[]>(() =>
    loadTransportProfiles()
  );
  const [savedUnits, setSavedUnits] = useState<SavedUnitRecord[]>(() => loadSavedUnits());
  const [activeSavedUnitId, setActiveSavedUnitId] = useState<string | null>(
    () => initialWorkspace?.activeSavedUnitId || null
  );
  const [pickupCosts, setPickupCosts] = useState<PickupCostsState>(
    () => initialWorkspace?.pickupCosts || createDefaultPickupCosts(null)
  );
  const [auctionTerms, setAuctionTerms] = useState<AuctionTermsState>(
    () => initialWorkspace?.auctionTerms || extractAuctionTermsFromListing(null)
  );
  const [bidState, setBidState] = useState<BidCalculatorState>(
    () => initialWorkspace?.bidState || createDefaultBidState(null)
  );
  const [itemDimensions, setItemDimensions] = useState<Record<string, ItemDimensionOverride>>(
    () => initialWorkspace?.itemDimensions || {}
  );
  const [checklistState, setChecklistState] = useState<ChecklistTask[]>(
    () => initialWorkspace?.checklistTasks || []
  );
  const [actuals, setActuals] = useState<PostAuctionActuals>(
    () =>
      initialWorkspace?.actuals || {
        actualPurchaseCost: null,
        actualCleanoutCost: null,
        actualResaleProceeds: null,
        outcomeNotes: '',
      }
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const activeUnitKey = useMemo(
    () => getCanonicalUnitKey(listing, urlInput, activeSavedUnitId),
    [listing, urlInput, activeSavedUnitId]
  );

  useEffect(() => {
    unitInventoryRef.current = unitInventory;
  }, [unitInventory]);

  // Persist per-unit exclusions and active workspace automatically across page refreshes
  useEffect(() => {
    if (unitInventory.length > 0) {
      saveUnitExclusionsState(activeUnitKey, unitInventory);
    }
  }, [activeUnitKey, unitInventory]);

  useEffect(() => {
    if (!listing && unitInventory.length === 0 && !urlInput.trim()) return;
    saveActiveWorkspace({
      urlInput,
      listing,
      unitInventory,
      analysisResults,
      itemDimensions,
      pickupCosts,
      auctionTerms,
      bidState,
      checklistTasks: checklistState,
      actuals,
      activeSavedUnitId,
      updatedAt: new Date().toISOString(),
    });
  }, [
    urlInput,
    listing,
    unitInventory,
    analysisResults,
    itemDimensions,
    pickupCosts,
    auctionTerms,
    bidState,
    checklistState,
    actuals,
    activeSavedUnitId,
  ]);

  useEffect(() => {
    manualPhotosRef.current = manualPhotos;
  }, [manualPhotos]);

  useEffect(() => {
    return () => {
      for (const item of manualPhotosRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const handlePhotoStatusChange = useCallback((loaded: number, failed: number) => {
    setPhotosLoadedCount(loaded);
    setPhotosFailedCount(failed);
  }, []);

  const handleAddManualFiles = useCallback((files: FileList | File[]) => {
    const fileArray = Array.from(files);
    const validImages = fileArray.filter((f) => f.type.startsWith('image/'));
    if (validImages.length === 0) return;

    const added: ManualPhoto[] = validImages.map((file, idx) => ({
      id: `manual-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      sizeBytes: file.size,
      previewUrl: URL.createObjectURL(file),
      addedAt: new Date().toISOString(),
    }));

    setManualPhotos((prev) => [...prev, ...added]);
  }, []);

  const handleRemoveManualPhoto = useCallback((id: string) => {
    setManualPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  const handleReset = () => {
    for (const item of manualPhotos) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setUrlInput('');
    setIsImporting(false);
    setHttpStatus(null);
    setHttpStatusText('');
    setHasAttemptedImport(false);
    setImportError(null);
    setListing(null);
    setPhotosLoadedCount(0);
    setPhotosFailedCount(0);
    setIsAnalyzing(false);
    setIsReconciling(false);
    setReconcileError(null);
    setIsSearchingComps(false);
    setCompsError(null);
    setCompsSourcesQueried([]);
    setVisionSummary(null);
    setUnitInventory([]);
    setLastExcludedItem(null);
    setAnalysisProgress(null);
    setAnalysisDeliveries([]);
    setAnalysisFailures([]);
    setAnalysisResults([]);
    setGeminiKeyStatus(null);
    setAnalysisTrace(null);
    setManualPhotos([]);
    setShowManualUpload(false);
    setFeaturedPhotoIndex(0);
    setActiveSavedUnitId(null);
    setItemDimensions({});
    setChecklistState([]);
    setActuals({
      actualPurchaseCost: null,
      actualCleanoutCost: null,
      actualResaleProceeds: null,
      outcomeNotes: '',
    });
    setSaveNotice(null);
    setPickupCosts((prev) => ({
      ...createDefaultPickupCosts(null),
      startingLocation: prev.startingLocation,
      selectedProfileId: prev.selectedProfileId,
    }));
    setAuctionTerms(extractAuctionTermsFromListing(null));
    setBidState(createDefaultBidState(null));
    clearActiveWorkspace();
  };

  const readLocalPhotoAsDataUrl = useCallback(async (url: string): Promise<string | null> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }, []);

  const analyzeSinglePhoto = useCallback(
    async (
      photoNumber: number,
      url: string
    ): Promise<{
      delivery?: PhotoDeliveryStatus;
      result?: AnalyzedPhotoResult;
      failure?: AnalysisFailureRecord;
    }> => {
      const isLocalPhoto =
        url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('/');
      let imageDataUrl: string | undefined;
      if (url.startsWith('data:')) {
        imageDataUrl = url;
      } else if (isLocalPhoto) {
        const encoded = await readLocalPhotoAsDataUrl(url);
        if (!encoded) {
          return {
            failure: {
              photoNumber,
              stage: 'image_download',
              message: 'Could not read local uploaded photo bytes in browser.',
            },
          };
        }
        imageDataUrl = encoded;
      }

      let response: Response;
      try {
        response = await fetch('/api/analyze-photos', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            photos: [imageDataUrl ? { photoNumber, url, imageDataUrl } : { photoNumber, url }],
          }),
        });
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? `Request failed before receiving a server response (${err.message}).`
            : 'Request failed before receiving a server response.';
        setAnalysisTrace({
          requestUrl: `${window.location.origin}/api/analyze-photos`,
          httpStatus: null,
          httpStatusText: 'Network Error',
          contentType: 'none',
        });
        return {
          failure: {
            photoNumber,
            stage: 'gemini_request',
            message,
          },
        };
      }

      const requestUrl = response.url || `${window.location.origin}/api/analyze-photos`;
      const contentType = response.headers.get('content-type') || 'unknown';
      const baseTrace: AnalysisRequestTrace = {
        requestUrl,
        httpStatus: response.status,
        httpStatusText: response.statusText || '',
        contentType,
      };
      setAnalysisTrace(baseTrace);

      let rawBody = '';
      try {
        rawBody = await response.text();
      } catch (err) {
        return {
          failure: {
            photoNumber,
            stage: 'response_processing',
            httpStatus: response.status,
            contentType,
            message:
              err instanceof Error
                ? `Failed reading server response (${err.message}).`
                : 'Failed reading server response.',
          },
        };
      }

      let data: AnalyzePhotosResponse;
      try {
        data = JSON.parse(rawBody) as AnalyzePhotosResponse;
      } catch {
        const statusSummary = response.status
          ? `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`
          : 'Invalid response';
        const looksLikeHtml =
          contentType.toLowerCase().includes('text/html') ||
          /^\s*<!doctype|^\s*<html/i.test(rawBody);
        const detail = looksLikeHtml
          ? `Received HTML (${contentType}) instead of JSON from ${requestUrl} (${statusSummary}). Check API route or preview auth session.`
          : `Server returned non-JSON output from ${requestUrl} (${statusSummary}, Content-Type: ${contentType}).`;
        return {
          failure: {
            photoNumber,
            stage: 'response_processing',
            httpStatus: response.status,
            contentType,
            message: detail,
          },
        };
      }

      const delivery = data.deliveries?.[0];
      if (data.geminiKeyStatus) {
        setGeminiKeyStatus(data.geminiKeyStatus);
      }
      setAnalysisTrace({
        ...baseTrace,
        geminiUpstreamStatus: data.geminiUpstreamStatus,
        model: data.model,
      });

      if (!data.ok || !data.results || data.results.length === 0) {
        const stage: AnalysisFailureStage =
          data.failureStage ||
          delivery?.failureStage ||
          (delivery?.status === 'failed' ? 'image_download' : 'gemini_request');

        return {
          delivery,
          failure: {
            photoNumber: data.failedPhotoNumber ?? photoNumber,
            stage,
            httpStatus: response.status,
            contentType,
            geminiUpstreamStatus: data.geminiUpstreamStatus,
            model: data.model,
            message: data.error || 'Analysis failed for this photo.',
          },
        };
      }

      return {
        delivery,
        result: data.results[0],
      };
    },
    [readLocalPhotoAsDataUrl]
  );

  const buildObservationsFromResults = useCallback(
    (
      resultsList: AnalyzedPhotoResult[],
      activeListing: ImportedListing | null,
      activeManualPhotos: ManualPhoto[]
    ): InventorySourceObservation[] => {
      const allUrls = [
        ...(activeListing?.photos.map((p) => p.url) || []),
        ...activeManualPhotos.map((m) => m.previewUrl),
      ];
      const observations: InventorySourceObservation[] = [];
      for (const photoRes of resultsList) {
        const photoUrl = allUrls[photoRes.photoNumber - 1] || '';
        photoRes.items.forEach((item, idx) => {
          observations.push({
            observationId: `p${photoRes.photoNumber}-i${idx + 1}`,
            photoNumber: photoRes.photoNumber,
            itemIndex: idx + 1,
            photoUrl,
            itemName: item.itemName,
            brand: item.brand,
            model: item.model,
            legibleLabelText: item.legibleLabelText,
            partialLabelFragment: item.partialLabelFragment,
            suggestedCloseup: item.suggestedCloseup,
            whereAppears: item.whereAppears,
            visualClue: item.visualClue,
            distinctiveFeature: item.distinctiveFeature,
            featureBox2d: item.featureBox2d,
            visibleDetails: item.visibleDetails,
            confidence: item.confidence,
            brandConfidence: item.brandConfidence,
            modelConfidence: item.modelConfidence,
            box2d: item.box2d,
          });
        });
      }
      return observations;
    },
    []
  );

  const buildFallbackInventory = useCallback(
    (observations: InventorySourceObservation[]): ConsolidatedInventoryItem[] =>
      sanitizeConsolidatedInventory(
        observations.map((obs, idx) => ({
          id: `fallback-item-${idx + 1}-${obs.observationId}`,
          itemName: obs.itemName,
          quantity: 1,
          countRange: '1',
          isCountAmbiguous: false,
          itemConfidence: obs.confidence,
          itemIdReason: obs.visualClue,
          crossPhotoMatchConfidence: 'single',
          crossPhotoMatchReason: 'Single photo observation (reconciliation unavailable).',
          brand: obs.brand,
          model: obs.model,
          brandConfidence: obs.brandConfidence,
          modelConfidence: obs.modelConfidence,
          legibleLabelText: obs.legibleLabelText,
          partialLabelFragment: obs.partialLabelFragment,
          suggestedCloseup: obs.suggestedCloseup,
          distinctiveFeature: obs.distinctiveFeature,
          visibleDetails: obs.visibleDetails,
          makerAgeStatus:
            obs.brand !== 'Unknown' || obs.model !== 'Unknown'
              ? `Readable marking (${[obs.brand, obs.model].filter((v) => v !== 'Unknown').join(' ')}); age unverified unless dated`
              : 'Maker & age unverified — no supporting label or mark evidence',
          matchStatus: 'single',
          needsReview: false,
          potentialDuplicateIds: [],
          isExcluded: false,
          omitFromFutureValuation: false,
          observations: [obs],
        }))
      ),
    []
  );

  const runReconciliation = useCallback(
    async (
      resultsList: AnalyzedPhotoResult[],
      activeListing: ImportedListing | null,
      activeManualPhotos: ManualPhoto[]
    ): Promise<ConsolidatedInventoryItem[]> => {
      const observations = buildObservationsFromResults(
        resultsList,
        activeListing,
        activeManualPhotos
      );
      if (observations.length === 0) {
        setUnitInventory([]);
        return [];
      }

      const unitKey = getCanonicalUnitKey(activeListing, '', activeSavedUnitId);

      setIsReconciling(true);
      setReconcileError(null);
      try {
        const response = await fetch('/api/reconcile-inventory', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            observations,
            exclusions: activeListing?.exclusions || '',
            notes: activeListing?.notes || '',
          }),
        });
        const rawText = await response.text();
        let data: ReconcileInventoryResponse;
        try {
          data = JSON.parse(rawText) as ReconcileInventoryResponse;
        } catch {
          setReconcileError(
            `Reconciliation returned non-JSON response (HTTP ${response.status}).`
          );
          const fallback = applySavedUnitExclusions(unitKey, buildFallbackInventory(observations));
          setUnitInventory(fallback);
          return fallback;
        }
        if (!data.ok || !data.items) {
          setReconcileError(data.error || 'Failed to reconcile unit inventory.');
          const fallback = applySavedUnitExclusions(unitKey, buildFallbackInventory(observations));
          setUnitInventory(fallback);
          return fallback;
        }
        const cleanItems = applySavedUnitExclusions(
          unitKey,
          sanitizeConsolidatedInventory(data.items)
        );
        setUnitInventory(cleanItems);
        return cleanItems;
      } catch (err) {
        setReconcileError(
          err instanceof Error ? err.message : 'Network error reconciling unit inventory.'
        );
        const fallback = applySavedUnitExclusions(unitKey, buildFallbackInventory(observations));
        setUnitInventory(fallback);
        return fallback;
      } finally {
        setIsReconciling(false);
      }
    },
    [buildObservationsFromResults, buildFallbackInventory, activeSavedUnitId]
  );

  const runVisionLookupForUncertainShortlist = useCallback(
    async (
      itemsSnapshot: ConsolidatedInventoryItem[],
      progressBase?: { totalCount: number; succeededCount: number; failedCount: number }
    ): Promise<ConsolidatedInventoryItem[]> => {
      if (itemsSnapshot.length === 0) return itemsSnapshot;

      // 1. Select up to 50 distinct qualifying items with plausible resale value (most promising first)
      const qualifiedItems = selectLensCandidates(itemsSnapshot, 50);

      if (qualifiedItems.length === 0) {
        setVisionSummary({
          totalQualified: 0,
          lookupsAttempted: 0,
          freshApiLookups: 0,
          cachedReused: 0,
          secondCropsAttempted: 0,
          matchesFound: 0,
          keyStatus: 'unknown',
        });
        return itemsSnapshot;
      }

      const updateVisionProgress = (
        pass: 1 | 2,
        completed: number,
        total: number,
        matches: number,
        cachedCount: number,
        quotaHit: boolean,
        currentItem?: string
      ) => {
        if (!progressBase) return;
        setAnalysisProgress({
          mode: 'all',
          phase: 'vision_lookup',
          currentPhotoNumber: progressBase.totalCount,
          completedCount: progressBase.totalCount,
          succeededCount: progressBase.succeededCount,
          failedCount: progressBase.failedCount,
          totalCount: progressBase.totalCount,
          visionPass: pass,
          visionCompleted: completed,
          visionTotal: total,
          visionMatchesFound: matches,
          visionCachedCount: cachedCount,
          visionQuotaReached: quotaHit,
          visionCurrentItem: currentItem,
        });
      };

      let workingItems = [...itemsSnapshot];
      const primaryObsByItemId = new Map<string, string>();
      const fullCropDataUrlByItemId = new Map<string, string>();
      const featureCropDataUrlByItemId = new Map<string, { dataUrl: string; reason: string }>();
      const pass1ResultsByItemId = new Map<string, NonNullable<ConsolidatedInventoryItem['visionLookup']>>();
      const uncachedBatchQueue: Array<VisionLookupRequestItem & { cropHash: string }> = [];

      let cachedReused = 0;
      let freshApiLookups = 0;
      let secondCropsAttempted = 0;
      let quotaReached = false;
      let keyStatus: 'present' | 'missing' | 'unknown' = 'unknown';
      let stoppedEarlyReason: string | undefined;

      const countMatchedItems = () =>
        workingItems.filter((i) => i.visionLookup?.status === 'matched').length;

      updateVisionProgress(1, 0, qualifiedItems.length, 0, 0, false);

      // Prepare clearest full-item crop for each qualifying item (bounded concurrency 4) and check crop cache
      let prepCursor = 0;
      await Promise.all(
        Array.from({ length: Math.min(4, qualifiedItems.length) }, async () => {
          while (true) {
            const idx = prepCursor++;
            if (idx >= qualifiedItems.length) break;
            const item = qualifiedItems[idx];
            const clearestObs = selectClearestObservation(item.observations);
            if (!clearestObs) continue;

            primaryObsByItemId.set(item.id, clearestObs.observationId);
            const cropped = await cropObservationToJpegBase64(clearestObs, 'full');
            if (!cropped) continue;

            fullCropDataUrlByItemId.set(item.id, cropped.previewDataUrl);

            const cachedHit = getCachedVisionResult(
              cropped.cropHash,
              item.id,
              clearestObs.photoNumber
            );
            if (cachedHit) {
              cachedReused += 1;
              pass1ResultsByItemId.set(item.id, {
                ...cachedHit,
                fullCropDataUrl: cropped.previewDataUrl,
              });
            } else {
              uncachedBatchQueue.push({
                itemId: item.id,
                itemName: item.itemName,
                photoNumber: clearestObs.photoNumber,
                imageBase64: cropped.imageBase64,
                mimeType: cropped.mimeType,
                cropHash: cropped.cropHash,
              });
            }
          }
        })
      );

      const applyResultsToWorking = (batchMap: Map<string, NonNullable<ConsolidatedInventoryItem['visionLookup']>>) => {
        if (batchMap.size === 0) return;
        workingItems = workingItems.map((item) => {
          const res = batchMap.get(item.id);
          if (!res) return item;
          const fullUrl = res.fullCropDataUrl || fullCropDataUrlByItemId.get(item.id);
          const featInfo = featureCropDataUrlByItemId.get(item.id);
          return {
            ...item,
            visionLookup: {
              ...res,
              fullCropDataUrl: fullUrl,
              featureCropDataUrl: res.featureCropDataUrl || featInfo?.dataUrl,
              secondCropReason: res.secondCropReason || featInfo?.reason,
            },
          };
        });
        setUnitInventory(workingItems);
      };

      // Apply cached Pass 1 hits immediately
      if (pass1ResultsByItemId.size > 0) {
        applyResultsToWorking(pass1ResultsByItemId);
        updateVisionProgress(
          1,
          pass1ResultsByItemId.size,
          qualifiedItems.length,
          countMatchedItems(),
          cachedReused,
          false
        );
      }

      const totalPass1Targets = pass1ResultsByItemId.size + uncachedBatchQueue.length;

      if (totalPass1Targets === 0) {
        setVisionSummary({
          totalQualified: qualifiedItems.length,
          lookupsAttempted: 0,
          freshApiLookups: 0,
          cachedReused: 0,
          secondCropsAttempted: 0,
          matchesFound: 0,
          keyStatus: 'unknown',
          error: 'Could not prepare source photo crops for Google Lens lookup.',
        });
        return workingItems;
      }

      // Send Pass 1 uncached crops in batches of 4 for live progress & quota preservation
      const BATCH_SIZE = 4;
      let pass1Done = pass1ResultsByItemId.size;

      for (let i = 0; i < uncachedBatchQueue.length; i += BATCH_SIZE) {
        const batch = uncachedBatchQueue.slice(i, i + BATCH_SIZE);
        updateVisionProgress(
          1,
          pass1Done,
          totalPass1Targets,
          countMatchedItems(),
          cachedReused,
          false,
          batch[0]?.itemName
        );

        try {
          const response = await fetch('/api/vision-web-detection', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({ items: batch }),
          });

          const rawText = await response.text();
          let data: VisionLookupApiResponse;
          try {
            data = JSON.parse(rawText) as VisionLookupApiResponse;
          } catch {
            stoppedEarlyReason = `Google Lens endpoint returned non-JSON response (HTTP ${response.status}).`;
            break;
          }

          keyStatus = data.keyStatus || keyStatus;
          if (keyStatus === 'missing') {
            stoppedEarlyReason = data.error || 'GOOGLE_CLOUD_VISION_API_KEY is not configured on the server.';
            break;
          }

          freshApiLookups += data.lookupsAttempted ?? 0;

          const batchMap = new Map<string, NonNullable<ConsolidatedInventoryItem['visionLookup']>>();
          const hashById = new Map(batch.map((b) => [b.itemId, b.cropHash]));

          for (const r of data.results || []) {
            if (r.cached) cachedReused += 1;
            const resolvedHash = r.cropHash || hashById.get(r.itemId) || '';
            if (resolvedHash && !r.cached) {
              setCachedVisionResult(resolvedHash, r);
            }
            const enriched = {
              ...r,
              ...(resolvedHash ? { cropHash: resolvedHash } : {}),
              fullCropDataUrl: fullCropDataUrlByItemId.get(r.itemId),
            };
            pass1ResultsByItemId.set(r.itemId, enriched);
            batchMap.set(r.itemId, enriched);
            pass1Done += 1;
          }

          applyResultsToWorking(batchMap);
          updateVisionProgress(
            1,
            Math.min(pass1Done, totalPass1Targets),
            totalPass1Targets,
            countMatchedItems(),
            cachedReused,
            Boolean(data.quotaReached),
            batch[batch.length - 1]?.itemName
          );

          if (data.quotaReached) {
            quotaReached = true;
            stoppedEarlyReason =
              data.error || 'Google Lens search quota reached. Completed results have been kept.';
            break;
          }
        } catch (err) {
          stoppedEarlyReason =
            err instanceof Error ? err.message : 'Google Lens lookup request failed.';
          break;
        }
      }

      // Pass 2: Give promising items a second crop (distinctive feature close-up OR alternate photo angle/label)
      if (!quotaReached && keyStatus !== 'missing') {
        const { rankedCandidates: topPromising } = selectAndRankTopCandidates(
          workingItems,
          'working_complete',
          15
        );

        const secondCropQueue: Array<VisionLookupRequestItem & { cropHash: string }> = [];
        const cachedPass2Updates = new Map<
          string,
          NonNullable<ConsolidatedInventoryItem['visionLookup']>
        >();

        const mergeSecondCropResult = (
          item: ConsolidatedInventoryItem,
          secondRes: NonNullable<ConsolidatedInventoryItem['visionLookup']>
        ): NonNullable<ConsolidatedInventoryItem['visionLookup']> => {
          const firstRes = item.visionLookup;
          const fullCropDataUrl = firstRes?.fullCropDataUrl || fullCropDataUrlByItemId.get(item.id);
          const featInfo = featureCropDataUrlByItemId.get(item.id);
          const featureCropDataUrl = secondRes.featureCropDataUrl || featInfo?.dataUrl;
          const secondCropReason = secondRes.secondCropReason || featInfo?.reason;

          if (!firstRes) {
            return {
              ...secondRes,
              fullCropDataUrl,
              featureCropDataUrl,
              secondCropReason,
              secondCropChecked: true,
              secondCropPhotoNumber: secondRes.photoNumber,
              secondCropMatch: secondRes.candidateMatch,
              secondCropSourceLink: secondRes.sourceLink,
            };
          }

          // Merge entity hints & bestGuessLabels from both crops so descriptive query builder has full Lens context
          const mergedLabels = [
            ...new Set([
              ...(firstRes.bestGuessLabels || []),
              ...(secondRes.bestGuessLabels || []),
            ]),
          ].slice(0, 4);

          const entityScoreMap = new Map<string, number>();
          for (const e of [...(firstRes.webEntities || []), ...(secondRes.webEntities || [])]) {
            const prevScore = entityScoreMap.get(e.description) ?? 0;
            if (e.score > prevScore) entityScoreMap.set(e.description, e.score);
          }
          const mergedEntities = Array.from(entityScoreMap.entries())
            .map(([description, score]) => ({ description, score }))
            .sort((a, b) => b.score - a.score)
            .slice(0, 8);

          const firstStrength = scoreVisionMatchStrength(firstRes);
          const secondStrength = scoreVisionMatchStrength(secondRes);

          if (secondRes.status === 'matched' && secondStrength > firstStrength) {
            return {
              ...secondRes,
              bestGuessLabels: mergedLabels,
              webEntities: mergedEntities,
              fullCropDataUrl,
              featureCropDataUrl,
              secondCropReason,
              secondCropChecked: true,
              secondCropPhotoNumber: secondRes.photoNumber,
              secondCropMatch: secondRes.candidateMatch,
              secondCropSourceLink: secondRes.sourceLink,
            };
          }

          return {
            ...firstRes,
            bestGuessLabels: mergedLabels,
            webEntities: mergedEntities,
            fullCropDataUrl,
            featureCropDataUrl,
            secondCropReason,
            secondCropChecked: true,
            secondCropPhotoNumber: secondRes.photoNumber,
            secondCropMatch: secondRes.candidateMatch,
            secondCropSourceLink: secondRes.sourceLink,
          };
        };

        for (const rc of topPromising) {
          if (secondCropQueue.length + cachedPass2Updates.size >= 10) break;
          const primaryObsId = primaryObsByItemId.get(rc.item.id);
          if (!primaryObsId) continue;

          const secondTarget = selectSecondCropTarget(rc.item.observations, primaryObsId);
          if (!secondTarget) continue;

          const cropped2 = await cropObservationToJpegBase64(
            secondTarget.obs,
            secondTarget.mode === 'feature' ? 'feature' : 'full'
          );
          if (!cropped2 || cropped2.cropHash === rc.item.visionLookup?.cropHash) continue;

          featureCropDataUrlByItemId.set(rc.item.id, {
            dataUrl: cropped2.previewDataUrl,
            reason: secondTarget.reason,
          });

          const cachedHit2 = getCachedVisionResult(
            cropped2.cropHash,
            rc.item.id,
            secondTarget.obs.photoNumber
          );
          if (cachedHit2) {
            cachedReused += 1;
            secondCropsAttempted += 1;
            cachedPass2Updates.set(
              rc.item.id,
              mergeSecondCropResult(rc.item, {
                ...cachedHit2,
                featureCropDataUrl: cropped2.previewDataUrl,
                secondCropReason: secondTarget.reason,
              })
            );
          } else {
            secondCropQueue.push({
              itemId: rc.item.id,
              itemName: rc.item.itemName,
              photoNumber: secondTarget.obs.photoNumber,
              imageBase64: cropped2.imageBase64,
              mimeType: cropped2.mimeType,
              cropHash: cropped2.cropHash,
            });
          }
        }

        if (cachedPass2Updates.size > 0) {
          applyResultsToWorking(cachedPass2Updates);
        }

        const totalPass2 = cachedPass2Updates.size + secondCropQueue.length;
        let pass2Done = cachedPass2Updates.size;

        for (let i = 0; i < secondCropQueue.length; i += BATCH_SIZE) {
          const batch = secondCropQueue.slice(i, i + BATCH_SIZE);
          updateVisionProgress(
            2,
            pass2Done,
            totalPass2,
            countMatchedItems(),
            cachedReused,
            false,
            batch[0]?.itemName
          );

          try {
            const response = await fetch('/api/vision-web-detection', {
              method: 'POST',
              credentials: 'same-origin',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({ items: batch }),
            });

            const rawText = await response.text();
            let data: VisionLookupApiResponse;
            try {
              data = JSON.parse(rawText) as VisionLookupApiResponse;
            } catch {
              stoppedEarlyReason = `Google Lens 2nd-crop endpoint returned non-JSON response (HTTP ${response.status}).`;
              break;
            }

            keyStatus = data.keyStatus || keyStatus;
            if (keyStatus === 'missing') {
              stoppedEarlyReason =
                data.error || 'GOOGLE_CLOUD_VISION_API_KEY is not configured on the server.';
              break;
            }

            freshApiLookups += data.lookupsAttempted ?? 0;

            const hashById = new Map(batch.map((b) => [b.itemId, b.cropHash]));
            const batchUpdates = new Map<
              string,
              NonNullable<ConsolidatedInventoryItem['visionLookup']>
            >();

            for (const r of data.results || []) {
              if (r.cached) cachedReused += 1;
              secondCropsAttempted += 1;
              const resolvedHash = r.cropHash || hashById.get(r.itemId) || '';
              if (resolvedHash && !r.cached) {
                setCachedVisionResult(resolvedHash, r);
              }
              const targetItem = workingItems.find((w) => w.id === r.itemId);
              if (targetItem) {
                batchUpdates.set(
                  r.itemId,
                  mergeSecondCropResult(targetItem, resolvedHash ? { ...r, cropHash: resolvedHash } : r)
                );
              }
              pass2Done += 1;
            }

            applyResultsToWorking(batchUpdates);
            updateVisionProgress(
              2,
              Math.min(pass2Done, totalPass2),
              totalPass2,
              countMatchedItems(),
              cachedReused,
              Boolean(data.quotaReached),
              batch[batch.length - 1]?.itemName
            );

            if (data.quotaReached) {
              quotaReached = true;
              stoppedEarlyReason =
                data.error || 'Google Lens search quota reached during 2nd-crop check. Completed results kept.';
              break;
            }
          } catch (err) {
            stoppedEarlyReason =
              err instanceof Error ? err.message : 'Google Lens 2nd-crop lookup request failed.';
            break;
          }
        }
      }

      const matchesFound = countMatchedItems();
      const totalChecked = pass1ResultsByItemId.size;

      setVisionSummary({
        totalQualified: qualifiedItems.length,
        lookupsAttempted: totalChecked,
        freshApiLookups,
        cachedReused,
        secondCropsAttempted,
        matchesFound,
        keyStatus,
        quotaReached: quotaReached || undefined,
        stoppedEarlyReason,
        error: stoppedEarlyReason,
      });

      return workingItems;
    },
    []
  );

  const runLiveCompsSearch = useCallback(
    async (itemsSnapshot: ConsolidatedInventoryItem[], onlyItemIds?: string[]) => {
      if (itemsSnapshot.length === 0) return;

      const { rankedCandidates } = selectAndRankTopCandidates(
        itemsSnapshot,
        'working_complete',
        10
      );
      const targetCandidates =
        onlyItemIds && onlyItemIds.length > 0
          ? rankedCandidates.filter((rc) => onlyItemIds.includes(rc.item.id))
          : rankedCandidates;
      if (targetCandidates.length === 0) return;

      const rankByItemId = new Map<string, number>();
      const candidates: SearchSoldCompsCandidateInput[] = targetCandidates.map((rc) => {
        rankByItemId.set(rc.item.id, rc.rank);
        const obsDetails = rc.item.observations.find((o) => Boolean(o.visibleDetails))?.visibleDetails;
        const obsDistinctive = rc.item.observations.find((o) => Boolean(o.distinctiveFeature))?.distinctiveFeature;
        return {
          id: rc.item.id,
          itemName: rc.item.itemName,
          brand: rc.item.brand,
          model: rc.item.model,
          visualClue: rc.item.observations
            .map((o) => o.visualClue)
            .filter(Boolean)
            .slice(0, 2)
            .join('; '),
          distinctiveFeature: rc.item.distinctiveFeature || obsDistinctive,
          visibleDetails: rc.item.visibleDetails || obsDetails,
          legibleLabelText: rc.item.legibleLabelText || undefined,
          visionCandidateMatch:
            rc.item.visionLookup?.status === 'matched'
              ? rc.item.visionLookup.candidateMatch
              : undefined,
          visionBestGuessLabels: rc.item.visionLookup?.bestGuessLabels,
          visionWebEntities: rc.item.visionLookup?.webEntities,
        };
      });

      setIsSearchingComps(true);
      setCompsError(null);

      // Mark shortlist candidates and searching status immediately without wiping manual comps
      setUnitInventory((prev) =>
        prev.map((item) => {
          const rank = rankByItemId.get(item.id);
          if (!rank) return item;
          return {
            ...item,
            isShortlistCandidate: true,
            shortlistRank: rank,
            compsStatus: 'searching',
          };
        })
      );

      try {
        const response = await fetch('/api/search-sold-comps', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ candidates }),
        });

        const rawText = await response.text();
        let data: SearchSoldCompsResponse;
        try {
          data = JSON.parse(rawText) as SearchSoldCompsResponse;
        } catch {
          throw new Error(
            `Comparable search returned non-JSON response (HTTP ${response.status}).`
          );
        }

        if (!response.ok || !data.ok || !data.results) {
          throw new Error(
            data.error || `Comparable search failed (HTTP ${response.status}).`
          );
        }

        if (data.sourcesQueried) {
          setCompsSourcesQueried(data.sourcesQueried);
        }

        const resultByItemId = new Map(data.results.map((r) => [r.itemId, r]));

        setUnitInventory((prev) =>
          prev.map((item) => {
            const compRes = resultByItemId.get(item.id);
            const rank = rankByItemId.get(item.id);
            if (!compRes) {
              return rank
                ? {
                    ...item,
                    isShortlistCandidate: true,
                    shortlistRank: rank,
                    compsStatus: item.compsStatus === 'searching' ? 'no_comps' : item.compsStatus,
                  }
                : item;
            }

            // Preserve any manual comps added by the user; replace prior automated search comps
            const existingManualComps = (item.comparableSales || []).filter(
              (s) => s.sourceName === 'Manual Entry'
            );
            const mergedSales = [...compRes.sales, ...existingManualComps];

            return {
              ...item,
              isShortlistCandidate: true,
              shortlistRank: rank || item.shortlistRank,
              comparableSales: mergedSales,
              excludedComparableIds: item.excludedComparableIds,
              compsStatus: mergedSales.length > 0 ? 'searched' : 'no_comps',
              suggestedDetailToVerify:
                compRes.suggestedDetailToVerify || item.suggestedDetailToVerify,
              searchQueryUsed: compRes.searchQueryUsed || item.searchQueryUsed,
              broadenedQueriesUsed: compRes.broadenedQueriesUsed || item.broadenedQueriesUsed,
              makerAgeStatus: compRes.makerAgeStatus || item.makerAgeStatus,
            };
          })
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to search live comparables.';
        setCompsError(message);
        setUnitInventory((prev) =>
          prev.map((item) =>
            item.compsStatus === 'searching'
              ? { ...item, compsStatus: 'no_comps' }
              : item
          )
        );
      } finally {
        setIsSearchingComps(false);
      }
    },
    []
  );

  const handleAnalyzePhotoOne = useCallback(async () => {
    const allPhotoUrls = [
      ...(listing?.photos.map((p) => p.url) || []),
      ...manualPhotos.map((m) => m.previewUrl),
    ];
    if (allPhotoUrls.length === 0) return;
    const firstUrl = allPhotoUrls[0];

    setIsAnalyzing(true);
    setIsReconciling(false);
    setReconcileError(null);
    setIsSearchingComps(false);
    setCompsError(null);
    setCompsSourcesQueried([]);
    setVisionSummary(null);
    setUnitInventory([]);
    setGeminiKeyStatus(null);
    setAnalysisTrace(null);
    setAnalysisDeliveries([]);
    setAnalysisFailures([]);
    setAnalysisResults([]);
    setAnalysisProgress({
      mode: 'single',
      phase: 'analyzing_photos',
      currentPhotoNumber: 1,
      completedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      totalCount: 1,
    });

    try {
      const outcome = await analyzeSinglePhoto(1, firstUrl);
      if (outcome.delivery) {
        setAnalysisDeliveries([outcome.delivery]);
      }
      if (outcome.result) {
        setAnalysisResults([outcome.result]);
      }
      if (outcome.failure) {
        setAnalysisFailures([outcome.failure]);
      }
      setAnalysisProgress({
        mode: 'single',
        phase: 'complete',
        currentPhotoNumber: 1,
        completedCount: 1,
        succeededCount: outcome.result ? 1 : 0,
        failedCount: outcome.failure ? 1 : 0,
        totalCount: 1,
      });
    } finally {
      setIsAnalyzing(false);
    }
  }, [listing, manualPhotos, analyzeSinglePhoto]);

  const handleAnalyzePhotos = useCallback(async () => {
    const allPhotoUrls = [
      ...(listing?.photos.map((p) => p.url) || []),
      ...manualPhotos.map((m) => m.previewUrl),
    ];
    if (allPhotoUrls.length === 0) return;

    const totalCount = allPhotoUrls.length;
    setIsAnalyzing(true);
    setIsReconciling(false);
    setReconcileError(null);
    setIsSearchingComps(false);
    setCompsError(null);
    setCompsSourcesQueried([]);
    setVisionSummary(null);
    setUnitInventory([]);
    setGeminiKeyStatus(null);
    setAnalysisTrace(null);
    setAnalysisDeliveries([]);
    setAnalysisFailures([]);
    setAnalysisResults([]);
    setAnalysisProgress({
      mode: 'all',
      phase: 'analyzing_photos',
      currentPhotoNumber: 1,
      completedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      totalCount,
    });

    const collectedResults: AnalyzedPhotoResult[] = [];
    let nextIdx = 0;
    let completedCount = 0;
    let succeededCount = 0;
    let failedCount = 0;

    try {
      const concurrency = Math.min(2, totalCount);
      const worker = async () => {
        while (true) {
          const idx = nextIdx;
          nextIdx += 1;
          if (idx >= totalCount) break;

          const photoNumber = idx + 1;
          const photoUrl = allPhotoUrls[idx];
          const outcome = await analyzeSinglePhoto(photoNumber, photoUrl);

          completedCount += 1;
          if (outcome.delivery) {
            const deliveryItem = outcome.delivery;
            setAnalysisDeliveries((prev) =>
              [...prev, deliveryItem].sort((a, b) => a.photoNumber - b.photoNumber)
            );
          }
          if (outcome.result) {
            const resultItem = outcome.result;
            succeededCount += 1;
            collectedResults.push(resultItem);
            setAnalysisResults((prev) =>
              [...prev, resultItem].sort((a, b) => a.photoNumber - b.photoNumber)
            );
          }
          if (outcome.failure) {
            const failureItem = outcome.failure;
            failedCount += 1;
            setAnalysisFailures((prev) =>
              [...prev, failureItem].sort((a, b) => a.photoNumber - b.photoNumber)
            );
          }

          setAnalysisProgress({
            mode: 'all',
            phase: 'analyzing_photos',
            currentPhotoNumber: photoNumber,
            completedCount,
            succeededCount,
            failedCount,
            totalCount,
          });
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      collectedResults.sort((a, b) => a.photoNumber - b.photoNumber);

      if (collectedResults.some((r) => r.items.length > 0)) {
        setAnalysisProgress({
          mode: 'all',
          phase: 'reconciling_inventory',
          currentPhotoNumber: totalCount,
          completedCount: totalCount,
          succeededCount,
          failedCount,
          totalCount,
        });
        const reconciledItems = await runReconciliation(collectedResults, listing, manualPhotos);

        if (reconciledItems.length > 0) {
          setAnalysisProgress({
            mode: 'all',
            phase: 'vision_lookup',
            currentPhotoNumber: totalCount,
            completedCount: totalCount,
            succeededCount,
            failedCount,
            totalCount,
          });
          const itemsWithVision = await runVisionLookupForUncertainShortlist(reconciledItems, {
            totalCount,
            succeededCount,
            failedCount,
          });

          setAnalysisProgress({
            mode: 'all',
            phase: 'searching_comps',
            currentPhotoNumber: totalCount,
            completedCount: totalCount,
            succeededCount,
            failedCount,
            totalCount,
          });
          await runLiveCompsSearch(itemsWithVision);
        }
      }

      setAnalysisProgress({
        mode: 'all',
        phase: 'complete',
        currentPhotoNumber: totalCount,
        completedCount: totalCount,
        succeededCount,
        failedCount,
        totalCount,
      });
    } finally {
      setIsAnalyzing(false);
    }
  }, [
    listing,
    manualPhotos,
    analyzeSinglePhoto,
    runReconciliation,
    runVisionLookupForUncertainShortlist,
    runLiveCompsSearch,
  ]);

  const handleRerunReconcile = useCallback(() => {
    void (async () => {
      const reconciled = await runReconciliation(analysisResults, listing, manualPhotos);
      if (reconciled.length > 0) {
        const itemsWithVision = await runVisionLookupForUncertainShortlist(reconciled);
        await runLiveCompsSearch(itemsWithVision);
      }
    })();
  }, [
    runReconciliation,
    runVisionLookupForUncertainShortlist,
    runLiveCompsSearch,
    analysisResults,
    listing,
    manualPhotos,
  ]);

  const handleRefreshComps = useCallback(() => {
    void runLiveCompsSearch(unitInventory);
  }, [runLiveCompsSearch, unitInventory]);

  const handleMergeInventoryItems = useCallback((itemIds: string[]) => {
    if (itemIds.length < 2) return;
    setUnitInventory((prev) => {
      const idSet = new Set(itemIds);
      const targets = prev.filter((item) => idSet.has(item.id));
      if (targets.length < 2) return prev;

      const primary = targets[0];
      const mergedObsMap = new Map<string, InventorySourceObservation>();
      for (const target of targets) {
        for (const obs of target.observations) {
          mergedObsMap.set(obs.observationId, obs);
        }
      }
      const mergedObservations = Array.from(mergedObsMap.values()).sort(
        (a, b) => a.photoNumber - b.photoNumber || a.itemIndex - b.itemIndex
      );

      const bestBrandTarget = targets.find((t) => t.brand !== 'Unknown') || primary;
      const bestModelTarget = targets.find((t) => t.model !== 'Unknown') || primary;

      const legibleLabelText = [
        ...new Set(mergedObservations.map((o) => o.legibleLabelText).filter(Boolean)),
      ].join(' · ');
      const partialLabelFragment = [
        ...new Set(mergedObservations.map((o) => o.partialLabelFragment).filter(Boolean)),
      ].join(' · ');
      const suggestedCloseup = [
        ...new Set(mergedObservations.map((o) => o.suggestedCloseup).filter(Boolean)),
      ].join(' · ');

      const mergedDuplicateIds = [
        ...new Set(
          targets.flatMap((t) => t.potentialDuplicateIds || []).filter((id) => !idSet.has(id))
        ),
      ];

      const mergedSalesMap = new Map<string, ComparableSale>();
      for (const target of targets) {
        for (const sale of target.comparableSales || []) {
          mergedSalesMap.set(sale.id, sale);
        }
      }
      const mergedComparableSales = Array.from(mergedSalesMap.values());
      const confirmedConditionTarget = targets.find(
        (t) => t.photographedCondition && t.photographedCondition !== 'unverified'
      );
      const mergedCondition = confirmedConditionTarget?.photographedCondition || 'unverified';
      const mergedGuidance = targets.find((t) => Boolean(t.verificationGuidance))?.verificationGuidance;

      const mergedItem: ConsolidatedInventoryItem = {
        ...primary,
        quantity: 1,
        countRange: '1',
        isCountAmbiguous: false,
        crossPhotoMatchConfidence: 'high',
        crossPhotoMatchReason: `User confirmed match by merging ${targets.length} items (${mergedObservations.map((o) => o.observationId).join(', ')}).`,
        brand: bestBrandTarget.brand,
        brandConfidence: bestBrandTarget.brandConfidence,
        model: bestModelTarget.model,
        modelConfidence: bestModelTarget.modelConfidence,
        legibleLabelText,
        partialLabelFragment,
        suggestedCloseup,
        distinctiveFeature:
          targets.find((t) => Boolean(t.distinctiveFeature))?.distinctiveFeature ||
          mergedObservations.find((o) => Boolean(o.distinctiveFeature))?.distinctiveFeature,
        visibleDetails:
          targets.find((t) => Boolean(t.visibleDetails))?.visibleDetails ||
          mergedObservations.find((o) => Boolean(o.visibleDetails))?.visibleDetails,
        makerAgeStatus:
          bestBrandTarget.brand !== 'Unknown' || bestModelTarget.model !== 'Unknown'
            ? `Readable marking (${[bestBrandTarget.brand, bestModelTarget.model]
                .filter((v) => v !== 'Unknown')
                .join(' ')}); age unverified unless dated`
            : 'Maker & age unverified — no supporting label or mark evidence',
        matchStatus: 'merged',
        needsReview: false,
        reviewReason: undefined,
        potentialDuplicateIds: mergedDuplicateIds,
        isExcluded: targets.some((t) => t.isExcluded),
        exclusionReason: targets.find((t) => t.exclusionReason)?.exclusionReason,
        omitFromFutureValuation: targets.some((t) => t.omitFromFutureValuation),
        observations: mergedObservations,
        comparableSales: mergedComparableSales,
        excludedComparableIds: Array.from(
          new Set(targets.flatMap((t) => t.excludedComparableIds || []))
        ),
        photographedCondition: mergedCondition,
        verificationGuidance: mergedGuidance,
        userEdited: true,
      };

      const next: ConsolidatedInventoryItem[] = [];
      let inserted = false;
      for (const item of prev) {
        if (idSet.has(item.id)) {
          if (!inserted) {
            next.push(mergedItem);
            inserted = true;
          }
        } else {
          const cleanedDupIds = (item.potentialDuplicateIds || []).filter((id) => !idSet.has(id));
          next.push(
            cleanedDupIds.length === (item.potentialDuplicateIds || []).length
              ? item
              : { ...item, potentialDuplicateIds: cleanedDupIds }
          );
        }
      }
      return sanitizeConsolidatedInventory(next);
    });
  }, []);

  const handleSplitInventoryAll = useCallback((itemId: string) => {
    setUnitInventory((prev) => {
      const target = prev.find((i) => i.id === itemId);
      if (!target || target.observations.length <= 1) return prev;

      const splitItems: ConsolidatedInventoryItem[] = target.observations.map((obs, idx) => ({
        id: `${itemId}-split-${Date.now()}-${idx}`,
        itemName: obs.itemName,
        quantity: 1,
        countRange: '1',
        isCountAmbiguous: false,
        itemConfidence: obs.confidence,
        itemIdReason: obs.visualClue,
        crossPhotoMatchConfidence: 'single',
        crossPhotoMatchReason: 'Single photo observation.',
        brand: obs.brand,
        model: obs.model,
        brandConfidence: obs.brandConfidence,
        modelConfidence: obs.modelConfidence,
        legibleLabelText: obs.legibleLabelText,
        partialLabelFragment: obs.partialLabelFragment,
        suggestedCloseup: obs.suggestedCloseup,
        distinctiveFeature: obs.distinctiveFeature,
        visibleDetails: obs.visibleDetails,
        makerAgeStatus:
          obs.brand !== 'Unknown' || obs.model !== 'Unknown'
            ? `Readable marking (${[obs.brand, obs.model].filter((v) => v !== 'Unknown').join(' ')}); age unverified unless dated`
            : 'Maker & age unverified — no supporting label or mark evidence',
        matchStatus: 'single',
        needsReview: false,
        potentialDuplicateIds: [],
        isExcluded: target.isExcluded,
        exclusionReason: target.exclusionReason,
        omitFromFutureValuation: target.omitFromFutureValuation,
        observations: [obs],
        userEdited: true,
      }));

      return prev.flatMap((item) => (item.id === itemId ? splitItems : [item]));
    });
  }, []);

  const handleSplitInventoryObservation = useCallback(
    (itemId: string, observationId: string) => {
      setUnitInventory((prev) => {
        const target = prev.find((i) => i.id === itemId);
        if (!target || target.observations.length <= 1) return prev;

        const detachedObs = target.observations.find((o) => o.observationId === observationId);
        const remainingObs = target.observations.filter((o) => o.observationId !== observationId);
        if (!detachedObs || remainingObs.length === 0) return prev;

        const hasRemainingBrand = remainingObs.some((o) => o.brand !== 'Unknown');
        const hasRemainingModel = remainingObs.some((o) => o.model !== 'Unknown');
        const updatedBrand = target.userEdited
          ? target.brand
          : hasRemainingBrand
            ? remainingObs.find((o) => o.brand !== 'Unknown')?.brand || 'Unknown'
            : 'Unknown';
        const updatedModel = target.userEdited
          ? target.model
          : hasRemainingModel
            ? remainingObs.find((o) => o.model !== 'Unknown')?.model || 'Unknown'
            : 'Unknown';

        const updatedParent: ConsolidatedInventoryItem = {
          ...target,
          quantity: 1,
          countRange: '1',
          isCountAmbiguous: false,
          brand: updatedBrand,
          brandConfidence:
            updatedBrand === 'Unknown'
              ? 'none'
              : remainingObs.find((o) => o.brand === updatedBrand)?.brandConfidence ||
                target.brandConfidence,
          model: updatedModel,
          modelConfidence:
            updatedModel === 'Unknown'
              ? 'none'
              : remainingObs.find((o) => o.model === updatedModel)?.modelConfidence ||
                target.modelConfidence,
          crossPhotoMatchConfidence: remainingObs.length > 1 ? target.crossPhotoMatchConfidence : 'single',
          crossPhotoMatchReason:
            remainingObs.length > 1
              ? target.crossPhotoMatchReason
              : 'Single photo observation.',
          legibleLabelText: [
            ...new Set(remainingObs.map((o) => o.legibleLabelText).filter(Boolean)),
          ].join(' · '),
          partialLabelFragment: [
            ...new Set(remainingObs.map((o) => o.partialLabelFragment).filter(Boolean)),
          ].join(' · '),
          suggestedCloseup: [
            ...new Set(remainingObs.map((o) => o.suggestedCloseup).filter(Boolean)),
          ].join(' · '),
          matchStatus: remainingObs.length > 1 ? 'merged' : 'single',
          observations: remainingObs,
          userEdited: true,
        };

        const detachedItem: ConsolidatedInventoryItem = {
          id: `${itemId}-obs-${Date.now()}`,
          itemName: detachedObs.itemName,
          quantity: 1,
          countRange: '1',
          isCountAmbiguous: false,
          itemConfidence: detachedObs.confidence,
          itemIdReason: detachedObs.visualClue,
          crossPhotoMatchConfidence: 'single',
          crossPhotoMatchReason: 'Single photo observation.',
          brand: detachedObs.brand,
          model: detachedObs.model,
          brandConfidence: detachedObs.brandConfidence,
          modelConfidence: detachedObs.modelConfidence,
          legibleLabelText: detachedObs.legibleLabelText,
          partialLabelFragment: detachedObs.partialLabelFragment,
          suggestedCloseup: detachedObs.suggestedCloseup,
          distinctiveFeature: detachedObs.distinctiveFeature,
          visibleDetails: detachedObs.visibleDetails,
          makerAgeStatus:
            detachedObs.brand !== 'Unknown' || detachedObs.model !== 'Unknown'
              ? `Readable marking (${[detachedObs.brand, detachedObs.model]
                  .filter((v) => v !== 'Unknown')
                  .join(' ')}); age unverified unless dated`
              : 'Maker & age unverified — no supporting label or mark evidence',
          matchStatus: 'single',
          needsReview: false,
          potentialDuplicateIds: [],
          isExcluded: target.isExcluded,
          exclusionReason: target.exclusionReason,
          omitFromFutureValuation: target.omitFromFutureValuation,
          observations: [detachedObs],
          userEdited: true,
        };

        return prev.flatMap((item) =>
          item.id === itemId ? [updatedParent, detachedItem] : [item]
        );
      });
    },
    []
  );

  const handleUpdateInventoryItem = useCallback(
    (
      itemId: string,
      updates: { itemName: string; brand: string; model: string; sellingCostCAD?: number }
    ) => {
      const nextBrand = updates.brand.trim() || 'Unknown';
      const nextModel = updates.model.trim() || 'Unknown';
      setUnitInventory((prev) =>
        sanitizeConsolidatedInventory(
          prev.map((item) => {
            if (item.id !== itemId) return item;
            return {
              ...item,
              itemName: updates.itemName.trim() || item.itemName,
              brand: nextBrand,
              model: nextModel,
              sellingCostCAD: updates.sellingCostCAD,
              brandConfidence:
                nextBrand.toLowerCase() === 'unknown' ? 'none' : 'high',
              modelConfidence:
                nextModel.toLowerCase() === 'unknown' ? 'none' : 'high',
              userEdited: true,
            };
          })
        )
      );
    },
    []
  );

  const handleMarkBoxUnknown = useCallback((itemId: string) => {
    setUnitInventory((prev) =>
      prev.map((item) => (item.id === itemId ? markItemAsUnknownContentsBox(item) : item))
    );
  }, []);

  const handleSanitizeInventory = useCallback(() => {
    setUnitInventory((prev) => sanitizeConsolidatedInventory(prev));
  }, []);

  const syncSavedUnitInventoryIfActive = useCallback(
    (nextInventory: ConsolidatedInventoryItem[]) => {
      if (!activeSavedUnitId) return;
      setSavedUnits((prev) => {
        const exists = prev.some((u) => u.id === activeSavedUnitId);
        if (!exists) return prev;
        const nextSaved = prev.map((u) =>
          u.id === activeSavedUnitId
            ? {
                ...u,
                unitInventory: nextInventory,
                updatedAt: new Date().toISOString(),
              }
            : u
        );
        saveUnitsList(nextSaved);
        return nextSaved;
      });
    },
    [activeSavedUnitId]
  );

  const handleToggleInventoryOmitValuation = useCallback(
    (itemId: string) => {
      const current = unitInventoryRef.current;
      const target = current.find((item) => item.id === itemId);
      if (!target) return;

      const nextOmit = !target.omitFromFutureValuation;
      const nextInventory = current.map((item) =>
        item.id === itemId
          ? {
              ...item,
              omitFromFutureValuation: nextOmit,
              needsMoveOrDisposal: !isFacilityFixtureItem(item) && !item.isExcluded,
              excludedAt: nextOmit ? new Date().toISOString() : undefined,
              userEdited: true,
            }
          : item
      );

      setUnitInventory(nextInventory);
      saveUnitExclusionsState(activeUnitKey, nextInventory);
      syncSavedUnitInventoryIfActive(nextInventory);

      if (nextOmit) {
        setLastExcludedItem({
          itemId: target.id,
          itemName: target.itemName,
          prevOmit: Boolean(target.omitFromFutureValuation),
        });

        // If promoting a replacement brings an unsearched/unpriced eligible item onto the shortlist,
        // mark it Needs verification and run the existing live comparable search automatically.
        const { rankedCandidates } = selectAndRankTopCandidates(
          nextInventory,
          'working_complete',
          10
        );
        const promotedUnpricedIds = rankedCandidates
          .filter((rc) => rc.status === 'needs_verification' && !rc.item.compsStatus)
          .map((rc) => rc.item.id);
        if (promotedUnpricedIds.length > 0) {
          void runLiveCompsSearch(nextInventory, promotedUnpricedIds);
        }
      } else {
        setLastExcludedItem((prev) => (prev?.itemId === itemId ? null : prev));
      }
    },
    [activeUnitKey, runLiveCompsSearch, syncSavedUnitInventoryIfActive]
  );

  const handleUndoLastExclusion = useCallback(() => {
    if (!lastExcludedItem) return;
    const nextInventory = unitInventoryRef.current.map((item) =>
      item.id === lastExcludedItem.itemId
        ? {
            ...item,
            omitFromFutureValuation: lastExcludedItem.prevOmit,
            excludedAt: undefined,
            userEdited: true,
          }
        : item
    );
    setUnitInventory(nextInventory);
    saveUnitExclusionsState(activeUnitKey, nextInventory);
    syncSavedUnitInventoryIfActive(nextInventory);
    setLastExcludedItem(null);
  }, [activeUnitKey, lastExcludedItem, syncSavedUnitInventoryIfActive]);

  const handleDismissUndoBanner = useCallback(() => {
    setLastExcludedItem(null);
  }, []);

  const handleConfirmInventoryReviewed = useCallback((itemId: string) => {
    setUnitInventory((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          return {
            ...item,
            needsReview: false,
            isCountAmbiguous: false,
            countRange: `${item.quantity || 1}`,
            reviewReason: undefined,
            potentialDuplicateIds: [],
            matchStatus: item.observations.length > 1 ? 'merged' : 'single',
          };
        }
        if (item.potentialDuplicateIds?.includes(itemId)) {
          const remainingDupIds = item.potentialDuplicateIds.filter((id) => id !== itemId);
          return {
            ...item,
            potentialDuplicateIds: remainingDupIds,
          };
        }
        return item;
      })
    );
  }, []);

  const handleAddComparableSale = useCallback(
    (itemId: string, sale: Omit<ComparableSale, 'id'>) => {
      const newSale: ComparableSale = {
        ...sale,
        id: `comp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      };
      setUnitInventory((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                comparableSales: [...(item.comparableSales || []), newSale],
                userEdited: true,
              }
            : item
        )
      );
    },
    []
  );

  const handleDeleteComparableSale = useCallback(
    (itemId: string, saleId: string) => {
      setUnitInventory((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                comparableSales: (item.comparableSales || []).filter((s) => s.id !== saleId),
                userEdited: true,
              }
            : item
        )
      );
    },
    []
  );

  const handleExcludeComparableSale = useCallback(
    (itemId: string, saleId: string) => {
      setUnitInventory((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const excludedIds = item.excludedComparableIds || [];
          if (excludedIds.includes(saleId)) return item;
          return {
            ...item,
            excludedComparableIds: [...excludedIds, saleId],
            userEdited: true,
          };
        })
      );
    },
    []
  );

  const handleRestoreComparableSale = useCallback(
    (itemId: string, saleId: string) => {
      setUnitInventory((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const excludedIds = item.excludedComparableIds || [];
          return {
            ...item,
            excludedComparableIds: excludedIds.filter((id) => id !== saleId),
            userEdited: true,
          };
        })
      );
    },
    []
  );

  const handleSetPhotographedCondition = useCallback(
    (itemId: string, condition: ResaleConditionTier | 'unverified') => {
      setUnitInventory((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                photographedCondition: condition,
                userEdited: true,
              }
            : item
        )
      );
    },
    []
  );

  const handleSetVerificationGuidance = useCallback(
    (itemId: string, guidance: VerificationGuidance) => {
      setUnitInventory((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                verificationGuidance: guidance,
              }
            : item
        )
      );
    },
    []
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    const clientValidationError = validateClientUrl(urlInput);
    if (clientValidationError) {
      setHasAttemptedImport(true);
      setHttpStatus(null);
      setHttpStatusText('Blocked');
      setImportError(clientValidationError);
      setListing(null);
      setPhotosLoadedCount(0);
      setPhotosFailedCount(0);
      setShowManualUpload(true);
      return;
    }

    setIsImporting(true);
    setHasAttemptedImport(true);
    setImportError(null);
    setHttpStatus(null);
    setHttpStatusText('');
    setListing(null);
    setPhotosLoadedCount(0);
    setPhotosFailedCount(0);
    setIsAnalyzing(false);
    setIsReconciling(false);
    setReconcileError(null);
    setIsSearchingComps(false);
    setCompsError(null);
    setCompsSourcesQueried([]);
    setVisionSummary(null);
    setUnitInventory([]);
    setGeminiKeyStatus(null);
    setAnalysisTrace(null);
    setAnalysisProgress(null);
    setAnalysisDeliveries([]);
    setAnalysisFailures([]);
    setAnalysisResults([]);

    try {
      const response = await fetch('/api/import-listing', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ url: urlInput.trim() }),
      });

      const data = (await response.json()) as ImportApiResponse;
      setHttpStatus(data.httpStatus);
      setHttpStatusText(data.httpStatusText || '');

      if (!data.ok || !data.listing) {
        setImportError(data.error || 'Failed to import the listing.');
        setListing(null);
        setShowManualUpload(true);
        return;
      }

      setListing(data.listing);
      setImportError(null);
      setFeaturedPhotoIndex(0);
      setActiveSavedUnitId(null);
      setItemDimensions({});
      setChecklistState([]);
      setActuals({
        actualPurchaseCost: null,
        actualCleanoutCost: null,
        actualResaleProceeds: null,
        outcomeNotes: '',
      });
      setPickupCosts((prev) => ({
        ...createDefaultPickupCosts(data.listing),
        startingLocation: prev.startingLocation,
        selectedProfileId: prev.selectedProfileId,
      }));
      setAuctionTerms(extractAuctionTermsFromListing(data.listing));
      setBidState((prev) => ({
        ...createDefaultBidState(data.listing),
        targetProfit: prev.targetProfit,
        activeScenario: prev.activeScenario,
        scenarioSettings: prev.scenarioSettings,
      }));
      if (data.listing.galleryLinksCount === 0) {
        setShowManualUpload(true);
      }
    } catch {
      setHttpStatus(null);
      setHttpStatusText('Network Error');
      setImportError('Could not reach the server to fetch the listing. Try again or upload photos manually.');
      setListing(null);
      setShowManualUpload(true);
    } finally {
      setIsImporting(false);
    }
  };

  // Derived Buyer Decision Calculations (always live & reactive to comps, exclusions, costs, loads, scenario)
  const selectedProfile = useMemo(
    () => transportProfiles.find((p) => p.id === pickupCosts.selectedProfileId) || null,
    [transportProfiles, pickupCosts.selectedProfileId]
  );

  const fitAssessments = useMemo(
    () => detectBulkyItemsAndFitChecks(unitInventory, selectedProfile, itemDimensions),
    [unitInventory, selectedProfile, itemDimensions]
  );

  const bidSummary = useMemo(
    () => calculateBidSummary(pickupCosts, auctionTerms, bidState, unitInventory),
    [pickupCosts, auctionTerms, bidState, unitInventory]
  );

  const checklistTasks = useMemo(
    () =>
      buildAutoChecklistTasks(
        fitAssessments,
        pickupCosts,
        selectedProfile,
        checklistState,
        unitInventory
      ),
    [fitAssessments, pickupCosts, selectedProfile, checklistState, unitInventory]
  );

  // Profile & Unit Persistence Handlers
  const handleSaveProfile = useCallback((profile: TransportProfile) => {
    setTransportProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      const next = exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [...prev, profile];
      saveTransportProfiles(next);
      return next;
    });
    setPickupCosts((prev) => ({ ...prev, selectedProfileId: profile.id }));
  }, []);

  const handleDeleteProfile = useCallback((profileId: string) => {
    setTransportProfiles((prev) => {
      const next = prev.filter((p) => p.id !== profileId);
      saveTransportProfiles(next);
      return next;
    });
    setPickupCosts((prev) =>
      prev.selectedProfileId === profileId ? { ...prev, selectedProfileId: null } : prev
    );
  }, []);

  const handleSelectProfile = useCallback((profileId: string | null) => {
    setPickupCosts((prev) => ({ ...prev, selectedProfileId: profileId }));
  }, []);

  const handleUpdateItemDimension = useCallback(
    (itemId: string, dims: ItemDimensionOverride) => {
      setItemDimensions((prev) => ({ ...prev, [itemId]: dims }));
    },
    []
  );

  const handleToggleChecklistTask = useCallback(
    (taskId: string) => {
      const nextTasks = checklistTasks.map((t) => (t.id === taskId ? { ...t, done: !t.done } : t));
      setChecklistState(nextTasks);
    },
    [checklistTasks]
  );

  const handleAddCustomChecklistTask = useCallback(
    (label: string) => {
      const newTask: ChecklistTask = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: 'custom',
        label,
        done: false,
      };
      setChecklistState([...checklistTasks, newTask]);
    },
    [checklistTasks]
  );

  const handleRemoveCustomChecklistTask = useCallback(
    (taskId: string) => {
      setChecklistState(checklistTasks.filter((t) => t.id !== taskId));
    },
    [checklistTasks]
  );

  const activeUnitTitle =
    listing?.unitName ||
    (unitInventory.length > 0
      ? `Manual Unit (${unitInventory.length} items)`
      : manualPhotos.length > 0
        ? `Manual Unit (${manualPhotos.length} photos)`
        : 'Untitled Unit Assessment');

  const handleSaveCurrentUnit = useCallback(() => {
    const now = new Date().toISOString();
    const id = activeSavedUnitId || `unit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const existing = savedUnits.find((u) => u.id === id);

    const record: SavedUnitRecord = {
      id,
      title: activeUnitTitle,
      sourceUrl: listing?.finalUrl || urlInput.trim() || '',
      savedAt: existing?.savedAt || now,
      updatedAt: now,
      listing,
      unitInventory,
      itemDimensions,
      pickupCosts,
      auctionTerms,
      bidState,
      checklistTasks,
      actuals,
      summarySnapshot: {
        proposedBid: bidSummary.proposedBid,
        estimatedProfit: bidSummary.estimatedProfit,
        maxBid: bidSummary.maxBid,
        cashNeededUpfront: bidSummary.cashNeededUpfront,
        cleanoutDeadline: pickupCosts.cleanoutDeadline || 'Not set',
        noBidMeetsTarget: bidSummary.noBidMeetsTarget,
        insufficientEvidence: bidSummary.insufficientEvidence,
      },
    };

    const nextUnits = existing
      ? savedUnits.map((u) => (u.id === id ? record : u))
      : [record, ...savedUnits];

    const ok = saveUnitsList(nextUnits);
    setSavedUnits(nextUnits);
    setActiveSavedUnitId(id);
    setSaveNotice(
      ok
        ? `Saved "${activeUnitTitle}" locally (${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
        : 'Saved in memory, but browser local storage quota prevented writing full snapshot.'
    );
  }, [
    activeSavedUnitId,
    activeUnitTitle,
    actuals,
    auctionTerms,
    bidState,
    bidSummary,
    checklistTasks,
    itemDimensions,
    listing,
    pickupCosts,
    savedUnits,
    unitInventory,
    urlInput,
  ]);

  const handleLoadSavedUnit = useCallback(
    (unitId: string) => {
      const target = savedUnits.find((u) => u.id === unitId);
      if (!target) return;

      for (const item of manualPhotos) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setManualPhotos([]);
      setShowManualUpload(false);
      setImportError(null);
      setHasAttemptedImport(Boolean(target.listing));
      setHttpStatus(target.listing ? 200 : null);
      setHttpStatusText(target.listing ? 'Loaded Saved' : '');
      const loadedKey = getCanonicalUnitKey(target.listing, target.sourceUrl || '', target.id);
      setListing(target.listing);
      setUrlInput(target.sourceUrl || '');
      setLastExcludedItem(null);
      setUnitInventory(
        applySavedUnitExclusions(
          loadedKey,
          sanitizeConsolidatedInventory(target.unitInventory || [])
        )
      );
      setItemDimensions(target.itemDimensions || {});
      setPickupCosts(target.pickupCosts);
      setAuctionTerms(target.auctionTerms);
      setBidState(target.bidState);
      setChecklistState(target.checklistTasks || []);
      setActuals(
        target.actuals || {
          actualPurchaseCost: null,
          actualCleanoutCost: null,
          actualResaleProceeds: null,
          outcomeNotes: '',
        }
      );
      setActiveSavedUnitId(target.id);
      setFeaturedPhotoIndex(0);
      setSaveNotice(`Loaded saved unit "${target.title}".`);
      document.getElementById('lot-overview')?.scrollIntoView({ behavior: 'smooth' });
    },
    [manualPhotos, savedUnits]
  );

  const handleDeleteSavedUnit = useCallback(
    (unitId: string) => {
      const next = savedUnits.filter((u) => u.id !== unitId);
      saveUnitsList(next);
      setSavedUnits(next);
      if (activeSavedUnitId === unitId) {
        setActiveSavedUnitId(null);
      }
    },
    [activeSavedUnitId, savedUnits]
  );

  const heroPhotos = useMemo(() => {
    const imported = (listing?.photos ?? [])
      .filter((p) => {
        try {
          return new URL(p.url).protocol === 'https:';
        } catch {
          return false;
        }
      })
      .map((p, idx) => ({
        id: p.id,
        url: p.url,
        label: `Photo ${idx + 1}`,
      }));

    const manual = manualPhotos.map((m, idx) => ({
      id: m.id,
      url: m.previewUrl,
      label: m.name || `Manual ${idx + 1}`,
    }));

    return [...imported, ...manual];
  }, [listing?.photos, manualPhotos]);

  const safeHeroIndex =
    heroPhotos.length > 0 ? Math.min(featuredPhotoIndex, heroPhotos.length - 1) : 0;
  const activeHeroPhoto = heroPhotos[safeHeroIndex] || null;

  const galleryLinksFound = listing?.galleryLinksCount ?? 0;
  const totalLoadedDisplay = photosLoadedCount + manualPhotos.length;
  const isSuccessStatus = httpStatus !== null && httpStatus >= 200 && httpStatus < 300;
  const fitIssueCount = fitAssessments.filter((f) => f.status === 'possible_fit_issue').length;

  return (
    <div className="min-h-screen auction-walnut-canvas flex flex-col">
      {/* Strict 3-Zone Header: Brand Wordmark — 4 Concise Links — 1 Primary Action */}
      <header className="bg-[#16110D]/95 border-b border-[#5A4837] sticky top-0 z-30 backdrop-blur-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <a
            href="#lot-overview"
            className="flex items-baseline gap-2.5 text-[#FBF5E8] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67] rounded"
          >
            <span className="font-display text-xl font-bold tracking-tight">UnitScout</span>
            <span className="hidden sm:inline text-xs font-mono text-[#C7B599]">
              Auction Valuation Ledger
            </span>
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-[#DCCCB4]"
          >
            <a
              href="#gallery"
              className="hover:text-[#FBF5E8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67] rounded"
            >
              Lot &amp; Photos
            </a>
            <a
              href="#pickup-costs"
              className="hover:text-[#FBF5E8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67] rounded"
            >
              Pickup &amp; Costs
            </a>
            <a
              href="#max-bid"
              className="hover:text-[#FBF5E8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67] rounded"
            >
              Max Bid
            </a>
            <a
              href="#saved-units"
              className="hover:text-[#FBF5E8] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E3BC67] rounded"
            >
              Saved Units ({savedUnits.length})
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleSaveCurrentUnit}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#1B1511] bg-[#DFBA67] hover:bg-[#ECC978] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FBF5E8]"
            >
              <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{activeSavedUnitId ? 'Update Saved Unit' : 'Save Unit'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        {/* Compact Import & Upload Strip */}
        <section
          id="import"
          aria-label="Import Auction Listing"
          className="parchment-panel border rounded-xl p-4 sm:p-5 space-y-3.5 shadow-sm"
        >
          <form onSubmit={handleSubmit} noValidate className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="listing-url" className="text-xs font-semibold text-[#2A211A]">
                Import Bid13 or StorageTreasures Auction Listing (HTTPS)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {savedUnits.length > 0 && (
                  <select
                    aria-label="Load saved unit"
                    value={activeSavedUnitId || ''}
                    onChange={(e) => {
                      if (e.target.value) handleLoadSavedUnit(e.target.value);
                    }}
                    className="h-8 px-2.5 text-xs bg-white border border-[#CBBBA0] rounded-md text-[#1C1612] focus:outline-none focus:border-[#9A6F27]"
                  >
                    <option value="">Load saved lot ({savedUnits.length})...</option>
                    {savedUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.title}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowManualUpload(true);
                    document.getElementById('gallery')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#3C3024] bg-white border border-[#CBBBA0] hover:bg-[#FAF4E7] rounded-md transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload Photos</span>
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#5A4C3E] bg-white border border-[#D4C5AA] hover:bg-[#FAF4E7] rounded-md transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reset Lot</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Link2
                  className="w-4 h-4 text-[#7D6C5B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="listing-url"
                  type="url"
                  inputMode="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://bid13.com/storage-auctions/... or https://www.storagetreasures.com/auctions/..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full h-11 pl-10 pr-4 text-sm font-mono text-[#1C1612] placeholder:text-[#8E7F6F] bg-white border border-[#CBBBA0] rounded-lg focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
              </div>

              <button
                type="submit"
                disabled={isImporting}
                className="h-11 px-6 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[#FBF5E8] bg-[#2A211B] hover:bg-[#3A2E26] disabled:opacity-60 border border-[#9A6F27]/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
              >
                {isImporting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Importing...</span>
                  </>
                ) : (
                  <span>Import Listing</span>
                )}
              </button>
            </div>
          </form>

          {(hasAttemptedImport || saveNotice) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#5A4C3E]">
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                {hasAttemptedImport && (
                  <span className="inline-flex items-center gap-1.5">
                    {isSuccessStatus && !importError ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#2E5D3E]" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-[#9B2C2C]" aria-hidden="true" />
                    )}
                    <span>
                      Status:{' '}
                      {httpStatus !== null
                        ? `${httpStatus}${httpStatusText ? ` ${httpStatusText}` : ''}`
                        : httpStatusText || 'Pending'}
                    </span>
                  </span>
                )}
                {listing && (
                  <span>
                    · {galleryLinksFound} links found · {totalLoadedDisplay} photos ready
                    {photosFailedCount > 0 ? ` (${photosFailedCount} failed)` : ''}
                  </span>
                )}
                {!listing && manualPhotos.length > 0 && (
                  <span>{manualPhotos.length} manual photos ready</span>
                )}
              </div>
              {saveNotice && <span className="font-medium text-[#2E5D3E]">{saveNotice}</span>}
            </div>
          )}

          {importError && (
            <div
              role="alert"
              className="p-3.5 border border-[#C66C6C] bg-[#FDF2F2] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="w-4 h-4 text-[#9B2C2C] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-xs font-semibold text-[#741D1D]">Import failed</p>
                  <p className="mt-0.5 text-xs text-[#741D1D]">{importError}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowManualUpload(true);
                  document.getElementById('gallery')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#1C1612] bg-white border border-[#C66C6C] hover:bg-[#FAF0F0] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload Photos Manually</span>
              </button>
            </div>
          )}

          {!importError && listing && listing.galleryLinksCount === 0 && (
            <div
              role="status"
              className="p-3.5 border border-[#C99B49] bg-[#FDF7E8] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="w-4 h-4 text-[#8B4A14] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-xs font-semibold text-[#5C340C]">
                    No gallery photo links found on this listing
                  </p>
                  <p className="mt-0.5 text-xs text-[#6B4A1C]">
                    Unit details were extracted, but the gallery returned 0 photos. Attach unit
                    photos manually below.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowManualUpload(true);
                  document.getElementById('gallery')?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#1C1612] bg-white border border-[#C99B49] hover:bg-[#FAF0DB] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload Photos Manually</span>
              </button>
            </div>
          )}
        </section>

        {/* Top Lot Focus: Featured Photo + Unit Name beside Executive Max Bid Decision Summary */}
        <section
          id="lot-overview"
          aria-label="Featured Unit Overview and Executive Bid Summary"
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
        >
          {/* Left: Featured Listing Photo & Unit Identity */}
          <div className="lg:col-span-7 parchment-panel border rounded-xl overflow-hidden flex flex-col shadow-sm">
            <div className="relative bg-[#1E1712] h-64 sm:h-80 flex items-center justify-center overflow-hidden">
              {activeHeroPhoto ? (
                <>
                  <img
                    src={activeHeroPhoto.url}
                    alt={`${activeUnitTitle} — ${activeHeroPhoto.label}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {heroPhotos.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setFeaturedPhotoIndex((prev) =>
                            (prev - 1 + heroPhotos.length) % heroPhotos.length
                          )
                        }
                        aria-label="Previous lot photo"
                        className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[#18120E]/80 text-[#FBF5E8] hover:bg-[#18120E] border border-[#9A6F27]/60 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFeaturedPhotoIndex((prev) => (prev + 1) % heroPhotos.length)
                        }
                        aria-label="Next lot photo"
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[#18120E]/80 text-[#FBF5E8] hover:bg-[#18120E] border border-[#9A6F27]/60 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </>
                  )}
                  <div className="absolute bottom-3 right-3 px-2.5 py-1 rounded bg-[#18120E]/85 text-[#FBF5E8] text-xs font-mono tabular-nums border border-[#9A6F27]/50">
                    {safeHeroIndex + 1} / {heroPhotos.length}
                  </div>
                </>
              ) : (
                <div className="p-8 text-center space-y-2.5 text-[#D6C7B2]">
                  {isImporting ? (
                    <>
                      <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#E4BD6B]" />
                      <p className="text-sm">Fetching unit photographs and auction terms...</p>
                    </>
                  ) : (
                    <>
                      <Images className="w-8 h-8 mx-auto text-[#B69966]" aria-hidden="true" />
                      <p className="text-sm font-medium text-[#FBF5E8]">
                        Paste a Bid13 or StorageTreasures URL above or upload photos manually
                      </p>
                      <p className="text-xs text-[#C7B599] max-w-md mx-auto">
                        Once photos are loaded, run Analyze Unit to identify items, verify
                        comparables, check trailer fit, and calculate your max bid.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {heroPhotos.length > 1 && (
              <div className="px-4 py-2 bg-[#231B15] border-t border-[#4B3D30] flex items-center gap-2 overflow-x-auto">
                {heroPhotos.slice(0, 10).map((hp, idx) => (
                  <button
                    key={hp.id}
                    type="button"
                    onClick={() => setFeaturedPhotoIndex(idx)}
                    className={`w-14 h-10 rounded overflow-hidden border-2 shrink-0 cursor-pointer ${
                      idx === safeHeroIndex
                        ? 'border-[#DFBA67]'
                        : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={hp.url}
                      alt={hp.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#786552]">
                  {listing && (
                    <span className="uppercase tracking-wider font-semibold text-[#9A6F27]">
                      {(listing.finalUrl || listing.sourceUrl).toLowerCase().includes('storagetreasures')
                        ? 'StorageTreasures'
                        : 'Bid13'}
                    </span>
                  )}
                  {listing?.auctionId && <span>· Lot #{listing.auctionId}</span>}
                  {listing?.size && listing.size !== 'Not specified' && (
                    <span>· {listing.size}</span>
                  )}
                </div>

                <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#1C1612] tracking-tight text-balance">
                  {activeUnitTitle}
                </h1>

                {((listing?.facilityName && listing.facilityName !== 'Not specified') ||
                  Boolean(pickupCosts.facilityLocation)) && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-sm text-[#5A4C3E]">
                    <MapPin className="w-4 h-4 text-[#9A6F27] shrink-0" aria-hidden="true" />
                    <span>
                      {[
                        listing?.facilityName !== 'Not specified' ? listing?.facilityName : null,
                        pickupCosts.facilityLocation || null,
                      ]
                        .filter(Boolean)
                        .join(' — ')}
                    </span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-[#DFD2B8] text-xs">
                <div>
                  <span className="block text-[#6E6053]">Current Bid Shown</span>
                  <span className="mt-0.5 block font-mono font-semibold tabular-nums text-sm text-[#1C1612]">
                    {listing?.bidShown || '—'}
                  </span>
                </div>
                <div>
                  <span className="block text-[#6E6053]">Cleanout Deadline</span>
                  <span className="mt-0.5 block font-medium text-[#1C1612] truncate">
                    {pickupCosts.cleanoutDeadline || 'Not specified'}
                  </span>
                </div>
                <div>
                  <span className="block text-[#6E6053]">Trailer &amp; Loads</span>
                  <span className="mt-0.5 block font-mono tabular-nums text-[#1C1612]">
                    {selectedProfile
                      ? `${selectedProfile.name} · ${pickupCosts.estimatedLoads} ${
                          pickupCosts.estimatedLoads === 1 ? 'load' : 'loads'
                        }`
                      : `${pickupCosts.estimatedLoads} ${
                          pickupCosts.estimatedLoads === 1 ? 'load' : 'loads'
                        } (no profile)`}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Executive Bid Decision Summary (High-Visibility near top on Desktop & Mobile) */}
          <div className="lg:col-span-5 parchment-panel border border-[#C6AF84] rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-sm">
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DFD2B8]">
                <div>
                  <div className="flex items-center gap-2">
                    <Gavel className="w-4 h-4 text-[#9A6F27]" aria-hidden="true" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#7A5920]">
                      Buyer Bid Decision
                    </span>
                  </div>
                  <h2 className="mt-0.5 font-display text-xl font-bold text-[#1C1612]">
                    {bidSummary.activeScenario.label} Summary
                  </h2>
                </div>

                <div className="inline-flex rounded-md border border-[#CBBBA0] bg-white p-0.5 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setBidState((prev) => ({ ...prev, activeScenario: 'quick_sale' }))
                    }
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                      bidState.activeScenario === 'quick_sale'
                        ? 'bg-[#2A211B] text-[#FBF5E8]'
                        : 'text-[#5A4C3E] hover:text-[#1C1612]'
                    }`}
                  >
                    Quick Sale
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBidState((prev) => ({ ...prev, activeScenario: 'patient_sale' }))
                    }
                    className={`px-2.5 py-1 rounded font-medium cursor-pointer transition-colors ${
                      bidState.activeScenario === 'patient_sale'
                        ? 'bg-[#2A211B] text-[#FBF5E8]'
                        : 'text-[#5A4C3E] hover:text-[#1C1612]'
                    }`}
                  >
                    Patient Sale
                  </button>
                </div>
              </div>

              {/* Primary 3 Executive Metrics */}
              <div className="space-y-3">
                {/* Max Bid Hero Readout */}
                <div className="p-4 rounded-lg bg-[#241B15] text-[#FBF5E8] border border-[#9A6F27]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-medium uppercase tracking-wider text-[#DEC183]">
                      Max Bid (at ${bidState.targetProfit.toFixed(0)} target profit)
                    </span>
                    {bidSummary.activeScenario.isProvisional &&
                      bidSummary.activeScenario.hasUsableEvidence && (
                        <span className="text-[11px] font-mono text-[#E7BE6B]">Provisional</span>
                      )}
                  </div>
                  <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-bold tabular-nums">
                    {bidSummary.insufficientEvidence ? (
                      <span className="text-lg text-[#E7BE6B]">Insufficient evidence</span>
                    ) : bidSummary.noBidMeetsTarget || bidSummary.maxBid === null ? (
                      <span className="text-lg text-[#F2B8B5]">No bid meets your target.</span>
                    ) : (
                      <span>${bidSummary.maxBid.toFixed(2)} CAD</span>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-[#D2C1A8]">
                    {bidSummary.insufficientEvidence
                      ? 'Analyze photos or add comparable sales to establish a resale estimate.'
                      : bidSummary.noBidMeetsTarget
                        ? 'Confirmed fees & pickup costs plus target profit exceed projected net proceeds.'
                        : `Expected net resale proceeds: $${bidSummary.activeScenario.netProceedsCAD.toFixed(2)} CAD`}
                  </p>
                </div>

                {/* Estimated Profit & Upfront Cash */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-lg bg-white border border-[#DFD2B8]">
                    <span className="block text-[11px] font-medium text-[#6E6053]">
                      Est. Profit at ${bidState.proposedBid.toFixed(0)} Bid
                    </span>
                    <span
                      className={`mt-1 block font-mono text-lg font-bold tabular-nums ${
                        bidSummary.estimatedProfit === null
                          ? 'text-[#7B6D5F]'
                          : bidSummary.estimatedProfit >= bidState.targetProfit
                            ? 'text-[#2E5D3E]'
                            : bidSummary.estimatedProfit >= 0
                              ? 'text-[#8C6214]'
                              : 'text-[#9B2C2C]'
                      }`}
                    >
                      {bidSummary.estimatedProfit === null
                        ? 'Insufficient'
                        : `$${bidSummary.estimatedProfit.toFixed(2)}`}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-white border border-[#DFD2B8]">
                    <span className="block text-[11px] font-medium text-[#6E6053]">
                      Cash Needed Upfront
                    </span>
                    <span className="mt-1 block font-mono text-lg font-bold tabular-nums text-[#1C1612]">
                      ${bidSummary.cashNeededUpfront.toFixed(2)}
                    </span>
                    {bidSummary.depositAmount > 0 && !auctionTerms.expectToLoseDeposit && (
                      <span className="block text-[10px] text-[#5A4C3E]">
                        Incl. ${bidSummary.depositAmount.toFixed(0)} refundable dep.
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Editable Proposed Bid, Target Profit & Buyer's Premium */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="hero-proposed-bid"
                    className="block text-xs font-medium text-[#3C3024] mb-1"
                  >
                    Proposed Bid ($)
                  </label>
                  <NumericDraftInput
                    id="hero-proposed-bid"
                    value={bidState.proposedBid}
                    min={0}
                    defaultOnBlur={0}
                    onChangeValue={(val) =>
                      setBidState((prev) => ({
                        ...prev,
                        proposedBid: val ?? 0,
                      }))
                    }
                    className="w-full h-9 px-3 text-sm font-mono font-semibold tabular-nums bg-white border border-[#CBBBA0] rounded-md text-[#1C1612] focus:outline-none focus:border-[#9A6F27]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="hero-target-profit"
                    className="block text-xs font-medium text-[#3C3024] mb-1"
                  >
                    Target Profit ($)
                  </label>
                  <NumericDraftInput
                    id="hero-target-profit"
                    value={bidState.targetProfit}
                    min={0}
                    defaultOnBlur={0}
                    onChangeValue={(val) =>
                      setBidState((prev) => ({
                        ...prev,
                        targetProfit: val ?? 0,
                      }))
                    }
                    className="w-full h-9 px-3 text-sm font-mono font-semibold tabular-nums bg-white border border-[#CBBBA0] rounded-md text-[#1C1612] focus:outline-none focus:border-[#9A6F27]"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label
                      htmlFor="hero-buyers-premium"
                      className="block text-xs font-medium text-[#3C3024]"
                    >
                      Buyer&apos;s Prem. (%)
                    </label>
                    <span className="text-[10px] font-mono tabular-nums text-[#6E6053]">
                      {auctionTerms.buyersPremiumPct.status === 'unknown'
                        ? '0%'
                        : `+$${bidSummary.buyersPremiumAmount.toFixed(0)}`}
                    </span>
                  </div>
                  <NumericDraftInput
                    id="hero-buyers-premium"
                    value={
                      auctionTerms.buyersPremiumPct.status === 'unknown'
                        ? null
                        : auctionTerms.buyersPremiumPct.amount
                    }
                    allowNull
                    min={0}
                    placeholder="Unknown"
                    onChangeValue={(val) =>
                      setAuctionTerms((prev) => ({
                        ...prev,
                        buyersPremiumPct:
                          val === null
                            ? { amount: null, status: 'unknown' }
                            : {
                                amount: val,
                                status: val === 0 ? 'confirmed_zero' : 'confirmed',
                              },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm font-mono font-semibold tabular-nums bg-white border border-[#CBBBA0] rounded-md text-[#1C1612] focus:outline-none focus:border-[#9A6F27]"
                  />
                </div>
              </div>
            </div>

            {/* Readiness Notices & Section Jump Links */}
            <div className="space-y-2.5 pt-3 border-t border-[#DFD2B8] text-xs">
              {fitIssueCount > 0 && (
                <p className="text-[#9B2C2C] font-medium">
                  {fitIssueCount} possible trailer fit {fitIssueCount === 1 ? 'issue' : 'issues'}{' '}
                  flagged below.
                </p>
              )}
              {bidSummary.unknownFields.length > 0 && (
                <p className="text-[#8B4A14]">
                  Unknown costs treated as $0: {bidSummary.unknownFields.slice(0, 3).join(', ')}
                  {bidSummary.unknownFields.length > 3
                    ? ` +${bidSummary.unknownFields.length - 3} more`
                    : ''}
                  .
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="#max-bid"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#7A5920] hover:text-[#4F3912] underline underline-offset-2"
                >
                  <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Full Breakdown</span>
                </a>
                <a
                  href="#pickup-costs"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#7A5920] hover:text-[#4F3912] underline underline-offset-2"
                >
                  <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pickup &amp; Auction Terms</span>
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Listing Details & Photo Gallery + Inventory/Comps */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5">
            <ListingDetails
              listing={listing}
              isLoading={isImporting}
              error={importError}
            />
          </div>
          <div className="lg:col-span-7">
            <PhotoGallery
              photos={listing?.photos ?? []}
              manualPhotos={manualPhotos}
              isLoading={isImporting}
              showManualUpload={showManualUpload}
              onToggleManualUpload={setShowManualUpload}
              onAddManualFiles={handleAddManualFiles}
              onRemoveManualPhoto={handleRemoveManualPhoto}
              onPhotoStatusChange={handlePhotoStatusChange}
              isAnalyzing={isAnalyzing}
              isReconciling={isReconciling}
              reconcileError={reconcileError}
              isSearchingComps={isSearchingComps}
              compsError={compsError}
              compsSourcesQueried={compsSourcesQueried}
              visionSummary={visionSummary}
              lastExcludedItem={lastExcludedItem}
              unitInventory={unitInventory}
              geminiKeyStatus={geminiKeyStatus}
              analysisTrace={analysisTrace}
              analysisProgress={analysisProgress}
              analysisDeliveries={analysisDeliveries}
              analysisFailures={analysisFailures}
              analysisResults={analysisResults}
              onAnalyzePhotoOne={handleAnalyzePhotoOne}
              onAnalyzePhotos={handleAnalyzePhotos}
              onRerunReconcile={handleRerunReconcile}
              onRefreshComps={handleRefreshComps}
              onMergeInventoryItems={handleMergeInventoryItems}
              onSplitInventoryAll={handleSplitInventoryAll}
              onSplitInventoryObservation={handleSplitInventoryObservation}
              onUpdateInventoryItem={handleUpdateInventoryItem}
              onToggleInventoryOmitValuation={handleToggleInventoryOmitValuation}
              onUndoLastExclusion={handleUndoLastExclusion}
              onDismissUndoBanner={handleDismissUndoBanner}
              onConfirmInventoryReviewed={handleConfirmInventoryReviewed}
              onAddComparableSale={handleAddComparableSale}
              onDeleteComparableSale={handleDeleteComparableSale}
              onExcludeComparableSale={handleExcludeComparableSale}
              onRestoreComparableSale={handleRestoreComparableSale}
              onSetPhotographedCondition={handleSetPhotographedCondition}
              onSetVerificationGuidance={handleSetVerificationGuidance}
              onMarkBoxUnknown={handleMarkBoxUnknown}
              onSanitizeInventory={handleSanitizeInventory}
            />
          </div>
        </div>

        {/* Section 1: Pickup, Distance, Trailer Profiles, Fit Checks & Fees */}
        <PickupCostsSection
          pickupCosts={pickupCosts}
          auctionTerms={auctionTerms}
          profiles={transportProfiles}
          selectedProfile={selectedProfile}
          fitAssessments={fitAssessments}
          itemDimensions={itemDimensions}
          onChangePickupCosts={setPickupCosts}
          onChangeAuctionTerms={setAuctionTerms}
          onSaveProfile={handleSaveProfile}
          onDeleteProfile={handleDeleteProfile}
          onSelectProfile={handleSelectProfile}
          onUpdateItemDimension={handleUpdateItemDimension}
        />

        {/* Section 2: Max Bid Calculator & Scenarios */}
        <MaxBidCalculatorSection
          bidState={bidState}
          auctionTerms={auctionTerms}
          summary={bidSummary}
          onChangeBidState={setBidState}
          onChangeAuctionTerms={setAuctionTerms}
        />

        {/* Section 3: Cleanout Checklist, Post-Auction Actuals & Saved Units Comparison */}
        <SavedUnitsChecklistSection
          activeUnitTitle={activeUnitTitle}
          activeSavedUnitId={activeSavedUnitId}
          checklistTasks={checklistTasks}
          actuals={actuals}
          summary={bidSummary}
          savedUnits={savedUnits}
          saveNotice={saveNotice}
          onToggleTask={handleToggleChecklistTask}
          onAddCustomTask={handleAddCustomChecklistTask}
          onRemoveCustomTask={handleRemoveCustomChecklistTask}
          onChangeActuals={setActuals}
          onSaveCurrentUnit={handleSaveCurrentUnit}
          onLoadSavedUnit={handleLoadSavedUnit}
          onDeleteSavedUnit={handleDeleteSavedUnit}
        />
      </main>
    </div>
  );
}
