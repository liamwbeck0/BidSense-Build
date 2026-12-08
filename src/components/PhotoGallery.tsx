import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Images,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { PhotoAnalysisSection } from './PhotoAnalysisSection';
import type {
  AnalysisFailureRecord,
  AnalysisProgress,
  AnalysisRequestTrace,
  AnalyzedPhotoResult,
  ConsolidatedInventoryItem,
  GalleryPhoto,
  ComparableSale,
  ManualPhoto,
  PhotoDeliveryStatus,
  ResaleConditionTier,
  VerificationGuidance,
  VisionLookupSummary,
} from '../types';

interface PhotoGalleryProps {
  photos: GalleryPhoto[];
  manualPhotos: ManualPhoto[];
  isLoading: boolean;
  showManualUpload: boolean;
  onToggleManualUpload: (open: boolean) => void;
  onAddManualFiles: (files: FileList | File[]) => void;
  onRemoveManualPhoto: (id: string) => void;
  onPhotoStatusChange: (loadedCount: number, failedCount: number) => void;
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
  analysisProgress: AnalysisProgress | null;
  analysisDeliveries: PhotoDeliveryStatus[];
  analysisFailures: AnalysisFailureRecord[];
  analysisResults: AnalyzedPhotoResult[];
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

interface ActiveLightboxItem {
  url: string;
  label: string;
  dimensions?: string;
  isExternal: boolean;
  index: number;
}

function isSafeDisplayUrl(url: string): boolean {
  if (url.startsWith('blob:')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function PhotoGallery({
  photos,
  manualPhotos,
  isLoading,
  showManualUpload,
  onToggleManualUpload,
  onAddManualFiles,
  onRemoveManualPhoto,
  onPhotoStatusChange,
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
  analysisProgress,
  analysisDeliveries,
  analysisFailures,
  analysisResults,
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
}: PhotoGalleryProps) {
  const [loadedMap, setLoadedMap] = useState<Record<string, 'loaded' | 'error'>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLoadedMap({});
    setLightboxIndex(null);
  }, [photos]);

  useEffect(() => {
    const values = Object.values(loadedMap);
    const loadedCount = values.filter((v) => v === 'loaded').length;
    const failedCount = values.filter((v) => v === 'error').length;
    onPhotoStatusChange(loadedCount, failedCount);
  }, [loadedMap, onPhotoStatusChange]);

  const handleImageLoad = (id: string) => {
    setLoadedMap((prev) => (prev[id] === 'loaded' ? prev : { ...prev, [id]: 'loaded' }));
  };

  const handleImageError = (id: string) => {
    setLoadedMap((prev) => (prev[id] === 'error' ? prev : { ...prev, [id]: 'error' }));
  };

  const lightboxItems: ActiveLightboxItem[] = [
    ...photos
      .filter((p) => isSafeDisplayUrl(p.url))
      .map((p, idx) => ({
        url: p.url,
        label: `Gallery Photo ${idx + 1}`,
        dimensions: p.width && p.height ? `${p.width} × ${p.height}` : undefined,
        isExternal: true,
        index: idx,
      })),
    ...manualPhotos
      .filter((m) => isSafeDisplayUrl(m.previewUrl))
      .map((m, idx) => ({
        url: m.previewUrl,
        label: m.name,
        dimensions: `${Math.max(1, Math.round(m.sizeBytes / 1024))} KB`,
        isExternal: false,
        index: photos.length + idx,
      })),
  ];

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev + 1) % Math.max(1, lightboxItems.length)
        );
      } else if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + Math.max(1, lightboxItems.length)) % Math.max(1, lightboxItems.length)
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIndex, lightboxItems.length]);

  const activeLightbox =
    lightboxIndex !== null && lightboxItems[lightboxIndex]
      ? lightboxItems[lightboxIndex]
      : null;

  const totalDisplayed = photos.length + manualPhotos.length;

  return (
    <section
      id="gallery"
      aria-label="Auction Photo Gallery"
      className="ledger-panel border rounded-xl p-6 flex flex-col gap-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E3D8C3]">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#1C1612]">Auction Photo Gallery</h2>
          <p className="mt-0.5 text-xs text-[#6E6053] font-mono tabular-nums">
            {photos.length} extracted{' '}
            {manualPhotos.length > 0 ? `· ${manualPhotos.length} manual` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onToggleManualUpload(!showManualUpload)}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#2A221B] bg-white border border-[#CBBBA0] rounded-lg hover:bg-[#FAF4E7] hover:text-[#1C1612] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{showManualUpload ? 'Hide Manual Upload' : 'Manual Photo Upload'}</span>
        </button>
      </div>

      {showManualUpload && (
        <div
          id="manual-upload"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              onAddManualFiles(e.dataTransfer.files);
            }
          }}
          className={`border border-dashed rounded-lg p-6 text-center transition-colors ${
            isDragging
              ? 'border-[#9A6F27] bg-[#FAF0DB]'
              : 'border-[#CBBBA0] bg-[#FAF5EA] hover:border-[#9A6F27]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddManualFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <Upload className="w-6 h-6 text-[#9A6F27] mx-auto" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-medium text-[#1C1612]">
            Drop unit photos here, or select files from your device
          </p>
          <p className="mt-1 text-xs text-[#6E6053]">
            Supports JPG, PNG, WebP, and GIF images saved locally in your browser session.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#FBF5E8] bg-[#2A211B] hover:bg-[#3A2E26] rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
          >
            Select Photos
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[4/3] rounded-lg bg-[#F2E9D8] border border-[#DFD2B8] animate-pulse"
            />
          ))}
        </div>
      ) : totalDisplayed === 0 ? (
        <div className="py-16 px-4 text-center border border-[#DFD2B8] rounded-lg bg-[#FAF5EA]">
          <Images className="w-8 h-8 text-[#B69966] mx-auto" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-[#2A221B]">Gallery is empty</p>
          <p className="mt-1 text-xs text-[#6E6053] max-w-sm mx-auto leading-relaxed">
            No photos have been imported yet. Import a Bid13 or StorageTreasures listing URL above
            to load its direct auction gallery images, or upload photos manually.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {photos.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {photos.map((photo, idx) => {
                const status = loadedMap[photo.id];
                const safeSrc = isSafeDisplayUrl(photo.url) ? photo.url : '';

                return (
                  <div
                    key={photo.id}
                    className="group border border-[#D8CBB3] rounded-lg overflow-hidden bg-[#FAF5EA] flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      disabled={!safeSrc || status === 'error'}
                      className="relative aspect-[4/3] w-full bg-[#EFE6D5] overflow-hidden text-left cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#9A6F27]"
                    >
                      {safeSrc && status !== 'error' ? (
                        <img
                          src={safeSrc}
                          alt={`Auction unit photo ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          onLoad={() => handleImageLoad(photo.id)}
                          onError={() => handleImageError(photo.id)}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-[#EFE6D5]">
                          <ImageOff
                            className="w-5 h-5 text-[#7D6C5B] mb-1.5"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-medium text-[#5A4C3E]">
                            Failed to load image
                          </span>
                        </div>
                      )}
                    </button>

                    <div className="px-3 py-2 bg-white border-t border-[#E3D8C3] flex items-center justify-between gap-2">
                      <span className="text-xs font-mono tabular-nums text-[#5A4C3E] truncate">
                        #{idx + 1}
                        {photo.width && photo.height ? ` · ${photo.width}×${photo.height}` : ''}
                      </span>
                      {safeSrc && (
                        <a
                          href={safeSrc}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#7A5920] hover:underline whitespace-nowrap shrink-0"
                        >
                          <span>Direct</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {manualPhotos.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#5A4C3E]">
                  Manually Uploaded Photos ({manualPhotos.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {manualPhotos.map((item, idx) => (
                  <div
                    key={item.id}
                    className="group border border-[#D8CBB3] rounded-lg overflow-hidden bg-[#FAF5EA] flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxIndex(photos.length + idx)}
                      className="relative aspect-[4/3] w-full bg-[#EFE6D5] overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#9A6F27]"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                    <div className="px-3 py-2 bg-white border-t border-[#E3D8C3] flex items-center justify-between gap-2">
                      <span className="text-xs text-[#5A4C3E] truncate" title={item.name}>
                        {item.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveManualPhoto(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="p-1 text-[#7D6C5B] hover:text-[#9B2C2C] transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {totalDisplayed > 0 && (
            <PhotoAnalysisSection
              importedPhotoCount={totalDisplayed}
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
              progress={analysisProgress}
              deliveries={analysisDeliveries}
              failures={analysisFailures}
              results={analysisResults}
              onAnalyzePhotoOne={onAnalyzePhotoOne}
              onAnalyzePhotos={onAnalyzePhotos}
              onRerunReconcile={onRerunReconcile}
              onRefreshComps={onRefreshComps}
              onMergeInventoryItems={onMergeInventoryItems}
              onSplitInventoryAll={onSplitInventoryAll}
              onSplitInventoryObservation={onSplitInventoryObservation}
              onUpdateInventoryItem={onUpdateInventoryItem}
              onToggleInventoryOmitValuation={onToggleInventoryOmitValuation}
              onUndoLastExclusion={onUndoLastExclusion}
              onDismissUndoBanner={onDismissUndoBanner}
              onConfirmInventoryReviewed={onConfirmInventoryReviewed}
              onAddComparableSale={onAddComparableSale}
              onDeleteComparableSale={onDeleteComparableSale}
              onExcludeComparableSale={onExcludeComparableSale}
              onRestoreComparableSale={onRestoreComparableSale}
              onSetPhotographedCondition={onSetPhotographedCondition}
              onSetVerificationGuidance={onSetVerificationGuidance}
              onMarkBoxUnknown={onMarkBoxUnknown}
              onSanitizeInventory={onSanitizeInventory}
            />
          )}
        </div>
      )}

      {activeLightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeLightbox.label}
          className="fixed inset-0 z-50 bg-[#140F0B]/90 flex flex-col justify-between p-4 sm:p-6"
          onClick={() => setLightboxIndex(null)}
        >
          <div
            className="flex items-center justify-between gap-4 text-[#FBF5E8]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{activeLightbox.label}</p>
              <p className="text-xs text-[#C7B599] font-mono tabular-nums">
                {(lightboxIndex ?? 0) + 1} / {lightboxItems.length}
                {activeLightbox.dimensions ? ` · ${activeLightbox.dimensions}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {activeLightbox.isExternal && isSafeDisplayUrl(activeLightbox.url) && (
                <a
                  href={activeLightbox.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-white/10 hover:bg-white/20 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>Open Original</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                aria-label="Close photo viewer"
                className="p-2 text-slate-200 hover:text-white bg-white/10 hover:bg-white/20 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            className="relative flex-1 flex items-center justify-center my-4 min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxItems.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxIndex((prev) =>
                    prev === null
                      ? 0
                      : (prev - 1 + lightboxItems.length) % lightboxItems.length
                  )
                }
                aria-label="Previous photo"
                className="absolute left-2 sm:left-4 p-2.5 rounded-lg bg-slate-900/80 text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" aria-hidden="true" />
              </button>
            )}

            <img
              src={activeLightbox.url}
              alt={activeLightbox.label}
              referrerPolicy="no-referrer"
              className="max-h-full max-w-full object-contain rounded-lg"
            />

            {lightboxItems.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightboxIndex((prev) =>
                    prev === null ? 0 : (prev + 1) % lightboxItems.length
                  )
                }
                aria-label="Next photo"
                className="absolute right-2 sm:right-4 p-2.5 rounded-lg bg-slate-900/80 text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
