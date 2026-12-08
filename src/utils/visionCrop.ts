import type {
  ConsolidatedInventoryItem,
  InventorySourceObservation,
  VisionLookupResult,
} from '../types';
import {
  isFacilityFixtureItem,
  isUnknownContentsContainerItem,
} from './inventoryRules';

interface NormalizedCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_VISION_CROP_DIMENSION = 1024;
const MAX_VISION_CROP_BYTES = 1.8 * 1024 * 1024;
const VISION_CACHE_STORAGE_KEY = 'unitscout_vision_crop_cache_v1';
const MAX_LOCAL_CACHE_ENTRIES = 250;

type CacheableVisionEntry = Omit<VisionLookupResult, 'itemId' | 'photoNumber'>;
const memoryVisionCache = new Map<string, CacheableVisionEntry>();

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function loadLocalVisionCache(): Record<string, CacheableVisionEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(VISION_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, CacheableVisionEntry>;
  } catch {
    return {};
  }
}

function saveLocalVisionCache(entries: Record<string, CacheableVisionEntry>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const keys = Object.keys(entries);
    if (keys.length > MAX_LOCAL_CACHE_ENTRIES) {
      const trimmed: Record<string, CacheableVisionEntry> = {};
      for (const k of keys.slice(keys.length - MAX_LOCAL_CACHE_ENTRIES)) {
        trimmed[k] = entries[k];
      }
      window.localStorage.setItem(VISION_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(VISION_CACHE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedVisionResult(
  cropHash: string,
  itemId: string,
  photoNumber: number
): VisionLookupResult | null {
  if (!cropHash) return null;
  const memHit = memoryVisionCache.get(cropHash);
  if (memHit) {
    const {
      fullCropDataUrl: _omitFull,
      featureCropDataUrl: _omitFeat,
      ...rest
    } = memHit;
    return {
      ...rest,
      itemId,
      photoNumber,
      cropHash,
      cached: true,
    };
  }
  const disk = loadLocalVisionCache();
  const diskHit = disk[cropHash];
  if (diskHit && (diskHit.status === 'matched' || diskHit.status === 'no_match')) {
    const {
      fullCropDataUrl: _omitFull,
      featureCropDataUrl: _omitFeat,
      ...rest
    } = diskHit;
    memoryVisionCache.set(cropHash, rest);
    return {
      ...rest,
      itemId,
      photoNumber,
      cropHash,
      cached: true,
    };
  }
  return null;
}

export function setCachedVisionResult(cropHash: string, result: VisionLookupResult): void {
  if (!cropHash) return;
  if (result.status !== 'matched' && result.status !== 'no_match') return;
  const {
    itemId: _omitId,
    photoNumber: _omitPhoto,
    fullCropDataUrl: _omitFull,
    featureCropDataUrl: _omitFeat,
    ...cacheable
  } = result;
  memoryVisionCache.set(cropHash, cacheable);
  const disk = loadLocalVisionCache();
  disk[cropHash] = cacheable;
  saveLocalVisionCache(disk);
}

const OBVIOUS_CLUTTER_REGEX =
  /\b(trash|garbage|debris|rubbish|litter|scrap paper|loose paper|newspaper|cardboard scrap|torn cardboard|empty box|empty carton|flattened box|plastic bag|garbage bag|trash bag|grocery bag|packing peanuts|bubble wrap|styrofoam|wire hanger|plastic hanger|clothes hanger|rag|rags|dustpan|broken glass|dirt|clutter|miscellaneous junk|junk pile)\b/i;

const CLOSED_CONTAINER_REGEX =
  /\b(contents unknown|unknown contents|closed box|closed tote|unopened box|sealed tote|wrapped object|wrapped bundle)\b/i;

const DISTINCTIVE_DESIGN_OR_BUILD_REGEX =
  /\b(solid wood|hardwood|oak|walnut|teak|mahogany|maple|cherry|birch|leather|tufted|carved|mid[- ]century|mcm|vintage|antique|retro|ornate|brass|copper|cast iron|stainless|chrome|industrial|commercial|heavy[- ]duty|ergonomic|designer|articulated|engraved|embossed|hard case|flight case|pelican|framed|original|craftsman|handcrafted|ribbed|gourd|melon|mottled|glaze|ceramic|porcelain|spindle|windsor)\b/i;

export function isGenericChairItem(item: ConsolidatedInventoryItem): boolean {
  const nameLower = item.itemName.toLowerCase();
  const isChair = /\b(chair|stool|recliner|armchair|rocker)\b/.test(nameLower);
  if (!isChair) return false;

  const hasKnownBrand = item.brand !== 'Unknown' && item.brand.trim() !== '';
  const hasKnownModel = item.model !== 'Unknown' && item.model.trim() !== '';
  if (hasKnownBrand || hasKnownModel) return false;

  if (item.visionLookup?.status === 'matched' && item.visionLookup.candidateMatch) {
    const matchLower = item.visionLookup.candidateMatch.toLowerCase();
    // If Lens returned only generic words ("chair", "furniture", "seat"), it is still a generic chair
    const genericOnly =
      /^(wood(en)? |plastic |metal |folding |office |dining |accent )?(chair|seat|furniture|armchair|stool)$/.test(
        matchLower.trim()
      );
    if (!genericOnly) return false;
  }

  const cluesLower = `${item.itemName} ${item.distinctiveFeature || ''} ${item.observations
    .map((o) => `${o.visualClue} ${o.distinctiveFeature || ''}`)
    .join(' ')}`.toLowerCase();
  if (DISTINCTIVE_DESIGN_OR_BUILD_REGEX.test(cluesLower)) {
    return false;
  }

  return true;
}

export function scoreItemForLensPriority(item: ConsolidatedInventoryItem): {
  eligible: boolean;
  score: number;
  skipReason?: string;
} {
  if (item.omitFromFutureValuation || item.isExcluded || isFacilityFixtureItem(item)) {
    return { eligible: false, score: -100, skipReason: 'Excluded from valuation' };
  }

  const hasPhoto = item.observations.some((o) => Boolean(o.photoUrl));
  if (!hasPhoto) {
    return { eligible: false, score: -100, skipReason: 'No source photo available' };
  }

  if (isUnknownContentsContainerItem(item)) {
    return {
      eligible: false,
      score: -100,
      skipReason: 'Cardboard box / closed container with unknown contents',
    };
  }

  const nameLower = item.itemName.toLowerCase().trim();
  const hasBrand = item.brand !== 'Unknown' && item.brand.trim() !== '';
  const hasModel = item.model !== 'Unknown' && item.model.trim() !== '';
  const cluesCombined = `${item.itemName} ${item.distinctiveFeature || ''} ${item.legibleLabelText} ${item.partialLabelFragment} ${item.observations
    .map((o) => `${o.visualClue} ${o.distinctiveFeature || ''}`)
    .join(' ')}`.toLowerCase();

  if (CLOSED_CONTAINER_REGEX.test(nameLower)) {
    return { eligible: false, score: -100, skipReason: 'Closed container with unknown contents' };
  }

  if (OBVIOUS_CLUTTER_REGEX.test(nameLower) && !hasBrand && !hasModel) {
    return { eligible: false, score: -100, skipReason: 'Obvious clutter or packaging' };
  }

  // Skip completely unidentifiable blobs with no searchable detail
  const isUnidentifiable =
    /\b(unidentified object|unknown item|indeterminate|blurry shape|unrecognizable)\b/i.test(nameLower) &&
    item.itemConfidence === 'low' &&
    !item.legibleLabelText &&
    !item.partialLabelFragment;
  if (isUnidentifiable) {
    return { eligible: false, score: -100, skipReason: 'Insufficient visual detail to search' };
  }

  let score = 0;

  // 1. Brand, model, and label markings (strongest searchability clues)
  if (hasBrand) {
    score += item.brandConfidence === 'high' ? 45 : 35;
  }
  if (hasModel) {
    score += item.modelConfidence === 'high' ? 50 : 38;
  }
  if (item.legibleLabelText) score += 26;
  if (item.partialLabelFragment) score += 14;

  // 2. Category / plausible resale value clues
  if (/\b(wash|washer|dryer|refrigerator|fridge|freezer|range|stove|oven|dishwasher)\b/.test(nameLower)) {
    score += 75;
  } else if (
    /\b(drill|saw|generator|compressor|welder|mower|snowblower|router|sander|lathe|planner|planer|tool|toolbox|tool chest|miter|grinder)\b/.test(
      nameLower
    )
  ) {
    score += 72;
  } else if (
    /\b(guitar|amp|amplifier|speaker|stereo|receiver|turntable|keyboard|piano|drum|microphone|mixer|camera|lens|projector|tv|television|monitor|console|laptop|synth)\b/.test(
      nameLower
    )
  ) {
    score += 70;
  } else if (/\b(bike|bicycle|ebike|scooter|motorcycle|treadmill|elliptical|kayak|paddleboard|golf)\b/.test(nameLower)) {
    score += 60;
  } else if (
    /\b(dresser|cabinet|desk|table|bookcase|shelving|sofa|couch|sideboard|credenza|chest|armoire|vanity|nightstand|bench)\b/.test(
      nameLower
    )
  ) {
    score += 42;
  } else if (/\b(chair|armchair|recliner|stool)\b/.test(nameLower)) {
    score += isGenericChairItem(item) ? 16 : 44;
  } else if (/\b(vacuum|microwave|blender|mixer|espresso|fan|heater|lamp|mirror|rug|sewing|clock|collectible|art|painting)\b/.test(nameLower)) {
    score += 38;
  } else {
    score += 24;
  }

  // 3. Build quality and distinctive design clues
  if (DISTINCTIVE_DESIGN_OR_BUILD_REGEX.test(cluesCombined)) {
    score += 28;
  }

  // 4. Multi-view corroboration & clarity
  if (item.observations.length > 1) score += 10;
  if (item.itemConfidence === 'high') score += 12;
  else if (item.itemConfidence === 'medium') score += 6;

  // Partially hidden items remain eligible when searchable, just ordered after unobstructed marquee items with equal clues
  const isPartiallyHidden = /\b(partially|partly|obscured|behind|peeking)\b/i.test(cluesCombined);
  if (isPartiallyHidden) {
    score -= 4;
  }

  return { eligible: true, score: Math.max(1, score) };
}

export function selectLensCandidates(
  items: ConsolidatedInventoryItem[],
  maxItems = 50
): ConsolidatedInventoryItem[] {
  const scored = items
    .map((item) => ({ item, evalRes: scoreItemForLensPriority(item) }))
    .filter((entry) => entry.evalRes.eligible)
    .sort((a, b) => b.evalRes.score - a.evalRes.score);

  return scored.slice(0, maxItems).map((entry) => entry.item);
}

function scoreObservationClarity(obs: InventorySourceObservation): number {
  let score = 0;
  if (obs.confidence === 'high') score += 30;
  else if (obs.confidence === 'medium') score += 20;
  else score += 10;

  if (obs.legibleLabelText) score += 18;
  if (obs.partialLabelFragment) score += 8;
  if (obs.brand !== 'Unknown') score += 12;
  if (obs.model !== 'Unknown') score += 12;

  if (obs.box2d) {
    const w = Math.max(0, obs.box2d.xmax - obs.box2d.xmin);
    const h = Math.max(0, obs.box2d.ymax - obs.box2d.ymin);
    const areaScore = Math.min(25, Math.round((w * h) / 40000));
    score += areaScore;
  }

  const locLower = `${obs.whereAppears} ${obs.visualClue}`.toLowerCase();
  if (/\b(obscured|partially|behind|background|distant|far|edge|blurry|dark|corner)\b/.test(locLower)) {
    score -= 10;
  }
  return score;
}

export function selectClearestObservation(
  observations: InventorySourceObservation[]
): InventorySourceObservation | null {
  const candidates = observations.filter((o) => Boolean(o.photoUrl));
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  let best = candidates[0];
  let bestScore = -Infinity;
  for (const obs of candidates) {
    const score = scoreObservationClarity(obs);
    if (score > bestScore) {
      bestScore = score;
      best = obs;
    }
  }
  return best;
}

export function selectSecondBestObservation(
  observations: InventorySourceObservation[],
  primaryObservationId: string
): InventorySourceObservation | null {
  const primary = observations.find((o) => o.observationId === primaryObservationId);
  const candidates = observations.filter(
    (o) => Boolean(o.photoUrl) && o.observationId !== primaryObservationId
  );
  if (candidates.length === 0) return null;

  let best = candidates[0];
  let bestScore = -Infinity;
  for (const obs of candidates) {
    let score = scoreObservationClarity(obs);
    // Prefer a genuinely different photo angle or explicit label closeup
    if (primary && obs.photoNumber !== primary.photoNumber) score += 20;
    if (obs.legibleLabelText && obs.legibleLabelText !== primary?.legibleLabelText) score += 25;
    if (obs.partialLabelFragment && obs.partialLabelFragment !== primary?.partialLabelFragment) {
      score += 15;
    }
    if (obs.suggestedCloseup) score += 6;
    if (score > bestScore) {
      bestScore = score;
      best = obs;
    }
  }

  return best;
}

function hasDistinctFeatureBox(obs: InventorySourceObservation): boolean {
  const fb = obs.featureBox2d;
  if (!fb) return false;
  const fw = fb.xmax - fb.xmin;
  const fh = fb.ymax - fb.ymin;
  if (fw <= 25 || fh <= 25) return false;
  if (!obs.box2d) return true;
  const b = obs.box2d;
  const delta =
    Math.abs(fb.xmin - b.xmin) +
    Math.abs(fb.ymin - b.ymin) +
    Math.abs(fb.xmax - b.xmax) +
    Math.abs(fb.ymax - b.ymax);
  return delta >= 40;
}

export function selectSecondCropTarget(
  observations: InventorySourceObservation[],
  primaryObservationId: string
): { obs: InventorySourceObservation; mode: 'feature' | 'angle'; reason: string } | null {
  const primary = observations.find((o) => o.observationId === primaryObservationId);
  const alternateObs = selectSecondBestObservation(observations, primaryObservationId);

  // If an alternate angle carries new legible label text, prioritize reading that label
  if (
    alternateObs &&
    alternateObs.legibleLabelText &&
    alternateObs.legibleLabelText !== primary?.legibleLabelText
  ) {
    return {
      obs: alternateObs,
      mode: 'angle',
      reason: `Alternate angle with label ("${alternateObs.legibleLabelText}")`,
    };
  }

  // Otherwise, prioritize a distinctive-feature crop (even on single-photo items like a ribbed gourd lamp base)
  if (primary && hasDistinctFeatureBox(primary)) {
    return {
      obs: primary,
      mode: 'feature',
      reason: primary.distinctiveFeature
        ? `Distinctive feature: ${primary.distinctiveFeature}`
        : 'Distinctive feature close-up',
    };
  }

  if (alternateObs && hasDistinctFeatureBox(alternateObs)) {
    return {
      obs: alternateObs,
      mode: 'feature',
      reason: alternateObs.distinctiveFeature
        ? `Distinctive feature: ${alternateObs.distinctiveFeature}`
        : 'Distinctive feature close-up',
    };
  }

  if (alternateObs && primary && alternateObs.photoNumber !== primary.photoNumber) {
    return {
      obs: alternateObs,
      mode: 'angle',
      reason: `Alternate view from Photo ${alternateObs.photoNumber}`,
    };
  }

  return null;
}

export function scoreVisionMatchStrength(res: VisionLookupResult | undefined): number {
  if (!res || res.status !== 'matched' || !res.candidateMatch) return 0;
  let score = 15;
  const topEntityScore = res.webEntities?.[0]?.score ?? 0;
  score += Math.round(topEntityScore * 25);
  if (res.matchingPages && res.matchingPages.length > 0) score += 15;
  if (res.sourceLink) score += 10;
  const words = res.candidateMatch.trim().split(/\s+/).filter(Boolean).length;
  if (words >= 2) score += 10;
  if (words >= 3) score += 5;
  return score;
}

function getCropRectForObservation(
  obs: InventorySourceObservation,
  cropMode: 'full' | 'feature' = 'full'
): NormalizedCropRect {
  const activeBox =
    cropMode === 'feature' && hasDistinctFeatureBox(obs) ? obs.featureBox2d : obs.box2d;

  if (activeBox) {
    const rawX = clamp(activeBox.xmin / 1000, 0, 0.96);
    const rawY = clamp(activeBox.ymin / 1000, 0, 0.96);
    const rawW = clamp((activeBox.xmax - activeBox.xmin) / 1000, 0.06, 1 - rawX);
    const rawH = clamp((activeBox.ymax - activeBox.ymin) / 1000, 0.06, 1 - rawY);

    const padX = rawW * 0.05;
    const padY = rawH * 0.05;
    const x = clamp(rawX - padX, 0, 0.94);
    const y = clamp(rawY - padY, 0, 0.94);
    const width = clamp(rawW + padX * 2, 0.06, 1 - x);
    const height = clamp(rawH + padY * 2, 0.06, 1 - y);
    return { x, y, width, height };
  }

  const loc = obs.whereAppears.toLowerCase();
  let x = 0.15;
  let y = 0.15;
  let width = 0.7;
  let height = 0.7;

  if (loc.includes('left')) {
    x = 0.02;
    width = 0.55;
  } else if (loc.includes('right')) {
    x = 0.43;
    width = 0.55;
  }

  if (loc.includes('top') || loc.includes('upper')) {
    y = 0.02;
    height = 0.55;
  } else if (loc.includes('bottom') || loc.includes('lower') || loc.includes('foreground')) {
    y = 0.4;
    height = 0.58;
  }

  return { x, y, width, height };
}

function loadImageWithTimeout(src: string, timeoutMs = 10000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Image proxy load timed out.'));
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error('Failed to load source photo via proxy.'));
    };
    img.src = src;
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function computeBytesHashHex(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below if subtle crypto is unavailable
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `fnv-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}-${bytes.length}`;
}

export async function cropObservationToJpegBase64(
  obs: InventorySourceObservation,
  cropMode: 'full' | 'feature' = 'full'
): Promise<{
  imageBase64: string;
  mimeType: 'image/jpeg';
  cropHash: string;
  previewDataUrl: string;
} | null> {
  if (!obs.photoUrl) return null;

  try {
    const isDirectLocal =
      obs.photoUrl.startsWith('blob:') ||
      obs.photoUrl.startsWith('data:') ||
      obs.photoUrl.startsWith('/');
    const imgSrc = isDirectLocal
      ? obs.photoUrl
      : `/api/photo-proxy?url=${encodeURIComponent(obs.photoUrl)}`;
    const imgEl = await loadImageWithTimeout(imgSrc, 10000);
    if (!imgEl.naturalWidth || !imgEl.naturalHeight) return null;

    const norm = getCropRectForObservation(obs, cropMode);
    const srcX = Math.round(clamp(norm.x, 0, 1) * imgEl.naturalWidth);
    const srcY = Math.round(clamp(norm.y, 0, 1) * imgEl.naturalHeight);
    const srcW = Math.max(
      16,
      Math.min(imgEl.naturalWidth - srcX, Math.round(norm.width * imgEl.naturalWidth))
    );
    const srcH = Math.max(
      16,
      Math.min(imgEl.naturalHeight - srcY, Math.round(norm.height * imgEl.naturalHeight))
    );

    const scale = Math.min(1, MAX_VISION_CROP_DIMENSION / Math.max(srcW, srcH));
    const outW = Math.max(16, Math.round(srcW * scale));
    const outH = Math.max(16, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(imgEl, srcX, srcY, srcW, srcH, 0, 0, outW, outH);

    const encodeBlob = (quality: number) =>
      new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
      });

    let blob = await encodeBlob(0.88);
    if (blob && blob.size > MAX_VISION_CROP_BYTES) {
      blob = await encodeBlob(0.72);
    }
    if (!blob || blob.size > MAX_VISION_CROP_BYTES) {
      return null;
    }

    const arrBuf = await blob.arrayBuffer();
    const cropHash = await computeBytesHashHex(arrBuf);
    const imageBase64 = arrayBufferToBase64(arrBuf);
    return {
      imageBase64,
      mimeType: 'image/jpeg',
      cropHash,
      previewDataUrl: `data:image/jpeg;base64,${imageBase64}`,
    };
  } catch {
    return null;
  }
}
