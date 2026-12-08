export interface GalleryPhoto {
  id: string;
  url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface ImportedListing {
  sourceUrl: string;
  finalUrl: string;
  httpStatus: number;
  httpStatusText: string;
  auctionId: string;
  unitName: string;
  facilityName: string;
  location: string;
  size: string;
  bidShown: string;
  bidLabel: string;
  deposit: string;
  salesTax: string;
  buyersPremium?: string;
  cleanoutTerms: string;
  exclusions: string;
  notes: string;
  galleryLinksCount: number;
  photos: GalleryPhoto[];
  importedAt: string;
}

export interface ImportApiResponse {
  ok: boolean;
  httpStatus: number | null;
  httpStatusText: string;
  finalUrl?: string;
  error?: string;
  listing?: ImportedListing;
}

export interface ManualPhoto {
  id: string;
  name: string;
  sizeBytes: number;
  previewUrl: string;
  addedAt: string;
}

export type AnalysisFailureStage =
  | 'image_download'
  | 'gemini_request'
  | 'response_processing';

export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type BrandModelConfidence = 'high' | 'medium' | 'low' | 'none';

export interface PhotoDeliveryStatus {
  photoNumber: number;
  url: string;
  status: 'sent' | 'failed';
  mimeType?: string;
  sizeBytes?: number;
  httpStatus?: number;
  failureStage?: AnalysisFailureStage;
  error?: string;
}

export interface BoundingBox2D {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface VisibleItemDetails {
  primaryShapeStyle?: string;
  primaryColorFinish?: string;
  secondaryDetails?: string;
  styleEraCue?: string;
  replaceablePartsNote?: string;
}

export interface AnalyzedPhotoItem {
  itemName: string;
  brand: string;
  model: string;
  legibleLabelText: string;
  partialLabelFragment: string;
  suggestedCloseup: string;
  whereAppears: string;
  visualClue: string;
  distinctiveFeature?: string;
  featureBox2d?: BoundingBox2D;
  visibleDetails?: VisibleItemDetails;
  confidence: ConfidenceLevel;
  brandConfidence: BrandModelConfidence;
  modelConfidence: BrandModelConfidence;
  box2d?: BoundingBox2D;
}

export interface AnalyzedPhotoResult {
  photoNumber: number;
  tooUnclear: boolean;
  unclearNote?: string;
  items: AnalyzedPhotoItem[];
}

export interface AnalyzePhotosResponse {
  ok: boolean;
  error?: string;
  geminiKeyStatus?: 'present' | 'missing';
  geminiHttpStatus?: number;
  geminiUpstreamStatus?: string;
  geminiRetryAttempted?: boolean;
  failureStage?: AnalysisFailureStage;
  failedPhotoNumber?: number;
  model?: string;
  totalRequested: number;
  sentCount: number;
  failedCount: number;
  deliveries: PhotoDeliveryStatus[];
  results?: AnalyzedPhotoResult[];
}

export interface InventorySourceObservation {
  observationId: string;
  photoNumber: number;
  itemIndex: number;
  photoUrl: string;
  itemName: string;
  brand: string;
  model: string;
  legibleLabelText: string;
  partialLabelFragment: string;
  suggestedCloseup: string;
  whereAppears: string;
  visualClue: string;
  distinctiveFeature?: string;
  featureBox2d?: BoundingBox2D;
  visibleDetails?: VisibleItemDetails;
  confidence: ConfidenceLevel;
  brandConfidence: BrandModelConfidence;
  modelConfidence: BrandModelConfidence;
  box2d?: BoundingBox2D;
}

export type CrossPhotoMatchConfidence = 'high' | 'medium' | 'low' | 'single';

export type ResaleConditionTier =
  | 'broken_incomplete'
  | 'working_wear'
  | 'working_complete'
  | 'like_new_unopened';

export type CompPriceType = 'sold' | 'asking' | 'retail';

export const RESALE_CONDITION_LABELS: Record<ResaleConditionTier, string> = {
  broken_incomplete: 'Broken or incomplete',
  working_wear: 'Working with wear',
  working_complete: 'Working and complete',
  like_new_unopened: 'Brand new or sealed',
};

export interface ComparableSale {
  id: string;
  itemOrModel: string;
  condition: ResaleConditionTier;
  soldPriceCAD: number;
  priceType?: CompPriceType;
  sourceName?: string;
  originalPrice?: number;
  originalCurrency?: string;
  sourceLink: string;
  saleDate?: string;
  matchType?: 'exact_model' | 'similar_model';
  matchScore?: number;
  matchingFeatures?: string[];
  differingFeatures?: string[];
  notes?: string;
  dateAdded?: string;
}

export interface ConditionPricingResult {
  tier: ResaleConditionTier;
  tierLabel: string;
  status: 'none' | 'single' | 'range';
  evidenceKind: 'sold' | 'asking' | 'retail' | 'none';
  evidenceLabel: string;
  displayText: string;
  minPriceCAD: number | null;
  maxPriceCAD: number | null;
  salesCount: number;
  soldCount: number;
  askingCount: number;
  retailCount: number;
  sales: ComparableSale[];
  suggestedDetailToVerify?: string;
}

export interface VerificationChecklistPoint {
  category: string;
  title: string;
  description: string;
  conditionImpact: string;
}

export interface VerificationGuidance {
  itemSummary: string;
  verificationPoints: VerificationChecklistPoint[];
  conditionRubric?: {
    broken_incomplete: string;
    working_wear: string;
    working_complete: string;
    like_new_unopened: string;
  };
}

export interface ConsolidatedInventoryItem {
  id: string;
  itemName: string;
  quantity: number;
  countRange: string;
  isCountAmbiguous: boolean;
  itemConfidence: ConfidenceLevel;
  itemIdReason?: string;
  crossPhotoMatchConfidence: CrossPhotoMatchConfidence;
  crossPhotoMatchReason?: string;
  brand: string;
  model: string;
  brandConfidence: BrandModelConfidence;
  modelConfidence: BrandModelConfidence;
  legibleLabelText: string;
  partialLabelFragment: string;
  suggestedCloseup: string;
  matchStatus: 'single' | 'merged' | 'uncertain';
  needsReview: boolean;
  reviewReason?: string;
  potentialDuplicateIds?: string[];
  isExcluded: boolean;
  exclusionReason?: string;
  omitFromFutureValuation: boolean;
  observations: InventorySourceObservation[];
  comparableSales?: ComparableSale[];
  excludedComparableIds?: string[];
  photographedCondition?: ResaleConditionTier | 'unverified';
  verificationGuidance?: VerificationGuidance;
  isShortlistCandidate?: boolean;
  shortlistRank?: number;
  compsStatus?: 'searched' | 'searching' | 'no_comps' | 'manual_only';
  suggestedDetailToVerify?: string;
  distinctiveFeature?: string;
  visibleDetails?: VisibleItemDetails;
  searchQueryUsed?: string;
  broadenedQueriesUsed?: string[];
  makerAgeStatus?: string;
  visionLookup?: VisionLookupResult;
  sellingCostCAD?: number;
  needsMoveOrDisposal?: boolean;
  excludedAt?: string;
  userEdited?: boolean;
}

export interface VisionWebEntity {
  description: string;
  score: number;
}

export interface VisionMatchingPage {
  title: string;
  url: string;
}

export interface VisionLookupResult {
  itemId: string;
  photoNumber: number;
  status: 'matched' | 'no_match' | 'error' | 'skipped';
  candidateMatch?: string;
  sourceLink?: string;
  sourceTitle?: string;
  bestGuessLabels?: string[];
  webEntities?: VisionWebEntity[];
  matchingPages?: VisionMatchingPage[];
  cropHash?: string;
  fullCropDataUrl?: string;
  featureCropDataUrl?: string;
  secondCropReason?: string;
  cached?: boolean;
  quotaReached?: boolean;
  secondCropChecked?: boolean;
  secondCropPhotoNumber?: number;
  secondCropMatch?: string;
  secondCropSourceLink?: string;
  error?: string;
}

export interface VisionLookupSummary {
  totalQualified?: number;
  lookupsAttempted: number;
  freshApiLookups?: number;
  cachedReused?: number;
  secondCropsAttempted?: number;
  matchesFound: number;
  keyStatus: 'present' | 'missing' | 'unknown';
  quotaReached?: boolean;
  stoppedEarlyReason?: string;
  error?: string;
}

export interface VisionLookupRequestItem {
  itemId: string;
  itemName: string;
  photoNumber: number;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png';
  cropHash?: string;
}

export interface VisionLookupApiResponse {
  ok: boolean;
  keyStatus: 'present' | 'missing';
  lookupsAttempted: number;
  results: VisionLookupResult[];
  quotaReached?: boolean;
  error?: string;
}

export interface ReconcileInventoryResponse {
  ok: boolean;
  error?: string;
  model?: string;
  geminiKeyStatus?: 'present' | 'missing';
  geminiHttpStatus?: number;
  geminiUpstreamStatus?: string;
  items?: ConsolidatedInventoryItem[];
}

export interface ShortlistItemPricing {
  item: ConsolidatedInventoryItem;
  rank: number;
  midpointCAD: number | null;
  minPriceCAD: number | null;
  maxPriceCAD: number | null;
  rangeDisplayText: string;
  evidenceKind: 'sold' | 'asking' | 'retail' | 'none';
  evidenceLabel: string;
  isProvisional?: boolean;
  rankingBasisLabel?: string;
  isGenericChair?: boolean;
  status: 'priced' | 'needs_verification';
  needsVerificationReason?: string;
  confirmedCondition: ResaleConditionTier | 'unverified';
  baselineCondition: ResaleConditionTier;
  sellingCostCAD?: number;
  netMidpointCAD?: number | null;
  evidenceStrength?: number;
}

export interface ShortlistSummary {
  pricedCount: number;
  soldPricedCount: number;
  askingOnlyCount: number;
  retailOnlyCount: number;
  totalCandidateCount: number;
  subtotalMinCAD: number;
  subtotalMaxCAD: number;
  subtotalMidpointCAD: number;
}

export interface SearchSoldCompsCandidateInput {
  id: string;
  itemName: string;
  brand: string;
  model: string;
  category?: string;
  visualClue?: string;
  distinctiveFeature?: string;
  visibleDetails?: VisibleItemDetails;
  legibleLabelText?: string;
  visionCandidateMatch?: string;
  visionBestGuessLabels?: string[];
  visionWebEntities?: VisionWebEntity[];
}

export interface ItemCompsResult {
  itemId: string;
  compsFound: boolean;
  sales: ComparableSale[];
  sourcesSearched?: string[];
  sourceErrors?: string[];
  suggestedDetailToVerify?: string;
  searchQueryUsed?: string;
  broadenedQueriesUsed?: string[];
  makerAgeStatus?: string;
}

export interface SearchSoldCompsResponse {
  ok: boolean;
  error?: string;
  liveSearchExecuted?: boolean;
  sourcesQueried?: string[];
  results?: ItemCompsResult[];
}

export interface AnalysisRequestTrace {
  requestUrl: string;
  httpStatus: number | null;
  httpStatusText: string;
  contentType: string;
  geminiUpstreamStatus?: string;
  model?: string;
}

export interface AnalysisFailureRecord {
  photoNumber: number;
  stage: AnalysisFailureStage;
  message: string;
  httpStatus?: number | null;
  contentType?: string;
  geminiUpstreamStatus?: string;
  model?: string;
}

export interface AnalysisProgress {
  mode: 'single' | 'all';
  phase?:
    | 'scanning_unit'
    | 'analyzing_photos'
    | 'reconciling_inventory'
    | 'vision_lookup'
    | 'searching_comps'
    | 'complete';
  currentPhotoNumber: number;
  completedCount: number;
  succeededCount?: number;
  failedCount?: number;
  totalCount: number;
  unitCoverageText?: string;
  visionCompleted?: number;
  visionTotal?: number;
  visionMatchesFound?: number;
  visionCachedCount?: number;
  visionPass?: 1 | 2;
  visionQuotaReached?: boolean;
  visionCurrentItem?: string;
}

export interface SuggestVerificationResponse {
  ok: boolean;
  error?: string;
  guidance?: VerificationGuidance;
}

export function getActiveItemSales(item: ConsolidatedInventoryItem): ComparableSale[] {
  const excluded = new Set(item.excludedComparableIds || []);
  return (item.comparableSales || []).filter((s) => !excluded.has(s.id));
}

export function getExcludedItemSales(item: ConsolidatedInventoryItem): ComparableSale[] {
  const excluded = new Set(item.excludedComparableIds || []);
  return (item.comparableSales || []).filter((s) => excluded.has(s.id));
}

export type VehicleType = 'pickup' | 'van' | 'truck_trailer' | 'rental';
export type MeasurementUnitSystem = 'imperial' | 'metric';
export type TrailerStyle = 'open' | 'enclosed';

export interface TransportProfile {
  id: string;
  name: string;
  vehicleType: VehicleType;
  unitSystem: MeasurementUnitSystem;
  hasTrailer: boolean;
  trailerStyle: TrailerStyle;
  // Normalized dimensions stored in inches for lossless fit comparison across units
  usableLengthIn: number;
  usableWidthIn: number;
  usableHeightIn: number | null;
  doorWidthIn: number | null;
  doorHeightIn: number | null;
  payloadCapacityLbs: number | null;
  createdAt: string;
  updatedAt: string;
}

export type CostFieldStatus = 'unknown' | 'confirmed_zero' | 'confirmed' | 'estimated';

export interface CostFieldValue {
  amount: number | null;
  status: CostFieldStatus;
}

export type DistanceCostMode = 'fuel' | 'mileage';
export type TaxAppliesTo = 'bid_and_fees' | 'bid_only' | 'fees_only';

export interface PickupCostsState {
  startingLocation: string;
  facilityLocation: string;
  roundTripKmPerLoad: number | null;
  roundTripDistanceSource: 'manual' | 'routed' | 'unknown';
  extraKm: number;
  selectedProfileId: string | null;
  estimatedLoads: number;
  cleanoutDeadline: string;
  helperCount: number;
  labourCost: CostFieldValue;
  rentalCost: CostFieldValue;
  distanceCostMode: DistanceCostMode;
  fuelRatePerKm: CostFieldValue;
  mileageRatePerKm: CostFieldValue;
  disposalCost: CostFieldValue;
  otherCost: CostFieldValue;
}

export interface AuctionTermsState {
  buyersPremiumPct: CostFieldValue;
  auctionAdminFee: CostFieldValue;
  salesTaxPct: CostFieldValue;
  taxAppliesTo: TaxAppliesTo;
  refundableDeposit: CostFieldValue;
  expectToLoseDeposit: boolean;
}

export type BidScenarioType = 'quick_sale' | 'patient_sale';

export interface ScenarioSettings {
  quickSaleMarkdownPct: number;
  quickSaleSellingFeesPct: number;
  patientSaleAdjustmentPct: number;
  patientSaleSellingFeesPct: number;
  includeAskingComps: boolean;
  includeRetailComps: boolean;
}

export interface BidCalculatorState {
  proposedBid: number;
  targetProfit: number;
  activeScenario: BidScenarioType;
  scenarioSettings: ScenarioSettings;
}

export interface ItemDimensionOverride {
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
}

export type FitCheckStatus = 'fits' | 'possible_fit_issue' | 'measure_before_pickup';

export interface ItemFitAssessment {
  itemId: string;
  itemName: string;
  status: FitCheckStatus;
  reason: string;
  knownDimensionsLabel?: string;
}

export interface ScenarioRevenueResult {
  scenario: BidScenarioType;
  label: string;
  hasUsableEvidence: boolean;
  grossCompRevenueCAD: number;
  netProceedsCAD: number;
  pricedItemsCount: number;
  soldPricedCount: number;
  askingOnlyCount: number;
  retailOnlyCount: number;
  unpricedItemsCount: number;
  unknownContentsCount: number;
  isProvisional: boolean;
  assumptions: string[];
}

export interface BidCalculationSummary {
  activeScenario: ScenarioRevenueResult;
  quickSale: ScenarioRevenueResult;
  patientSale: ScenarioRevenueResult;
  proposedBid: number;
  targetProfit: number;
  buyersPremiumAmount: number;
  adminFeeAmount: number;
  taxAmount: number;
  totalTransportAndCleanoutCost: number;
  transportDistanceTotalKm: number;
  transportDistanceCost: number;
  depositAmount: number;
  depositLossCost: number;
  allInCost: number;
  cashNeededUpfront: number;
  estimatedProfit: number | null;
  maxBid: number | null;
  noBidMeetsTarget: boolean;
  insufficientEvidence: boolean;
  unknownFields: string[];
  estimatedFields: string[];
}

export interface ChecklistTask {
  id: string;
  category: 'measure' | 'crew_equipment' | 'deadline' | 'disposal' | 'custom';
  label: string;
  done: boolean;
}

export interface PostAuctionActuals {
  actualPurchaseCost: number | null;
  actualCleanoutCost: number | null;
  actualResaleProceeds: number | null;
  outcomeNotes: string;
}

export interface SavedUnitRecord {
  id: string;
  title: string;
  sourceUrl: string;
  savedAt: string;
  updatedAt: string;
  listing: ImportedListing | null;
  unitInventory: ConsolidatedInventoryItem[];
  itemDimensions: Record<string, ItemDimensionOverride>;
  pickupCosts: PickupCostsState;
  auctionTerms: AuctionTermsState;
  bidState: BidCalculatorState;
  checklistTasks: ChecklistTask[];
  actuals: PostAuctionActuals;
  summarySnapshot: {
    proposedBid: number;
    estimatedProfit: number | null;
    maxBid: number | null;
    cashNeededUpfront: number;
    cleanoutDeadline: string;
    noBidMeetsTarget: boolean;
    insufficientEvidence: boolean;
  };
}

export interface ActiveWorkspaceSnapshot {
  urlInput: string;
  listing: ImportedListing | null;
  unitInventory: ConsolidatedInventoryItem[];
  analysisResults: AnalyzedPhotoResult[];
  itemDimensions: Record<string, ItemDimensionOverride>;
  pickupCosts: PickupCostsState;
  auctionTerms: AuctionTermsState;
  bidState: BidCalculatorState;
  checklistTasks: ChecklistTask[];
  actuals: PostAuctionActuals;
  activeSavedUnitId: string | null;
  updatedAt: string;
}




