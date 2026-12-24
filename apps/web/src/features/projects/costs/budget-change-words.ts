import {
  type BoqChangeKind,
  type BoqItemRow,
  type BoqPendingChange,
  type BudgetBaseline,
  PHASE_LABELS,
  type ProjectPhase,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { quantityText } from './boq-words'
import { naira, signedNaira } from './money-words'

/*
 * Budget changes after the original budget is kept (decision 0038): the words for the send
 * sheet, waiting rows, the pending strip, Supersede original budget and the baseline history.
 */

export const CHANGE_COPY = {
  sendNote: "This project's original budget is kept, so this change needs approval.",
  importNote: "This project's original budget is kept, so this import needs approval first.",
  undoNote: "This project's original budget is kept, so undoing this import needs approval.",
  itemWaiting: "Nothing changes until it's approved. Cancel the request to change this item again.",
  importWaiting:
    "Nothing has been added to the BoQ yet. It's added when the request is approved; if it's rejected, the import is yours to change again.",
  seeRequest: 'See the request',
  openApprovals: 'Open Approvals',
  /** "Show all 42"; past 10 the list ends with Open Approvals. */
  showAll: (n: number) => `Show all ${n.toLocaleString('en-NG')}`,
  cancelRequest: 'Cancel request',
  sendForApproval: 'Send for approval',
  waitingStatus: 'Waiting for approval',
  /** The note under "Waiting for approval" before the BoQ names who decides it. */
  sentForApproval: 'Sent for approval',
  originalBudget: 'Original budget',
  current: 'Current',
  supersede: 'Supersede original budget',
  superseded: 'Original budget superseded',
  supersedeKept: 'The current original budget stays in the history.',
  reasonLabel: 'Why is it changing?',
  reasonPlaceholder: "e.g. QS's revised BoQ signed",
  reasonHelp: 'At least 10 characters',
  moreBudgetActions: 'More original budget actions',
} as const

const KIND_WORDS: Record<BoqChangeKind, string> = {
  add: 'Add',
  edit: 'Change',
  remove: 'Remove',
  import: 'Import',
  undo: 'Undo import of',
}

/** "1 change waiting for approval", "2 changes waiting for approval". */
export const stripTitle = (n: number) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? 'change' : 'changes'} waiting for approval`

/** Past the 50 listed: "and 12 more", or "12 more" when nothing else is listed here. */
export const moreLine = (n: number, others: boolean) =>
  `${others ? 'and ' : ''}${n.toLocaleString('en-NG')} more`

/** "Add Additional columns, Block C · +₦50,000,000"; "Remove … · −₦…" (the signed `delta`). */
export const pendingLine = (c: Pick<BoqPendingChange, 'kind' | 'description' | 'delta'>) =>
  `${KIND_WORDS[c.kind]} ${c.description} · ${signedNaira(c.delta)}`

/** An edit's change in one line: "Rate ₦8,600 → ₦9,800 · +₦619,200"; null for other kinds. */
export const editLine = (c: Pick<BoqPendingChange, 'line' | 'delta'>) =>
  c.line ? `${c.line} · ${signedNaira(c.delta)}` : null

/** What waits on an item's row: "Change waiting for approval by Olumide Bankole". */
export function itemWaitingLine(c: Pick<BoqPendingChange, 'kind' | 'waitingOn'>): string {
  const what = c.kind === 'remove' ? 'Removal' : 'Change'
  return `${what} waiting for approval by ${c.waitingOn}`
}

/** "With Olumide Bankole" under a pending line. */
export const withLine = (waitingOn: string) => `With ${waitingOn}`

/** The send sheet's summary: a title and the lines under it. */
export type ChangeSummary = { title: string; lines: string[] }

type ItemNumbers = { quantity: string; unit: string; rate: string; amount: string }

const working = (i: ItemNumbers) =>
  `${quantityText(i.quantity)} ${i.unit} × ${naira(i.rate)} = ${naira(i.amount)}`

/** "Budget ₦3,100,000,000 → ₦3,130,000,000", or nothing without the project's budget. */
function budgetLine(budget: string | null, after: string | null): string[] {
  return budget && after ? [`Budget ${naira(budget)} → ${naira(after)}`] : []
}

export function addSummary(
  description: string,
  phase: ProjectPhase | undefined,
  numbers: ItemNumbers,
  budget: { now: string; after: string } | null,
): ChangeSummary {
  return {
    title: `Add ${description.trim()}`,
    lines: [
      `${phase ? `${PHASE_LABELS[phase]} · ` : ''}${working(numbers)}`,
      ...budgetLine(budget?.now ?? null, budget?.after ?? null),
    ],
  }
}

export function editSummary(
  item: BoqItemRow,
  after: ItemNumbers & { phase: ProjectPhase | undefined; before: ProjectPhase | undefined },
  budget: { now: string; after: string } | null,
): ChangeSummary {
  const lines: string[] = []
  if (after.before !== after.phase && after.phase && after.before) {
    lines.push(`Phase ${PHASE_LABELS[after.before]} → ${PHASE_LABELS[after.phase]}`)
  }
  // A new unit is a different amount of work (100 bags is not 100 tonnes), so it shows here
  // with both units, and the change waits like a quantity change.
  if (after.unit !== item.unit) {
    lines.push(
      `Quantity ${quantityText(item.quantity)} ${item.unit} → ${quantityText(after.quantity)} ${after.unit}`,
    )
  } else if (quantityText(after.quantity) !== quantityText(item.quantity)) {
    lines.push(
      `Quantity ${quantityText(item.quantity)} → ${quantityText(after.quantity)} ${after.unit}`,
    )
  }
  if (naira(after.rate) !== naira(item.rate)) {
    lines.push(`Rate ${naira(item.rate)} → ${naira(after.rate)}`)
  }
  lines.push(`Amount ${naira(item.amount)} → ${naira(after.amount)}`)
  return {
    title: `Change ${item.description}`,
    lines: [...lines, ...budgetLine(budget?.now ?? null, budget?.after ?? null)],
  }
}

export function removeSummary(
  item: BoqItemRow,
  phase: ProjectPhase | undefined,
  budget: { now: string; after: string } | null,
): ChangeSummary {
  return {
    title: `Remove ${item.description}`,
    lines: [
      `${working(item)}${phase ? ` leaves ${PHASE_LABELS[phase]}` : ''}`,
      ...budgetLine(budget?.now ?? null, budget?.after ?? null),
    ],
  }
}

/** "Import 612 items · ₦3,100,000,000 into Victoria Gardens Phase 2". */
export const importSummary = (items: string, total: string, project: string): ChangeSummary => ({
  title: `Import ${items} into ${project}`,
  lines: [`Total ${naira(total)}`],
})

/** "Undo import of VG2-BoQ-rev4.xlsx" · "Removes 3 items · ₦120,000,000". */
export const undoSummary = (fileName: string, items: string, total: string | null) => ({
  title: `Undo import of ${fileName}`,
  lines: [`Removes ${items}${total ? ` · ${naira(total)}` : ''}`],
})

const TRIGGER_WORDS: Record<BudgetBaseline['trigger'], string> = {
  construction_started: 'Kept at construction start',
  kept_by_person: 'Kept',
  superseded: 'Superseded',
}

/** "Superseded 3 Dec 2026 by Olumide Bankole". */
export const baselineLine = (b: Pick<BudgetBaseline, 'trigger' | 'at' | 'by'>) =>
  `${TRIGGER_WORDS[b.trigger]} ${formatDate(b.at)} by ${b.by.name}`

/** The supersede confirm's title: "Make ₦3,100,000,000 the original budget?" */
export const supersedeTitle = (total: string) => `Make ${naira(total)} the original budget?`

/** "The BoQ as it is now becomes version 3 of the original budget, replacing ₦3,050,000,000." */
export function supersedeBody(next: number, original: string | null): string {
  const replacing = original ? `, replacing ${naira(original)}` : ''
  return `The BoQ as it is now becomes version ${next} of the original budget${replacing}. "Revised from" and every phase's original budget follow it.`
}

/** The BoQ moved while the dialog was open (`stale`): its total, or only its split by phase. */
export const staleTotal = (total: string, totalMoved = true) =>
  totalMoved
    ? `The BoQ changed while this was open. It's now ${naira(total)}. Check the new figures, then supersede.`
    : `The BoQ's split between phases changed while this was open. Check the new figures, then supersede.`
