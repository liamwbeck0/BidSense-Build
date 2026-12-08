import type {
  ActiveWorkspaceSnapshot,
  ConsolidatedInventoryItem,
  ImportedListing,
  SavedUnitRecord,
  TransportProfile,
} from '../types';
import { isFacilityFixtureItem } from './inventoryRules';

const PROFILES_STORAGE_KEY = 'unitscout_transport_profiles_v1';
const SAVED_UNITS_STORAGE_KEY = 'unitscout_saved_units_v1';
const UNIT_EXCLUSIONS_STORAGE_KEY = 'unitscout_unit_exclusions_v1';
const ACTIVE_WORKSPACE_STORAGE_KEY = 'unitscout_active_workspace_v1';

interface UnitExclusionEntry {
  excludedItemIds: string[];
  excludedSignatures: string[];
  excludedCompsBySignature: Record<string, string[]>;
  updatedAt: string;
}

export function getCanonicalUnitKey(
  listing: ImportedListing | null,
  urlInput = '',
  activeSavedUnitId: string | null = null
): string {
  const rawUrl = (listing?.finalUrl || urlInput || '').trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      return `url:${parsed.hostname.toLowerCase()}${cleanPath}`;
    } catch {
      return `raw:${rawUrl.toLowerCase()}`;
    }
  }
  if (activeSavedUnitId) {
    return `saved:${activeSavedUnitId}`;
  }
  if (listing?.unitName) {
    return `unit:${listing.unitName.trim().toLowerCase()}`;
  }
  return 'manual-workspace';
}

export function getItemSignature(item: {
  itemName: string;
  brand?: string;
  model?: string;
}): string {
  const norm = (v?: string) =>
    (v || 'unknown')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  return `${norm(item.itemName)}|${norm(item.brand)}|${norm(item.model)}`;
}

export function loadTransportProfiles(): TransportProfile[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TransportProfile[]) : [];
  } catch {
    return [];
  }
}

export function saveTransportProfiles(profiles: TransportProfile[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function compactInventoryForStorage(items: ConsolidatedInventoryItem[]): ConsolidatedInventoryItem[] {
  return items.map((item) => {
    if (!item.visionLookup) return item;
    const {
      fullCropDataUrl: _omitFull,
      featureCropDataUrl: _omitFeat,
      ...restLookup
    } = item.visionLookup;
    return {
      ...item,
      visionLookup: restLookup,
    };
  });
}

export function loadSavedUnits(): SavedUnitRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SAVED_UNITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedUnitRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveUnitsList(units: SavedUnitRecord[]): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const sanitized = units.map((u) => ({
      ...u,
      unitInventory: compactInventoryForStorage(u.unitInventory),
    }));
    window.localStorage.setItem(SAVED_UNITS_STORAGE_KEY, JSON.stringify(sanitized));
    return true;
  } catch {
    return false;
  }
}

function readAllUnitExclusions(): Record<string, UnitExclusionEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(UNIT_EXCLUSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, UnitExclusionEntry>) : {};
  } catch {
    return {};
  }
}

export function saveUnitExclusionsState(
  unitKey: string,
  items: ConsolidatedInventoryItem[]
): void {
  if (typeof window === 'undefined' || !window.localStorage || !unitKey) return;
  try {
    const all = readAllUnitExclusions();
    const excludedItems = items.filter(
      (i) => i.omitFromFutureValuation && !isFacilityFixtureItem(i) && !i.isExcluded
    );
    const excludedCompsBySignature: Record<string, string[]> = {};
    for (const item of items) {
      if (item.excludedComparableIds && item.excludedComparableIds.length > 0) {
        excludedCompsBySignature[getItemSignature(item)] = Array.from(
          new Set(item.excludedComparableIds)
        );
      }
    }

    if (
      excludedItems.length === 0 &&
      Object.keys(excludedCompsBySignature).length === 0
    ) {
      delete all[unitKey];
    } else {
      all[unitKey] = {
        excludedItemIds: excludedItems.map((i) => i.id),
        excludedSignatures: Array.from(new Set(excludedItems.map((i) => getItemSignature(i)))),
        excludedCompsBySignature,
        updatedAt: new Date().toISOString(),
      };
    }

    window.localStorage.setItem(UNIT_EXCLUSIONS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function applySavedUnitExclusions(
  unitKey: string,
  items: ConsolidatedInventoryItem[]
): ConsolidatedInventoryItem[] {
  if (!unitKey || items.length === 0) return items;
  const entry = readAllUnitExclusions()[unitKey];
  if (!entry) return items;

  const idSet = new Set(entry.excludedItemIds || []);
  const sigSet = new Set(entry.excludedSignatures || []);
  const compMap = entry.excludedCompsBySignature || {};

  return items.map((item) => {
    const sig = getItemSignature(item);
    const matchesItemExclusion = idSet.has(item.id) || sigSet.has(sig);
    const savedExcludedComps = compMap[sig];

    if (!matchesItemExclusion && (!savedExcludedComps || savedExcludedComps.length === 0)) {
      return item;
    }

    const mergedExcludedComps = savedExcludedComps
      ? Array.from(new Set([...(item.excludedComparableIds || []), ...savedExcludedComps]))
      : item.excludedComparableIds;

    return {
      ...item,
      omitFromFutureValuation: matchesItemExclusion ? true : item.omitFromFutureValuation,
      needsMoveOrDisposal: matchesItemExclusion
        ? item.needsMoveOrDisposal ?? true
        : item.needsMoveOrDisposal,
      excludedComparableIds: mergedExcludedComps,
    };
  });
}

export function loadActiveWorkspace(): ActiveWorkspaceSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveWorkspaceSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveWorkspace(snapshot: ActiveWorkspaceSnapshot): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const compact: ActiveWorkspaceSnapshot = {
      ...snapshot,
      unitInventory: compactInventoryForStorage(snapshot.unitInventory),
    };
    window.localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearActiveWorkspace(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly
  }
}
