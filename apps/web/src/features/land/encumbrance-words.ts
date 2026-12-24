import {
  ENCUMBRANCE_LABELS,
  ENCUMBRANCE_TYPES,
  ENCUMBRANCE_WORDS,
  type EncumbranceType,
  nextDateLabel,
  type ParcelRow,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { daysUntilInLagos, formatDate } from '@vento/ui/lib/format'

/*
 * Every word an encumbrance shows (spec "UI copy", plan §8), in one place, so the list, the
 * parcel page, its sheets, ⌘K and Home read the same. No zod: the list route and Home import it.
 * A blocking one is rose; a mortgage that doesn't block is amber (attention, not a problem).
 */

export { ENCUMBRANCE_LABELS, nextDateLabel }

/** "Court order". */
export const encumbranceLabel = (type: EncumbranceType): string => ENCUMBRANCE_LABELS[type]
/** Mid-sentence: "court order". */
export const encumbranceWord = (type: EncumbranceType): string => ENCUMBRANCE_WORDS[type]

/** The Type picker, most serious first. */
export const ENCUMBRANCE_TYPE_OPTIONS: readonly { value: EncumbranceType; label: string }[] =
  ENCUMBRANCE_TYPES.map((value) => ({ value, label: ENCUMBRANCE_LABELS[value] }))

/** Rose when it blocks sales, amber when it doesn't. */
export const encumbranceTone = (blocksSales: boolean): StatusTone =>
  blocksSales ? 'rose' : 'amber'

const more = (count: number) => (count > 1 ? ` + ${count - 1}` : '')

/** "Mortgaged to Sterling Bank", or "Mortgaged" when the holder is hidden or not typed. */
export const mortgagedText = (claimant: string | null): string =>
  claimant ? `Mortgaged to ${claimant}` : 'Mortgaged'

/**
 * The list's Encumbrance badge: "Court order", "Caveat + 1" (rose); "Mortgaged to Sterling Bank"
 * (amber) when nothing blocks; null for none (the list shows a muted "None"). `short` is what
 * the table's narrow column shows ("Mortgaged"); the lender is in its tooltip and on the cards.
 */
export function encumbranceBadge(
  encumbrance: ParcelRow['encumbrance'],
): { label: string; short: string; tone: StatusTone } | null {
  if (!encumbrance) return null
  const { top, count } = encumbrance
  if (top.blocksSales) {
    const label = `${ENCUMBRANCE_LABELS[top.type]}${more(count)}`
    return { label, short: label, tone: 'rose' }
  }
  const label = top.type === 'mortgage' ? mortgagedText(top.claimant) : ENCUMBRANCE_LABELS[top.type]
  const short = top.type === 'mortgage' ? mortgagedText(null) : label
  return { label: `${label}${more(count)}`, short: `${short}${more(count)}`, tone: 'amber' }
}

/** The parcel header's badge beside the status: rose "Encumbered", or amber "Mortgaged". */
export function parcelEncumbranceBadge(
  parcel: Pick<ParcelRow, 'encumbrance'>,
): { label: string; tone: StatusTone } | null {
  if (!parcel.encumbrance) return null
  return parcel.encumbrance.blocked
    ? { label: 'Encumbered', tone: 'rose' }
    : { label: 'Mortgaged', tone: 'amber' }
}

/** "Court order FHC/L/CS/1182/2026", or "Court order" without a reference. */
export const encumbranceTitle = (type: EncumbranceType, reference: string | null): string =>
  reference ? `${ENCUMBRANCE_LABELS[type]} ${reference}` : ENCUMBRANCE_LABELS[type]

/** "Hearing: 14 Jan 2027" / "Next date: 3 Feb 2027". */
export const nextDateText = (type: EncumbranceType, nextOn: string): string =>
  `${nextDateLabel(type)}: ${formatDate(nextOn)}`

/** A date against today in Lagos: "today", "tomorrow", "in 12 days", "3 days ago". */
export function daysAwayText(isoDate: string, now: Date = new Date()): string {
  const days = daysUntilInLagos(isoDate, now)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days > 1) return `in ${days} days`
  if (days === -1) return 'yesterday'
  return `${-days} days ago`
}

/**
 * A next date against today, for Home and the tab: "Hearing today", "Hearing tomorrow",
 * "Hearing in 12 days", "Hearing was 3 days ago" (not yet updated).
 */
export function nextDateRelative(
  type: EncumbranceType,
  nextOn: string,
  now: Date = new Date(),
): string {
  const away = daysAwayText(nextOn, now)
  const past = daysUntilInLagos(nextOn, now) < 0
  return `${nextDateLabel(type)} ${past ? `was ${away}` : away}`
}

/** "since 4 Nov 2026". */
export const sinceText = (servedOn: string): string => `since ${formatDate(servedOn)}`

/** "and 2 more" (the banner's link to the Encumbrances tab). */
export const andMoreText = (others: number): string => `and ${others} more`

/** The banner's sentence for a blocking one, and the line for a mortgage that doesn't block. */
export const BLOCKS_SALES_LINE = "New sales on this parcel's units are blocked until it's cleared."
/** The banner's line while clearing waits and the card (Encumbrances tab) shows the request. */
export const CLEARING_WAITS_LINE =
  "Clearing is waiting for approval. Sales stay blocked until it's approved."
export const mortgageBannerLine = (claimant: string | null): string =>
  `${mortgagedText(claimant)} · sales aren't blocked`

/** "Blocks sales" / "Sales not blocked" on a card in the tab. */
export const blocksSalesText = (blocksSales: boolean): string =>
  blocksSales ? 'Blocks sales' : "Sales aren't blocked"

/** The list subtitle's tail: "1 blocked by encumbrances". */
export const blockedByEncumbrancesText = (blocked: number): string =>
  `${blocked} blocked by encumbrances`

/** "Cleared 14 Jan 2027 · approved by Aisha Bello, Olumide Bankole". */
export function clearedLine(clearedOn: string, approvedBy: readonly string[]): string {
  const by = approvedBy.length > 0 ? ` · approved by ${approvedBy.join(', ')}` : ''
  return `Cleared ${formatDate(clearedOn)}${by}`
}

/** Archive is disabled while one is active: "Clear the caveat first". */
export const clearFirstText = (type: EncumbranceType): string =>
  `Clear the ${ENCUMBRANCE_WORDS[type]} first`

/** The Add sheet's primary button. */
export const recordLabel = (blocksSales: boolean): string =>
  blocksSales ? 'Record and block sales' : 'Record mortgage'

/** "Caveat recorded. Sales on this parcel are blocked." / "Mortgage recorded". */
export function recordedToast(type: EncumbranceType, blocksSales: boolean): string {
  const label = ENCUMBRANCE_LABELS[type]
  return blocksSales ? `${label} recorded. Sales on this parcel are blocked.` : `${label} recorded`
}

/** "Court order updated". */
export const updatedToast = (type: EncumbranceType): string => `${ENCUMBRANCE_LABELS[type]} updated`

/** The Clear sheet's approval line: the chain, then what happens for a blocking one. */
export const clearChainLine = (chain: string, blocksSales: boolean): string =>
  blocksSales ? `${chain} Sales unblock once it's approved.` : chain

/** The approval card's detail while clearing waits. */
export const clearingWaitDetail = (blocksSales: boolean): string =>
  blocksSales ? "sales stay blocked until it's approved" : "nothing changes until it's approved"

/** Home and Executive: "Court order on Plot 22, Folu Ayo". */
export const onParcelText = (type: EncumbranceType, parcelName: string): string =>
  `${ENCUMBRANCE_LABELS[type]} on ${parcelName}`

/** The paper that proves it, mid-sentence: "the mortgage deed". */
const EVIDENCE_PAPER: Record<EncumbranceType, string> = {
  court_order: 'the court order',
  caveat: 'the caveat',
  family_dispute: 'the petition or letter',
  lien: 'the lien notice',
  mortgage: 'the mortgage deed',
}

/** The Add sheet's drop zone: follows the type once chosen. */
export const evidenceDropTitle = (type: EncumbranceType | ''): string =>
  type ? `Drop ${EVIDENCE_PAPER[type]} here` : 'Drop the court order, caveat or other evidence here'

/** "Attach the mortgage deed." when the file is missing; the shared line before a type. */
export const evidenceRequiredText = (type: EncumbranceType | '', fallback: string): string =>
  type ? `Attach ${EVIDENCE_PAPER[type]}.` : fallback

export const ENCUMBRANCE_COPY = {
  tab: 'Encumbrances',
  add: 'Add encumbrance',
  edit: 'Edit encumbrance',
  clear: 'Clear',
  clearTitle: 'Clear encumbrance',
  empty: 'No claims recorded on this parcel.',
  noneActive: "No active claims. Sales on this parcel aren't blocked.",
  cleared: 'Cleared',
  recordedInError: 'Recorded in error',
  saveChanges: 'Save changes',
  sendForApproval: 'Send for approval',
  betterCopy: 'Upload a better copy in Documents.',
  detailsHidden: 'Claimant, lawyer and files are shown to Land & legal and approvers.',
  editLocked:
    "Clearing is waiting for approval, so this can't be edited. Cancel the request to edit it.",
  permission: 'Only Land & legal can record an encumbrance. Ask your organization owner.',
} as const
