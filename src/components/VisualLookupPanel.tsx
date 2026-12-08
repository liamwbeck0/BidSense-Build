import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Image as ImageIcon,
  Info,
  Loader2,
  Maximize2,
  RotateCcw,
  ScanSearch,
  X,
} from 'lucide-react';
import type {
  ConsolidatedInventoryItem,
  InventorySourceObservation,
} from '../types';

interface VisualLookupPanelProps {
  item: ConsolidatedInventoryItem;
  onClose: () => void;
}

interface NormalizedCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CroppedPayload {
  blob: Blob;
  previewUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  sizeBytes: number;
}

type DragInteraction =
  | {
      mode: 'move';
      startClientX: number;
      startClientY: number;
      originCrop: NormalizedCropRect;
    }
  | {
      mode: 'resize_se';
      startClientX: number;
      startClientY: number;
      originCrop: NormalizedCropRect;
    }
  | {
      mode: 'draw';
      anchorX: number;
      anchorY: number;
    };

const DEFAULT_CROP: NormalizedCropRect = {
  x: 0.15,
  y: 0.15,
  width: 0.7,
  height: 0.7,
};

const MIN_CROP_FRACTION = 0.06;
const MAX_CROP_EXPORT_DIMENSION = 1400;
const MAX_CLIENT_UPLOAD_BYTES = 3.8 * 1024 * 1024;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function sanitizeFilenamePart(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'item';
}

export function VisualLookupPanel({ item, onClose }: VisualLookupPanelProps) {
  const linkedObservations = useMemo(() => {
    const withUrl = item.observations.filter((o) => Boolean(o.photoUrl));
    const byPhotoNumber = new Map<number, InventorySourceObservation>();
    for (const obs of withUrl) {
      if (!byPhotoNumber.has(obs.photoNumber)) {
        byPhotoNumber.set(obs.photoNumber, obs);
      }
    }
    return Array.from(byPhotoNumber.values());
  }, [item.observations]);

  const [selectedObsId, setSelectedObsId] = useState<string>(
    () => linkedObservations[0]?.observationId || ''
  );

  const selectedObservation = useMemo(
    () =>
      linkedObservations.find((o) => o.observationId === selectedObsId) ||
      linkedObservations[0] ||
      null,
    [linkedObservations, selectedObsId]
  );

  const [crop, setCrop] = useState<NormalizedCropRect>(DEFAULT_CROP);
  const [imageLoadState, setImageLoadState] = useState<'idle' | 'loading' | 'loaded' | 'error'>(
    'idle'
  );
  const [imageLoadError, setImageLoadError] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [croppedPayload, setCroppedPayload] = useState<CroppedPayload | null>(null);
  const [cropExportError, setCropExportError] = useState<string | null>(null);
  const [downloadSuccessNote, setDownloadSuccessNote] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const sourceImgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragInteraction | null>(null);
  const activePreviewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (activePreviewUrlRef.current) {
        URL.revokeObjectURL(activePreviewUrlRef.current);
        activePreviewUrlRef.current = null;
      }
    };
  }, []);

  const proxyImageUrl = selectedObservation?.photoUrl
    ? `/api/photo-proxy?url=${encodeURIComponent(selectedObservation.photoUrl)}`
    : '';

  useEffect(() => {
    setImageLoadState(proxyImageUrl ? 'loading' : 'error');
    setImageLoadError(proxyImageUrl ? null : 'No source photo URL is linked to this item.');
    setNaturalSize(null);
    setCrop(DEFAULT_CROP);
    setCropExportError(null);
    setDownloadSuccessNote(null);
  }, [proxyImageUrl]);

  const generateCroppedJpeg = useCallback(
    async (imgEl: HTMLImageElement, normCrop: NormalizedCropRect) => {
      if (!imgEl.complete || imgEl.naturalWidth === 0 || imgEl.naturalHeight === 0) return;

      const srcX = Math.round(clamp(normCrop.x, 0, 1) * imgEl.naturalWidth);
      const srcY = Math.round(clamp(normCrop.y, 0, 1) * imgEl.naturalHeight);
      const srcW = Math.max(
        16,
        Math.min(imgEl.naturalWidth - srcX, Math.round(normCrop.width * imgEl.naturalWidth))
      );
      const srcH = Math.max(
        16,
        Math.min(imgEl.naturalHeight - srcY, Math.round(normCrop.height * imgEl.naturalHeight))
      );

      const scale = Math.min(1, MAX_CROP_EXPORT_DIMENSION / Math.max(srcW, srcH));
      const outW = Math.max(16, Math.round(srcW * scale));
      const outH = Math.max(16, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setCropExportError('Browser canvas 2D context is unavailable.');
        return;
      }

      ctx.drawImage(imgEl, srcX, srcY, srcW, srcH, 0, 0, outW, outH);

      const encodeBlob = (quality: number) =>
        new Promise<Blob | null>((resolve) => {
          canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
        });

      try {
        let blob = await encodeBlob(0.9);
        if (blob && blob.size > MAX_CLIENT_UPLOAD_BYTES) {
          blob = await encodeBlob(0.75);
        }
        if (!blob) {
          setCropExportError('Failed to encode cropped JPEG preview.');
          return;
        }
        if (blob.size > MAX_CLIENT_UPLOAD_BYTES) {
          setCropExportError(
            'Cropped region is too large. Select a tighter crop around the item.'
          );
          return;
        }

        const nextPreviewUrl = URL.createObjectURL(blob);
        if (activePreviewUrlRef.current) {
          URL.revokeObjectURL(activePreviewUrlRef.current);
        }
        activePreviewUrlRef.current = nextPreviewUrl;
        setCropExportError(null);
        setCroppedPayload({
          blob,
          previewUrl: nextPreviewUrl,
          pixelWidth: outW,
          pixelHeight: outH,
          sizeBytes: blob.size,
        });
      } catch {
        setCropExportError('Unable to export cropped image from canvas.');
      }
    },
    []
  );

  useEffect(() => {
    if (imageLoadState !== 'loaded' || !sourceImgRef.current) return;
    const timer = window.setTimeout(() => {
      if (sourceImgRef.current) {
        void generateCroppedJpeg(sourceImgRef.current, crop);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [crop, imageLoadState, generateCroppedJpeg]);

  const toStagePoint = (clientX: number, clientY: number): { nx: number; ny: number } | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      nx: clamp((clientX - rect.left) / rect.width, 0, 1),
      ny: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (imageLoadState !== 'loaded') return;
    const targetEl = e.target as HTMLElement;
    const role = targetEl.dataset.cropRole;
    const stage = stageRef.current;
    if (!stage) return;

    stage.setPointerCapture(e.pointerId);

    if (role === 'handle-se') {
      dragRef.current = {
        mode: 'resize_se',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originCrop: crop,
      };
      return;
    }

    if (role === 'crop-box') {
      dragRef.current = {
        mode: 'move',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originCrop: crop,
      };
      return;
    }

    const pt = toStagePoint(e.clientX, e.clientY);
    if (!pt) return;
    dragRef.current = {
      mode: 'draw',
      anchorX: pt.nx,
      anchorY: pt.ny,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (drag.mode === 'move') {
      const dx = (e.clientX - drag.startClientX) / rect.width;
      const dy = (e.clientY - drag.startClientY) / rect.height;
      const nextX = clamp(drag.originCrop.x + dx, 0, 1 - drag.originCrop.width);
      const nextY = clamp(drag.originCrop.y + dy, 0, 1 - drag.originCrop.height);
      setCrop({
        ...drag.originCrop,
        x: nextX,
        y: nextY,
      });
      return;
    }

    if (drag.mode === 'resize_se') {
      const dx = (e.clientX - drag.startClientX) / rect.width;
      const dy = (e.clientY - drag.startClientY) / rect.height;
      const nextWidth = clamp(
        drag.originCrop.width + dx,
        MIN_CROP_FRACTION,
        1 - drag.originCrop.x
      );
      const nextHeight = clamp(
        drag.originCrop.height + dy,
        MIN_CROP_FRACTION,
        1 - drag.originCrop.y
      );
      setCrop({
        ...drag.originCrop,
        width: nextWidth,
        height: nextHeight,
      });
      return;
    }

    const pt = toStagePoint(e.clientX, e.clientY);
    if (!pt) return;
    const x = Math.min(drag.anchorX, pt.nx);
    const y = Math.min(drag.anchorY, pt.ny);
    const w = Math.max(MIN_CROP_FRACTION, Math.abs(pt.nx - drag.anchorX));
    const h = Math.max(MIN_CROP_FRACTION, Math.abs(pt.ny - drag.anchorY));
    setCrop({
      x: Math.min(x, 1 - MIN_CROP_FRACTION),
      y: Math.min(y, 1 - MIN_CROP_FRACTION),
      width: Math.min(w, 1 - Math.min(x, 1 - MIN_CROP_FRACTION)),
      height: Math.min(h, 1 - Math.min(y, 1 - MIN_CROP_FRACTION)),
    });
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      stageRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already ended
    }
  };

  const downloadFilename = `crop-${sanitizeFilenamePart(item.itemName)}-photo${
    selectedObservation?.photoNumber ?? 1
  }.jpg`;

  const handleTriggerDownload = () => {
    if (!croppedPayload) return;
    const link = document.createElement('a');
    link.href = croppedPayload.previewUrl;
    link.download = downloadFilename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadSuccessNote(`Downloaded ${downloadFilename} (${Math.max(1, Math.round(croppedPayload.sizeBytes / 1024))} KB)`);
  };

  return (
    <div className="ml-7 mt-2 border border-[#D8CBB3] rounded-lg bg-[#FAF5EA] p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-[#9A6F27] shrink-0" aria-hidden="true" />
            <h6 className="text-xs font-semibold text-[#1C1612]">
              Visual Lookup (Google Lens / Image Search)
            </h6>
          </div>
          <p className="mt-0.5 text-xs text-[#5A4C3E]">
            Select a linked source photo, crop tightly around the item, download the cropped photo,
            and search visually by uploading the crop to Google Lens or Google Images. Results are
            manual and never overwrite inventory fields automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Visual Lookup panel"
          className="p-1 text-[#5A4C3E] hover:text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {linkedObservations.length === 0 ? (
        <div className="p-3 bg-white border border-[#DFD2B8] rounded-md text-xs text-[#5A4C3E]">
          No linked unit source photos are available for this item.
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[#3C3024]">1. Linked Source Photo</p>
            <div className="flex flex-wrap gap-2">
              {linkedObservations.map((obs) => {
                const isActive = obs.observationId === selectedObservation?.observationId;
                return (
                  <button
                    key={obs.observationId}
                    type="button"
                    onClick={() => setSelectedObsId(obs.observationId)}
                    className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors cursor-pointer text-left ${
                      isActive
                        ? 'bg-[#2A211B] text-[#FBF5E8] border-[#2A211B] font-semibold'
                        : 'bg-white text-[#3C3024] border-[#CBBBA0] hover:bg-[#F5EBDC]'
                    }`}
                  >
                    <span className="font-mono">Photo {obs.photoNumber}</span>
                    {obs.whereAppears ? ` · ${obs.whereAppears}` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-7 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-700">
                  2. Crop Around Item (drag box, drag corner, or draw a new box)
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCrop({ x: 0, y: 0, width: 1, height: 1 })}
                    disabled={imageLoadState !== 'loaded'}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    <span>Full Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCrop(DEFAULT_CROP)}
                    disabled={imageLoadState !== 'loaded'}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Reset Crop</span>
                  </button>
                </div>
              </div>

              <div className="bg-slate-900 rounded-lg border border-slate-300 overflow-hidden flex items-center justify-center min-h-[220px] p-2">
                {imageLoadState === 'error' ? (
                  <div className="p-6 text-center text-xs text-red-200 space-y-1">
                    <p className="font-semibold">Unable to load source photo for cropping</p>
                    <p>{imageLoadError || 'Check that the imported photo URL is reachable.'}</p>
                  </div>
                ) : (
                  <div
                    ref={stageRef}
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={handleStagePointerUp}
                    className="relative inline-block max-w-full select-none touch-none cursor-crosshair"
                  >
                    {imageLoadState === 'loading' && (
                      <div className="py-16 px-8 flex items-center gap-2 text-xs text-slate-200">
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Loading source photo...</span>
                      </div>
                    )}
                    <img
                      key={proxyImageUrl}
                      ref={sourceImgRef}
                      src={proxyImageUrl}
                      alt={`Source photo ${selectedObservation?.photoNumber ?? ''} for ${item.itemName}`}
                      draggable={false}
                      onLoad={(e) => {
                        const imgEl = e.currentTarget;
                        setNaturalSize({
                          width: imgEl.naturalWidth,
                          height: imgEl.naturalHeight,
                        });
                        setImageLoadState('loaded');
                      }}
                      onError={() => {
                        setImageLoadState('error');
                        setImageLoadError(
                          'Failed to fetch source photo via same-origin proxy.'
                        );
                      }}
                      className={`max-h-[340px] w-auto block pointer-events-none ${
                        imageLoadState === 'loaded' ? 'opacity-100' : 'opacity-0 absolute'
                      }`}
                    />

                    {imageLoadState === 'loaded' && (
                      <div
                        data-crop-role="crop-box"
                        style={{
                          left: `${crop.x * 100}%`,
                          top: `${crop.y * 100}%`,
                          width: `${crop.width * 100}%`,
                          height: `${crop.height * 100}%`,
                          boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.55)',
                        }}
                        className="absolute border-2 border-blue-400 cursor-move"
                      >
                        <div
                          data-crop-role="handle-se"
                          aria-label="Resize crop corner"
                          className="absolute -right-1.5 -bottom-1.5 w-4 h-4 bg-blue-500 border-2 border-white rounded-sm cursor-nwse-resize"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {naturalSize && (
                <p className="text-xs font-mono text-slate-500">
                  Source: {naturalSize.width} × {naturalSize.height} px
                </p>
              )}
            </div>

            <div className="lg:col-span-5 space-y-3">
              <p className="text-xs font-medium text-slate-700">3. Cropped Preview &amp; Actions</p>

              <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-3">
                <div className="aspect-[4/3] w-full bg-slate-100 border border-slate-200 rounded-md overflow-hidden flex items-center justify-center">
                  {croppedPayload ? (
                    <img
                      src={croppedPayload.previewUrl}
                      alt={`Cropped preview of ${item.itemName}`}
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-xs text-slate-400">
                      <ImageIcon className="w-5 h-5" aria-hidden="true" />
                      <span>Waiting for crop preview</span>
                    </div>
                  )}
                </div>

                {cropExportError && (
                  <p className="text-xs text-red-700 font-medium">{cropExportError}</p>
                )}

                {croppedPayload && (
                  <div className="text-xs font-mono text-slate-600 flex items-center justify-between gap-2">
                    <span>
                      Crop: {croppedPayload.pixelWidth} × {croppedPayload.pixelHeight} px
                    </span>
                    <span>{Math.max(1, Math.round(croppedPayload.sizeBytes / 1024))} KB JPEG</span>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTriggerDownload}
                    disabled={imageLoadState !== 'loaded' || !croppedPayload || Boolean(cropExportError)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#1B1511] bg-[#DFBA67] hover:bg-[#ECC978] disabled:bg-[#C7B599] rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download cropped photo</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href="https://lens.google.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 rounded-lg transition-colors text-center whitespace-nowrap cursor-pointer"
                    >
                      <span>Open Google Lens</span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    </a>

                    <a
                      href="https://images.google.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 rounded-lg transition-colors text-center whitespace-nowrap cursor-pointer"
                    >
                      <span>Google Images</span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    </a>
                  </div>

                  {downloadSuccessNote && (
                    <p className="text-xs text-green-700 font-medium text-center">
                      ✓ {downloadSuccessNote}
                    </p>
                  )}
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <Info className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                    <span>How to search:</span>
                  </div>
                  <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                    <li>
                      Click <strong className="text-slate-800">Download cropped photo</strong> to save the crop to your device.
                    </li>
                    <li>
                      Click <strong className="text-slate-800">Open Google Lens</strong> (or <strong className="text-slate-800">Google Images</strong>) in a new tab.
                    </li>
                    <li>
                      Click the camera icon (<strong className="text-slate-800">Search by image</strong>) and upload or drag in your downloaded crop.
                    </li>
                    <li>
                      If you find a matching brand or model, use <strong className="text-slate-800">Edit Brand/Model</strong> above to update the item.
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
