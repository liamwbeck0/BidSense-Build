import { ExternalLink } from 'lucide-react';
import type { ImportedListing } from '../types';

interface ListingDetailsProps {
  listing: ImportedListing | null;
  isLoading: boolean;
  error: string | null;
}

function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ListingDetails({ listing, isLoading, error }: ListingDetailsProps) {
  if (isLoading) {
    return (
      <section
        id="details"
        aria-label="Extracted Listing Details"
        className="parchment-panel border rounded-xl p-6 shadow-sm"
      >
        <div className="flex items-center justify-between pb-4 border-b border-[#DFD2B8]">
          <h2 className="font-display text-lg font-semibold text-[#1C1612]">Listing Details</h2>
          <span className="text-xs font-mono text-[#6E6053]">Fetching...</span>
        </div>
        <div className="divide-y divide-[#EAE0CB] mt-2">
          {Array.from({ length: 7 }).map((_, idx) => (
            <div key={idx} className="py-3.5 flex items-center justify-between gap-4">
              <div className="h-3.5 w-24 bg-[#EAE0CB] rounded animate-pulse" />
              <div className="h-4 w-40 bg-[#EAE0CB] rounded animate-pulse" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (!listing) {
    return (
      <section
        id="details"
        aria-label="Extracted Listing Details"
        className="parchment-panel border rounded-xl p-6 shadow-sm"
      >
        <div className="flex items-center justify-between pb-4 border-b border-[#DFD2B8]">
          <h2 className="font-display text-lg font-semibold text-[#1C1612]">Listing Details</h2>
          <span className="text-xs text-[#6E6053]">No listing loaded</span>
        </div>
        <div className="py-10 text-center">
          <p className="text-sm font-medium text-[#2A221B]">
            {error ? 'Import did not return listing data' : 'Ready to import a public listing'}
          </p>
          <p className="mt-1.5 text-xs text-[#5A4C3E] max-w-xs mx-auto leading-relaxed">
            Enter a public <span className="font-mono text-[#1C1612]">https://bid13.com</span> or{' '}
            <span className="font-mono text-[#1C1612]">https://www.storagetreasures.com</span>{' '}
            auction URL above to extract unit specifications, pricing, cleanout terms, and
            exclusions.
          </p>
        </div>
      </section>
    );
  }

  const primaryRows = [
    { label: 'Unit Name', value: listing.unitName, mono: false, emphasis: true },
    { label: 'Size', value: listing.size, mono: true, emphasis: false },
    {
      label: listing.bidLabel || 'Bid Shown',
      value: listing.bidShown,
      mono: true,
      emphasis: true,
    },
    { label: 'Deposit', value: listing.deposit, mono: true, emphasis: false },
    { label: 'Sales Tax', value: listing.salesTax, mono: true, emphasis: false },
    ...(listing.buyersPremium && listing.buyersPremium !== 'Not specified'
      ? [{ label: "Buyer's Premium", value: listing.buyersPremium, mono: true, emphasis: false }]
      : []),
  ];

  const safeExternalUrl = isSafeHttpsUrl(listing.finalUrl) ? listing.finalUrl : null;

  return (
    <section
      id="details"
      aria-label="Extracted Listing Details"
      className="parchment-panel border rounded-xl p-6 shadow-sm"
    >
      <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#DFD2B8]">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold text-[#1C1612] truncate">
            {listing.unitName}
          </h2>
          <p className="mt-0.5 text-xs text-[#5A4C3E] truncate">
            {[
              listing.facilityName !== 'Not specified' ? listing.facilityName : null,
              listing.location !== 'Not specified' ? listing.location : null,
              listing.auctionId ? `Auction #${listing.auctionId}` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Extracted from auction listing'}
          </p>
        </div>
        {safeExternalUrl && (
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7A5920] hover:text-[#4F3912] hover:underline whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27] rounded"
          >
            <span>Source</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        )}
      </div>

      <dl className="divide-y divide-[#EAE0CB]">
        {primaryRows.map((row) => (
          <div
            key={row.label}
            className="py-3 flex items-baseline justify-between gap-6"
          >
            <dt className="text-xs font-medium text-[#5A4C3E] shrink-0">{row.label}</dt>
            <dd
              className={`text-sm text-right ${
                row.mono ? 'font-mono tabular-nums' : ''
              } ${row.emphasis ? 'font-semibold text-[#1C1612]' : 'text-[#2A221B]'}`}
            >
              {row.value}
            </dd>
          </div>
        ))}

        <div className="py-3.5 space-y-1.5">
          <dt className="text-xs font-medium text-[#5A4C3E]">Cleanout Terms</dt>
          <dd className="text-sm text-[#2A221B] leading-relaxed">{listing.cleanoutTerms}</dd>
        </div>

        <div className="py-3.5 space-y-1.5">
          <dt className="text-xs font-medium text-[#5A4C3E]">Exclusions</dt>
          <dd className="text-sm text-[#2A221B] leading-relaxed">{listing.exclusions}</dd>
        </div>

        {listing.notes && (
          <div className="py-3.5 space-y-1.5">
            <dt className="text-xs font-medium text-[#5A4C3E]">Unit Notes</dt>
            <dd className="text-sm text-[#3C3024] leading-relaxed">{listing.notes}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
