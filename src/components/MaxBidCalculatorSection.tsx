import { AlertCircle, Calculator, CheckCircle2, Info } from 'lucide-react';
import { NumericDraftInput } from './NumericDraftInput';
import type {
  AuctionTermsState,
  BidCalculationSummary,
  BidCalculatorState,
  BidScenarioType,
} from '../types';

interface MaxBidCalculatorSectionProps {
  bidState: BidCalculatorState;
  auctionTerms?: AuctionTermsState;
  summary: BidCalculationSummary;
  onChangeBidState: (updater: (prev: BidCalculatorState) => BidCalculatorState) => void;
  onChangeAuctionTerms?: (updater: (prev: AuctionTermsState) => AuctionTermsState) => void;
}

export function MaxBidCalculatorSection({
  bidState,
  auctionTerms,
  summary,
  onChangeBidState,
  onChangeAuctionTerms,
}: MaxBidCalculatorSectionProps) {
  const { activeScenario, quickSale, patientSale } = summary;
  const bpStatus = auctionTerms?.buyersPremiumPct.status ?? 'unknown';
  const bpAmountVal = bpStatus === 'unknown' ? null : auctionTerms?.buyersPremiumPct.amount ?? 0;

  const setScenario = (scenario: BidScenarioType) => {
    onChangeBidState((prev) => ({ ...prev, activeScenario: scenario }));
  };

  return (
    <section
      id="max-bid"
      aria-label="Max Bid Calculator"
      className="ledger-panel border rounded-xl overflow-hidden shadow-sm"
    >
      {/* Header */}
      <div className="px-6 py-5 bg-[#2A211B] text-[#F8F1E3] border-b border-[#5A4837] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Calculator className="w-5 h-5 text-[#E4BD6B] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#FBF5E8]">
              Max Bid &amp; Resale Scenarios
            </h2>
            <p className="mt-0.5 text-xs text-[#D6C7B2]">
              Calculates all-in cost, upfront cash, profit at your proposed bid, and the highest bid
              meeting your target profit.
            </p>
          </div>
        </div>
      </div>

      <div className="p-6 space-y-6">
        {/* Unknown / Estimated Notices */}
        {(summary.unknownFields.length > 0 || summary.estimatedFields.length > 0) && (
          <div className="p-3.5 rounded-lg bg-[#FAF4E7] border border-[#DFCEA8] text-xs text-[#3C3024] space-y-1">
            {summary.unknownFields.length > 0 && (
              <p>
                <span className="font-semibold text-[#8B4A14]">Unknown inputs treated as $0 / 0%: </span>
                {summary.unknownFields.join(', ')}. Confirm or estimate them in Pickup &amp; Costs.
              </p>
            )}
            {summary.estimatedFields.length > 0 && (
              <p>
                <span className="font-semibold text-[#8C6214]">Estimated costs included: </span>
                {summary.estimatedFields.join(', ')}.
              </p>
            )}
          </div>
        )}

        {/* Buyer Bid Inputs & Primary KPI Outputs */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-4 p-4 rounded-lg bg-[#FAF5EA] border border-[#DFD2B8] space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="proposed-bid-input" className="block text-xs font-semibold text-[#2A221B]">
                Your Proposed Bid (CAD)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-sm font-mono text-[#6E6053]">
                  $
                </span>
                <NumericDraftInput
                  id="proposed-bid-input"
                  value={bidState.proposedBid}
                  min={0}
                  defaultOnBlur={0}
                  onChangeValue={(val) =>
                    onChangeBidState((prev) => ({
                      ...prev,
                      proposedBid: val ?? 0,
                    }))
                  }
                  className="w-full h-10 pl-7 pr-12 text-base font-mono font-bold tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
                  CAD
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="target-profit-input" className="block text-xs font-semibold text-[#2A221B]">
                Target Minimum Profit (CAD)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-sm font-mono text-[#6E6053]">
                  $
                </span>
                <NumericDraftInput
                  id="target-profit-input"
                  value={bidState.targetProfit}
                  min={0}
                  defaultOnBlur={0}
                  onChangeValue={(val) =>
                    onChangeBidState((prev) => ({
                      ...prev,
                      targetProfit: val ?? 0,
                    }))
                  }
                  className="w-full h-10 pl-7 pr-12 text-base font-mono font-bold tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                />
                <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
                  CAD
                </span>
              </div>
            </div>

            {auctionTerms && onChangeAuctionTerms && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="calc-buyers-premium" className="text-xs font-semibold text-[#2A221B]">
                    Buyer&apos;s Premium (%)
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-[#6E6053]">
                    {bpStatus === 'unknown' ? 'Unknown (0%)' : `+$${summary.buyersPremiumAmount.toFixed(2)}`}
                  </span>
                </div>
                <div className="relative">
                  <NumericDraftInput
                    id="calc-buyers-premium"
                    value={bpAmountVal}
                    allowNull
                    min={0}
                    placeholder="Unknown (e.g. 15)"
                    onChangeValue={(val) =>
                      onChangeAuctionTerms((prev) => ({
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
                    className="w-full h-9 pl-3 pr-8 text-sm font-mono font-semibold tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
                  />
                  <span className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-xs font-mono text-[#6E6053]">
                    %
                  </span>
                </div>
              </div>
            )}

            {summary.maxBid !== null && (
              <button
                type="button"
                onClick={() =>
                  onChangeBidState((prev) => ({ ...prev, proposedBid: summary.maxBid ?? prev.proposedBid }))
                }
                className="w-full py-2 px-3 text-xs font-semibold text-[#2A211B] bg-[#EFE3CA] hover:bg-[#E5D3AE] border border-[#C6AC7D] rounded-md cursor-pointer transition-colors"
              >
                Set Proposed Bid to Max Bid (${summary.maxBid.toFixed(2)})
              </button>
            )}
          </div>

          {/* 4 Live Outcome Metrics */}
          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg border border-[#DDD1BA] bg-white flex flex-col justify-between">
              <span className="text-xs font-medium text-[#6B5D4F]">All-In Cost (Economic)</span>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#1C1612]">
                ${summary.allInCost.toFixed(2)}
              </div>
              <p className="mt-1 text-[11px] text-[#6B5D4F]">
                Bid + fees + tax + transport/cleanout
                {summary.depositLossCost > 0
                  ? ` + $${summary.depositLossCost.toFixed(2)} expected forfeited deposit`
                  : ' (refundable deposit excluded from cost)'}
              </p>
            </div>

            <div className="p-4 rounded-lg border border-[#DDD1BA] bg-white flex flex-col justify-between">
              <span className="text-xs font-medium text-[#6B5D4F]">Cash Needed Upfront</span>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#1C1612]">
                ${summary.cashNeededUpfront.toFixed(2)}
              </div>
              <p className="mt-1 text-[11px] text-[#6B5D4F]">
                Includes ${summary.depositAmount.toFixed(2)} refundable deposit held until broom-sweep
              </p>
            </div>

            <div className="p-4 rounded-lg border border-[#DDD1BA] bg-white flex flex-col justify-between">
              <span className="text-xs font-medium text-[#6B5D4F]">
                Estimated Profit ({activeScenario.label})
              </span>
              {summary.insufficientEvidence ? (
                <div className="mt-2 text-sm font-semibold text-[#8B4A14] flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Insufficient evidence</span>
                </div>
              ) : (
                <div
                  className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
                    (summary.estimatedProfit ?? 0) >= summary.targetProfit
                      ? 'text-[#235B3A]'
                      : (summary.estimatedProfit ?? 0) >= 0
                        ? 'text-[#8C6214]'
                        : 'text-[#8B2E22]'
                  }`}
                >
                  {(summary.estimatedProfit ?? 0) >= 0 ? '' : '−'}$
                  {Math.abs(summary.estimatedProfit ?? 0).toFixed(2)}
                </div>
              )}
              <p className="mt-1 text-[11px] text-[#6B5D4F]">
                {summary.insufficientEvidence
                  ? 'Run Analyze Unit or add comparable sales to price items.'
                  : `${activeScenario.netProceedsCAD.toFixed(2)} net proceeds minus $${summary.allInCost.toFixed(
                      2
                    )} all-in cost`}
              </p>
            </div>

            <div
              className={`p-4 rounded-lg border flex flex-col justify-between ${
                summary.noBidMeetsTarget
                  ? 'bg-[#FDF3F1] border-[#E0B5AE]'
                  : summary.insufficientEvidence
                    ? 'bg-[#FAF5EA] border-[#DFD2B8]'
                    : 'bg-[#FBF6E8] border-[#C6A462]'
              }`}
            >
              <span className="text-xs font-semibold text-[#3B3028]">
                Max Bid (Target: ${summary.targetProfit.toFixed(2)} Profit)
              </span>
              {summary.insufficientEvidence ? (
                <div className="mt-2 text-base font-semibold text-[#8B4A14]">
                  Insufficient evidence
                </div>
              ) : summary.noBidMeetsTarget ? (
                <div className="mt-2 text-base font-bold text-[#8B2E22]">
                  No bid meets your target.
                </div>
              ) : (
                <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#1C1612]">
                  ${(summary.maxBid ?? 0).toFixed(2)}
                </div>
              )}
              <p className="mt-1 text-[11px] text-[#5C4E41]">
                {summary.insufficientEvidence
                  ? 'No usable comparable revenue found yet.'
                  : summary.noBidMeetsTarget
                    ? 'Confirmed costs plus target profit exceed expected resale proceeds.'
                    : activeScenario.isProvisional
                      ? 'Provisional — includes asking-price evidence'
                      : 'Backed by sold comparable evidence'}
              </p>
            </div>
          </div>
        </div>

        {/* Editable Quick Sale vs Patient Sale Scenarios */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-[#1F1914]">
              Resale Proceeds Scenarios
            </h3>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[#2A221B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={bidState.scenarioSettings.includeAskingComps}
                  onChange={(e) =>
                    onChangeBidState((prev) => ({
                      ...prev,
                      scenarioSettings: {
                        ...prev.scenarioSettings,
                        includeAskingComps: e.target.checked,
                      },
                    }))
                  }
                  className="w-3.5 h-3.5 accent-[#9A6F27]"
                />
                <span>Include asking-price comps (provisional)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-[#2A221B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={bidState.scenarioSettings.includeRetailComps}
                  onChange={(e) =>
                    onChangeBidState((prev) => ({
                      ...prev,
                      scenarioSettings: {
                        ...prev.scenarioSettings,
                        includeRetailComps: e.target.checked,
                      },
                    }))
                  }
                  className="w-3.5 h-3.5 accent-[#9A6F27]"
                />
                <span>Include retail benchmarks</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[quickSale, patientSale].map((scen) => {
              const isSelected = bidState.activeScenario === scen.scenario;
              const isQuick = scen.scenario === 'quick_sale';

              return (
                <div
                  key={scen.scenario}
                  className={`p-4 rounded-lg border transition-colors space-y-3 ${
                    isSelected
                      ? 'bg-[#FAF4E6] border-[#9A6F27] ring-1 ring-[#9A6F27]/40'
                      : 'bg-white border-[#DDD1BA]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#1C1612]">{scen.label}</span>
                        {scen.isProvisional && scen.hasUsableEvidence && (
                          <span className="text-[11px] font-medium text-[#8B4A14]">
                            · Provisional
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#66594D]">
                        {scen.pricedItemsCount} priced ({scen.soldPricedCount} sold
                        {scen.askingOnlyCount > 0 ? `, ${scen.askingOnlyCount} asking` : ''}) ·{' '}
                        {scen.unpricedItemsCount + scen.unknownContentsCount} unpriced
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setScenario(scen.scenario)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27] ${
                        isSelected
                          ? 'bg-[#2A211B] text-[#FBF5E8]'
                          : 'bg-[#F4ECDC] text-[#2A211B] hover:bg-[#E9DCBF] border border-[#C9B58C]'
                      }`}
                    >
                      {isSelected ? (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#E4BD6B]" aria-hidden="true" />
                          <span>Active Scenario</span>
                        </span>
                      ) : (
                        'Use This Scenario'
                      )}
                    </button>
                  </div>

                  <div className="flex items-baseline justify-between pt-1 border-t border-[#E6DAC4]">
                    <span className="text-xs text-[#5C4E41]">Estimated Net Proceeds</span>
                    {scen.hasUsableEvidence ? (
                      <span className="font-mono text-xl font-bold tabular-nums text-[#1C1612]">
                        ${scen.netProceedsCAD.toFixed(2)} CAD
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-[#8B4A14]">
                        Insufficient evidence
                      </span>
                    )}
                  </div>

                  {/* Editable scenario assumptions */}
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    {isQuick ? (
                      <div className="space-y-1">
                        <label
                          htmlFor="quick-markdown-pct"
                          className="block text-[11px] font-medium text-[#4A3E33]"
                        >
                          Quick-Sale Markdown (%)
                        </label>
                        <NumericDraftInput
                          id="quick-markdown-pct"
                          value={bidState.scenarioSettings.quickSaleMarkdownPct}
                          min={0}
                          max={90}
                          defaultOnBlur={0}
                          onChangeValue={(v) =>
                            onChangeBidState((prev) => ({
                              ...prev,
                              scenarioSettings: {
                                ...prev.scenarioSettings,
                                quickSaleMarkdownPct: v ?? 0,
                              },
                            }))
                          }
                          className="w-full h-8 px-2.5 text-xs font-mono tabular-nums bg-white border border-[#CBBBA0] rounded focus:outline-none focus:border-[#9A6F27]"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <label
                          htmlFor="patient-adj-pct"
                          className="block text-[11px] font-medium text-[#4A3E33]"
                        >
                          Price Adjustment (%)
                        </label>
                        <NumericDraftInput
                          id="patient-adj-pct"
                          value={bidState.scenarioSettings.patientSaleAdjustmentPct}
                          allowNegative
                          min={-50}
                          max={50}
                          defaultOnBlur={0}
                          onChangeValue={(v) =>
                            onChangeBidState((prev) => ({
                              ...prev,
                              scenarioSettings: {
                                ...prev.scenarioSettings,
                                patientSaleAdjustmentPct: v ?? 0,
                              },
                            }))
                          }
                          className="w-full h-8 px-2.5 text-xs font-mono tabular-nums bg-white border border-[#CBBBA0] rounded focus:outline-none focus:border-[#9A6F27]"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label
                        htmlFor={isQuick ? 'quick-fees-pct' : 'patient-fees-pct'}
                        className="block text-[11px] font-medium text-[#4A3E33]"
                      >
                        Selling / Platform Fees (%)
                      </label>
                      <NumericDraftInput
                        id={isQuick ? 'quick-fees-pct' : 'patient-fees-pct'}
                        value={
                          isQuick
                            ? bidState.scenarioSettings.quickSaleSellingFeesPct
                            : bidState.scenarioSettings.patientSaleSellingFeesPct
                        }
                        min={0}
                        max={50}
                        defaultOnBlur={0}
                        onChangeValue={(v) =>
                          onChangeBidState((prev) => ({
                            ...prev,
                            scenarioSettings: {
                              ...prev.scenarioSettings,
                              ...(isQuick
                                ? { quickSaleSellingFeesPct: v ?? 0 }
                                : { patientSaleSellingFeesPct: v ?? 0 }),
                            },
                          }))
                        }
                        className="w-full h-8 px-2.5 text-xs font-mono tabular-nums bg-white border border-[#CBBBA0] rounded focus:outline-none focus:border-[#9A6F27]"
                      />
                    </div>
                  </div>

                  <ul className="space-y-1 text-[11px] text-[#5C4E41] pt-1">
                    {scen.assumptions.map((line, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Info className="w-3 h-3 text-[#8C6214] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>

        {/* Cost Breakdown Ledger Table (Zero background texture inside tables) */}
        <div className="space-y-2">
          <h3 className="text-base font-semibold text-[#1F1914]">
            Cost Breakdown at Proposed Bid (${summary.proposedBid.toFixed(2)} CAD)
          </h3>
          <div className="overflow-x-auto border border-[#DDD1BA] rounded-lg bg-white">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DAC5] bg-[#FAF6EC] text-[#4A3E33]">
                  <th className="py-2.5 px-4 font-semibold">Line Item</th>
                  <th className="py-2.5 px-4 font-semibold">Notes</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Amount (CAD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFE7D6] text-[#1C1612]">
                <tr>
                  <td className="py-2.5 px-4 font-medium">Proposed Bid</td>
                  <td className="py-2.5 px-4 text-[#66594D]">Hammer / auction bid</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.proposedBid.toFixed(2)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium">
                    Buyer&apos;s Premium{' '}
                    <span className="font-mono text-[#66594D]">
                      ({bpStatus === 'unknown' ? 'Unknown / 0%' : `${bpAmountVal ?? 0}%`})
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-[#66594D]">Percentage fee added on hammer bid</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.buyersPremiumAmount.toFixed(2)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium">Facility / Admin Fee</td>
                  <td className="py-2.5 px-4 text-[#66594D]">Flat auction fee</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.adminFeeAmount.toFixed(2)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium">Sales Tax</td>
                  <td className="py-2.5 px-4 text-[#66594D]">Applied per confirmed auction terms</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.taxAmount.toFixed(2)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium">Transport, Labour, Disposal &amp; Other</td>
                  <td className="py-2.5 px-4 text-[#66594D]">
                    Includes ${summary.transportDistanceCost.toFixed(2)} for{' '}
                    {summary.transportDistanceTotalKm} km travel
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.totalTransportAndCleanoutCost.toFixed(2)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium">Refundable Cleaning Deposit</td>
                  <td className="py-2.5 px-4 text-[#66594D]">
                    {summary.depositLossCost > 0
                      ? 'Included in upfront cash AND counted as expected cost'
                      : 'Included in upfront cash only (returned after broom-sweep)'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.depositAmount.toFixed(2)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="border-t border-[#D8C8AA] bg-[#FAF6EC] font-semibold text-[#1C1612]">
                  <td className="py-2.5 px-4">All-In Cost (Used for Profit)</td>
                  <td className="py-2.5 px-4 text-[#66594D] font-normal">
                    Excludes refundable deposit unless forfeiture expected
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.allInCost.toFixed(2)}
                  </td>
                </tr>
                <tr className="border-t border-[#E5DAC5] bg-white font-semibold text-[#1C1612]">
                  <td className="py-2.5 px-4">Cash Needed Upfront</td>
                  <td className="py-2.5 px-4 text-[#66594D] font-normal">
                    All-in upfront outlay including deposit
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    ${summary.cashNeededUpfront.toFixed(2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
