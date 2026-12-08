import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  HelpCircle,
  Loader2,
  Plus,
  Ruler,
  Trash2,
  Truck,
} from 'lucide-react';
import { NumericDraftInput } from './NumericDraftInput';
import type {
  AuctionTermsState,
  CostFieldStatus,
  CostFieldValue,
  ItemDimensionOverride,
  ItemFitAssessment,
  MeasurementUnitSystem,
  PickupCostsState,
  TaxAppliesTo,
  TrailerStyle,
  TransportProfile,
  VehicleType,
} from '../types';
import {
  cmToInches,
  feetInchesToTotalInches,
  formatInchesDisplay,
  inchesToCm,
  inchesToFeetInches,
} from '../utils/valuationMath';

interface PickupCostsSectionProps {
  pickupCosts: PickupCostsState;
  auctionTerms: AuctionTermsState;
  profiles: TransportProfile[];
  selectedProfile: TransportProfile | null;
  fitAssessments: ItemFitAssessment[];
  itemDimensions: Record<string, ItemDimensionOverride>;
  onChangePickupCosts: (updater: (prev: PickupCostsState) => PickupCostsState) => void;
  onChangeAuctionTerms: (updater: (prev: AuctionTermsState) => AuctionTermsState) => void;
  onSaveProfile: (profile: TransportProfile) => void;
  onDeleteProfile: (profileId: string) => void;
  onSelectProfile: (profileId: string | null) => void;
  onUpdateItemDimension: (itemId: string, dims: ItemDimensionOverride) => void;
}

const VEHICLE_LABELS: Record<VehicleType, string> = {
  pickup: 'Pickup Truck',
  van: 'Cargo Van',
  truck_trailer: 'Truck + Trailer',
  rental: 'Rental Truck / Van',
};

function CostStatusBadge({ status }: { status: CostFieldStatus }) {
  if (status === 'unknown') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8B4A14]">
        <HelpCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Unknown</span>
      </span>
    );
  }
  if (status === 'estimated') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C6214]">
        <span>Estimated</span>
      </span>
    );
  }
  if (status === 'confirmed_zero') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2E5D3E]">
        <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>Confirmed $0</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2E5D3E]">
      <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>Confirmed</span>
    </span>
  );
}

interface EditableCostInputProps {
  id: string;
  label: string;
  value: CostFieldValue;
  unitPrefix?: string;
  unitSuffix?: string;
  step?: string;
  helperText?: string;
  onChange: (next: CostFieldValue) => void;
}

function EditableCostInput({
  id,
  label,
  value,
  unitPrefix = '$',
  unitSuffix,
  helperText,
  onChange,
}: EditableCostInputProps) {
  const numericVal = value.status === 'unknown' ? null : value.amount;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-[#2A221B]">
          {label}
        </label>
        <CostStatusBadge status={value.status} />
      </div>

      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          {unitPrefix && (
            <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
              {unitPrefix}
            </span>
          )}
          <NumericDraftInput
            id={id}
            value={numericVal}
            allowNull
            min={0}
            placeholder={value.status === 'unknown' ? 'Unknown' : '0.00'}
            onChangeValue={(parsed) => {
              if (parsed === null) {
                onChange({ amount: null, status: 'unknown' });
                return;
              }
              const nextStatus: CostFieldStatus =
                value.status === 'estimated'
                  ? 'estimated'
                  : parsed === 0
                    ? 'confirmed_zero'
                    : 'confirmed';
              onChange({ amount: parsed, status: nextStatus });
            }}
            className={`w-full h-9 ${unitPrefix ? 'pl-6' : 'pl-3'} ${
              unitSuffix ? 'pr-12' : 'pr-3'
            } text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25`}
          />
          {unitSuffix && (
            <span className="absolute inset-y-0 right-0 pr-2.5 flex items-center pointer-events-none text-[11px] font-mono text-[#6E6053]">
              {unitSuffix}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onChange({ amount: 0, status: 'confirmed_zero' })}
          className={`h-9 px-2.5 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27] ${
            value.status === 'confirmed_zero'
              ? 'bg-[#2E5D3E] text-white border-[#2E5D3E]'
              : 'bg-white text-[#4A3E33] border-[#CBBBA0] hover:bg-[#F5EFE2]'
          }`}
          title="Confirm as zero"
        >
          $0
        </button>
        <button
          type="button"
          onClick={() =>
            onChange({
              amount: value.amount ?? 0,
              status: value.status === 'estimated' ? 'confirmed' : 'estimated',
            })
          }
          className={`h-9 px-2.5 text-[11px] font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27] ${
            value.status === 'estimated'
              ? 'bg-[#9A6F27] text-white border-[#9A6F27]'
              : 'bg-white text-[#4A3E33] border-[#CBBBA0] hover:bg-[#F5EFE2]'
          }`}
          title="Mark this figure as an estimate"
        >
          Est.
        </button>
      </div>
      {helperText && <p className="text-[11px] text-[#66594D]">{helperText}</p>}
    </div>
  );
}

interface DimensionInputRowProps {
  label: string;
  unitSystem: MeasurementUnitSystem;
  valueInches: number | null;
  optional?: boolean;
  onChangeInches: (next: number | null) => void;
}

function DimensionInputRow({
  label,
  unitSystem,
  valueInches,
  optional = false,
  onChangeInches,
}: DimensionInputRowProps) {
  if (unitSystem === 'metric') {
    const cmVal = inchesToCm(valueInches);
    return (
      <div className="space-y-1">
        <label className="block text-xs font-medium text-[#2A221B]">
          {label} {optional ? <span className="text-[#786A5C]">(optional)</span> : null}
        </label>
        <div className="relative">
          <NumericDraftInput
            ariaLabel={`${label} cm`}
            value={cmVal}
            allowNull
            min={0}
            placeholder={optional ? 'Optional' : 'cm'}
            onChangeValue={(parsed) => {
              if (parsed === null || parsed <= 0) {
                onChangeInches(null);
                return;
              }
              onChangeInches(cmToInches(parsed));
            }}
            className="w-full h-9 pl-3 pr-10 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
          />
          <span className="absolute inset-y-0 right-0 pr-2.5 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
            cm
          </span>
        </div>
      </div>
    );
  }

  const { feet, inches } = inchesToFeetInches(valueInches);
  const isUnset = valueInches === null || valueInches <= 0;

  return (
    <div className="space-y-1">
      <label className="block text-xs font-medium text-[#2A221B]">
        {label} {optional ? <span className="text-[#786A5C]">(optional)</span> : null}
      </label>
      <div className="grid grid-cols-2 gap-1.5">
        <div className="relative">
          <NumericDraftInput
            ariaLabel={`${label} feet`}
            value={isUnset ? null : feet}
            allowNull
            min={0}
            placeholder="0"
            onChangeValue={(ftVal) => {
              if (ftVal === null && inches === 0) {
                onChangeInches(null);
                return;
              }
              const nextTotal = feetInchesToTotalInches(ftVal ?? 0, inches);
              onChangeInches(nextTotal > 0 ? nextTotal : null);
            }}
            className="w-full h-9 pl-2.5 pr-7 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
          />
          <span className="absolute inset-y-0 right-0 pr-2 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
            ft
          </span>
        </div>
        <div className="relative">
          <NumericDraftInput
            ariaLabel={`${label} inches`}
            value={isUnset ? null : inches}
            allowNull
            min={0}
            placeholder="0"
            onChangeValue={(inVal) => {
              if (inVal === null && feet === 0) {
                onChangeInches(null);
                return;
              }
              const nextTotal = feetInchesToTotalInches(feet, inVal ?? 0);
              onChangeInches(nextTotal > 0 ? nextTotal : null);
            }}
            className="w-full h-9 pl-2.5 pr-7 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
          />
          <span className="absolute inset-y-0 right-0 pr-2 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
            in
          </span>
        </div>
      </div>
    </div>
  );
}

export function PickupCostsSection({
  pickupCosts,
  auctionTerms,
  profiles,
  selectedProfile,
  fitAssessments,
  itemDimensions,
  onChangePickupCosts,
  onChangeAuctionTerms,
  onSaveProfile,
  onDeleteProfile,
  onSelectProfile,
  onUpdateItemDimension,
}: PickupCostsSectionProps) {
  const [isRouting, setIsRouting] = useState(false);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);

  // Profile Editor state
  const [showProfileForm, setShowProfileForm] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profName, setProfName] = useState('');
  const [profVehicleType, setProfVehicleType] = useState<VehicleType>('truck_trailer');
  const [profUnitSystem, setProfUnitSystem] = useState<MeasurementUnitSystem>('imperial');
  const [profHasTrailer, setProfHasTrailer] = useState(true);
  const [profTrailerStyle, setProfTrailerStyle] = useState<TrailerStyle>('enclosed');
  const [profLengthIn, setProfLengthIn] = useState<number | null>(144);
  const [profWidthIn, setProfWidthIn] = useState<number | null>(72);
  const [profHeightIn, setProfHeightIn] = useState<number | null>(78);
  const [profDoorWidthIn, setProfDoorWidthIn] = useState<number | null>(63);
  const [profDoorHeightIn, setProfDoorHeightIn] = useState<number | null>(72);
  const [profPayloadLbs, setProfPayloadLbs] = useState<string>('');
  const [profileError, setProfileError] = useState<string | null>(null);

  const [editingDimItemId, setEditingDimItemId] = useState<string | null>(null);

  const openNewProfileForm = (preset6x12 = false) => {
    setEditingProfileId(null);
    setProfName(preset6x12 ? 'F-150 + 6 × 12 enclosed trailer' : '');
    setProfVehicleType('truck_trailer');
    setProfUnitSystem('imperial');
    setProfHasTrailer(true);
    setProfTrailerStyle('enclosed');
    setProfLengthIn(144);
    setProfWidthIn(72);
    setProfHeightIn(78);
    setProfDoorWidthIn(63);
    setProfDoorHeightIn(72);
    setProfPayloadLbs(preset6x12 ? '2000' : '');
    setProfileError(null);
    setShowProfileForm(true);
  };

  const openEditProfileForm = (profile: TransportProfile) => {
    setEditingProfileId(profile.id);
    setProfName(profile.name);
    setProfVehicleType(profile.vehicleType);
    setProfUnitSystem(profile.unitSystem);
    setProfHasTrailer(profile.hasTrailer);
    setProfTrailerStyle(profile.trailerStyle);
    setProfLengthIn(profile.usableLengthIn);
    setProfWidthIn(profile.usableWidthIn);
    setProfHeightIn(profile.usableHeightIn);
    setProfDoorWidthIn(profile.doorWidthIn);
    setProfDoorHeightIn(profile.doorHeightIn);
    if (profile.payloadCapacityLbs !== null) {
      const displayPayload =
        profile.unitSystem === 'metric'
          ? Math.round(profile.payloadCapacityLbs * 0.453592)
          : Math.round(profile.payloadCapacityLbs);
      setProfPayloadLbs(String(displayPayload));
    } else {
      setProfPayloadLbs('');
    }
    setProfileError(null);
    setShowProfileForm(true);
  };

  const handleSaveProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);

    const trimmedName = profName.trim();
    if (!trimmedName) {
      setProfileError('Enter a profile name (for example, "F-150 + 6 × 12 enclosed trailer").');
      return;
    }
    if (!profLengthIn || profLengthIn <= 0 || !profWidthIn || profWidthIn <= 0) {
      setProfileError('Enter usable interior length and width greater than 0.');
      return;
    }

    let payloadLbs: number | null = null;
    if (profPayloadLbs.trim() !== '') {
      const parsed = parseFloat(profPayloadLbs.trim());
      if (Number.isNaN(parsed) || parsed <= 0) {
        setProfileError('Payload capacity must be a positive number.');
        return;
      }
      payloadLbs = profUnitSystem === 'metric' ? Math.round(parsed / 0.453592) : Math.round(parsed);
    }

    const now = new Date().toISOString();
    const existing = editingProfileId ? profiles.find((p) => p.id === editingProfileId) : null;
    const saved: TransportProfile = {
      id: existing ? existing.id : `prof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      vehicleType: profVehicleType,
      unitSystem: profUnitSystem,
      hasTrailer: profHasTrailer || profVehicleType === 'truck_trailer',
      trailerStyle: profTrailerStyle,
      usableLengthIn: profLengthIn,
      usableWidthIn: profWidthIn,
      usableHeightIn: profHeightIn,
      doorWidthIn:
        (profHasTrailer || profVehicleType === 'truck_trailer') && profTrailerStyle === 'enclosed'
          ? profDoorWidthIn
          : null,
      doorHeightIn:
        (profHasTrailer || profVehicleType === 'truck_trailer') && profTrailerStyle === 'enclosed'
          ? profDoorHeightIn
          : null,
      payloadCapacityLbs: payloadLbs,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };

    onSaveProfile(saved);
    onSelectProfile(saved.id);
    setShowProfileForm(false);
  };

  const handleEstimateRoute = async () => {
    const origin = pickupCosts.startingLocation.trim();
    const dest = pickupCosts.facilityLocation.trim();
    if (!origin || !dest) {
      setRouteNotice('Enter both your starting city/postal code and the facility location.');
      return;
    }

    setIsRouting(true);
    setRouteNotice(null);
    try {
      const res = await fetch('/api/estimate-distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin, destination: dest }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        roundTripKm?: number;
        oneWayKm?: number;
        error?: string;
      };
      if (!data.ok || typeof data.roundTripKm !== 'number') {
        setRouteNotice(
          data.error || 'Routing unavailable right now. Enter round-trip km per load manually.'
        );
        return;
      }
      onChangePickupCosts((prev) => ({
        ...prev,
        roundTripKmPerLoad: data.roundTripKm ?? prev.roundTripKmPerLoad,
        roundTripDistanceSource: 'routed',
      }));
      setRouteNotice(
        `Estimated ~${data.oneWayKm} km each way (${data.roundTripKm} km round-trip per load).`
      );
    } catch {
      setRouteNotice('Routing unavailable right now. Enter round-trip km per load manually.');
    } finally {
      setIsRouting(false);
    }
  };

  const loads = Math.max(1, Math.round(pickupCosts.estimatedLoads || 1));
  const roundTripKm = pickupCosts.roundTripKmPerLoad ?? 0;
  const totalKm = Math.round((roundTripKm * loads + (pickupCosts.extraKm || 0)) * 10) / 10;
  const activeRate =
    pickupCosts.distanceCostMode === 'mileage'
      ? pickupCosts.mileageRatePerKm.amount ?? 0
      : pickupCosts.fuelRatePerKm.amount ?? 0;
  const distanceCost = Math.round(totalKm * activeRate * 100) / 100;

  const fitIssueCount = fitAssessments.filter((f) => f.status === 'possible_fit_issue').length;
  const measureCount = fitAssessments.filter((f) => f.status === 'measure_before_pickup').length;

  return (
    <section
      id="pickup-costs"
      aria-label="Pickup, Transport and Costs"
      className="ledger-panel border rounded-xl overflow-hidden shadow-sm"
    >
      {/* Header */}
      <div className="px-6 py-5 bg-[#2A211B] text-[#F8F1E3] border-b border-[#5A4837] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#FBF5E8]">
            Pickup, Transport &amp; Auction Costs
          </h2>
          <p className="mt-0.5 text-xs text-[#D6C7B2]">
            Plan distance, trailer clearance, crew labour, cleanout deadlines, and confirmed or
            estimated auction fees.
          </p>
        </div>
        <div className="text-xs font-mono tabular-nums text-[#E9C982] whitespace-nowrap shrink-0">
          {totalKm > 0 ? `${totalKm} km total · $${distanceCost.toFixed(2)} travel` : 'Enter distance'}
        </div>
      </div>

      <div className="p-6 space-y-8">
        {/* 1. Route, Distance & Trip Count */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6DAC4]">
            <h3 className="text-base font-semibold text-[#1F1914]">
              1. Route, Distance &amp; Cleanout Deadline
            </h3>
            <span className="text-xs text-[#6B5D4F]">
              {pickupCosts.roundTripDistanceSource === 'routed'
                ? 'Distance routed automatically'
                : pickupCosts.roundTripDistanceSource === 'manual'
                  ? 'Manual distance entered'
                  : 'Distance pending'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="starting-location" className="block text-xs font-semibold text-[#2A221B]">
                Starting City or Postal Code
              </label>
              <input
                id="starting-location"
                type="text"
                value={pickupCosts.startingLocation}
                onChange={(e) =>
                  onChangePickupCosts((prev) => ({ ...prev, startingLocation: e.target.value }))
                }
                placeholder="e.g. Kitchener, ON or N2G 1A1"
                className="w-full h-10 px-3 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="facility-location" className="block text-xs font-semibold text-[#2A221B]">
                Facility Location (from Listing)
              </label>
              <div className="flex gap-2">
                <input
                  id="facility-location"
                  type="text"
                  value={pickupCosts.facilityLocation}
                  onChange={(e) =>
                    onChangePickupCosts((prev) => ({ ...prev, facilityLocation: e.target.value }))
                  }
                  placeholder="e.g. 1245 Franklin Blvd, Cambridge, ON"
                  className="flex-1 min-w-0 h-10 px-3 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <button
                  type="button"
                  onClick={handleEstimateRoute}
                  disabled={isRouting}
                  className="h-10 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2A211B] bg-[#F3E9D4] hover:bg-[#EADBC0] border border-[#C5AF88] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
                  title="Estimate round-trip road distance"
                >
                  {isRouting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isRouting ? 'Routing...' : 'Calculate'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="round-trip-km" className="text-xs font-semibold text-[#2A221B]">
                  Round-Trip Distance / Load (km)
                </label>
                {pickupCosts.roundTripKmPerLoad === null && (
                  <span className="text-[11px] font-medium text-[#8B4A14]">Unknown</span>
                )}
              </div>
              <div className="relative">
                <NumericDraftInput
                  id="round-trip-km"
                  value={pickupCosts.roundTripKmPerLoad}
                  allowNull
                  min={0}
                  placeholder="Enter manual km"
                  onChangeValue={(val) => {
                    if (val === null) {
                      onChangePickupCosts((prev) => ({
                        ...prev,
                        roundTripKmPerLoad: null,
                        roundTripDistanceSource: 'unknown',
                      }));
                      return;
                    }
                    onChangePickupCosts((prev) => ({
                      ...prev,
                      roundTripKmPerLoad: val,
                      roundTripDistanceSource: 'manual',
                    }));
                  }}
                  className="w-full h-10 pl-3 pr-10 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
                  km
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="extra-km" className="block text-xs font-semibold text-[#2A221B]">
                Extra Kilometres (Dump / Stops)
              </label>
              <div className="relative">
                <NumericDraftInput
                  id="extra-km"
                  value={pickupCosts.extraKm}
                  min={0}
                  defaultOnBlur={0}
                  onChangeValue={(val) =>
                    onChangePickupCosts((prev) => ({
                      ...prev,
                      extraKm: val ?? 0,
                    }))
                  }
                  className="w-full h-10 pl-3 pr-10 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
                  km
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="estimated-loads" className="block text-xs font-semibold text-[#2A221B]">
                Estimated Number of Loads / Trips
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangePickupCosts((prev) => ({
                      ...prev,
                      estimatedLoads: Math.max(1, (prev.estimatedLoads || 1) - 1),
                    }))
                  }
                  className="h-10 w-10 flex items-center justify-center text-base font-semibold bg-white border border-[#CBBBA0] hover:bg-[#F5EFE2] rounded-md cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
                  aria-label="Decrease loads"
                >
                  −
                </button>
                <NumericDraftInput
                  id="estimated-loads"
                  value={loads}
                  integerOnly
                  min={1}
                  defaultOnBlur={1}
                  onChangeValue={(parsed) =>
                    onChangePickupCosts((prev) => ({
                      ...prev,
                      estimatedLoads: parsed !== null ? Math.max(1, parsed) : 1,
                    }))
                  }
                  className="flex-1 min-w-0 h-10 px-3 text-center text-sm font-mono font-semibold tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <button
                  type="button"
                  onClick={() =>
                    onChangePickupCosts((prev) => ({
                      ...prev,
                      estimatedLoads: Math.max(1, (prev.estimatedLoads || 1) + 1),
                    }))
                  }
                  className="h-10 w-10 flex items-center justify-center text-base font-semibold bg-white border border-[#CBBBA0] hover:bg-[#F5EFE2] rounded-md cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
                  aria-label="Increase loads"
                >
                  +
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cleanout-deadline" className="block text-xs font-semibold text-[#2A221B]">
                Cleanout Deadline
              </label>
              <input
                id="cleanout-deadline"
                type="text"
                value={pickupCosts.cleanoutDeadline}
                onChange={(e) =>
                  onChangePickupCosts((prev) => ({ ...prev, cleanoutDeadline: e.target.value }))
                }
                placeholder="e.g. 48 hours · Thu Dec 18 5:00 PM"
                className="w-full h-10 px-3 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
              />
            </div>
          </div>

          {routeNotice && (
            <p className="text-xs text-[#4A3E33] bg-[#FAF4E8] border border-[#E1D4BB] rounded-md px-3 py-2">
              {routeNotice}
            </p>
          )}
        </div>

        {/* 2. Reusable Transport Profiles & Trailer Fit Checks */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[#E6DAC4]">
            <div>
              <h3 className="text-base font-semibold text-[#1F1914]">
                2. Transport Profiles &amp; Cargo Fit Check
              </h3>
              <p className="text-xs text-[#6B5D4F]">
                Save vehicles and trailer clearances locally to reuse across auctions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openNewProfileForm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#2A211B] bg-[#F5EFE2] hover:bg-[#EAE0CB] border border-[#C8B48E] rounded-md cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
              >
                <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>6 × 12 Enclosed Preset</span>
              </button>
              <button
                type="button"
                onClick={() => openNewProfileForm(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2A211B] hover:bg-[#3B3028] rounded-md cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New Transport Profile</span>
              </button>
            </div>
          </div>

          {/* Active Profile Selector */}
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1 space-y-1.5">
              <label htmlFor="transport-profile-select" className="block text-xs font-semibold text-[#2A221B]">
                Selected Transport Profile
              </label>
              <select
                id="transport-profile-select"
                value={selectedProfile?.id || ''}
                onChange={(e) => onSelectProfile(e.target.value || null)}
                className="w-full h-10 px-3 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
              >
                <option value="">No profile selected (choose or create one)</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {VEHICLE_LABELS[p.vehicleType]}
                    {p.hasTrailer ? ` (${p.trailerStyle})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {selectedProfile && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditProfileForm(selectedProfile)}
                  className="h-10 px-3.5 text-xs font-medium text-[#2A211B] bg-white border border-[#CBBBA0] hover:bg-[#F5EFE2] rounded-md cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
                >
                  Edit Profile
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteProfile(selectedProfile.id)}
                  className="h-10 px-3 inline-flex items-center gap-1 text-xs font-medium text-[#8B2E22] bg-white border border-[#DFB9B3] hover:bg-[#FDF2F0] rounded-md cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B2E22]"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>

          {/* Selected Profile Specification Summary */}
          {selectedProfile && !showProfileForm && (
            <div className="p-4 rounded-lg bg-[#FAF5EA] border border-[#DFD2B8] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <span className="text-[#6B5D4F] block">Configuration</span>
                <span className="font-semibold text-[#1C1612]">
                  {VEHICLE_LABELS[selectedProfile.vehicleType]}
                  {selectedProfile.hasTrailer ? ` · ${selectedProfile.trailerStyle} trailer` : ''}
                </span>
              </div>
              <div>
                <span className="text-[#6B5D4F] block">Usable Interior (L × W × H)</span>
                <span className="font-mono tabular-nums font-semibold text-[#1C1612]">
                  {formatInchesDisplay(selectedProfile.usableLengthIn, selectedProfile.unitSystem)} ×{' '}
                  {formatInchesDisplay(selectedProfile.usableWidthIn, selectedProfile.unitSystem)}
                  {selectedProfile.usableHeightIn
                    ? ` × ${formatInchesDisplay(selectedProfile.usableHeightIn, selectedProfile.unitSystem)}`
                    : ''}
                </span>
              </div>
              <div>
                <span className="text-[#6B5D4F] block">
                  {selectedProfile.hasTrailer && selectedProfile.trailerStyle === 'enclosed'
                    ? 'Door Opening (W × H)'
                    : 'Door / Clearance'}
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#1C1612]">
                  {selectedProfile.hasTrailer && selectedProfile.trailerStyle === 'enclosed'
                    ? `${formatInchesDisplay(selectedProfile.doorWidthIn, selectedProfile.unitSystem)} × ${formatInchesDisplay(
                        selectedProfile.doorHeightIn,
                        selectedProfile.unitSystem
                      )}`
                    : 'Open deck'}
                </span>
              </div>
              <div>
                <span className="text-[#6B5D4F] block">Payload Capacity</span>
                <span className="font-mono tabular-nums font-semibold text-[#1C1612]">
                  {selectedProfile.payloadCapacityLbs
                    ? selectedProfile.unitSystem === 'metric'
                      ? `${Math.round(selectedProfile.payloadCapacityLbs * 0.453592)} kg`
                      : `${selectedProfile.payloadCapacityLbs.toLocaleString()} lbs`
                    : 'Optional / not set'}
                </span>
              </div>
            </div>
          )}

          {/* Profile Create / Edit Form */}
          {showProfileForm && (
            <form
              onSubmit={handleSaveProfileSubmit}
              className="p-5 rounded-lg bg-[#FAF5EA] border border-[#CBB68F] space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#DFD2B8]">
                <h4 className="text-sm font-semibold text-[#1F1914]">
                  {editingProfileId ? 'Edit Transport Profile' : 'Save New Transport Profile'}
                </h4>
                <div className="flex items-center gap-1 p-0.5 bg-[#EBE0CB] rounded-md">
                  <button
                    type="button"
                    onClick={() => setProfUnitSystem('imperial')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      profUnitSystem === 'imperial'
                        ? 'bg-white text-[#1C1612] shadow-xs'
                        : 'text-[#5A4D41] hover:text-[#1C1612]'
                    }`}
                  >
                    Feet &amp; Inches
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfUnitSystem('metric')}
                    className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                      profUnitSystem === 'metric'
                        ? 'bg-white text-[#1C1612] shadow-xs'
                        : 'text-[#5A4D41] hover:text-[#1C1612]'
                    }`}
                  >
                    Metric (cm / kg)
                  </button>
                </div>
              </div>

              {profileError && (
                <p role="alert" className="text-xs text-[#8B2E22] bg-[#FDF2F0] border border-[#E5B8B2] rounded p-2.5">
                  {profileError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label htmlFor="profile-name" className="block text-xs font-medium text-[#2A221B]">
                    Profile Name
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    placeholder="F-150 + 6 × 12 enclosed trailer"
                    className="w-full h-9 px-3 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="profile-vehicle-type" className="block text-xs font-medium text-[#2A221B]">
                    Vehicle Type
                  </label>
                  <select
                    id="profile-vehicle-type"
                    value={profVehicleType}
                    onChange={(e) => {
                      const nextType = e.target.value as VehicleType;
                      setProfVehicleType(nextType);
                      if (nextType === 'truck_trailer') setProfHasTrailer(true);
                    }}
                    className="w-full h-9 px-2.5 text-sm text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                  >
                    <option value="pickup">Pickup</option>
                    <option value="van">Van</option>
                    <option value="truck_trailer">Truck &amp; Trailer</option>
                    <option value="rental">Rental</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="profile-payload" className="block text-xs font-medium text-[#2A221B]">
                    Payload ({profUnitSystem === 'metric' ? 'kg' : 'lbs'}){' '}
                    <span className="text-[#786A5C]">(optional)</span>
                  </label>
                  <NumericDraftInput
                    id="profile-payload"
                    value={profPayloadLbs.trim() === '' ? null : parseFloat(profPayloadLbs) || null}
                    allowNull
                    min={0}
                    placeholder="Optional"
                    onChangeValue={(val) => setProfPayloadLbs(val === null ? '' : String(val))}
                    className="w-full h-9 px-3 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-2 font-medium text-[#2A221B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profHasTrailer || profVehicleType === 'truck_trailer'}
                    onChange={(e) => setProfHasTrailer(e.target.checked)}
                    disabled={profVehicleType === 'truck_trailer'}
                    className="w-4 h-4 accent-[#9A6F27]"
                  />
                  <span>Includes trailer dimensions</span>
                </label>

                {(profHasTrailer || profVehicleType === 'truck_trailer') && (
                  <div className="flex items-center gap-3">
                    <span className="text-[#6B5D4F] font-medium">Trailer Style:</span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="trailer-style"
                        checked={profTrailerStyle === 'enclosed'}
                        onChange={() => setProfTrailerStyle('enclosed')}
                        className="accent-[#9A6F27]"
                      />
                      <span>Enclosed</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="trailer-style"
                        checked={profTrailerStyle === 'open'}
                        onChange={() => setProfTrailerStyle('open')}
                        className="accent-[#9A6F27]"
                      />
                      <span>Open</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <DimensionInputRow
                  label="Usable Length"
                  unitSystem={profUnitSystem}
                  valueInches={profLengthIn}
                  onChangeInches={setProfLengthIn}
                />
                <DimensionInputRow
                  label="Usable Width"
                  unitSystem={profUnitSystem}
                  valueInches={profWidthIn}
                  onChangeInches={setProfWidthIn}
                />
                <DimensionInputRow
                  label="Interior Height"
                  unitSystem={profUnitSystem}
                  valueInches={profHeightIn}
                  optional
                  onChangeInches={setProfHeightIn}
                />

                {(profHasTrailer || profVehicleType === 'truck_trailer') &&
                  profTrailerStyle === 'enclosed' && (
                    <>
                      <DimensionInputRow
                        label="Door Width"
                        unitSystem={profUnitSystem}
                        valueInches={profDoorWidthIn}
                        onChangeInches={setProfDoorWidthIn}
                      />
                      <DimensionInputRow
                        label="Door Height"
                        unitSystem={profUnitSystem}
                        valueInches={profDoorHeightIn}
                        onChangeInches={setProfDoorHeightIn}
                      />
                    </>
                  )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#8C6214] hover:bg-[#75510F] rounded-md cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27]"
                >
                  Save Profile
                </button>
                <button
                  type="button"
                  onClick={() => setShowProfileForm(false)}
                  className="px-3.5 py-2 text-xs font-medium text-[#3B3028] bg-white border border-[#CBBBA0] hover:bg-[#F5EFE2] rounded-md cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Bulky Item Fit Assessments */}
          {fitAssessments.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#2A221B]">
                  <Ruler className="w-3.5 h-3.5 text-[#8C6214]" aria-hidden="true" />
                  <span>Bulky Item Fit Check ({fitAssessments.length} detected)</span>
                </div>
                <span className="text-xs text-[#6B5D4F]">
                  {fitIssueCount > 0 ? `${fitIssueCount} possible fit issue · ` : ''}
                  {measureCount > 0 ? `${measureCount} measure before pickup` : 'All dimensions checked'}
                </span>
              </div>

              <div className="border border-[#E1D4BB] rounded-lg divide-y divide-[#ECE3D0] bg-white">
                {fitAssessments.map((itemFit) => {
                  const isEditingDim = editingDimItemId === itemFit.itemId;
                  const dims = itemDimensions[itemFit.itemId] || {
                    lengthIn: null,
                    widthIn: null,
                    heightIn: null,
                  };
                  const activeUnit = selectedProfile?.unitSystem || 'imperial';

                  return (
                    <div key={itemFit.itemId} className="p-3 space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#1C1612]">{itemFit.itemName}</span>
                            {itemFit.knownDimensionsLabel && (
                              <span className="font-mono text-[11px] text-[#5C4E41]">
                                · {itemFit.knownDimensionsLabel}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#5C4E41]">{itemFit.reason}</p>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          {itemFit.status === 'possible_fit_issue' ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#8B2E22]">
                              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Possible fit issue</span>
                            </span>
                          ) : itemFit.status === 'measure_before_pickup' ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#8C6214]">
                              <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Measure before pickup</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#2E5D3E]">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Fits profile</span>
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setEditingDimItemId(isEditingDim ? null : itemFit.itemId)
                            }
                            className="px-2.5 py-1 text-[11px] font-medium text-[#2A211B] bg-[#FAF5EA] hover:bg-[#EFE4CE] border border-[#CBBBA0] rounded cursor-pointer whitespace-nowrap"
                          >
                            {isEditingDim ? 'Done' : 'Set Dimensions'}
                          </button>
                        </div>
                      </div>

                      {isEditingDim && (
                        <div className="pt-2 border-t border-[#ECE3D0] grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <DimensionInputRow
                            label="Item Length"
                            unitSystem={activeUnit}
                            valueInches={dims.lengthIn}
                            optional
                            onChangeInches={(val) =>
                              onUpdateItemDimension(itemFit.itemId, { ...dims, lengthIn: val })
                            }
                          />
                          <DimensionInputRow
                            label="Item Width"
                            unitSystem={activeUnit}
                            valueInches={dims.widthIn}
                            optional
                            onChangeInches={(val) =>
                              onUpdateItemDimension(itemFit.itemId, { ...dims, widthIn: val })
                            }
                          />
                          <DimensionInputRow
                            label="Item Height"
                            unitSystem={activeUnit}
                            valueInches={dims.heightIn}
                            optional
                            onChangeInches={(val) =>
                              onUpdateItemDimension(itemFit.itemId, { ...dims, heightIn: val })
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 3. Helper, Rental, Fuel/Mileage & Disposal Costs */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6DAC4]">
            <h3 className="text-base font-semibold text-[#1F1914]">
              3. Transport, Labour &amp; Cleanout Expenses
            </h3>
            <div className="flex items-center gap-1 p-0.5 bg-[#EBE0CB] rounded-md">
              <button
                type="button"
                onClick={() =>
                  onChangePickupCosts((prev) => ({ ...prev, distanceCostMode: 'fuel' }))
                }
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer transition-colors ${
                  pickupCosts.distanceCostMode === 'fuel'
                    ? 'bg-white text-[#1C1612] shadow-xs'
                    : 'text-[#5A4D41] hover:text-[#1C1612]'
                }`}
              >
                Fuel Only ($/km)
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangePickupCosts((prev) => ({ ...prev, distanceCostMode: 'mileage' }))
                }
                className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer transition-colors ${
                  pickupCosts.distanceCostMode === 'mileage'
                    ? 'bg-white text-[#1C1612] shadow-xs'
                    : 'text-[#5A4D41] hover:text-[#1C1612]'
                }`}
              >
                All-In Mileage ($/km)
              </button>
            </div>
          </div>

          <p className="text-xs text-[#66594D]">
            {pickupCosts.distanceCostMode === 'mileage'
              ? `Using all-in mileage rate (${totalKm} km across ${loads} ${
                  loads === 1 ? 'load' : 'loads'
                } = $${distanceCost.toFixed(2)}). Fuel charge is excluded to avoid counting fuel twice.`
              : `Using fuel-only rate (${totalKm} km across ${loads} ${
                  loads === 1 ? 'load' : 'loads'
                } = $${distanceCost.toFixed(2)}).`}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {pickupCosts.distanceCostMode === 'fuel' ? (
              <EditableCostInput
                id="fuel-rate-km"
                label="Fuel Rate per km"
                value={pickupCosts.fuelRatePerKm}
                unitSuffix="/ km"
                helperText={`Calculated distance cost: $${distanceCost.toFixed(2)} CAD`}
                onChange={(next) =>
                  onChangePickupCosts((prev) => ({ ...prev, fuelRatePerKm: next }))
                }
              />
            ) : (
              <EditableCostInput
                id="mileage-rate-km"
                label="All-In Mileage Rate per km"
                value={pickupCosts.mileageRatePerKm}
                unitSuffix="/ km"
                helperText={`Calculated mileage cost: $${distanceCost.toFixed(2)} CAD`}
                onChange={(next) =>
                  onChangePickupCosts((prev) => ({ ...prev, mileageRatePerKm: next }))
                }
              />
            )}

            <div className="space-y-1.5">
              <label htmlFor="helper-count" className="block text-xs font-semibold text-[#2A221B]">
                Helpers Needed
              </label>
              <NumericDraftInput
                id="helper-count"
                value={pickupCosts.helperCount}
                integerOnly
                min={0}
                defaultOnBlur={0}
                onChangeValue={(val) =>
                  onChangePickupCosts((prev) => ({
                    ...prev,
                    helperCount: val ?? 0,
                  }))
                }
                className="w-full h-9 px-3 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
              />
              <p className="text-[11px] text-[#66594D]">0 for solo pickup</p>
            </div>

            <EditableCostInput
              id="labour-cost"
              label="Total Helper Labour"
              value={pickupCosts.labourCost}
              unitSuffix="CAD"
              onChange={(next) =>
                onChangePickupCosts((prev) => ({ ...prev, labourCost: next }))
              }
            />

            <EditableCostInput
              id="rental-cost"
              label="Truck or Trailer Rental"
              value={pickupCosts.rentalCost}
              unitSuffix="CAD"
              onChange={(next) =>
                onChangePickupCosts((prev) => ({ ...prev, rentalCost: next }))
              }
            />

            <EditableCostInput
              id="disposal-cost"
              label="Disposal / Dump Fees"
              value={pickupCosts.disposalCost}
              unitSuffix="CAD"
              onChange={(next) =>
                onChangePickupCosts((prev) => ({ ...prev, disposalCost: next }))
              }
            />

            <EditableCostInput
              id="other-cost"
              label="Other Costs (Locks, Supplies, Tolls)"
              value={pickupCosts.otherCost}
              unitSuffix="CAD"
              onChange={(next) =>
                onChangePickupCosts((prev) => ({ ...prev, otherCost: next }))
              }
            />
          </div>
        </div>

        {/* 4. Auction Fees, Sales Tax & Refundable Deposit */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6DAC4]">
            <h3 className="text-base font-semibold text-[#1F1914]">
              4. Auction Fees, Tax &amp; Refundable Deposit
            </h3>
            <span className="text-xs text-[#6B5D4F]">
              Prefilled from listing where found · missing terms shown as Unknown
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <EditableCostInput
              id="buyers-premium-pct"
              label="Buyer's Premium (%)"
              value={auctionTerms.buyersPremiumPct}
              unitPrefix=""
              unitSuffix="%"
              step="0.5"
              onChange={(next) =>
                onChangeAuctionTerms((prev) => ({ ...prev, buyersPremiumPct: next }))
              }
            />

            <EditableCostInput
              id="admin-fee"
              label="Facility / Admin Fee"
              value={auctionTerms.auctionAdminFee}
              unitSuffix="CAD"
              onChange={(next) =>
                onChangeAuctionTerms((prev) => ({ ...prev, auctionAdminFee: next }))
              }
            />

            <div className="space-y-1.5">
              <EditableCostInput
                id="sales-tax-pct"
                label="Sales Tax (%)"
                value={auctionTerms.salesTaxPct}
                unitPrefix=""
                unitSuffix="%"
                step="0.5"
                onChange={(next) =>
                  onChangeAuctionTerms((prev) => ({ ...prev, salesTaxPct: next }))
                }
              />
              <div>
                <label htmlFor="tax-applies-to" className="sr-only">
                  Apply Sales Tax To
                </label>
                <select
                  id="tax-applies-to"
                  value={auctionTerms.taxAppliesTo}
                  onChange={(e) =>
                    onChangeAuctionTerms((prev) => ({
                      ...prev,
                      taxAppliesTo: e.target.value as TaxAppliesTo,
                    }))
                  }
                  className="w-full h-8 px-2 text-xs text-[#1C1612] bg-white border border-[#CBBBA0] rounded focus:outline-none focus:border-[#9A6F27]"
                >
                  <option value="bid_and_fees">Tax applies to Bid + Fees</option>
                  <option value="bid_only">Tax applies to Bid only</option>
                  <option value="fees_only">Tax applies to Fees only</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <EditableCostInput
                id="refundable-deposit"
                label="Refundable Cleaning Deposit"
                value={auctionTerms.refundableDeposit}
                unitSuffix="CAD"
                onChange={(next) =>
                  onChangeAuctionTerms((prev) => ({ ...prev, refundableDeposit: next }))
                }
              />
              <label className="inline-flex items-start gap-2 text-[11px] text-[#4A3E33] cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={auctionTerms.expectToLoseDeposit}
                  onChange={(e) =>
                    onChangeAuctionTerms((prev) => ({
                      ...prev,
                      expectToLoseDeposit: e.target.checked,
                    }))
                  }
                  className="mt-0.5 w-3.5 h-3.5 accent-[#9A6F27]"
                />
                <span>
                  Expect to forfeit deposit (counts in upfront cash always; counted as a cost only
                  when checked)
                </span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
