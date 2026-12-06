import type { PoRow, RequestRow } from '@vento/shared'
import type { StatusTone } from '@/components/status-badge'
import { quantityText } from '@/features/projects/costs/boq-words'
import { naira } from '@/features/projects/costs/money-words'
import { shortDate } from '@/features/projects/project-words'

/*
 * Requests' and purchase orders' words (spec UI copy, plan §9). Plain functions, tested without
 * rendering. Quantities keep the unit as the BoQ writes it ("2,000 bag"), as the BoQ does.
 */

export const PROCUREMENT_COPY = {
  requestMaterials: 'Request materials',
  newPo: 'New purchase order',
  raisePo: 'Raise PO',
  sendRequest: 'Send request',
  sendForApproval: 'Send for approval',
  issuePo: 'Issue PO',
  saveDraft: 'Save draft',
  downloadPdf: 'Download PDF',
  share: 'Share',
  closePo: 'Close PO',
  cancelPo: 'Cancel PO',
  cancelRequest: 'Cancel request',
  offlineRequest: "You're offline. Requests need a connection; deliveries can be saved offline.",
  offlinePo: "You're offline. Purchase orders need a connection.",
  purchasesEmpty: 'No purchases yet. Request materials from site, or raise a PO.',
  purchasesError: "Purchases couldn't load. Check your connection and try again.",
  poError: "This purchase order couldn't load. Check your connection and try again.",
  poGone: "This purchase order isn't available. It may be on a project you can't see.",
  notInBoq: 'Not in the BoQ',
  withFinance: 'With Finance',
  makerNote: "Whoever drafted or changed this PO can't approve it.",
} as const

/** A list's or the header's status: drafts waiting for approval read as waiting (amber). */
export function poStatus(
  po: Pick<PoRow, 'status' | 'waiting'> & Partial<Pick<PoRow, 'lastDecision'>>,
): {
  label: string
  tone: StatusTone
} {
  if (po.status === 'draft' && !po.waiting && po.lastDecision?.outcome === 'rejected') {
    return { label: 'Rejected', tone: 'rose' }
  }
  if (po.status === 'draft') {
    return po.waiting
      ? { label: 'Waiting for approval', tone: 'amber' }
      : { label: 'Draft', tone: 'slate' }
  }
  return {
    approved: { label: 'Approved', tone: 'blue' },
    partially_received: { label: 'Partly received', tone: 'amber' },
    received: { label: 'Received', tone: 'emerald' },
    closed: { label: 'Closed', tone: 'slate' },
    cancelled: { label: 'Cancelled', tone: 'rose' },
  }[po.status] as { label: string; tone: StatusTone }
}

/** The PO page's header status (board PODetail): who it waits for, or what happens next. */
export function poHeaderStatus(
  po: Pick<PoRow, 'status' | 'waiting'> & Partial<Pick<PoRow, 'lastDecision'>>,
): {
  label: string
  tone: StatusTone
} {
  if (po.status === 'draft' && po.waiting) {
    return { label: `Waiting for approval by ${po.waiting.waitingOn}`, tone: 'amber' }
  }
  if (po.status === 'approved') return { label: 'Approved · awaiting delivery', tone: 'blue' }
  return poStatus(po)
}

/** "2,000 bag cement 42.5R", "+ 2 more" for the rest. */
export function poLinesSummary(po: Pick<PoRow, 'firstLine' | 'lineCount'>): string {
  const { description, quantity, unit } = po.firstLine
  const more = po.lineCount > 1 ? ` + ${po.lineCount - 1} more` : ''
  return `${quantityText(quantity)} ${unit} ${lowerFirst(description)}${more}`
}

/** "1,200 of 2,000 bag", or null when lines have different units. */
export function receivedText(received: PoRow['received']): string | null {
  if (!received) return null
  return `${quantityText(received.accepted)} of ${quantityText(received.of)} ${received.unit}`
}

/** A PO row's second line: "BUA Distributors Ltd · ₦21,070,000 · Deliver by 5 Dec". */
export function poRowFacts(po: PoRow, today: string): string {
  return [po.vendor.name, naira(po.total), `Deliver by ${shortDate(po.deliverBy, today)}`].join(
    ' · ',
  )
}

/** "2,000 bag cement 42.5R + 1 more" for a request. */
export function requestSummary(r: Pick<RequestRow, 'lines'>): string {
  const [first, ...rest] = r.lines
  if (!first) return ''
  const more = rest.length > 0 ? ` + ${rest.length} more` : ''
  return `${quantityText(first.quantity)} ${first.unit} ${lowerFirst(first.description)}${more}`
}

/** "Waiting for a PO", "On PO-0007", "On 2 POs", "Cancelled". */
export function requestState(r: Pick<RequestRow, 'status' | 'lines'>): {
  label: string
  tone: StatusTone
} {
  if (r.status === 'cancelled') return { label: 'Cancelled', tone: 'slate' }
  const pos = [...new Set(r.lines.flatMap((l) => (l.onPo ? [l.onPo.reference] : [])))]
  if (r.status === 'open') {
    return pos.length > 0
      ? { label: 'Partly on a PO', tone: 'amber' }
      : { label: 'Waiting for a PO', tone: 'amber' }
  }
  return { label: pos.length === 1 ? `On ${pos[0]}` : `On ${pos.length} POs`, tone: 'blue' }
}

/** "Needed by 5 Dec" (rose once past is the caller's tone). */
export const neededByText = (neededBy: string, today: string) =>
  `Needed by ${shortDate(neededBy, today)}`

/** "Estimate at BoQ rates: ₦17,200,000 + 1 line not in the BoQ". */
export function estimateText(estimate: string, notInBoq: number): string {
  const extra =
    notInBoq === 0 ? '' : ` + ${notInBoq} ${notInBoq === 1 ? 'line' : 'lines'} not in the BoQ`
  return `Estimate at BoQ rates: ${naira(estimate)}${extra}`
}

/** "Goes to Kunle Ojo to order." / "Goes to Kunle Ojo and Ada Obi to order." */
export function goesToText(names: readonly string[]): string | null {
  if (names.length === 0) return null
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `Goes to ${list} to order.`
}

/** "12,400 bag left at ₦8,600" for a BoQ line; "Not in the BoQ" for a typed one. */
export function leftAtText(left: string | null, unit: string, rate: string | null): string {
  if (left === null || rate === null) return PROCUREMENT_COPY.notInBoq
  const over = left.startsWith('-')
  const shown = quantityText(left.replace(/^-/, ''))
  return over
    ? `${shown} ${unit} over the BoQ at ${naira(rate)}`
    : `${shown} ${unit} left at ${naira(rate)}`
}

/** More asked for than the BoQ has left: "2,000 bag requested · 1,111 left in the BoQ". */
export function overLeftText(quantity: string, left: string, unit: string): string {
  const shown = left.startsWith('-') ? '0' : quantityText(left)
  return `${quantityText(quantity)} ${unit} requested · ${shown} left in the BoQ`
}

const lowerFirst = (s: string) =>
  /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s
