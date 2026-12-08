import 'dotenv/config';
import express from 'express';
import * as cheerio from 'cheerio';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AnalyzedPhotoItem,
  AnalyzedPhotoResult,
  AnalyzePhotosResponse,
  BoundingBox2D,
  BrandModelConfidence,
  ConfidenceLevel,
  ConsolidatedInventoryItem,
  CrossPhotoMatchConfidence,
  GalleryPhoto,
  ImportApiResponse,
  ImportedListing,
  InventorySourceObservation,
  ItemCompsResult,
  PhotoDeliveryStatus,
  ReconcileInventoryResponse,
  SearchSoldCompsCandidateInput,
  SearchSoldCompsResponse,
  SuggestVerificationResponse,
  VerificationGuidance,
  VisibleItemDetails,
  VisionLookupApiResponse,
  VisionLookupResult,
  VisionMatchingPage,
  VisionWebEntity,
} from './src/types.ts';
import { searchLiveCandidateComps } from './server-comps-search.ts';
import { sanitizeConsolidatedInventory } from './src/utils/inventoryRules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const imageCache = new Map<string, { mimeType: string; base64Data: string }>();
const MAX_VISION_CACHE_ENTRIES = 500;
const visionResultCache = new Map<string, Omit<VisionLookupResult, 'itemId' | 'photoNumber'>>();

const ALLOWED_HOSTS = new Set([
  'bid13.com',
  'www.bid13.com',
  'storagetreasures.com',
  'www.storagetreasures.com',
]);
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15000;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PHOTOS_PER_ANALYSIS = 30;
const SUPPORTED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const GEMINI_ANALYSIS_MODEL = 'gemini-3.1-flash-lite';
const VISION_ANNOTATE_URL = 'https://vision.googleapis.com/v1/images:annotate';
const MAX_VISION_LOOKUPS = 10;
const MAX_VISION_CROP_BYTES = 2 * 1024 * 1024;
const VISION_TIMEOUT_MS = 15000;

function validateListingUrl(rawInput: string): {
  valid: true;
  url: URL;
  hostType: 'bid13' | 'storagetreasures';
} | {
  valid: false;
  reason: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, reason: 'Please enter a listing URL.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, reason: 'URL exceeds the maximum allowed length of 2048 characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL format. Enter a complete HTTPS listing URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS URLs are accepted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'URLs containing embedded credentials are not allowed.' };
  }

  if (parsed.port !== '') {
    return { valid: false, reason: 'Custom ports are not allowed.' };
  }

  const hostname = parsed.hostname.toLowerCase();

  if (hostname === 'ibid4storage.com' || hostname.endsWith('.ibid4storage.com')) {
    return {
      valid: false,
      reason: 'Automatic import for iBid4Storage requires written permission. Please use Upload Photos.',
    };
  }

  if (!ALLOWED_HOSTS.has(hostname)) {
    return {
      valid: false,
      reason: 'Only listing URLs on Bid13 or StorageTreasures are supported for automatic import.',
    };
  }

  if (!parsed.pathname || parsed.pathname === '/') {
    return {
      valid: false,
      reason: 'Please provide a specific listing URL rather than the homepage.',
    };
  }

  parsed.hash = '';
  const hostType = hostname.includes('storagetreasures') ? 'storagetreasures' : 'bid13';
  return { valid: true, url: parsed, hostType };
}

async function fetchListingWithVerifiedRedirects(initialUrl: URL, hostType: 'bid13' | 'storagetreasures'): Promise<{
  response: Response;
  finalUrl: string;
}> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    const isRedirect =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;

    if (!isRedirect) {
      return { response, finalUrl: currentUrl.toString() };
    }

    const locationHeader = response.headers.get('location');
    if (!locationHeader) {
      return { response, finalUrl: currentUrl.toString() };
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(locationHeader, currentUrl);
    } catch {
      throw new Error('Upstream server returned an invalid redirect location.');
    }

    const nextHostname = nextUrl.hostname.toLowerCase();
    const isAllowedRedirect =
      hostType === 'storagetreasures'
        ? nextHostname === 'storagetreasures.com' || nextHostname.endsWith('.storagetreasures.com')
        : nextHostname === 'bid13.com' || nextHostname.endsWith('.bid13.com');

    if (!isAllowedRedirect) {
      throw new Error(`Blocked unsafe redirect outside domain scope (${nextHostname}).`);
    }

    currentUrl = nextUrl;
  }

  throw new Error('Too many redirects while fetching the listing.');
}

async function readResponseTextCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('Listing response exceeded the 5 MB safety limit.');
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function validateBid13ImageUrl(rawInput: string): { valid: true; url: URL } | { valid: false; reason: string } {
  const safe = sanitizeSafeHttpsUrl(rawInput);
  if (!safe) {
    return { valid: false, reason: 'Invalid or unsafe HTTPS image URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return { valid: false, reason: 'Malformed image URL.' };
  }
  if (parsed.username || parsed.password || parsed.port !== '') {
    return { valid: false, reason: 'Image URL contains disallowed credentials or port.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  const isBid13Domain = hostname === 'bid13.com' || hostname.endsWith('.bid13.com');
  const isStorageTreasuresDomain =
    hostname === 'storagetreasures.com' || hostname.endsWith('.storagetreasures.com');
  if (!isBid13Domain && !isStorageTreasuresDomain) {
    return { valid: false, reason: `Host "${hostname}" is not a supported Bid13 or StorageTreasures image host.` };
  }
  return { valid: true, url: parsed };
}

function inferImageMimeType(contentTypeHeader: string | null, urlPath: string): string | null {
  const rawType = (contentTypeHeader || '').split(';')[0].trim().toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (SUPPORTED_IMAGE_MIMES.has(rawType)) return rawType;

  if (!rawType || rawType === 'application/octet-stream') {
    const lowerPath = urlPath.toLowerCase();
    if (lowerPath.endsWith('.webp')) return 'image/webp';
    if (lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerPath.endsWith('.png')) return 'image/png';
    if (lowerPath.endsWith('.gif')) return 'image/gif';
  }
  return null;
}

async function readResponseBytesCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('Image exceeded the 10 MB size limit.');
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function fetchSingleBid13Image(
  photoNumber: number,
  rawUrl: string
): Promise<{
  delivery: PhotoDeliveryStatus;
  mimeType?: string;
  base64Data?: string;
}> {
  const validation = validateBid13ImageUrl(rawUrl);
  if (!validation.valid) {
    return {
      delivery: {
        photoNumber,
        url: rawUrl,
        status: 'failed',
        failureStage: 'image_download',
        error: validation.reason,
      },
    };
  }

  let currentUrl = validation.url;

  try {
    let response: Response | null = null;
    for (let hop = 0; hop <= 3; hop++) {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'image/webp,image/jpeg,image/png,image/*,*/*;q=0.8',
        },
      });

      const isRedirect =
        res.status === 301 ||
        res.status === 302 ||
        res.status === 303 ||
        res.status === 307 ||
        res.status === 308;

      if (!isRedirect) {
        response = res;
        break;
      }

      const loc = res.headers.get('location');
      if (!loc) {
        response = res;
        break;
      }

      const nextUrl = new URL(loc, currentUrl);
      const nextValidation = validateBid13ImageUrl(nextUrl.toString());
      if (!nextValidation.valid) {
        return {
          delivery: {
            photoNumber,
            url: rawUrl,
            status: 'failed',
            failureStage: 'image_download',
            error: `Blocked redirect outside allowed image host (${nextUrl.hostname}).`,
          },
        };
      }
      currentUrl = nextValidation.url;
    }

    if (!response) {
      return {
        delivery: {
          photoNumber,
          url: rawUrl,
          status: 'failed',
          failureStage: 'image_download',
          error: 'Too many redirects fetching image.',
        },
      };
    }

    if (!response.ok) {
      return {
        delivery: {
          photoNumber,
          url: rawUrl,
          status: 'failed',
          failureStage: 'image_download',
          httpStatus: response.status,
          error: `Image host returned HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`,
        },
      };
    }

    const mimeType = inferImageMimeType(response.headers.get('content-type'), currentUrl.pathname);
    if (!mimeType) {
      return {
        delivery: {
          photoNumber,
          url: rawUrl,
          status: 'failed',
          failureStage: 'image_download',
          httpStatus: response.status,
          error: `Unsupported image content-type (${response.headers.get('content-type') || 'unknown'}).`,
        },
      };
    }

    const bytes = await readResponseBytesCapped(response, MAX_IMAGE_BYTES);
    if (bytes.byteLength === 0) {
      return {
        delivery: {
          photoNumber,
          url: rawUrl,
          status: 'failed',
          failureStage: 'image_download',
          httpStatus: response.status,
          error: 'Image file was empty.',
        },
      };
    }

    const base64Data = Buffer.from(bytes).toString('base64');
    imageCache.set(rawUrl, { mimeType, base64Data });

    return {
      delivery: {
        photoNumber,
        url: rawUrl,
        status: 'sent',
        mimeType,
        sizeBytes: bytes.byteLength,
        httpStatus: response.status,
      },
      mimeType,
      base64Data,
    };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Timed out fetching image (12s limit).'
        : err instanceof Error
          ? err.message
          : 'Failed to download image.';
    return {
      delivery: {
        photoNumber,
        url: rawUrl,
        status: 'failed',
        failureStage: 'image_download',
        error: message,
      },
    };
  }
}

function extractStorageTreasuresAuctionId(finalUrl: string, pageProps: Record<string, unknown>): string {
  const rawId =
    pageProps.auction_id ??
    (pageProps.auction as Record<string, unknown> | undefined)?.auction_id ??
    (pageProps.auction as Record<string, unknown> | undefined)?.id ??
    (pageProps.unit as Record<string, unknown> | undefined)?.id;
  if (typeof rawId === 'string' || typeof rawId === 'number') {
    const str = String(rawId).trim();
    if (/^\d+$/.test(str)) return str;
  }
  try {
    const parsed = new URL(finalUrl);
    const segments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    const last = segments[segments.length - 1] || '';
    if (segments[0]?.toLowerCase() === 'auctions' && segments.length >= 3 && /^\d+$/.test(last)) {
      return last;
    }
  } catch {
    // ignore
  }
  return '';
}

function isStorageTreasuresBlockedOrLogoImage(url: string): boolean {
  const lower = url.toLowerCase();
  return /placeholder|loading|avatar|logo|banner|icon|sprite|transparent|spacer|\/static\/images\//i.test(lower);
}

function addStorageTreasuresPhoto(
  photos: GalleryPhoto[],
  seenPhotoUrls: Set<string>,
  seenImageIds: Set<string>,
  rawUrl: unknown,
  baseUrl: string,
  imageId?: string,
  thumbnailUrl?: unknown
): void {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
  let candidate = rawUrl.trim();
  try {
    candidate = new URL(candidate, baseUrl).toString();
  } catch {
    return;
  }
  const safe = sanitizeSafeHttpsUrl(candidate);
  if (!safe) return;
  let host = '';
  try {
    host = new URL(safe).hostname.toLowerCase();
  } catch {
    return;
  }
  if (host !== 'storagetreasures.com' && !host.endsWith('.storagetreasures.com')) {
    return;
  }
  if (isStorageTreasuresBlockedOrLogoImage(safe)) return;
  if (seenPhotoUrls.has(safe)) return;
  if (imageId && seenImageIds.has(imageId)) return;

  seenPhotoUrls.add(safe);
  if (imageId) seenImageIds.add(imageId);

  let safeThumb: string | undefined;
  if (typeof thumbnailUrl === 'string' && thumbnailUrl.trim()) {
    const tSafe = sanitizeSafeHttpsUrl(thumbnailUrl.trim());
    if (tSafe && !isStorageTreasuresBlockedOrLogoImage(tSafe)) {
      safeThumb = tSafe;
    }
  }

  photos.push({
    id: imageId ? `st-photo-${imageId}` : `st-photo-${photos.length + 1}`,
    url: safe,
    ...(safeThumb && safeThumb !== safe ? { thumbnailUrl: safeThumb } : {}),
  });
}

async function resolveStorageTreasuresListing(
  html: string,
  sourceUrl: string,
  finalUrl: string,
  httpStatus: number,
  httpStatusText: string
): Promise<{ listing: ImportedListing | null; accessChallenge?: string }> {
  const $ = cheerio.load(html);
  const pageTitle = cleanText($('title').first().text());
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);

  const hasChallengeMarker =
    !nextDataMatch &&
    (/just a moment\.\.\.|attention required|verify you are human|access denied/i.test(pageTitle) ||
      $('#cf-challenge-running, .cf-browser-verification, #challenge-form').length > 0);
  if (hasChallengeMarker) {
    return {
      listing: null,
      accessChallenge: `Access challenge encountered on StorageTreasures (Page Title: "${pageTitle || 'Challenge'}"). Please use Upload Photos Manually.`,
    };
  }

  let unitName = '';
  let auctionId = '';
  let facilityName = '';
  let location = '';
  let size = '';
  let bidShown = '';
  let bidLabel = 'Current Bid';
  let deposit = 'Not specified';
  let salesTax = 'Not specified';
  let buyersPremium = 'Not specified';
  let cleanoutTerms = 'Not specified';
  let exclusions = 'None listed';
  let notes = '';
  const photos: GalleryPhoto[] = [];
  const seenPhotoUrls = new Set<string>();
  const seenImageIds = new Set<string>();

  let apiEndPoint = '';
  let apiKey = '';
  let pageDataTitle = '';

  if (nextDataMatch) {
    try {
      const data = JSON.parse(nextDataMatch[1]) as Record<string, unknown>;
      const props = (data?.props as Record<string, unknown> | undefined) || {};
      const pageProps = (props.pageProps as Record<string, unknown> | undefined) || {};
      const pageData =
        (pageProps.pageData as Record<string, unknown> | undefined) ||
        (props.pageData as Record<string, unknown> | undefined) ||
        {};
      pageDataTitle = cleanText(String(pageData.h1 || pageData.title || ''));
      auctionId = extractStorageTreasuresAuctionId(finalUrl, pageProps);

      if (typeof props.appConfig === 'string' && props.appConfig.trim()) {
        try {
          const decodedCfg = JSON.parse(
            Buffer.from(props.appConfig, 'base64').toString('utf-8')
          ) as Record<string, unknown>;
          const safeEndpoint = sanitizeSafeHttpsUrl(decodedCfg.apiEndPoint);
          if (safeEndpoint) {
            const epHost = new URL(safeEndpoint).hostname.toLowerCase();
            if (epHost === 'storagetreasures.com' || epHost.endsWith('.storagetreasures.com')) {
              apiEndPoint = safeEndpoint.replace(/\/+$/, '');
            }
          }
          if (typeof decodedCfg.apiKey === 'string' && decodedCfg.apiKey.trim()) {
            apiKey = decodedCfg.apiKey.trim();
          }
        } catch {
          // ignore malformed appConfig
        }
      }

      const embeddedAuction = (pageProps.auction || pageProps.unit || pageProps.listing || {}) as Record<
        string,
        unknown
      >;
      if (embeddedAuction && typeof embeddedAuction === 'object') {
        if (embeddedAuction.unit_number) {
          unitName = `Unit ${cleanText(String(embeddedAuction.unit_number))}`;
        } else if (embeddedAuction.name || embeddedAuction.title) {
          unitName = cleanText(String(embeddedAuction.name || embeddedAuction.title));
        }
        const rawImages = embeddedAuction.images || embeddedAuction.photos || embeddedAuction.gallery;
        if (Array.isArray(rawImages)) {
          for (const imgObj of rawImages) {
            if (typeof imgObj === 'string') {
              addStorageTreasuresPhoto(photos, seenPhotoUrls, seenImageIds, imgObj, finalUrl);
            } else if (imgObj && typeof imgObj === 'object') {
              const imgRec = imgObj as Record<string, unknown>;
              const imgAuctionId = imgRec.auction_id ? String(imgRec.auction_id).trim() : '';
              if (auctionId && imgAuctionId && imgAuctionId !== auctionId) continue;
              const imgId = imgRec.image_id ? String(imgRec.image_id).trim() : undefined;
              const bestUrl =
                imgRec.image_path_large ||
                imgRec.image_path_giant ||
                imgRec.image_path ||
                imgRec.url ||
                imgRec.image_url ||
                imgRec.full;
              addStorageTreasuresPhoto(
                photos,
                seenPhotoUrls,
                seenImageIds,
                bestUrl,
                finalUrl,
                imgId,
                imgRec.image_path
              );
            }
          }
        }
      }
    } catch {
      // ignore __NEXT_DATA__ parse failure
    }
  }

  // StorageTreasures auction pages load unit gallery photos client-side from their public API
  if (photos.length === 0 && auctionId && apiEndPoint) {
    try {
      const apiUrl = `${apiEndPoint}/auctions/${encodeURIComponent(auctionId)}`;
      const headers: Record<string, string> = {
        Accept: 'application/json',
        Origin: 'https://www.storagetreasures.com',
        Referer: 'https://www.storagetreasures.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      };
      if (apiKey) {
        headers['x-api-key'] = apiKey;
      }

      const apiResponse = await fetch(apiUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers,
      });

      if (apiResponse.status === 401 || apiResponse.status === 403 || apiResponse.status === 429) {
        return {
          listing: null,
          accessChallenge: `Access challenge encountered when loading StorageTreasures auction #${auctionId} (HTTP ${apiResponse.status}). Please use Upload Photos Manually.`,
        };
      }

      if (apiResponse.ok) {
        const apiText = await readResponseTextCapped(apiResponse, MAX_HTML_BYTES);
        const apiJson = JSON.parse(apiText) as {
          auction?: Record<string, unknown>;
          facility?: Record<string, unknown>;
        };
        const apiAuction = apiJson?.auction;
        const apiFacility = apiJson?.facility;

        if (apiAuction && (!apiAuction.auction_id || String(apiAuction.auction_id) === auctionId)) {
          if (apiAuction.unit_number) {
            unitName = `Unit ${cleanText(String(apiAuction.unit_number))}`;
          } else if (pageDataTitle) {
            unitName = `${pageDataTitle} (#${auctionId})`;
          } else {
            unitName = `Auction #${auctionId}`;
          }

          const rawFacilityName =
            apiFacility?.facility_name ||
            (apiAuction.facility as Record<string, unknown> | undefined)?.facility_name ||
            apiAuction.facility_name;
          if (rawFacilityName) {
            facilityName = cleanText(String(rawFacilityName));
          }

          const addrParts = [
            apiAuction.address || apiFacility?.address,
            apiAuction.city || apiFacility?.city,
            apiAuction.state || apiFacility?.state_code || apiFacility?.state,
            apiAuction.zipcode || apiFacility?.zipcode,
          ]
            .map((part) => (part ? cleanText(String(part)) : ''))
            .filter(Boolean);
          if (addrParts.length > 0) {
            location = addrParts.join(', ');
          }

          if (apiAuction.unit_size) {
            size = cleanText(String(apiAuction.unit_size));
          } else if (apiAuction.unit_width && apiAuction.unit_length) {
            size = `${cleanText(String(apiAuction.unit_width))} x ${cleanText(String(apiAuction.unit_length))}`;
          }

          const currentBidObj = apiAuction.current_bid as { formatted?: string; amount?: number } | undefined;
          const initialBidObj = apiAuction.initial_bid as { formatted?: string; amount?: number } | undefined;
          if (currentBidObj?.formatted) {
            bidLabel = 'Current Bid';
            bidShown = cleanText(String(currentBidObj.formatted));
          } else if (typeof currentBidObj?.amount === 'number') {
            bidLabel = 'Current Bid';
            bidShown = `$${currentBidObj.amount}`;
          } else if (initialBidObj?.formatted) {
            bidLabel = 'Starting Bid';
            bidShown = cleanText(String(initialBidObj.formatted));
          }

          const depositObj = apiAuction.cleaning_deposit as { formatted?: string; amount?: number } | undefined;
          const cleaningFeeObj = apiAuction.cleaning_fee as { formatted?: string; amount?: number } | number | null | undefined;
          if (depositObj?.formatted) {
            deposit = cleanText(String(depositObj.formatted));
          } else if (typeof depositObj?.amount === 'number') {
            deposit = `$${depositObj.amount}`;
          } else if (typeof cleaningFeeObj === 'number') {
            deposit = `$${cleaningFeeObj}`;
          }

          if (typeof apiAuction.sales_tax === 'number' || typeof apiAuction.sales_tax === 'string') {
            const taxStr = cleanText(String(apiAuction.sales_tax));
            if (taxStr) salesTax = taxStr.endsWith('%') ? taxStr : `${taxStr}%`;
          }

          const rawBp =
            apiAuction.buyers_premium ??
            apiAuction.buyer_premium ??
            apiAuction.buyers_premium_percent ??
            apiAuction.buyer_premium_percent ??
            apiAuction.premium;
          if (typeof rawBp === 'number' && Number.isFinite(rawBp) && rawBp >= 0) {
            buyersPremium = `${rawBp}%`;
          } else if (typeof rawBp === 'string' && cleanText(rawBp)) {
            const bpStr = cleanText(rawBp);
            buyersPremium = bpStr.includes('%') || !/^\d+(\.\d+)?$/.test(bpStr) ? bpStr : `${bpStr}%`;
          } else if (rawBp && typeof rawBp === 'object') {
            const bpObj = rawBp as { formatted?: string; amount?: number; percent?: number; rate?: number };
            if (bpObj.formatted) buyersPremium = cleanText(String(bpObj.formatted));
            else if (typeof bpObj.percent === 'number') buyersPremium = `${bpObj.percent}%`;
            else if (typeof bpObj.rate === 'number') buyersPremium = `${bpObj.rate}%`;
            else if (typeof bpObj.amount === 'number') buyersPremium = `${bpObj.amount}%`;
          }

          if (apiAuction.cleanout_time) {
            const cleanStr = cleanText(String(apiAuction.cleanout_time));
            cleanoutTerms = /^\d+$/.test(cleanStr) ? `${cleanStr} hours` : cleanStr;
          }

          const unitAdditional = typeof apiAuction.unit_additional === 'string' ? apiAuction.unit_additional : '';
          if (buyersPremium === 'Not specified' && unitAdditional) {
            const bpTextMatch =
              unitAdditional.match(/(\d+(?:\.\d+)?)\s*%\s*(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium)/i) ||
              unitAdditional.match(/(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium)\s*(?::|is|of)?\s*(\d+(?:\.\d+)?)\s*%/i);
            if (bpTextMatch) {
              buyersPremium = `${bpTextMatch[1]}%`;
            }
          }
          const exclusionLines = unitAdditional
            .split(/\r?\n/)
            .map((line) => cleanText(line))
            .filter((line) =>
              /\b(not included|excluded|exclusion|prohibited|firearms|personal items|legal\/medical)\b/i.test(line)
            );
          if (exclusionLines.length > 0) {
            exclusions = exclusionLines.slice(0, 3).join(' ');
          }

          const contentsStr =
            typeof apiAuction.unit_contents === 'string'
              ? cleanText(apiAuction.unit_contents.replace(/\r?\n+/g, ', '))
              : '';
          const summaryNotes: string[] = [];
          if (contentsStr) summaryNotes.push(`Listed contents: ${contentsStr}`);
          if (unitAdditional) summaryNotes.push(cleanText(unitAdditional).slice(0, 420));
          notes = summaryNotes.join(' · ');

          if (Array.isArray(apiAuction.images)) {
            for (const imgEntry of apiAuction.images) {
              if (!imgEntry || typeof imgEntry !== 'object') continue;
              const imgRec = imgEntry as Record<string, unknown>;
              const imgAuctionId = imgRec.auction_id ? String(imgRec.auction_id).trim() : '';
              if (imgAuctionId && imgAuctionId !== auctionId) continue;
              const imgId = imgRec.image_id ? String(imgRec.image_id).trim() : undefined;
              const candidateUrls = [
                imgRec.image_path_large,
                imgRec.image_path_giant,
                imgRec.image_path,
              ];
              for (const candidate of candidateUrls) {
                const beforeLen = photos.length;
                addStorageTreasuresPhoto(
                  photos,
                  seenPhotoUrls,
                  seenImageIds,
                  candidate,
                  finalUrl,
                  imgId,
                  imgRec.image_path
                );
                if (photos.length > beforeLen) break;
              }
            }
          }
        }
      }
    } catch {
      // Fall through to DOM fallback if public API request fails
    }
  }

  if (photos.length === 0) {
    const selectors = [
      'img[src*="media.st-"]',
      '.auction-gallery img',
      '.unit-images img',
      '.carousel img',
    ];
    $(selectors.join(', ')).each((_, img) => {
      const src = $(img).attr('src') || $(img).attr('data-src') || $(img).attr('data-lazy-src');
      if (!src) return;
      addStorageTreasuresPhoto(photos, seenPhotoUrls, seenImageIds, src, finalUrl);
    });
  }

  if (!unitName) {
    unitName =
      cleanText($('h1').first().text()) ||
      pageDataTitle ||
      pageTitle ||
      'StorageTreasures Unit';
  }

  if (!unitName) {
    return { listing: null };
  }

  return {
    listing: {
      sourceUrl,
      finalUrl,
      httpStatus,
      httpStatusText,
      auctionId: auctionId || 'ST-AUCTION',
      unitName,
      facilityName: facilityName || 'StorageTreasures Facility',
      location: location || 'Not specified',
      size: size || 'Not specified',
      bidShown: bidShown || 'Not specified',
      bidLabel,
      deposit,
      salesTax,
      buyersPremium,
      cleanoutTerms,
      exclusions,
      notes,
      galleryLinksCount: photos.length,
      photos,
      importedAt: new Date().toISOString(),
    },
  };
}

function parseBid13ListingHtml(
  html: string,
  sourceUrl: string,
  finalUrl: string,
  httpStatus: number,
  httpStatusText: string
): ImportedListing | null {
  const $ = cheerio.load(html);

  const rawH1 = cleanText($('h1').first().text());
  const rawTitle = cleanText($('title').first().text());
  const titleHead = rawTitle.split('|')[0]?.trim() || '';
  const unitName = rawH1 || titleHead || '';

  const facilityField = cleanText(
    $('.field--name-field-storage-facility').first().text()
  );

  const detailMap = new Map<string, string>();
  $('.unit-info-detail').each((_, el) => {
    const fullText = cleanText($(el).text());
    const strongLabel = cleanText($(el).find('strong').first().text());
    let key = strongLabel.replace(/:$/, '').toLowerCase();
    let val = '';

    if (strongLabel && fullText.toLowerCase().startsWith(strongLabel.toLowerCase())) {
      val = fullText.slice(strongLabel.length).replace(/^:\s*/, '').trim();
    } else {
      const colonIdx = fullText.indexOf(':');
      if (colonIdx > 0) {
        key = fullText.slice(0, colonIdx).trim().toLowerCase();
        val = fullText.slice(colonIdx + 1).trim();
      }
    }

    if (key && val) {
      detailMap.set(key, val);
    }
  });

  if (detailMap.size === 0) {
    $('tr').each((_, row) => {
      const cells = $(row).find('th, td');
      if (cells.length >= 2) {
        const k = cleanText($(cells[0]).text()).replace(/:$/, '').toLowerCase();
        const v = cleanText($(cells[1]).text());
        if (k && v) detailMap.set(k, v);
      }
    });
    $('dt').each((_, dt) => {
      const k = cleanText($(dt).text()).replace(/:$/, '').toLowerCase();
      const v = cleanText($(dt).next('dd').text());
      if (k && v) detailMap.set(k, v);
    });
  }

  const auctionId = detailMap.get('auction id') || '';
  const size =
    detailMap.get('unit size') ||
    detailMap.get('size') ||
    detailMap.get('dimensions') ||
    '';

  const bidAmountEl = cleanText($('#high-bid-amount').first().text());
  const bidLabelEl = cleanText($('.bid-section .auction-info-label').first().text());
  const bidShown =
    bidAmountEl ||
    detailMap.get('current bid') ||
    detailMap.get('starting bid') ||
    detailMap.get('winning bid') ||
    '';
  const bidLabel = bidLabelEl || 'Bid Shown';

  let deposit =
    detailMap.get('deposit') ||
    detailMap.get('cleaning deposit') ||
    detailMap.get('security deposit') ||
    '';

  let salesTax =
    detailMap.get('sales tax') ||
    detailMap.get('tax') ||
    detailMap.get('tax rate') ||
    '';

  let buyersPremium =
    detailMap.get("buyer's premium") ||
    detailMap.get('buyers premium') ||
    detailMap.get('buyer premium') ||
    detailMap.get('premium') ||
    '';

  const cleanoutSummary =
    detailMap.get('cleanout time') ||
    detailMap.get('cleanout') ||
    detailMap.get('clean-out time') ||
    detailMap.get('pickup timeline') ||
    '';

  const location = detailMap.get('location') || '';
  const facilityName =
    facilityField ||
    detailMap.get('website') ||
    detailMap.get('facility') ||
    '';

  let additionalNotes = '';
  const termsParagraphs: string[] = [];
  let explicitExclusionsBlock = '';

  $('.block-title').each((_, titleEl) => {
    const heading = cleanText($(titleEl).text()).toLowerCase();
    const descEl = $(titleEl).nextAll('.description').first();
    const fallbackEl = descEl.length > 0 ? descEl : $(titleEl).parent().find('.description').first();

    if (heading.includes('additional notes')) {
      const noteText = cleanText(fallbackEl.text());
      if (noteText) additionalNotes = noteText;
    } else if (heading.includes('terms and conditions')) {
      fallbackEl.find('p').each((__, p) => {
        const pText = cleanText($(p).text()).replace(/\.([A-Z])/g, '. $1');
        if (pText) termsParagraphs.push(pText);
      });
      if (termsParagraphs.length === 0) {
        const rawDesc = cleanText(fallbackEl.text()).replace(/\.([A-Z])/g, '. $1');
        if (rawDesc) termsParagraphs.push(rawDesc);
      }
    } else if (heading.includes('exclusion')) {
      const exclText = cleanText(
        fallbackEl.length > 0
          ? fallbackEl.text()
          : $(titleEl).parent().find('.field__item, p').text()
      );
      if (exclText) explicitExclusionsBlock = exclText;
    }
  });

  if (!deposit && termsParagraphs.length > 0) {
    for (const p of termsParagraphs) {
      const m = p.match(/(\$[\d,.]+(?:\s+refundable)?\s+cleaning\s+deposit)/i);
      if (m) {
        deposit = m[1];
        break;
      }
    }
  }

  if (!salesTax && termsParagraphs.length > 0) {
    for (const p of termsParagraphs) {
      const m = p.match(/sales\s+tax[:\s]+([\d.]+%|\$[\d,.]+|none|exempt|included)/i);
      if (m) {
        salesTax = m[1];
        break;
      }
    }
  }

  if (!buyersPremium) {
    for (const srcText of [additionalNotes, ...termsParagraphs]) {
      if (!srcText) continue;
      const m =
        srcText.match(/(\d+(?:\.\d+)?)\s*%\s*(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium|bp)\b/i) ||
        srcText.match(/(?:buyer['’]?s?\s*premium|buyers['’]?\s*premium)\s*(?::|is|of)?\s*(\d+(?:\.\d+)?)\s*%/i);
      if (m) {
        buyersPremium = `${m[1]}%`;
        break;
      }
    }
  }

  const cleanoutParts: string[] = [];
  if (cleanoutSummary) {
    cleanoutParts.push(`Cleanout Time: ${cleanoutSummary}`);
  }
  for (const p of termsParagraphs) {
    if (
      /pickup timeline|empty|emptied|cleanout|clean-out|office hours|appointment/i.test(p) &&
      !p.toLowerCase().startsWith('note: all terms listed below')
    ) {
      cleanoutParts.push(p);
    }
  }
  const cleanoutTerms = cleanoutParts.join(' — ');

  const exclusionCandidates: string[] = [];
  const detailExcl =
    detailMap.get('exclusions') ||
    detailMap.get('excluded') ||
    detailMap.get('excluded items') ||
    detailMap.get('unit exclusions');
  if (detailExcl) exclusionCandidates.push(detailExcl);
  if (explicitExclusionsBlock) exclusionCandidates.push(explicitExclusionsBlock);

  const dedicatedExclEl = cleanText(
    $('[class*="field-exclusions"], [class*="field--name-field-exclusions"]').text()
  );
  if (dedicatedExclEl) exclusionCandidates.push(dedicatedExclEl);

  for (const source of [additionalNotes, ...termsParagraphs]) {
    if (!source) continue;
    const sentences = source.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      if (/\b(exclud\w*|not included|does not include|exempt\w*|prohibited)\b/i.test(s)) {
        if (!exclusionCandidates.includes(s)) {
          exclusionCandidates.push(s.trim());
        }
      }
    }
  }

  const exclusions =
    exclusionCandidates.length > 0
      ? [...new Set(exclusionCandidates)].join(' ')
      : '';

  const photos: GalleryPhoto[] = [];
  const seenPhotoUrls = new Set<string>();

  const galleryAnchors = $(
    '#auction-gallery a[href], .thumbnails-wrapper a[href], .item-gallery a[href], .auction-images a[href], .lot-images a[href], .carousel a[href], a[href*="/storage/"], a[href*="/auctions/"], a[href*="/lots/"], a[href*="image"], a[href*="photo"]'
  );
  galleryAnchors.each((idx, anchor) => {
    const rawHref = $(anchor).attr('href')?.trim();
    if (!rawHref) return;

    let resolvedUrl: URL;
    try {
      resolvedUrl = new URL(rawHref, finalUrl);
    } catch {
      return;
    }

    if (resolvedUrl.protocol !== 'https:') return;
    const hrefStr = resolvedUrl.toString();
    if (/\.(mp4|m3u8|webm)(\?|$)/i.test(hrefStr)) return;
    if (!/\.(webp|jpe?g|png|gif|avif)(\?|$)/i.test(hrefStr) && !hrefStr.includes('/images/')) {
      return;
    }

    if (seenPhotoUrls.has(hrefStr)) return;
    seenPhotoUrls.add(hrefStr);

    const thumbAttr = $(anchor).find('img').first().attr('src')?.trim();
    let thumbnailUrl: string | undefined;
    if (thumbAttr) {
      try {
        const resolvedThumb = new URL(thumbAttr, finalUrl);
        if (resolvedThumb.protocol === 'https:') {
          thumbnailUrl = resolvedThumb.toString();
        }
      } catch {
        thumbnailUrl = undefined;
      }
    }

    const widthAttr = Number($(anchor).attr('data-width'));
    const heightAttr = Number($(anchor).attr('data-height'));

    photos.push({
      id: `photo-${idx + 1}`,
      url: hrefStr,
      thumbnailUrl,
      width: Number.isFinite(widthAttr) && widthAttr > 0 ? widthAttr : undefined,
      height: Number.isFinite(heightAttr) && heightAttr > 0 ? heightAttr : undefined,
    });
  });

  if (photos.length === 0) {
    $(
      '#auction-gallery img[src], .thumbnails-wrapper img[src], .item-gallery img[src], .auction-images img[src], .lot-images img[src], .carousel img[src], img[src*="/storage/"], img[src*="/auctions/"], img[src*="/lots/"], img[src*="/images/"]'
    ).each((idx, img) => {
      const rawSrc = $(img).attr('src')?.trim();
      if (!rawSrc) return;
      let resolvedUrl: URL;
      try {
        resolvedUrl = new URL(rawSrc, finalUrl);
      } catch {
        return;
      }
      if (resolvedUrl.protocol !== 'https:') return;
      const srcStr = resolvedUrl.toString();
      if (/thumbnail_vertical/i.test(srcStr)) return;
      if (seenPhotoUrls.has(srcStr)) return;
      seenPhotoUrls.add(srcStr);

      photos.push({
        id: `photo-${idx + 1}`,
        url: srcStr,
      });
    });
  }

  const hasListingSignals =
    Boolean(auctionId) ||
    Boolean(size) ||
    Boolean(bidAmountEl) ||
    detailMap.size > 0 ||
    photos.length > 0;

  if (!hasListingSignals) {
    return null;
  }

  return {
    sourceUrl,
    finalUrl,
    httpStatus,
    httpStatusText,
    auctionId,
    unitName: unitName || 'Unnamed Unit',
    facilityName: facilityName || 'Not specified',
    location: location || 'Not specified',
    size: size || 'Not specified',
    bidShown: bidShown || 'Not specified',
    bidLabel,
    deposit: deposit || 'Not specified',
    salesTax: salesTax || 'Not specified',
    buyersPremium: buyersPremium || 'Not specified',
    cleanoutTerms: cleanoutTerms || 'Not specified',
    exclusions: exclusions || 'None listed',
    notes: additionalNotes,
    galleryLinksCount: photos.length,
    photos,
    importedAt: new Date().toISOString(),
  };
}

function normalizeConfidenceLevel(raw: unknown): ConfidenceLevel {
  const val = String(raw || 'low').toLowerCase().trim();
  if (val === 'high' || val === 'medium' || val === 'low') return val;
  return 'low';
}

function normalizeBrandModelValue(raw: unknown): string {
  const cleaned = cleanText(typeof raw === 'string' ? raw : '');
  if (!cleaned) return 'Unknown';
  const lower = cleaned.toLowerCase();
  if (
    lower === 'unknown' ||
    lower === 'n/a' ||
    lower === 'na' ||
    lower === 'none' ||
    lower === 'unreadable' ||
    lower === 'not readable' ||
    lower === 'not visible' ||
    lower === 'illegible' ||
    lower === 'undetermined'
  ) {
    return 'Unknown';
  }
  return cleaned;
}

function normalizeBrandModelConfidence(raw: unknown, resolvedValue: string): BrandModelConfidence {
  if (resolvedValue === 'Unknown') return 'none';
  const val = String(raw || 'low').toLowerCase().trim();
  if (val === 'high' || val === 'medium' || val === 'low' || val === 'none') return val;
  return 'low';
}

function normalizeCrossPhotoMatchConfidence(raw: unknown, obsCount: number): CrossPhotoMatchConfidence {
  if (obsCount <= 1) return 'single';
  const val = String(raw || 'medium').toLowerCase().trim();
  if (val === 'high' || val === 'medium' || val === 'low' || val === 'single') return val;
  return 'medium';
}

function normalizeOptionalText(raw: unknown): string {
  const cleaned = cleanText(typeof raw === 'string' ? raw : '');
  const lower = cleaned.toLowerCase();
  if (!cleaned || lower === 'none' || lower === 'n/a' || lower === 'na') {
    return '';
  }
  return cleaned;
}

function extractGeminiErrorDetails(err: unknown): {
  message: string;
  geminiHttpStatus?: number;
  geminiUpstreamStatus: string;
} {
  const errName = err instanceof Error ? err.name : '';
  const rawMessage =
    err instanceof Error ? err.message : 'Gemini API request failed.';
  let message = rawMessage;
  let geminiHttpStatus: number | undefined;
  let geminiUpstreamStatus = 'Error';

  if (errName === 'TimeoutError' || errName === 'AbortError') {
    geminiUpstreamStatus = 'Timeout';
    message = 'Gemini request timed out after 90s.';
  }

  const sdkStatus = (err as { status?: unknown })?.status;
  if (typeof sdkStatus === 'number') {
    geminiHttpStatus = sdkStatus;
    geminiUpstreamStatus = String(sdkStatus);
  }

  try {
    const parsedErr = JSON.parse(rawMessage) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsedErr?.error) {
      const codeNum = parsedErr.error.code;
      const statusStr = parsedErr.error.status?.trim();
      if (typeof codeNum === 'number') {
        geminiHttpStatus = codeNum;
      }
      if (codeNum && statusStr) {
        geminiUpstreamStatus = `${codeNum} ${statusStr}`;
      } else if (codeNum) {
        geminiUpstreamStatus = String(codeNum);
      } else if (statusStr) {
        geminiUpstreamStatus = statusStr;
      }
      if (parsedErr.error.message) {
        const suffix =
          codeNum && statusStr
            ? ` (${codeNum} ${statusStr})`
            : codeNum
              ? ` (${codeNum})`
              : statusStr
                ? ` (${statusStr})`
                : '';
        message = `${parsedErr.error.message}${suffix}`;
      }
    }
  } catch {
    const match = rawMessage.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
    if (match) {
      geminiHttpStatus = Number(match[1]);
      geminiUpstreamStatus =
        match[1] === '503'
          ? '503 UNAVAILABLE'
          : match[1] === '429'
            ? '429 RESOURCE_EXHAUSTED'
            : match[1];
    }
  }

  if (geminiHttpStatus === 429 && !message.includes(GEMINI_ANALYSIS_MODEL)) {
    message = `[Model: ${GEMINI_ANALYSIS_MODEL}] ${message}`;
  }

  return { message, geminiHttpStatus, geminiUpstreamStatus };
}

const GENERIC_VISION_ENTITIES = new Set([
  'product',
  'appliance',
  'home appliance',
  'major appliance',
  'furniture',
  'rectangle',
  'square',
  'material property',
  'font',
  'wood',
  'metal',
  'plastic',
  'glass',
  'ceramic',
  'pottery',
  'porcelain',
  'yellow',
  'white',
  'black',
  'grey',
  'gray',
  'silver',
  'brown',
  'room',
  'floor',
  'wall',
  'door',
  'box',
  'storage',
  'household supply',
  'lamp',
  'table lamp',
  'lampshade',
  'light fixture',
  'lighting',
  'chair',
  'dining chair',
  'armchair',
  'stool',
  'table',
  'desk',
  'dresser',
  'cabinet',
  'shelf',
  'home decor',
  'interior design',
  'artifact',
]);

const NOISY_VISION_IMAGE_HOSTS = [
  'lookaside.fbsbx.com',
  'dmcdn.net',
  'fbcdn.net',
  'fbsbx.com',
];

function isNoisyImageHost(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return NOISY_VISION_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function normalizeVisibleDetails(raw: unknown): VisibleItemDetails | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const primaryShapeStyle = normalizeOptionalText(obj.primaryShapeStyle);
  const primaryColorFinish = normalizeOptionalText(obj.primaryColorFinish);
  const secondaryDetails = normalizeOptionalText(obj.secondaryDetails);
  const styleEraCue = normalizeOptionalText(obj.styleEraCue);
  const replaceablePartsNote = normalizeOptionalText(obj.replaceablePartsNote);

  if (
    !primaryShapeStyle &&
    !primaryColorFinish &&
    !secondaryDetails &&
    !styleEraCue &&
    !replaceablePartsNote
  ) {
    return undefined;
  }

  return {
    primaryShapeStyle: primaryShapeStyle || undefined,
    primaryColorFinish: primaryColorFinish || undefined,
    secondaryDetails: secondaryDetails || undefined,
    styleEraCue: styleEraCue || undefined,
    replaceablePartsNote: replaceablePartsNote || undefined,
  };
}

function validateInlinePhotoUpload(
  rawDataUrlOrBase64: unknown,
  rawMimeType: unknown
): { valid: true; mimeType: string; base64Data: string; sizeBytes: number } | { valid: false; reason: string } {
  if (typeof rawDataUrlOrBase64 !== 'string' || !rawDataUrlOrBase64.trim()) {
    return { valid: false, reason: 'Missing uploaded image data.' };
  }
  let mimeType = typeof rawMimeType === 'string' ? rawMimeType.trim().toLowerCase() : '';
  let base64Str = rawDataUrlOrBase64.trim();

  const dataUrlMatch = base64Str.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/i);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
    base64Str = dataUrlMatch[2];
  } else if (mimeType === 'image/jpg') {
    mimeType = 'image/jpeg';
  }

  if (!SUPPORTED_IMAGE_MIMES.has(mimeType)) {
    return { valid: false, reason: `Unsupported uploaded image type "${mimeType || 'unknown'}".` };
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(base64Str)) {
    return { valid: false, reason: 'Invalid base64 encoding for uploaded image.' };
  }
  const compact = base64Str.replace(/\s+/g, '');
  const buf = Buffer.from(compact, 'base64');
  if (buf.length < 100 || buf.length > MAX_IMAGE_BYTES) {
    return { valid: false, reason: 'Uploaded image must be between 100 bytes and 10 MB.' };
  }
  return { valid: true, mimeType, base64Data: compact, sizeBytes: buf.length };
}

function normalizeBox2D(raw: unknown): BoundingBox2D | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const ymin = Number(obj.ymin);
  const xmin = Number(obj.xmin);
  const ymax = Number(obj.ymax);
  const xmax = Number(obj.xmax);
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return undefined;
  }
  const cymin = Math.max(0, Math.min(980, Math.round(ymin)));
  const cxmin = Math.max(0, Math.min(980, Math.round(xmin)));
  const cymax = Math.max(cymin + 20, Math.min(1000, Math.round(ymax)));
  const cxmax = Math.max(cxmin + 20, Math.min(1000, Math.round(xmax)));
  return { ymin: cymin, xmin: cxmin, ymax: cymax, xmax: cxmax };
}

function stripHtmlTags(raw: string): string {
  return cleanText(
    raw
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
  );
}

function sanitizeSafeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function validateVisionCropBuffer(
  rawBase64: unknown,
  rawMimeType: unknown
): { valid: true; base64Clean: string; cropHash: string } | { valid: false; reason: string } {
  if (typeof rawMimeType !== 'string' || (rawMimeType !== 'image/jpeg' && rawMimeType !== 'image/png')) {
    return { valid: false, reason: 'Crop mimeType must be image/jpeg or image/png.' };
  }
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    return { valid: false, reason: 'Missing cropped image data.' };
  }

  const stripped = rawBase64.trim().replace(/^data:image\/(?:jpeg|jpg|png);base64,/i, '');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    return { valid: false, reason: 'Invalid base64 encoding for cropped image.' };
  }
  const compact = stripped.replace(/\s+/g, '');
  const approxBytes = Math.floor((compact.length * 3) / 4);
  if (approxBytes < 100 || approxBytes > MAX_VISION_CROP_BYTES) {
    return {
      valid: false,
      reason: `Cropped image size must be between 100 bytes and ${Math.round(
        MAX_VISION_CROP_BYTES / (1024 * 1024)
      )} MB.`,
    };
  }

  const buf = Buffer.from(compact, 'base64');
  if (buf.length < 100 || buf.length > MAX_VISION_CROP_BYTES) {
    return { valid: false, reason: 'Decoded cropped image exceeded allowed byte limits.' };
  }

  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;

  if (rawMimeType === 'image/jpeg' && !isJpeg) {
    return { valid: false, reason: 'Image bytes do not match JPEG signature.' };
  }
  if (rawMimeType === 'image/png' && !isPng) {
    return { valid: false, reason: 'Image bytes do not match PNG signature.' };
  }

  const cropHash = createHash('sha256').update(buf).digest('hex');
  return { valid: true, base64Clean: compact, cropHash };
}

function redactSecret(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join('[REDACTED]');
}

function isVisionQuotaError(httpStatus: number, message: string): boolean {
  if (httpStatus === 429) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('ratelimit') ||
    lower.includes('rate limit') ||
    lower.includes('limit exceeded') ||
    (httpStatus === 403 && (lower.includes('billing') || lower.includes('exceeded')))
  );
}

function cacheVisionResult(cropHash: string, result: VisionLookupResult): void {
  if (result.status !== 'matched' && result.status !== 'no_match') return;
  if (visionResultCache.size >= MAX_VISION_CACHE_ENTRIES) {
    const oldestKey = visionResultCache.keys().next().value;
    if (oldestKey) visionResultCache.delete(oldestKey);
  }
  const { itemId: _omitId, photoNumber: _omitPhoto, ...cacheable } = result;
  visionResultCache.set(cropHash, cacheable);
}

async function callCloudVisionWebDetection(
  apiKey: string,
  itemId: string,
  photoNumber: number,
  base64Clean: string,
  cropHash: string
): Promise<VisionLookupResult> {
  const cached = visionResultCache.get(cropHash);
  if (cached) {
    return {
      ...cached,
      itemId,
      photoNumber,
      cropHash,
      cached: true,
    };
  }

  try {
    const response = await fetch(VISION_ANNOTATE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        requests: [
          {
            image: { content: base64Clean },
            features: [{ type: 'WEB_DETECTION', maxResults: 10 }],
          },
        ],
      }),
      signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
    });

    const rawText = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        itemId,
        photoNumber,
        cropHash,
        status: 'error',
        quotaReached: response.status === 429,
        error: `Cloud Vision returned non-JSON response (HTTP ${response.status}).`,
      };
    }

    if (!response.ok) {
      const apiErr = (parsed?.error as { message?: string } | undefined)?.message;
      const safeMsg = redactSecret(
        apiErr || `Cloud Vision HTTP ${response.status} ${response.statusText || ''}`.trim(),
        apiKey
      );
      return {
        itemId,
        photoNumber,
        cropHash,
        status: 'error',
        quotaReached: isVisionQuotaError(response.status, safeMsg),
        error: safeMsg,
      };
    }

    const firstResp = Array.isArray(parsed?.responses)
      ? (parsed.responses[0] as Record<string, unknown> | undefined)
      : undefined;

    if (firstResp?.error && typeof firstResp.error === 'object') {
      const msg = (firstResp.error as { message?: string }).message || 'Vision annotation error.';
      const code = Number((firstResp.error as { code?: unknown }).code) || response.status;
      return {
        itemId,
        photoNumber,
        cropHash,
        status: 'error',
        quotaReached: isVisionQuotaError(code, msg),
        error: redactSecret(msg, apiKey),
      };
    }

    const webDetection = (firstResp?.webDetection || {}) as Record<string, unknown>;

    const bestGuessLabels: string[] = Array.isArray(webDetection.bestGuessLabels)
      ? webDetection.bestGuessLabels
          .map((g) => (g && typeof g === 'object' ? cleanText(String((g as { label?: unknown }).label || '')) : ''))
          .filter(Boolean)
          .slice(0, 3)
      : [];

    const webEntities: VisionWebEntity[] = Array.isArray(webDetection.webEntities)
      ? webDetection.webEntities
          .map((e) => {
            if (!e || typeof e !== 'object') return null;
            const desc = cleanText(String((e as { description?: unknown }).description || ''));
            const score = Number((e as { score?: unknown }).score) || 0;
            if (!desc) return null;
            return { description: desc, score: Math.round(score * 100) / 100 };
          })
          .filter((e): e is VisionWebEntity => Boolean(e))
          .sort((a, b) => b.score - a.score)
          .slice(0, 6)
      : [];

    const seenPageUrls = new Set<string>();
    const matchingPages: VisionMatchingPage[] = [];
    if (Array.isArray(webDetection.pagesWithMatchingImages)) {
      for (const page of webDetection.pagesWithMatchingImages) {
        if (!page || typeof page !== 'object') continue;
        const pObj = page as Record<string, unknown>;
        const safeUrl = sanitizeSafeHttpsUrl(pObj.url);
        if (!safeUrl || seenPageUrls.has(safeUrl)) continue;
        seenPageUrls.add(safeUrl);
        const rawTitle = typeof pObj.pageTitle === 'string' ? stripHtmlTags(pObj.pageTitle) : '';
        matchingPages.push({
          title: rawTitle || new URL(safeUrl).hostname,
          url: safeUrl,
        });
        if (matchingPages.length >= 4) break;
      }
    }

    const fallbackImageUrls: string[] = [];
    for (const key of ['fullMatchingImages', 'partialMatchingImages', 'visuallySimilarImages']) {
      const arr = webDetection[key];
      if (!Array.isArray(arr)) continue;
      for (const imgObj of arr) {
        if (!imgObj || typeof imgObj !== 'object') continue;
        const safeUrl = sanitizeSafeHttpsUrl((imgObj as { url?: unknown }).url);
        if (
          safeUrl &&
          !isNoisyImageHost(safeUrl) &&
          !seenPageUrls.has(safeUrl) &&
          !fallbackImageUrls.includes(safeUrl)
        ) {
          fallbackImageUrls.push(safeUrl);
          if (fallbackImageUrls.length >= 3) break;
        }
      }
    }

    const specificEntities = webEntities.filter(
      (e) => !GENERIC_VISION_ENTITIES.has(e.description.toLowerCase()) && e.score >= 0.45
    );
    const specificGuess = bestGuessLabels.find(
      (l) => !GENERIC_VISION_ENTITIES.has(l.toLowerCase())
    );

    const candidateMatch =
      specificGuess ||
      specificEntities[0]?.description ||
      matchingPages[0]?.title ||
      '';

    const sourceLink = matchingPages[0]?.url || fallbackImageUrls[0];
    const sourceTitle = matchingPages[0]?.title || (sourceLink ? new URL(sourceLink).hostname : undefined);

    const hasUsefulMatch = Boolean(
      candidateMatch &&
        (matchingPages.length > 0 || specificEntities.length > 0 || Boolean(specificGuess))
    );

    if (!hasUsefulMatch) {
      const noMatchRes: VisionLookupResult = {
        itemId,
        photoNumber,
        cropHash,
        cached: false,
        status: 'no_match',
        bestGuessLabels,
        webEntities,
        matchingPages,
      };
      cacheVisionResult(cropHash, noMatchRes);
      return noMatchRes;
    }

    const matchedRes: VisionLookupResult = {
      itemId,
      photoNumber,
      cropHash,
      cached: false,
      status: 'matched',
      candidateMatch,
      sourceLink,
      sourceTitle,
      bestGuessLabels,
      webEntities,
      matchingPages,
    };
    cacheVisionResult(cropHash, matchedRes);
    return matchedRes;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Cloud Vision request failed.';
    const safeMsg =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
        ? 'Cloud Vision request timed out after 15s.'
        : redactSecret(rawMsg, apiKey);
    return {
      itemId,
      photoNumber,
      cropHash,
      status: 'error',
      error: safeMsg,
    };
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    next();
  });
  app.use('/api/vision-web-detection', express.json({ limit: '12mb' }));
  app.use('/api/analyze-photos', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/import-listing', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const validation = validateListingUrl(rawUrl);

    if (!validation.valid) {
      const payload: ImportApiResponse = {
        ok: false,
        httpStatus: null,
        httpStatusText: 'Validation Failed',
        error: validation.reason,
      };
      res.status(400).json(payload);
      return;
    }

    try {
      const { response, finalUrl } = await fetchListingWithVerifiedRedirects(validation.url, validation.hostType);
      const httpStatus = response.status;
      const httpStatusText = response.statusText || '';

      if (!response.ok) {
        const payload: ImportApiResponse = {
          ok: false,
          httpStatus,
          httpStatusText,
          finalUrl,
          error: `Listing server returned HTTP ${httpStatus}${httpStatusText ? ` ${httpStatusText}` : ''}. Gallery unavailable; please use Upload Photos.`,
        };
        res.status(502).json(payload);
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml') && !contentType.includes('application/json')) {
        const payload: ImportApiResponse = {
          ok: false,
          httpStatus,
          httpStatusText,
          finalUrl,
          error: `Expected an HTML listing page, but received content-type "${contentType || 'unknown'}". Gallery unavailable; please use Upload Photos.`,
        };
        res.status(422).json(payload);
        return;
      }

      const html = await readResponseTextCapped(response, MAX_HTML_BYTES);
      const $doc = cheerio.load(html);
      const pageTitle = cleanText($doc('title').first().text()) || 'Untitled Page';
      const hasGalleryImages = $doc('img, a[href*="image"], a[href*="photo"], .gallery, .thumbnails-wrapper').length > 0;
      const hasListingDetails = $doc('.unit-info-detail, #high-bid-amount, tr, dt, .field--name-field-storage-facility, h1, [data-next-data]').length > 0;

      let parsed: ImportedListing | null = null;
      let accessChallenge: string | undefined;
      if (validation.hostType === 'storagetreasures') {
        const stResult = await resolveStorageTreasuresListing(
          html,
          validation.url.toString(),
          finalUrl,
          httpStatus,
          httpStatusText
        );
        parsed = stResult.listing;
        accessChallenge = stResult.accessChallenge;
      } else {
        parsed = parseBid13ListingHtml(html, validation.url.toString(), finalUrl, httpStatus, httpStatusText);
      }

      if (!parsed || parsed.photos.length === 0) {
        const reason = accessChallenge
          ? accessChallenge
          : validation.hostType === 'storagetreasures'
            ? `No gallery photos found for this StorageTreasures listing (Final URL: ${finalUrl}, Page Title: "${pageTitle}"). Please use Upload Photos Manually below.`
            : `No gallery photos found (Listing unavailable to the importer · Final URL: ${finalUrl}, Page Title: "${pageTitle}", Listing details found: ${hasListingDetails ? 'Yes' : 'No'}, Gallery images found: ${hasGalleryImages ? 'Yes' : 'No'}). Please use manual photo upload below.`;

        const payload: ImportApiResponse = {
          ok: false,
          httpStatus,
          httpStatusText,
          finalUrl,
          error: reason,
        };
        res.status(422).json(payload);
        return;
      }

      const payload: ImportApiResponse = {
        ok: true,
        httpStatus,
        httpStatusText,
        finalUrl,
        listing: parsed,
      };
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Timed out waiting for the listing server to respond (15s limit).'
          : err instanceof Error
            ? err.message
            : 'Unable to fetch the listing.';

      const payload: ImportApiResponse = {
        ok: false,
        httpStatus: null,
        httpStatusText: 'Fetch Error',
        error: message,
      };
      res.status(502).json(payload);
    }
  });

  app.post('/api/analyze-photos', async (req, res) => {
    const rawPhotos: unknown[] = Array.isArray(req.body?.photos)
      ? req.body.photos
      : req.body && typeof req.body.url === 'string'
        ? [{ photoNumber: req.body.photoNumber, url: req.body.url }]
        : [];

    if (rawPhotos.length === 0) {
      const payload: AnalyzePhotosResponse = {
        ok: false,
        error: 'No imported gallery photo was provided for analysis.',
        failureStage: 'image_download',
        totalRequested: 0,
        sentCount: 0,
        failedCount: 0,
        deliveries: [],
      };
      res.status(400).json(payload);
      return;
    }

    if (rawPhotos.length > MAX_PHOTOS_PER_ANALYSIS) {
      const payload: AnalyzePhotosResponse = {
        ok: false,
        error: `Too many photos in one request (maximum ${MAX_PHOTOS_PER_ANALYSIS}).`,
        failureStage: 'image_download',
        totalRequested: rawPhotos.length,
        sentCount: 0,
        failedCount: 0,
        deliveries: [],
      };
      res.status(400).json(payload);
      return;
    }

    const normalizedInputs = rawPhotos.map((entry: unknown, idx: number) => {
      const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const num =
        typeof record.photoNumber === 'number' &&
        Number.isInteger(record.photoNumber) &&
        record.photoNumber > 0
          ? record.photoNumber
          : idx + 1;
      const url = typeof record.url === 'string' ? record.url.trim() : '';
      const imageDataUrl =
        typeof record.imageDataUrl === 'string'
          ? record.imageDataUrl.trim()
          : typeof record.imageBase64 === 'string'
            ? record.imageBase64.trim()
            : '';
      const mimeType = typeof record.mimeType === 'string' ? record.mimeType.trim() : '';
      return { photoNumber: num, url, imageDataUrl, mimeType };
    });

    // Stage 1: Fetch Bid13 image files OR validate inline uploaded image payloads
    const fetchResults = await Promise.all(
      normalizedInputs.map(async (item) => {
        if (item.imageDataUrl) {
          const v = validateInlinePhotoUpload(item.imageDataUrl, item.mimeType);
          if (!v.valid) {
            return {
              delivery: {
                photoNumber: item.photoNumber,
                url: item.url || `manual-photo-${item.photoNumber}`,
                status: 'failed' as const,
                failureStage: 'image_download' as const,
                error: v.reason,
              },
            };
          }
          const cacheKey = item.url || `manual-photo-${item.photoNumber}`;
          imageCache.set(cacheKey, { mimeType: v.mimeType, base64Data: v.base64Data });
          return {
            delivery: {
              photoNumber: item.photoNumber,
              url: cacheKey,
              status: 'sent' as const,
              mimeType: v.mimeType,
              sizeBytes: v.sizeBytes,
            },
            mimeType: v.mimeType,
            base64Data: v.base64Data,
          };
        }
        return fetchSingleBid13Image(item.photoNumber, item.url);
      })
    );

    const deliveries = fetchResults.map((r) =>
      r.delivery.status === 'failed'
        ? { ...r.delivery, failureStage: 'image_download' as const }
        : r.delivery
    );
    const successfulItems = fetchResults.filter(
      (r): r is { delivery: PhotoDeliveryStatus; mimeType: string; base64Data: string } =>
        r.delivery.status === 'sent' && Boolean(r.mimeType) && Boolean(r.base64Data)
    );

    const sentCount = successfulItems.length;
    const failedCount = deliveries.length - sentCount;

    if (sentCount === 0) {
      const firstFailed = deliveries.find((d) => d.status === 'failed');
      const payload: AnalyzePhotosResponse = {
        ok: false,
        error:
          firstFailed?.error ||
          'Could not download the imported photo from Bid13’s image host.',
        failureStage: 'image_download',
        failedPhotoNumber: firstFailed?.photoNumber ?? normalizedInputs[0]?.photoNumber,
        totalRequested: deliveries.length,
        sentCount: 0,
        failedCount,
        deliveries,
      };
      res.status(502).json(payload);
      return;
    }

    const rawApiKey = process.env.GEMINI_API_KEY;
    const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';
    const geminiKeyStatus: 'present' | 'missing' = apiKey ? 'present' : 'missing';

    if (!apiKey) {
      const payload: AnalyzePhotosResponse = {
        ok: false,
        error:
          'process.env.GEMINI_API_KEY is missing in the running preview server. Restart the preview server or check Settings > Secrets.',
        geminiKeyStatus: 'missing',
        geminiUpstreamStatus: 'Not called (missing API key)',
        failureStage: 'gemini_request',
        failedPhotoNumber: successfulItems[0]?.delivery.photoNumber,
        totalRequested: deliveries.length,
        sentCount,
        failedCount,
        deliveries,
      };
      res.status(500).json(payload);
      return;
    }

    // Stage 2: Call Gemini API with only the numbered images in exact gallery order
    let response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>> | null = null;
    let geminiRetryAttempted = false;
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      for (const item of successfulItems) {
        parts.push({ text: `Photo ${item.delivery.photoNumber}:` });
        parts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.base64Data,
          },
        });
      }

      parts.push({
        text: [
          'Inspect each numbered storage unit photo above.',
          'Identify all distinct visible items belonging to the unit contents that have plausible resale value, including partially hidden items when enough visual detail is visible to recognize or search them (such as lamps, appliances, electronics, audio gear, power tools, commercial equipment, solid-wood or distinctive furniture, musical instruments, bicycles, sporting goods, collectibles, and distinct personal goods).',
          'FACILITY FIXTURES EXCLUSION RULE: NEVER list permanent building or facility fixtures as inventory items — exclude installed roll-up doors, overhead garage doors, door tracks/rails, latch brackets/hasps, walls (drywall, block, corrugated metal), ceilings, ceiling lights/fluorescent fixtures, sprinkler heads/pipes, electrical conduit/outlets, and concrete floors. EXCEPTION: A loose, detached door leaning against a wall MAY be listed ONLY if the photo clearly shows it is unmounted and separate from the building structure.',
          'CARDBOARD BOXES & PACKAGING RULE: Record closed, sealed, or stacked cardboard boxes as itemName="Cardboard boxes — contents unknown" with brand="Unknown" and model="Unknown". Give a visible count or range in visualClue (e.g. "stack of 4–6 brown moving boxes"). A box may be empty, hold the pictured product, or hold something else entirely. Printed branding, product pictures, and shipping labels on a box are CLUES ONLY — NEVER list a TV, monitor, or appliance solely because a branded product box (such as a TV box) is visible. ONLY if a box is clearly OPEN and an item is actually visible inside, list ONLY what can be clearly identified inside and reference the photo; leave any obscured contents unknown.',
          'Skip obvious low-value clutter, loose trash, empty hangers, and generic debris. Do not artificially limit yourself to 3 items—capture every distinct searchable item.',
          'For each item provide:',
          '1) itemName: concise descriptive name capturing color, shape, material, and object type when brand/model is unknown (e.g. "Yellow ribbed gourd ceramic table lamp"); for closed/stacked cardboard boxes always use "Cardboard boxes — contents unknown".',
          '2) brand: exact brand name ONLY if readable logo/label text directly on the item itself (not merely a closed cardboard carton) supports it; otherwise return "Unknown". NEVER guess a brand or maker from shape or color.',
          '3) model: exact model identifier ONLY if readable label/badge text on the item itself supports it; otherwise return "Unknown". NEVER guess a model or age/decade.',
          '4) legibleLabelText: exact legible text on any logo, badge, nameplate, or box clue visible in this photo (or "" if none is readable).',
          '5) partialLabelFragment: if a logo/label is partly legible, output ONLY the readable characters/fragment (otherwise "").',
          '6) suggestedCloseup: if a label/badge is partly legible or too small/angled to read brand/model, specify which close-up photo would resolve it (otherwise "").',
          '7) whereAppears: where the item appears in the photo.',
          '8) visualClue: specific visual clues (base/frame silhouette, color, finish/glaze, materials, controls, condition, or box stack count/range & packaging clue).',
          '9) distinctiveFeature: the single most distinctive searchable physical feature (e.g. "squat ribbed gourd-shaped yellow base with mottled glaze", "carved spindle backrest", "stainless front-load drum door").',
          '10) featureBox2d: tight bounding box around that most distinctive feature or label in 0-1000 normalized coordinates {ymin, xmin, ymax, xmax}.',
          '11) visibleDetails: structured descriptors separating primary traits from replaceable parts: primaryShapeStyle (e.g. "ribbed gourd base table lamp"), primaryColorFinish (e.g. "yellow mottled glaze ceramic"), secondaryDetails (e.g. "tall tapered shade, straight vertical stem"), styleEraCue (e.g. "vintage-style" if styling appears vintage without verified age, otherwise ""), replaceablePartsNote (e.g. "Shade may have been replaced; prioritize base shape and finish" when applicable).',
          '12) confidence: item identification confidence (high, medium, or low).',
          '13) brandConfidence: confidence in the reported brand (high, medium, low, or none when Unknown).',
          '14) modelConfidence: confidence in the reported model (high, medium, low, or none when Unknown).',
          '15) box2d: tight bounding box of the full item in 0-1000 normalized coordinates {ymin, xmin, ymax, xmax}.',
          'If a photo is too unclear to identify anything confidently, set tooUnclear to true, explain why in unclearNote, and leave items empty.',
          'Do not estimate resale prices or values, and do not claim a maker or exact age unless readable evidence proves it.',
        ].join(' '),
      });

      const generateRequest = {
        model: GEMINI_ANALYSIS_MODEL,
        contents: { parts },
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MINIMAL,
          },
          systemInstruction:
            'You are a careful visual inventory inspector analyzing storage auction photos. Scan the entire frame to capture all distinct visible items belonging to the unit contents that could materially affect resale value, including partly obscured items. Strictly exclude building/facility fixtures (installed roll-up doors, door tracks, walls, ceiling lights, sprinklers, conduit, fixed hardware), allowing only detached loose doors leaning against a wall separate from the building. Never infer a TV or appliance from a printed cardboard box alone: closed/stacked cardboard boxes must be recorded as "Cardboard boxes — contents unknown" with brand="Unknown" and model="Unknown", and open boxes only yield clearly visible items inside. Extract both full-item bounding boxes and a second tight bounding box around each item\'s most distinctive searchable feature. Never estimate resale prices.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                photoNumber: {
                  type: Type.INTEGER,
                  description: 'The exact photo number label shown before the image.',
                },
                tooUnclear: {
                  type: Type.BOOLEAN,
                  description: 'True if the photo is too unclear to identify anything confidently.',
                },
                unclearNote: {
                  type: Type.STRING,
                  description: 'Short explanation when tooUnclear is true.',
                },
                items: {
                  type: Type.ARRAY,
                  description:
                    'All distinct visible items that could materially affect resale value in this photo, including partly obscured items.',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      itemName: { type: Type.STRING },
                      brand: { type: Type.STRING },
                      model: { type: Type.STRING },
                      legibleLabelText: { type: Type.STRING },
                      partialLabelFragment: { type: Type.STRING },
                      suggestedCloseup: { type: Type.STRING },
                      whereAppears: { type: Type.STRING },
                      visualClue: { type: Type.STRING },
                      distinctiveFeature: { type: Type.STRING },
                      featureBox2d: {
                        type: Type.OBJECT,
                        description: 'Tight bounding box of the most distinctive feature in 0-1000 normalized coordinates.',
                        properties: {
                          ymin: { type: Type.INTEGER },
                          xmin: { type: Type.INTEGER },
                          ymax: { type: Type.INTEGER },
                          xmax: { type: Type.INTEGER },
                        },
                        required: ['ymin', 'xmin', 'ymax', 'xmax'],
                      },
                      visibleDetails: {
                        type: Type.OBJECT,
                        properties: {
                          primaryShapeStyle: { type: Type.STRING },
                          primaryColorFinish: { type: Type.STRING },
                          secondaryDetails: { type: Type.STRING },
                          styleEraCue: { type: Type.STRING },
                          replaceablePartsNote: { type: Type.STRING },
                        },
                      },
                      confidence: {
                        type: Type.STRING,
                        enum: ['high', 'medium', 'low'],
                      },
                      brandConfidence: {
                        type: Type.STRING,
                        enum: ['high', 'medium', 'low', 'none'],
                      },
                      modelConfidence: {
                        type: Type.STRING,
                        enum: ['high', 'medium', 'low', 'none'],
                      },
                      box2d: {
                        type: Type.OBJECT,
                        description: 'Tight bounding box of the full item in 0-1000 normalized coordinates.',
                        properties: {
                          ymin: { type: Type.INTEGER },
                          xmin: { type: Type.INTEGER },
                          ymax: { type: Type.INTEGER },
                          xmax: { type: Type.INTEGER },
                        },
                        required: ['ymin', 'xmin', 'ymax', 'xmax'],
                      },
                    },
                    required: [
                      'itemName',
                      'brand',
                      'model',
                      'legibleLabelText',
                      'partialLabelFragment',
                      'suggestedCloseup',
                      'whereAppears',
                      'visualClue',
                      'distinctiveFeature',
                      'featureBox2d',
                      'visibleDetails',
                      'confidence',
                      'brandConfidence',
                      'modelConfidence',
                      'box2d',
                    ],
                  },
                },
              },
              required: ['photoNumber', 'tooUnclear', 'items'],
            },
          },
        },
      };

      let lastError: unknown = null;
      const retryDelaysMs = [2000];

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        try {
          response = await ai.models.generateContent({
            ...generateRequest,
            config: {
              ...generateRequest.config,
              abortSignal: AbortSignal.timeout(90000),
            },
          });
          break;
        } catch (err) {
          lastError = err;
          const rawMsg = err instanceof Error ? err.message : String(err);
          const isRateLimit429 =
            rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED');
          const isTransient503 =
            !isRateLimit429 &&
            (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE'));

          if (!isTransient503 || attempt === retryDelaysMs.length) {
            throw err;
          }
          geminiRetryAttempted = true;
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
        }
      }

      if (!response) {
        throw lastError instanceof Error
          ? lastError
          : new Error('Gemini photo analysis request failed.');
      }
    } catch (err) {
      const { message, geminiHttpStatus, geminiUpstreamStatus } = extractGeminiErrorDetails(err);

      const payload: AnalyzePhotosResponse = {
        ok: false,
        error: message,
        geminiKeyStatus,
        geminiHttpStatus,
        geminiUpstreamStatus,
        geminiRetryAttempted,
        model: GEMINI_ANALYSIS_MODEL,
        failureStage: 'gemini_request',
        failedPhotoNumber: successfulItems[0]?.delivery.photoNumber,
        totalRequested: deliveries.length,
        sentCount,
        failedCount,
        deliveries,
      };
      res.status(502).json(payload);
      return;
    }

    // Stage 3: Process and validate Gemini JSON response
    try {
      const rawJson = (response.text ?? '').trim();
      if (!rawJson) {
        throw new Error('Gemini returned an empty response body.');
      }

      const parsedArray = JSON.parse(rawJson) as unknown;
      if (!Array.isArray(parsedArray)) {
        throw new Error('Gemini response was not a JSON array of photo results.');
      }

      const byPhotoNumber = new Map<number, AnalyzedPhotoResult>();
      for (const entry of parsedArray) {
        if (!entry || typeof entry !== 'object') continue;
        const row = entry as Record<string, unknown>;
        const photoNum = Number(row.photoNumber);
        if (!Number.isInteger(photoNum) || photoNum <= 0) continue;

        const rawItems = Array.isArray(row.items) ? row.items : [];
        const items: AnalyzedPhotoItem[] = rawItems
          .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
          .map((item) => {
            const confidence = normalizeConfidenceLevel(item.confidence);
            const brand = normalizeBrandModelValue(item.brand);
            const model = normalizeBrandModelValue(item.model);
            const legibleLabelText = normalizeOptionalText(item.legibleLabelText);
            const partialLabelFragment = normalizeOptionalText(item.partialLabelFragment);
            const suggestedCloseup = normalizeOptionalText(item.suggestedCloseup);
            const brandConfidence = normalizeBrandModelConfidence(item.brandConfidence, brand);
            const modelConfidence = normalizeBrandModelConfidence(item.modelConfidence, model);
            const box2d = normalizeBox2D(item.box2d);
            const featureBox2d = normalizeBox2D(item.featureBox2d);
            const distinctiveFeature = normalizeOptionalText(item.distinctiveFeature);
            const visibleDetails = normalizeVisibleDetails(item.visibleDetails);

            return {
              itemName: cleanText(String(item.itemName || 'Unidentified item')),
              brand,
              model,
              legibleLabelText,
              partialLabelFragment,
              suggestedCloseup,
              whereAppears: cleanText(String(item.whereAppears || 'Not specified')),
              visualClue: cleanText(String(item.visualClue || 'Not specified')),
              distinctiveFeature: distinctiveFeature || undefined,
              featureBox2d,
              visibleDetails,
              confidence,
              brandConfidence,
              modelConfidence,
              box2d,
            };
          });

        const tooUnclear = Boolean(row.tooUnclear) || items.length === 0;
        const unclearNote =
          typeof row.unclearNote === 'string' && cleanText(row.unclearNote)
            ? cleanText(row.unclearNote)
            : tooUnclear
              ? 'Photo is too unclear to identify items confidently.'
              : undefined;

        byPhotoNumber.set(photoNum, {
          photoNumber: photoNum,
          tooUnclear,
          unclearNote,
          items,
        });
      }

      if (byPhotoNumber.size === 0) {
        throw new Error('Gemini response did not contain any valid photoNumber entries.');
      }

      const orderedResults: AnalyzedPhotoResult[] = successfulItems.map((sent) => {
        const existing = byPhotoNumber.get(sent.delivery.photoNumber);
        if (existing) return existing;
        return {
          photoNumber: sent.delivery.photoNumber,
          tooUnclear: true,
          unclearNote: 'No items could be identified confidently in this photo.',
          items: [],
        };
      });

      const payload: AnalyzePhotosResponse = {
        ok: true,
        geminiKeyStatus,
        geminiHttpStatus: 200,
        geminiUpstreamStatus: '200 OK',
        geminiRetryAttempted,
        model: GEMINI_ANALYSIS_MODEL,
        totalRequested: deliveries.length,
        sentCount,
        failedCount,
        deliveries,
        results: orderedResults,
      };
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error
          ? `Failed to process Gemini response: ${err.message}`
          : 'Failed to process Gemini response.';
      const payload: AnalyzePhotosResponse = {
        ok: false,
        error: message,
        geminiKeyStatus,
        geminiHttpStatus: 200,
        geminiUpstreamStatus: '200 OK',
        geminiRetryAttempted,
        model: GEMINI_ANALYSIS_MODEL,
        failureStage: 'response_processing',
        failedPhotoNumber: successfulItems[0]?.delivery.photoNumber,
        totalRequested: deliveries.length,
        sentCount,
        failedCount,
        deliveries,
      };
      res.status(502).json(payload);
    }
  });

  app.post('/api/reconcile-inventory', async (req, res) => {
    const rawObservations: unknown[] = Array.isArray(req.body?.observations)
      ? req.body.observations
      : [];
    const exclusions =
      typeof req.body?.exclusions === 'string' ? cleanText(req.body.exclusions) : '';
    const notes = typeof req.body?.notes === 'string' ? cleanText(req.body.notes) : '';

    const observations: InventorySourceObservation[] = rawObservations
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o, idx) => {
        const brand = normalizeBrandModelValue(o.brand);
        const model = normalizeBrandModelValue(o.model);
        const photoNumber = Number(o.photoNumber);
        const itemIndex = Number(o.itemIndex);
        return {
          observationId:
            typeof o.observationId === 'string' && o.observationId.trim()
              ? o.observationId.trim()
              : `obs-${idx + 1}`,
          photoNumber: Number.isInteger(photoNumber) && photoNumber > 0 ? photoNumber : 1,
          itemIndex: Number.isInteger(itemIndex) && itemIndex > 0 ? itemIndex : 1,
          photoUrl: typeof o.photoUrl === 'string' ? o.photoUrl.trim() : '',
          itemName: cleanText(String(o.itemName || 'Unidentified item')),
          brand,
          model,
          legibleLabelText: normalizeOptionalText(o.legibleLabelText),
          partialLabelFragment: normalizeOptionalText(o.partialLabelFragment),
          suggestedCloseup: normalizeOptionalText(o.suggestedCloseup),
          whereAppears: cleanText(String(o.whereAppears || 'Not specified')),
          visualClue: cleanText(String(o.visualClue || 'Not specified')),
          distinctiveFeature: normalizeOptionalText(o.distinctiveFeature) || undefined,
          featureBox2d: normalizeBox2D(o.featureBox2d),
          visibleDetails: normalizeVisibleDetails(o.visibleDetails),
          confidence: normalizeConfidenceLevel(o.confidence),
          brandConfidence: normalizeBrandModelConfidence(o.brandConfidence, brand),
          modelConfidence: normalizeBrandModelConfidence(o.modelConfidence, model),
          box2d: normalizeBox2D(o.box2d),
        };
      });

    if (observations.length === 0) {
      const payload: ReconcileInventoryResponse = {
        ok: false,
        error: 'No analyzed photo observations were provided for inventory reconciliation.',
        model: GEMINI_ANALYSIS_MODEL,
      };
      res.status(400).json(payload);
      return;
    }

    const rawApiKey = process.env.GEMINI_API_KEY;
    const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';
    const geminiKeyStatus: 'present' | 'missing' = apiKey ? 'present' : 'missing';

    if (!apiKey) {
      const payload: ReconcileInventoryResponse = {
        ok: false,
        error:
          'process.env.GEMINI_API_KEY is missing in the running preview server. Restart the preview server or check Settings > Secrets.',
        geminiKeyStatus: 'missing',
        geminiUpstreamStatus: 'Not called (missing API key)',
        model: GEMINI_ANALYSIS_MODEL,
      };
      res.status(500).json(payload);
      return;
    }

    const obsById = new Map<string, InventorySourceObservation>(
      observations.map((o) => [o.observationId, o])
    );

    const photoUrlByNumber = new Map<number, string>();
    for (const o of observations) {
      if (o.photoUrl && !photoUrlByNumber.has(o.photoNumber)) {
        photoUrlByNumber.set(o.photoNumber, o.photoUrl);
      }
    }

    // Ensure relevant source photos are available for visual reconciliation
    await Promise.all(
      Array.from(photoUrlByNumber.entries()).map(async ([pNum, url]) => {
        if (!imageCache.has(url)) {
          await fetchSingleBid13Image(pNum, url);
        }
      })
    );

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const promptPayload = {
        listingExclusions: exclusions || 'None listed',
        listingNotes: notes || '',
        observations: observations.map((o) => ({
          observationId: o.observationId,
          photoNumber: o.photoNumber,
          itemIndex: o.itemIndex,
          itemName: o.itemName,
          brand: o.brand,
          model: o.model,
          legibleLabelText: o.legibleLabelText,
          partialLabelFragment: o.partialLabelFragment,
          whereAppears: o.whereAppears,
          visualClue: o.visualClue,
          confidence: o.confidence,
          brandConfidence: o.brandConfidence,
          modelConfidence: o.modelConfidence,
        })),
      };

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      const sortedPhotoNums = Array.from(photoUrlByNumber.keys()).sort((a, b) => a - b);
      for (const pNum of sortedPhotoNums) {
        const pUrl = photoUrlByNumber.get(pNum)!;
        const cached = imageCache.get(pUrl);
        if (cached?.base64Data && cached?.mimeType) {
          parts.push({ text: `Photo ${pNum}:` });
          parts.push({
            inlineData: {
              mimeType: cached.mimeType,
              data: cached.base64Data,
            },
          });
        }
      }

      parts.push({
        text: [
          'Reconcile the numbered storage unit photo observations below into a deduplicated Unit Inventory.',
          'Carefully inspect BOTH the photos above and the observation list.',
          'Your goal is to produce exactly ONE consolidated inventory item per real physical object observed in the unit.',
          '',
          'CRITICAL RECONCILIATION RULES:',
          '1) AUTOMATICALLY MERGE STRONG MATCHES:',
          '   - When the exact same physical object is photographed from different angles, distances, or viewpoints, merge all its observations into a SINGLE item.',
          '   - Match objects using shared distinctive features: exact silhouette/shape, color/finish (e.g. white vs black vs stainless), control layout (dials, knobs, console shape), door/drawer swing, handles, noticeable scratches/dents, legible labels, and consistent position inside the storage unit.',
          '   - For strong matches: set crossPhotoMatchConfidence="high", needsReview=false, isCountAmbiguous=false, quantity=1, countRange="1", and provide a concise crossPhotoMatchReason explaining the visual overlap and position.',
          '',
          '2) KEEP OBJECTS SEPARATE WHEN DISTINCT:',
          '   - Two objects seen together in the same photo are ALWAYS separate physical items. Never merge them.',
          '   - When distinctive details conflict (e.g., top-load vs front-load, white vs black, gas burners vs electric coil, different control consoles, different rooms/walls), keep them as separate inventory items.',
          '',
          '3) AMBIGUOUS MATCHES & COUNT RANGES:',
          '   - If it is genuinely ambiguous whether multiple sightings represent 1 item viewed twice or 2 distinct items (e.g. identical chairs where it is uncertain if one was moved or multiple exist, or distant appliances where placement is inconclusive):',
          '     - If likely the same item but uncertain: merge with needsReview=true, isCountAmbiguous=true, countRange="1–2", and explain why in reviewReason and crossPhotoMatchReason.',
          '     - If likely separate items: keep as separate rows, list the other group index in potentialDuplicateGroupIndices, set needsReview=true, isCountAmbiguous=true, countRange="1", and explain in reviewReason.',
          '   - Never silently count both or claim a confirmed count for ambiguous matches.',
          '',
          '4) CONFIDENCE LEVELS & REASONS:',
          '   - itemIdConfidence: "high" | "medium" | "low". itemIdReason: 1 short sentence stating key visual clues.',
          '   - crossPhotoMatchConfidence:',
          '     * For items seen in only 1 photo: "single", crossPhotoMatchReason: "Observed in a single photo only."',
          '     * For items matched across multiple photos: "high" | "medium" | "low", crossPhotoMatchReason: 1 short sentence summarizing shared visual features and placement.',
          '',
          '5) BRAND & MODEL DISCIPLINE:',
          '   - Keep brand and model as "Unknown" unless supported by readable text in the photo or observations.',
          '   - brandConfidence and modelConfidence: "high" | "medium" | "low" | "none" (none when Unknown).',
          '',
          '6) FACILITY FIXTURES & LISTING EXCLUSIONS:',
          '   - Exclude building/facility fixtures (installed roll-up door, door tracks, walls, ceiling lights, sprinklers, fixed hardware) by setting isExcluded=true and explaining in exclusionReason. Only loose doors clearly leaning/unmounted and separate from the building may stay included.',
          '   - Check each item against listingExclusions. If an item matches an excluded facility/cleanout item, set isExcluded=true and explain in exclusionReason.',
          '',
          '7) CARDBOARD BOXES DEDUPLICATION & RULES:',
          '   - Merge views of the same stack of cardboard boxes across multiple photos so the same stack is never double-counted; provide a practical count or countRange (e.g. "4–6") and keep itemName as "Cardboard boxes — contents unknown" with brand="Unknown", model="Unknown", isExcluded=false (so it remains in cleanout notes).',
          '   - Printed branding/photos/labels on a closed box (e.g. a TV box) are clues only — never deduce or rename a closed box to a TV or product.',
          '',
          '8) COMPLETE OBSERVATION COVERAGE: Assign every observationId to exactly one consolidated item.',
          '',
          JSON.stringify(promptPayload),
        ].join('\n'),
      });

      const generateRequest = {
        model: GEMINI_ANALYSIS_MODEL,
        contents: { parts },
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MINIMAL,
          },
          systemInstruction:
            'You are a storage unit visual inventory expert. Deduplicate multi-photo observations into one row per distinct physical object. Automatically merge strong matches from shared visual features and position. Keep distinct objects separate. Flag ambiguous matches with count ranges.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                itemName: { type: Type.STRING },
                quantity: { type: Type.INTEGER },
                isCountAmbiguous: { type: Type.BOOLEAN },
                countRange: { type: Type.STRING },
                itemIdConfidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
                itemIdReason: { type: Type.STRING },
                crossPhotoMatchConfidence: { type: Type.STRING, enum: ['high', 'medium', 'low', 'single'] },
                crossPhotoMatchReason: { type: Type.STRING },
                brand: { type: Type.STRING },
                model: { type: Type.STRING },
                brandConfidence: { type: Type.STRING, enum: ['high', 'medium', 'low', 'none'] },
                modelConfidence: { type: Type.STRING, enum: ['high', 'medium', 'low', 'none'] },
                observationIds: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                needsReview: { type: Type.BOOLEAN },
                reviewReason: { type: Type.STRING },
                potentialDuplicateGroupIndices: {
                  type: Type.ARRAY,
                  items: { type: Type.INTEGER },
                },
                isExcluded: { type: Type.BOOLEAN },
                exclusionReason: { type: Type.STRING },
              },
              required: [
                'itemName',
                'quantity',
                'isCountAmbiguous',
                'countRange',
                'itemIdConfidence',
                'itemIdReason',
                'crossPhotoMatchConfidence',
                'crossPhotoMatchReason',
                'brand',
                'model',
                'brandConfidence',
                'modelConfidence',
                'observationIds',
                'needsReview',
                'reviewReason',
                'potentialDuplicateGroupIndices',
                'isExcluded',
                'exclusionReason',
              ],
            },
          },
        },
      };

      let response: Awaited<ReturnType<GoogleGenAI['models']['generateContent']>> | null = null;
      let lastError: unknown = null;
      const retryDelaysMs = [2000];

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        try {
          response = await ai.models.generateContent({
            ...generateRequest,
            config: {
              ...generateRequest.config,
              abortSignal: AbortSignal.timeout(90000),
            },
          });
          break;
        } catch (err) {
          lastError = err;
          const rawMsg = err instanceof Error ? err.message : String(err);
          const isRateLimit429 =
            rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED');
          const isTransient503 =
            !isRateLimit429 &&
            (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE'));

          if (!isTransient503 || attempt === retryDelaysMs.length) {
            throw err;
          }
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
        }
      }

      if (!response) {
        throw lastError instanceof Error
          ? lastError
          : new Error('Gemini reconciliation request failed.');
      }

      const rawJson = (response.text ?? '').trim();
      const parsedArray = JSON.parse(rawJson) as unknown;
      if (!Array.isArray(parsedArray)) {
        throw new Error('Reconciliation response was not a JSON array.');
      }

      const usedObsIds = new Set<string>();
      interface RawGroupDraft {
        id: string;
        row: Record<string, unknown>;
        obs: InventorySourceObservation[];
        dupIndices: number[];
      }
      const drafts: RawGroupDraft[] = [];

      parsedArray.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') return;
        const row = entry as Record<string, unknown>;
        const rawIds = Array.isArray(row.observationIds) ? row.observationIds : [];
        const groupObs: InventorySourceObservation[] = [];

        for (const rawId of rawIds) {
          if (typeof rawId !== 'string') continue;
          if (usedObsIds.has(rawId)) continue;
          const found = obsById.get(rawId);
          if (found) {
            usedObsIds.add(rawId);
            groupObs.push(found);
          }
        }

        if (groupObs.length === 0) return;

        const dupIndices = Array.isArray(row.potentialDuplicateGroupIndices)
          ? row.potentialDuplicateGroupIndices
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 0 && n !== idx)
          : [];

        drafts.push({
          id: `inv-${drafts.length + 1}`,
          row,
          obs: groupObs,
          dupIndices,
        });
      });

      // Guarantee no observation was dropped
      for (const obs of observations) {
        if (!usedObsIds.has(obs.observationId)) {
          drafts.push({
            id: `inv-${drafts.length + 1}`,
            row: {
              itemName: obs.itemName,
              quantity: 1,
              isCountAmbiguous: false,
              countRange: '1',
              itemIdConfidence: obs.confidence,
              itemIdReason: obs.visualClue,
              crossPhotoMatchConfidence: 'single',
              crossPhotoMatchReason: 'Observed in a single photo only.',
              brand: obs.brand,
              model: obs.model,
              brandConfidence: obs.brandConfidence,
              modelConfidence: obs.modelConfidence,
              needsReview: false,
              reviewReason: '',
              isExcluded: false,
              exclusionReason: '',
            },
            obs: [obs],
            dupIndices: [],
          });
        }
      }

      const items: ConsolidatedInventoryItem[] = drafts.map((draft) => {
        const { row, obs } = draft;
        const obsCount = obs.length;
        const isSingle = obsCount <= 1;

        const hasReadableBrandObs = obs.some((o) => o.brand !== 'Unknown');
        const hasReadableModelObs = obs.some((o) => o.model !== 'Unknown');

        const rawBrand = normalizeBrandModelValue(row.brand);
        const brand = hasReadableBrandObs
          ? rawBrand !== 'Unknown'
            ? rawBrand
            : obs.find((o) => o.brand !== 'Unknown')?.brand || 'Unknown'
          : 'Unknown';

        const rawModel = normalizeBrandModelValue(row.model);
        const model = hasReadableModelObs
          ? rawModel !== 'Unknown'
            ? rawModel
            : obs.find((o) => o.model !== 'Unknown')?.model || 'Unknown'
          : 'Unknown';

        const legibleLabelText = [...new Set(obs.map((o) => o.legibleLabelText).filter(Boolean))].join(
          ' · '
        );
        const partialLabelFragment = [
          ...new Set(obs.map((o) => o.partialLabelFragment).filter(Boolean)),
        ].join(' · ');
        const suggestedCloseup = [
          ...new Set(obs.map((o) => o.suggestedCloseup).filter(Boolean)),
        ].join(' · ');

        const needsReview = Boolean(row.needsReview);
        const reviewReason = normalizeOptionalText(row.reviewReason);
        const isExcluded = Boolean(row.isExcluded);
        const exclusionReason = normalizeOptionalText(row.exclusionReason);

        const rawQty = Number(row.quantity);
        const quantity = Number.isInteger(rawQty) && rawQty > 0 ? rawQty : 1;
        const isCountAmbiguous = Boolean(row.isCountAmbiguous) || (needsReview && !row.countRange);
        const rawCountRange = cleanText(String(row.countRange || ''));
        const countRange = rawCountRange || (isCountAmbiguous ? `${quantity}–${quantity + 1}` : `${quantity}`);

        const itemConfidence = normalizeConfidenceLevel(row.itemIdConfidence ?? obs[0].confidence);
        const itemIdReason = cleanText(
          String(row.itemIdReason || obs[0].visualClue || 'Identified from visible shape and features.')
        );

        const crossPhotoMatchConfidence = normalizeCrossPhotoMatchConfidence(
          row.crossPhotoMatchConfidence,
          obsCount
        );
        const crossPhotoMatchReason = cleanText(
          isSingle
            ? 'Observed in a single photo only.'
            : String(
                row.crossPhotoMatchReason ||
                  `Consistent visual features and position across ${obsCount} photos.`
              )
        );

        const matchStatus: 'single' | 'merged' | 'uncertain' = needsReview
          ? 'uncertain'
          : obsCount > 1
            ? 'merged'
            : 'single';

        const primaryObsWithDetails = obs.find((o) => Boolean(o.visibleDetails)) || obs[0];
        const distinctiveFeature =
          obs.map((o) => o.distinctiveFeature).filter(Boolean)[0] || undefined;
        const visibleDetails = primaryObsWithDetails?.visibleDetails;
        const makerAgeStatus =
          brand !== 'Unknown' || model !== 'Unknown'
            ? `Readable marking (${[brand !== 'Unknown' ? brand : '', model !== 'Unknown' ? model : ''].filter(Boolean).join(' ')}); age unverified unless dated on label`
            : 'Maker & age unverified (no readable markings)';

        return {
          id: draft.id,
          itemName: cleanText(String(row.itemName || obs[0].itemName)),
          quantity,
          countRange,
          isCountAmbiguous,
          itemConfidence,
          itemIdReason,
          crossPhotoMatchConfidence,
          crossPhotoMatchReason,
          brand,
          model,
          brandConfidence: normalizeBrandModelConfidence(
            row.brandConfidence ?? obs[0].brandConfidence,
            brand
          ),
          modelConfidence: normalizeBrandModelConfidence(
            row.modelConfidence ?? obs[0].modelConfidence,
            model
          ),
          legibleLabelText,
          partialLabelFragment,
          suggestedCloseup,
          distinctiveFeature,
          visibleDetails,
          makerAgeStatus,
          matchStatus,
          needsReview,
          reviewReason: reviewReason || undefined,
          potentialDuplicateIds: [],
          isExcluded,
          exclusionReason: exclusionReason || undefined,
          omitFromFutureValuation: isExcluded,
          observations: obs.sort((a, b) => a.photoNumber - b.photoNumber || a.itemIndex - b.itemIndex),
        };
      });

      // Map bidirectional potentialDuplicateGroupIndices -> potentialDuplicateIds
      drafts.forEach((draft, i) => {
        for (const targetIdx of draft.dupIndices) {
          const targetItem = items[targetIdx];
          const sourceItem = items[i];
          if (!targetItem || !sourceItem || targetItem.id === sourceItem.id) continue;
          if (!sourceItem.potentialDuplicateIds?.includes(targetItem.id)) {
            sourceItem.potentialDuplicateIds = [...(sourceItem.potentialDuplicateIds || []), targetItem.id];
          }
          if (!targetItem.potentialDuplicateIds?.includes(sourceItem.id)) {
            targetItem.potentialDuplicateIds = [...(targetItem.potentialDuplicateIds || []), sourceItem.id];
          }
          sourceItem.needsReview = true;
          targetItem.needsReview = true;
          sourceItem.isCountAmbiguous = true;
          targetItem.isCountAmbiguous = true;
          sourceItem.matchStatus = 'uncertain';
          targetItem.matchStatus = 'uncertain';
        }
      });

      // Sanity check: if an item includes multiple observations from the same photo,
      // verify whether multiple distinct units are present in that frame.
      for (const item of items) {
        const photoCounts = new Map<number, number>();
        for (const o of item.observations) {
          photoCounts.set(o.photoNumber, (photoCounts.get(o.photoNumber) || 0) + 1);
        }
        let maxInSinglePhoto = 1;
        for (const count of photoCounts.values()) {
          if (count > maxInSinglePhoto) maxInSinglePhoto = count;
        }
        if (maxInSinglePhoto > 1 && item.quantity < maxInSinglePhoto) {
          item.quantity = maxInSinglePhoto;
          item.countRange = `${maxInSinglePhoto}`;
          if (!item.crossPhotoMatchReason) {
            item.crossPhotoMatchReason = `${maxInSinglePhoto} distinct units observed simultaneously in the same photo.`;
          }
        }
      }

      const sanitizedItems = sanitizeConsolidatedInventory(items);

      const payload: ReconcileInventoryResponse = {
        ok: true,
        model: GEMINI_ANALYSIS_MODEL,
        geminiKeyStatus,
        geminiHttpStatus: 200,
        geminiUpstreamStatus: '200 OK',
        items: sanitizedItems,
      };
      res.json(payload);
    } catch (err) {
      const { message, geminiHttpStatus, geminiUpstreamStatus } = extractGeminiErrorDetails(err);
      const payload: ReconcileInventoryResponse = {
        ok: false,
        error: message,
        model: GEMINI_ANALYSIS_MODEL,
        geminiKeyStatus,
        geminiHttpStatus,
        geminiUpstreamStatus,
      };
      res.status(502).json(payload);
    }
  });

  app.post('/api/suggest-condition-verification', async (req, res) => {
    const rawApiKey = process.env.GEMINI_API_KEY;
    const apiKey = typeof rawApiKey === 'string' ? rawApiKey.trim() : '';
    if (!apiKey) {
      res.status(500).json({
        ok: false,
        error: 'process.env.GEMINI_API_KEY is missing in the running preview server.',
      });
      return;
    }

    const itemName = typeof req.body?.itemName === 'string' ? req.body.itemName.trim() : '';
    const brand = typeof req.body?.brand === 'string' ? req.body.brand.trim() : 'Unknown';
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : 'Unknown';
    const visualClues = typeof req.body?.visualClues === 'string' ? req.body.visualClues.trim() : '';
    const legibleLabelText = typeof req.body?.legibleLabelText === 'string' ? req.body.legibleLabelText.trim() : '';

    if (!itemName) {
      res.status(400).json({
        ok: false,
        error: 'itemName is required to suggest condition verification.',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `You are a professional resale inspection and appliance/goods condition evaluator.
Your role is to identify the physical object and provide a practical physical verification checklist so a resale buyer or seller can inspect the item and determine which of the four standardized condition tiers it belongs to:
1. Broken or incomplete
2. Working with wear
3. Fully working and complete
4. Like new or unopened

CRITICAL CONSTRAINT: You MUST NOT generate, estimate, suggest, or include ANY dollar amounts, resale prices, currency symbols, or numerical valuations under any circumstances. All monetary calculations are done separately in deterministic software from verified comparable sales. Focus 100% on mechanical inspection, electrical/operational checks, cosmetic wear, missing parts, and physical tests.`;

      const prompt = `Item Name: ${itemName}
Brand: ${brand}
Model: ${model}
Photo Visual Clues: ${visualClues || 'None provided'}
Legible Label Text: ${legibleLabelText || 'None'}

Please identify the item and provide:
1. itemSummary: A concise professional identification of the item and its typical subtype/form factor.
2. verificationPoints: An array of 3 to 6 concrete, physical inspection checks the user should perform to verify condition (e.g. inspecting drum bearings, power cord, heating elements, compressor hum, door seals, cosmetic scratches, missing shelves/accessories). For each check provide category, title, description, and conditionImpact (e.g., explaining how pass/fail impacts the condition tier).
3. conditionRubric: Concrete physical criteria for each of the 4 condition tiers (broken_incomplete, working_wear, working_complete, like_new_unopened) tailored to this specific type of item.`;

      const geminiResponse = await ai.models.generateContent({
        model: GEMINI_ANALYSIS_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              itemSummary: { type: Type.STRING },
              verificationPoints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    conditionImpact: { type: Type.STRING },
                  },
                  required: ['category', 'title', 'description', 'conditionImpact'],
                },
              },
              conditionRubric: {
                type: Type.OBJECT,
                properties: {
                  broken_incomplete: { type: Type.STRING },
                  working_wear: { type: Type.STRING },
                  working_complete: { type: Type.STRING },
                  like_new_unopened: { type: Type.STRING },
                },
                required: ['broken_incomplete', 'working_wear', 'working_complete', 'like_new_unopened'],
              },
            },
            required: ['itemSummary', 'verificationPoints', 'conditionRubric'],
          },
        },
      });

      const rawText = geminiResponse.text?.trim() || '{}';
      const parsed = JSON.parse(rawText) as VerificationGuidance;

      const payload: SuggestVerificationResponse = {
        ok: true,
        guidance: parsed,
      };
      res.json(payload);
    } catch (err) {
      const { message } = extractGeminiErrorDetails(err);
      res.status(502).json({
        ok: false,
        error: message,
      });
    }
  });

  app.post('/api/vision-web-detection', async (req, res) => {
    const rawItems: unknown[] = Array.isArray(req.body?.items)
      ? (req.body.items as unknown[])
      : [];

    if (rawItems.length === 0) {
      const payload: VisionLookupApiResponse = {
        ok: true,
        keyStatus:
          typeof process.env.GOOGLE_CLOUD_VISION_API_KEY === 'string' &&
          process.env.GOOGLE_CLOUD_VISION_API_KEY.trim()
            ? 'present'
            : 'missing',
        lookupsAttempted: 0,
        results: [],
      };
      res.json(payload);
      return;
    }

    const rawVisionKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
    const visionKey = typeof rawVisionKey === 'string' ? rawVisionKey.trim() : '';

    if (!visionKey) {
      const payload: VisionLookupApiResponse = {
        ok: false,
        keyStatus: 'missing',
        lookupsAttempted: 0,
        results: [],
        error:
          'GOOGLE_CLOUD_VISION_API_KEY is not configured on the server. Inventory and price comp lookups remain unaffected.',
      };
      res.json(payload);
      return;
    }

    const cappedItems = rawItems
      .slice(0, MAX_VISION_LOOKUPS)
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'));

    const results: VisionLookupResult[] = [];
    let lookupsAttempted = 0;
    let quotaHit = false;

    // Process batch with bounded concurrency 2; stop immediately if search quota is reached
    let cursor = 0;
    const workers = Math.min(2, cappedItems.length);
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (true) {
          if (quotaHit) break;
          const idx = cursor++;
          if (idx >= cappedItems.length) break;

          const entry = cappedItems[idx];
          const itemId =
            typeof entry.itemId === 'string' && entry.itemId.trim()
              ? entry.itemId.trim()
              : `item-${idx + 1}`;
          const photoNumRaw = Number(entry.photoNumber);
          const photoNumber = Number.isInteger(photoNumRaw) && photoNumRaw > 0 ? photoNumRaw : 1;

          const validation = validateVisionCropBuffer(entry.imageBase64, entry.mimeType);
          if (!validation.valid) {
            results[idx] = {
              itemId,
              photoNumber,
              status: 'error',
              error: validation.reason,
            };
            continue;
          }

          if (quotaHit) break;
          const resItem = await callCloudVisionWebDetection(
            visionKey,
            itemId,
            photoNumber,
            validation.base64Clean,
            validation.cropHash
          );
          if (!resItem.cached) {
            lookupsAttempted += 1;
          }
          if (resItem.quotaReached) {
            quotaHit = true;
          }
          results[idx] = resItem;
        }
      })
    );

    const compactResults = results.filter((r): r is VisionLookupResult => Boolean(r));
    const quotaErrorMsg = quotaHit
      ? compactResults.find((r) => r.quotaReached)?.error ||
        'Google Vision search quota reached. Keeping completed results.'
      : undefined;

    const payload: VisionLookupApiResponse = {
      ok: true,
      keyStatus: 'present',
      lookupsAttempted,
      results: compactResults,
      quotaReached: quotaHit || undefined,
      error: quotaErrorMsg,
    };
    res.json(payload);
  });

  app.post('/api/search-sold-comps', async (req, res) => {
    const rawCandidates: unknown[] = Array.isArray(req.body?.candidates)
      ? (req.body.candidates as unknown[])
      : [];
    if (rawCandidates.length === 0) {
      const payload: SearchSoldCompsResponse = {
        ok: true,
        liveSearchExecuted: true,
        sourcesQueried: [],
        results: [],
      };
      res.json(payload);
      return;
    }

    const candidates: SearchSoldCompsCandidateInput[] = rawCandidates
      .slice(0, 10)
      .filter((c: unknown): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c: Record<string, unknown>, idx: number) => ({
        id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `candidate-${idx + 1}`,
        itemName: cleanText(String(c.itemName || 'Item')),
        brand: normalizeBrandModelValue(c.brand),
        model: normalizeBrandModelValue(c.model),
        category: typeof c.category === 'string' ? cleanText(c.category) : undefined,
        visualClue: typeof c.visualClue === 'string' ? cleanText(c.visualClue) : undefined,
        distinctiveFeature:
          typeof c.distinctiveFeature === 'string' ? cleanText(c.distinctiveFeature) : undefined,
        visibleDetails: normalizeVisibleDetails(c.visibleDetails),
        legibleLabelText:
          typeof c.legibleLabelText === 'string' ? cleanText(c.legibleLabelText) : undefined,
        visionCandidateMatch:
          typeof c.visionCandidateMatch === 'string'
            ? cleanText(c.visionCandidateMatch)
            : undefined,
        visionBestGuessLabels: Array.isArray(c.visionBestGuessLabels)
          ? c.visionBestGuessLabels
              .filter((s): s is string => typeof s === 'string' && Boolean(cleanText(s)))
              .map((s) => cleanText(s))
              .slice(0, 5)
          : undefined,
        visionWebEntities: Array.isArray(c.visionWebEntities)
          ? c.visionWebEntities
              .filter(
                (e): e is { description: string; score: number } =>
                  Boolean(
                    e &&
                      typeof e === 'object' &&
                      typeof (e as { description?: unknown }).description === 'string'
                  )
              )
              .map((e) => ({
                description: cleanText(e.description),
                score: Number(e.score) || 0,
              }))
              .slice(0, 8)
          : undefined,
      }));

    try {
      // Bounded concurrency = 3 candidates in parallel
      const results: ItemCompsResult[] = new Array(candidates.length);
      let cursor = 0;
      const workerCount = Math.min(3, candidates.length);

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (true) {
            const idx = cursor++;
            if (idx >= candidates.length) break;
            results[idx] = await searchLiveCandidateComps(candidates[idx]);
          }
        })
      );

      const sourcesQueried = [
        ...new Set(results.flatMap((r) => r.sourcesSearched || [])),
      ];

      const payload: SearchSoldCompsResponse = {
        ok: true,
        liveSearchExecuted: true,
        sourcesQueried,
        results,
      };
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Live comparable pricing lookup failed.';
      const payload: SearchSoldCompsResponse = {
        ok: false,
        liveSearchExecuted: true,
        error: message,
      };
      res.status(502).json(payload);
    }
  });

  app.post('/api/estimate-distance', async (req, res) => {
    const origin = typeof req.body?.origin === 'string' ? req.body.origin.trim() : '';
    const destination = typeof req.body?.destination === 'string' ? req.body.destination.trim() : '';

    if (!origin || !destination || origin.length > 200 || destination.length > 200) {
      res.status(400).json({
        ok: false,
        fallbackManual: true,
        error: 'Provide both a starting city/postal code and facility location (max 200 chars each).',
      });
      return;
    }

    const geocode = async (query: string): Promise<{ lat: number; lon: number; label: string } | null> => {
      const geoUrl = new URL('https://nominatim.openstreetmap.org/search');
      geoUrl.searchParams.set('q', query);
      geoUrl.searchParams.set('format', 'json');
      geoUrl.searchParams.set('limit', '1');

      const geoRes = await fetch(geoUrl.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(7000),
        headers: {
          'User-Agent': 'UnitScout/1.0 (Storage Auction Valuation Estimator)',
          Accept: 'application/json',
        },
      });
      if (!geoRes.ok) return null;
      const results = (await geoRes.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
      if (!Array.isArray(results) || results.length === 0) return null;
      const lat = parseFloat(results[0].lat || '');
      const lon = parseFloat(results[0].lon || '');
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return { lat, lon, label: results[0].display_name || query };
    };

    try {
      const [startCoord, endCoord] = await Promise.all([geocode(origin), geocode(destination)]);
      if (!startCoord || !endCoord) {
        res.status(422).json({
          ok: false,
          fallbackManual: true,
          error: 'Could not resolve one or both locations. Enter round-trip km per load manually.',
        });
        return;
      }

      const routeUrl = `https://router.project-osrm.org/route/v1/driving/${startCoord.lon},${startCoord.lat};${endCoord.lon},${endCoord.lat}?overview=false`;
      const routeRes = await fetch(routeUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(7000),
        headers: { Accept: 'application/json' },
      });

      if (routeRes.ok) {
        const routeJson = (await routeRes.json()) as {
          code?: string;
          routes?: Array<{ distance?: number; duration?: number }>;
        };
        const meters = routeJson.routes?.[0]?.distance;
        if (typeof meters === 'number' && Number.isFinite(meters) && meters > 0) {
          const oneWayKm = meters / 1000;
          const roundTripKm = Math.round(oneWayKm * 2 * 10) / 10;
          res.json({
            ok: true,
            roundTripKm,
            oneWayKm: Math.round(oneWayKm * 10) / 10,
            source: 'routed',
            originMatched: startCoord.label,
            destinationMatched: endCoord.label,
          });
          return;
        }
      }

      res.status(422).json({
        ok: false,
        fallbackManual: true,
        error: 'Road routing unavailable. Enter total round-trip distance per load manually.',
      });
    } catch {
      res.status(502).json({
        ok: false,
        fallbackManual: true,
        error: 'Distance lookup timed out or is unavailable. Enter total round-trip distance per load manually.',
      });
    }
  });

  app.get('/api/photo-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const validation = validateBid13ImageUrl(rawUrl);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.reason });
      return;
    }

    const fetched = await fetchSingleBid13Image(1, validation.url.toString());
    if (fetched.delivery.status !== 'sent' || !fetched.mimeType || !fetched.base64Data) {
      res.status(502).json({
        ok: false,
        error: fetched.delivery.error || 'Unable to load source photo from listing host.',
      });
      return;
    }

    const buffer = Buffer.from(fetched.base64Data, 'base64');
    res.setHeader('Content-Type', fetched.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  });

  // Ensure unmatched /api/* requests never fall through to Vite's SPA HTML fallback
  app.use('/api', (req, res) => {
    res.status(404).json({
      ok: false,
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Ensure any Express/body-parser error on /api/* returns JSON instead of HTML
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? ((err as { status: number }).status)
          : 500;
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(status).json({
        ok: false,
        error: message,
      });
    }
  );

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          transform(code, id) {
            if (id.includes('vite/dist/client/client.mjs')) {
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled */'
              );
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
