import { useState } from 'react';
import { BookmarkPlus, CheckSquare, ClipboardList, Plus, Square, Trash2 } from 'lucide-react';
import { NumericDraftInput } from './NumericDraftInput';
import type {
  BidCalculationSummary,
  ChecklistTask,
  PostAuctionActuals,
  SavedUnitRecord,
} from '../types';

interface SavedUnitsChecklistSectionProps {
  activeUnitTitle: string;
  activeSavedUnitId: string | null;
  checklistTasks: ChecklistTask[];
  actuals: PostAuctionActuals;
  summary: BidCalculationSummary;
  savedUnits: SavedUnitRecord[];
  saveNotice: string | null;
  onToggleTask: (taskId: string) => void;
  onAddCustomTask: (label: string) => void;
  onRemoveCustomTask: (taskId: string) => void;
  onChangeActuals: (updater: (prev: PostAuctionActuals) => PostAuctionActuals) => void;
  onSaveCurrentUnit: () => void;
  onLoadSavedUnit: (unitId: string) => void;
  onDeleteSavedUnit: (unitId: string) => void;
}

const CATEGORY_LABELS: Record<ChecklistTask['category'], string> = {
  measure: 'Bulky Items to Measure',
  crew_equipment: 'People & Equipment',
  deadline: 'Pickup Deadline',
  disposal: 'Disposal Stops',
  custom: 'Additional Notes & Tasks',
};

export function SavedUnitsChecklistSection({
  activeUnitTitle,
  activeSavedUnitId,
  checklistTasks,
  actuals,
  summary,
  savedUnits,
  saveNotice,
  onToggleTask,
  onAddCustomTask,
  onRemoveCustomTask,
  onChangeActuals,
  onSaveCurrentUnit,
  onLoadSavedUnit,
  onDeleteSavedUnit,
}: SavedUnitsChecklistSectionProps) {
  const [newTaskLabel, setNewTaskLabel] = useState('');

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskLabel.trim();
    if (!trimmed) return;
    onAddCustomTask(trimmed);
    setNewTaskLabel('');
  };

  const hasActuals =
    actuals.actualPurchaseCost !== null ||
    actuals.actualCleanoutCost !== null ||
    actuals.actualResaleProceeds !== null;

  const actualProfit = hasActuals
    ? Math.round(
        ((actuals.actualResaleProceeds ?? 0) -
          ((actuals.actualPurchaseCost ?? 0) + (actuals.actualCleanoutCost ?? 0))) *
          100
      ) / 100
    : null;

  const profitVariance =
    actualProfit !== null && summary.estimatedProfit !== null
      ? Math.round((actualProfit - summary.estimatedProfit) * 100) / 100
      : null;

  return (
    <section
      id="saved-units"
      aria-label="Cleanout Checklist, Actuals and Saved Units"
      className="ledger-panel border rounded-xl overflow-hidden shadow-sm"
    >
      {/* Header */}
      <div className="px-6 py-5 bg-[#2A211B] text-[#F8F1E3] border-b border-[#5A4837] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ClipboardList className="w-5 h-5 text-[#E4BD6B] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-[#FBF5E8]">
              Cleanout Checklist, Post-Auction Actuals &amp; Saved Units
            </h2>
            <p className="mt-0.5 text-xs text-[#D6C7B2]">
              Prepare pickup tasks, track actual outcome after resale, and compare saved lots side
              by side.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSaveCurrentUnit}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#1C1612] bg-[#E3BC67] hover:bg-[#D5AB52] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FBF5E8]"
        >
          <BookmarkPlus className="w-4 h-4" aria-hidden="true" />
          <span>{activeSavedUnitId ? 'Update Saved Unit' : 'Save Current Unit'}</span>
        </button>
      </div>

      <div className="p-6 space-y-8">
        {saveNotice && (
          <div
            role="status"
            className="px-3.5 py-2.5 rounded-md bg-[#F4ECE0] border border-[#C6AC7D] text-xs font-medium text-[#2A211B]"
          >
            {saveNotice}
          </div>
        )}

        {/* 1. Cleanout Checklist + Post-Auction Actuals */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Cleanout Checklist */}
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#E6DAC4]">
              <h3 className="text-base font-semibold text-[#1F1914]">
                Pickup &amp; Cleanout Checklist ({activeUnitTitle})
              </h3>
              <span className="text-xs font-mono tabular-nums text-[#6B5D4F]">
                {checklistTasks.filter((t) => t.done).length} / {checklistTasks.length} done
              </span>
            </div>

            <div className="divide-y divide-[#ECE3D0] border border-[#DDD1BA] rounded-lg bg-white">
              {checklistTasks.map((task) => (
                <div
                  key={task.id}
                  className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onToggleTask(task.id)}
                    className="flex items-start gap-2.5 text-left flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9A6F27] rounded"
                  >
                    {task.done ? (
                      <CheckSquare className="w-4 h-4 text-[#2E5D3E] shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <Square className="w-4 h-4 text-[#8C7A68] shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7A6A58] block">
                        {CATEGORY_LABELS[task.category]}
                      </span>
                      <span
                        className={
                          task.done
                            ? 'line-through text-[#8C7A68]'
                            : 'text-[#1C1612] font-medium'
                        }
                      >
                        {task.label}
                      </span>
                    </div>
                  </button>

                  {task.category === 'custom' && (
                    <button
                      type="button"
                      onClick={() => onRemoveCustomTask(task.id)}
                      className="text-[#8B2E22] hover:text-[#6B1F16] p-1 rounded cursor-pointer"
                      aria-label={`Remove task ${task.label}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddTask} className="flex gap-2">
              <label htmlFor="new-checklist-task" className="sr-only">
                Add custom checklist task
              </label>
              <input
                id="new-checklist-task"
                type="text"
                value={newTaskLabel}
                onChange={(e) => setNewTaskLabel(e.target.value)}
                placeholder="Add custom pickup, packing, or disposal reminder..."
                className="flex-1 h-9 px-3 text-xs text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27] focus:ring-2 focus:ring-[#B68838]/25"
              />
              <button
                type="submit"
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2A211B] bg-[#F3E9D4] hover:bg-[#EADBC0] border border-[#C5AF88] rounded-md cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Task</span>
              </button>
            </form>
          </div>

          {/* Post-Auction Actuals vs Estimate */}
          <div className="lg:col-span-5 p-4 rounded-lg bg-[#FAF5EA] border border-[#DFD2B8] space-y-4">
            <div className="pb-2 border-b border-[#DFD2B8]">
              <h3 className="text-base font-semibold text-[#1F1914]">
                Post-Auction Actuals vs Estimate
              </h3>
              <p className="text-xs text-[#6B5D4F]">
                Record real purchase, cleanout, and resale figures after clearing the unit.
              </p>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="actual-purchase" className="block text-xs font-medium text-[#2A221B]">
                  Actual Purchase Cost (Bid + Fees + Tax)
                </label>
                <NumericDraftInput
                  id="actual-purchase"
                  value={actuals.actualPurchaseCost}
                  allowNull
                  min={0}
                  placeholder="Not recorded yet"
                  onChangeValue={(val) =>
                    onChangeActuals((prev) => ({
                      ...prev,
                      actualPurchaseCost: val,
                    }))
                  }
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="actual-cleanout" className="block text-xs font-medium text-[#2A221B]">
                  Actual Cleanout &amp; Transport Cost
                </label>
                <NumericDraftInput
                  id="actual-cleanout"
                  value={actuals.actualCleanoutCost}
                  allowNull
                  min={0}
                  placeholder="Not recorded yet"
                  onChangeValue={(val) =>
                    onChangeActuals((prev) => ({
                      ...prev,
                      actualCleanoutCost: val,
                    }))
                  }
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="actual-proceeds" className="block text-xs font-medium text-[#2A221B]">
                  Actual Resale Proceeds (CAD)
                </label>
                <NumericDraftInput
                  id="actual-proceeds"
                  value={actuals.actualResaleProceeds}
                  allowNull
                  min={0}
                  placeholder="Not recorded yet"
                  onChangeValue={(val) =>
                    onChangeActuals((prev) => ({
                      ...prev,
                      actualResaleProceeds: val,
                    }))
                  }
                  className="w-full h-9 px-3 text-sm font-mono tabular-nums text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27]"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="actual-notes" className="block text-xs font-medium text-[#2A221B]">
                  Outcome Notes
                </label>
                <input
                  id="actual-notes"
                  type="text"
                  value={actuals.outcomeNotes}
                  onChange={(e) =>
                    onChangeActuals((prev) => ({ ...prev, outcomeNotes: e.target.value }))
                  }
                  placeholder="Lessons learned, hidden finds, unexpected dump fees..."
                  className="w-full h-9 px-3 text-xs text-[#1C1612] bg-white border border-[#CBBBA0] rounded-md focus:outline-none focus:border-[#9A6F27]"
                />
              </div>
            </div>

            <div className="p-3 rounded-md bg-white border border-[#DDD1BA] space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#66594D]">Estimated Profit</span>
                <span className="font-mono font-semibold tabular-nums text-[#1C1612]">
                  {summary.estimatedProfit !== null ? `$${summary.estimatedProfit.toFixed(2)}` : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#66594D]">Actual Profit</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    actualProfit === null
                      ? 'text-[#66594D]'
                      : actualProfit >= 0
                        ? 'text-[#235B3A]'
                        : 'text-[#8B2E22]'
                  }`}
                >
                  {actualProfit === null
                    ? '—'
                    : `${actualProfit < 0 ? '−' : ''}$${Math.abs(actualProfit).toFixed(2)}`}
                </span>
              </div>
              {profitVariance !== null && (
                <div className="flex items-center justify-between pt-1 border-t border-[#ECE3D0]">
                  <span className="text-[#66594D]">Variance vs Estimate</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      profitVariance >= 0 ? 'text-[#235B3A]' : 'text-[#8B2E22]'
                    }`}
                  >
                    {profitVariance >= 0 ? '+' : '−'}${Math.abs(profitVariance).toFixed(2)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 2. Saved Units Side-by-Side Comparison */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6DAC4]">
            <h3 className="text-base font-semibold text-[#1F1914]">
              Saved Units Comparison ({savedUnits.length})
            </h3>
            <span className="text-xs text-[#6B5D4F]">
              Saved locally in your browser · survives refreshes
            </span>
          </div>

          {savedUnits.length === 0 ? (
            <div className="py-10 px-4 text-center border border-[#DDD1BA] rounded-lg bg-[#FAF6EC]">
              <p className="text-sm font-medium text-[#2A221B]">No saved units yet</p>
              <p className="mt-1 text-xs text-[#6B5D4F]">
                Click &ldquo;Save Current Unit&rdquo; above to keep this lot&apos;s comps, pickup
                profile, checklist, and bid target for side-by-side comparison.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-[#DDD1BA] rounded-lg bg-white">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DAC5] bg-[#FAF6EC] text-[#4A3E33]">
                    <th className="py-2.5 px-3 font-semibold">Saved Unit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Proposed Bid</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Est. Profit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Max Bid</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Upfront Cash</th>
                    <th className="py-2.5 px-3 font-semibold">Cleanout Deadline</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actual Profit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE7D6] text-[#1C1612]">
                  {savedUnits.map((unit) => {
                    const isCurrent = unit.id === activeSavedUnitId;
                    const snap = unit.summarySnapshot;
                    const uActuals = unit.actuals;
                    const hasAct =
                      uActuals.actualPurchaseCost !== null ||
                      uActuals.actualCleanoutCost !== null ||
                      uActuals.actualResaleProceeds !== null;
                    const actProf = hasAct
                      ? (uActuals.actualResaleProceeds ?? 0) -
                        ((uActuals.actualPurchaseCost ?? 0) + (uActuals.actualCleanoutCost ?? 0))
                      : null;

                    return (
                      <tr key={unit.id} className={isCurrent ? 'bg-[#FBF6E8]' : 'hover:bg-[#FAF6EC]/60'}>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#1C1612]">
                            {unit.title}
                            {isCurrent ? ' (Active)' : ''}
                          </div>
                          <div className="text-[11px] text-[#6B5D4F]">
                            {unit.unitInventory.length} items · Updated{' '}
                            {new Date(unit.updatedAt).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          ${snap.proposedBid.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {snap.estimatedProfit !== null
                            ? `${snap.estimatedProfit < 0 ? '−' : ''}$${Math.abs(snap.estimatedProfit).toFixed(2)}`
                            : 'Insufficient evidence'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                          {snap.noBidMeetsTarget
                            ? 'No bid meets target'
                            : snap.maxBid !== null
                              ? `$${snap.maxBid.toFixed(2)}`
                              : 'Insufficient evidence'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          ${snap.cashNeededUpfront.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-[#4A3E33]">
                          {snap.cleanoutDeadline || 'Not specified'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {actProf !== null
                            ? `${actProf < 0 ? '−' : ''}$${Math.abs(actProf).toFixed(2)}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onLoadSavedUnit(unit.id)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-[#2A211B] bg-[#F3E9D4] hover:bg-[#EADBC0] border border-[#C5AF88] rounded cursor-pointer"
                            >
                              Load
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteSavedUnit(unit.id)}
                              className="px-2 py-1 text-[11px] font-medium text-[#8B2E22] hover:bg-[#FDF2F0] border border-[#DFB9B3] rounded cursor-pointer"
                              aria-label={`Delete saved unit ${unit.title}`}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
