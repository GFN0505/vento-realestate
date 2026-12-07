import { PROJECT_STATUS_LABELS, type ProjectStatus } from '../projects/catalog'

// Projects & site audit events in plain words. With the project's name (the audit log) the
// sentence ends "· Victoria Gardens Phase 2"; without it (the project's own Activity) it stops.

type Event = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

const text = (e: Event, key: string): string | null => {
  const v = e.metadata?.[key]
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

const onProject = (words: string, e: Event): string =>
  e.targetLabel ? `${words} · ${e.targetLabel}` : words

const FORWARD: Partial<Record<ProjectStatus, string>> = {
  approved: 'Marked approved',
  in_construction: 'Started construction',
  completed: 'Marked completed',
  handed_over: 'Marked handed over',
}

function statusWords(e: Event): string {
  const to = text(e, 'status') as ProjectStatus | null
  const label = to ? PROJECT_STATUS_LABELS[to] : undefined
  if (!to || !label) return 'Changed the status'
  if (e.metadata?.back === true) return `Moved back to ${label.toLowerCase()}`
  return FORWARD[to] ?? `Moved to ${label.toLowerCase()}`
}

/** "parcel Plot 22, Folu Ayo", "parcel P-0012", or the hidden wording Activity sets. */
function parcelWords(e: Event, verb: 'Linked' | 'Unlinked'): string {
  if (e.metadata?.parcelHidden === true) return `${verb} a parcel in a company you can't see`
  const name = text(e, 'parcelName') ?? text(e, 'parcelReference')
  return name ? `${verb} parcel ${name}` : `${verb} a parcel`
}

const milestone = (e: Event): string | null => text(e, 'milestoneName')

const files = (n: unknown): string =>
  typeof n === 'number' && Number.isInteger(n) && n > 0
    ? ` · ${n === 1 ? '1 file' : `${n} files`}`
    : ''

export const projectsWhat = {
  created: (e: Event): string =>
    e.targetLabel ? `Created project ${e.targetLabel}` : 'Created the project',
  updated: (e: Event): string => onProject('Changed the project details', e),
  statusChanged: (e: Event): string => onProject(statusWords(e), e),
  parcelLinked: (e: Event): string => onProject(parcelWords(e, 'Linked'), e),
  parcelUnlinked: (e: Event): string => onProject(parcelWords(e, 'Unlinked'), e),
  phasesChanged: (e: Event): string => onProject('Changed the phases', e),
  progressUpdated: (e: Event): string => {
    const phase = text(e, 'phaseLabel')
    if (e.metadata?.undo === true) {
      return onProject(phase ? `Undid the ${phase} progress update` : 'Undid a progress update', e)
    }
    return onProject(phase ? `Updated ${phase} progress` : 'Updated progress', e)
  },
  milestoneCreated: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Added milestone ${m}` : 'Added a milestone', e)
  },
  milestoneUpdated: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Changed milestone ${m}` : 'Changed a milestone', e)
  },
  milestoneRemoved: (e: Event): string => {
    const m = milestone(e)
    return onProject(m ? `Removed milestone ${m}` : 'Removed a milestone', e)
  },
  milestoneDone: (e: Event): string => {
    const m = milestone(e)
    const words = m ? `Marked ${m} done` : 'Marked a milestone done'
    return onProject(`${words}${files(e.metadata?.evidenceCount)}`, e)
  },
  milestoneUndone: (e: Event): string => {
    const m = milestone(e) ?? 'a milestone'
    if (e.metadata?.undo === true) return onProject(`Undid ${m} done`, e)
    const reason = text(e, 'reason')
    const words = `Reopened ${m}`
    return reason ? `${onProject(words, e)} · ${reason}` : onProject(words, e)
  },
  linkIssued: (e: Event): string => {
    if (text(e, 'purpose') === 'vendor_certificate') {
      const verb = text(e, 'disposition') === 'inline' ? 'Previewed' : 'Downloaded'
      const vendor = e.targetLabel ? ` · ${e.targetLabel}` : ''
      return `${verb} a vendor certificate${vendor}`
    }
    if (text(e, 'purpose') === 'purchase_order_pdf') {
      const verb = text(e, 'disposition') === 'inline' ? 'Opened' : 'Downloaded'
      return onProject(numbered(`${verb} the PDF of`, e), e)
    }
    if (text(e, 'purpose') === 'site_photo') {
      const n = e.metadata?.count
      const photos = typeof n === 'number' && n !== 1 ? `${n} site photos` : 'a site photo'
      const verb = text(e, 'disposition') === 'attachment' ? 'Downloaded' : 'Viewed'
      return onProject(`${verb} ${photos}`, e)
    }
    if (text(e, 'purpose') === 'delivery_note') {
      const n = e.metadata?.count
      const photos =
        typeof n === 'number' && n !== 1 ? `${n} delivery-note photos` : 'a delivery-note photo'
      return onProject(`Viewed ${photos}`, e)
    }
    const verb = text(e, 'disposition') === 'inline' ? 'Previewed' : 'Downloaded'
    return onProject(`${verb} milestone evidence`, e)
  },
  // Slice 2: the site diary. Entries and issues are their own targets, so the sentence names the
  // project from metadata ("Added a diary entry for 30 Nov 2026 · Victoria Gardens Phase 2").
  diaryCreated: (e: Event): string => diaryWords('Added a diary entry', e),
  diaryUpdated: (e: Event): string => diaryWords('Changed a diary entry', e),
  diaryArchived: (e: Event): string => diaryWords('Archived a diary entry', e),
  diaryRestored: (e: Event): string => diaryWords('Restored a diary entry', e),
  photoHidden: (e: Event): string => {
    const words = diaryWords('Hid a site photo on a diary entry', e)
    const reason = text(e, 'reason')
    return reason ? `${words} · ${reason}` : words
  },
  photoRestored: (e: Event): string => diaryWords('Restored a site photo on a diary entry', e),
  issueRaised: (e: Event): string => issueWords('Raised', e),
  issueResolved: (e: Event): string => issueWords('Resolved', e),
  issueReopened: (e: Event): string =>
    issueWords(e.metadata?.undo === true ? 'Undid resolving' : 'Reopened', e),
  // Slice 3: rates target the material, BoQ and budget events the project.
  rateAdded: (e: Event): string => {
    const rate = text(e, 'rate')
    const kind = text(e, 'source') === 'quote' ? 'a quote' : 'a rate'
    const words = e.targetLabel ? `Added ${kind} for ${e.targetLabel}` : `Added ${kind}`
    return rate ? `${words} · ${naira(rate)}` : words
  },
  rateWithdrawn: (e: Event): string => {
    const words = e.targetLabel ? `Withdrew a rate for ${e.targetLabel}` : 'Withdrew a rate'
    const reason = text(e, 'reason')
    return reason ? `${words} · ${reason}` : words
  },
  rateRestored: (e: Event): string =>
    e.targetLabel ? `Restored a rate for ${e.targetLabel}` : 'Restored a rate',
  boqItemChanged: (e: Event): string => {
    const verb = BOQ_VERBS[text(e, 'change') ?? ''] ?? 'Changed'
    const item = text(e, 'description')
    return onProject(item ? `${verb} BoQ item ${item}` : `${verb} a BoQ item`, e)
  },
  boqImported: (e: Event): string => {
    const file = text(e, 'fileName')
    const n = e.metadata?.items
    const items =
      typeof n === 'number' ? ` · ${n === 1 ? '1 item' : `${n.toLocaleString('en-NG')} items`}` : ''
    return onProject(`${file ? `Imported the BoQ from ${file}` : 'Imported a BoQ'}${items}`, e)
  },
  boqImportUndone: (e: Event): string => {
    const file = text(e, 'fileName')
    const n = e.metadata?.items
    const items =
      typeof n === 'number'
        ? ` · ${n === 1 ? '1 item' : `${n.toLocaleString('en-NG')} items`} removed`
        : ''
    return onProject(
      `${file ? `Undid the BoQ import of ${file}` : 'Undid a BoQ import'}${items}`,
      e,
    )
  },
  budgetBaselined: (e: Event): string => {
    const total = text(e, 'originalTotal')
    const amount = total ? ` · ${naira(total)}` : ''
    const words =
      text(e, 'trigger') === 'construction_started'
        ? 'Kept the original budget at construction start'
        : 'Kept the original budget'
    return onProject(`${words}${amount}`, e)
  },
  // Slice 4: vendors target the vendor, so the sentence names it ("· BUA Distributors Ltd").
  registrationChanged: (e: Event): string => {
    const body = text(e, 'body')
    const what = body ? `${body} registration` : 'a registration'
    const words = text(e, 'change') === 'removed' ? `Removed ${what}` : `Added ${what}`
    const reason = text(e, 'reason')
    const named = e.targetLabel ? `${words} · ${e.targetLabel}` : words
    return reason ? `${named} · ${reason}` : named
  },
  // Slice 4 PR 4: requests and POs target the project and name their number.
  requestCreated: (e: Event): string => onProject(numbered('Sent material request', e), e),
  requestCancelled: (e: Event): string =>
    withReason(onProject(numbered('Cancelled material request', e), e), e),
  poCreated: (e: Event): string => onProject(withVendor(numbered('Drafted PO', e), e), e),
  poUpdated: (e: Event): string => onProject(numbered('Changed draft PO', e), e),
  poSent: (e: Event): string => {
    const words =
      text(e, 'outcome') === 'waiting'
        ? numbered('Sent PO', e, ' for approval')
        : numbered('Issued PO', e)
    return onProject(withTotal(words, e), e)
  },
  poApproved: (e: Event): string => onProject(withTotal(numbered('Approved PO', e), e), e),
  poClosed: (e: Event): string => withReason(onProject(numbered('Closed PO', e), e), e),
  poCancelled: (e: Event): string => withReason(onProject(numbered('Cancelled PO', e), e), e),
  // Slice 4 PR 6: goods received, "Received GRN-0003 on PO-0007 · ₦11,760,000".
  goodsReceived: (e: Event): string =>
    onProject(withValue(onPo(numbered('Received', e, '', 'goods'), e), e), e),
  goodsReversed: (e: Event): string =>
    withReason(
      onProject(withValue(onPo(numbered('Reversed', e, '', 'goods received'), e), e), e),
      e,
    ),
  budgetSuperseded: (e: Event): string => {
    const from = text(e, 'fromTotal')
    const to = text(e, 'toTotal')
    const amounts = from && to ? ` · ${naira(from)} → ${naira(to)}` : ''
    return onProject(`Superseded the original budget${amounts}`, e)
  },
}

/**
 * "Sent material request MR-0012", or without a number when the trail doesn't hold one (then
 * `fallback`, when given: "Received goods").
 */
function numbered(words: string, e: Event, tail = '', fallback?: string): string {
  const ref = text(e, 'reference')
  if (ref) return `${words} ${ref}${tail}`
  return fallback ? `${words} ${fallback}${tail}` : `${words}${tail}`
}

function onPo(words: string, e: Event): string {
  const po = text(e, 'poReference')
  return po ? `${words} on ${po}` : words
}

function withValue(words: string, e: Event): string {
  const value = text(e, 'value')
  return value ? `${words} · ${naira(value)}` : words
}

function withVendor(words: string, e: Event): string {
  const vendor = text(e, 'vendorName')
  return vendor ? `${words} to ${vendor}` : words
}

function withTotal(words: string, e: Event): string {
  const total = text(e, 'total')
  return total ? `${words} · ${naira(total)}` : words
}

function withReason(words: string, e: Event): string {
  const reason = text(e, 'reason')
  return reason ? `${words} · ${reason}` : words
}

const BOQ_VERBS: Record<string, string> = { added: 'Added', edited: 'Changed', removed: 'Removed' }

/** "3050000000.00" → "₦3,050,000,000", as the BoQ and budget pages show it. */
function naira(amount: string): string {
  const [whole = '', fraction] = amount.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `₦${grouped}${fraction === undefined || fraction === '00' ? '' : `.${fraction}`}`
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "2026-11-30" → "30 Nov 2026". */
function dayText(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return m ? `${Number(m[3])} ${SHORT_MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : value
}

function diaryWords(words: string, e: Event): string {
  const on = text(e, 'entryOn')
  const project = text(e, 'projectName')
  const dated = on ? `${words} for ${dayText(on)}` : words
  return project ? `${dated} · ${project}` : dated
}

const ISSUE_WORDS: Record<string, string> = {
  safety: 'a safety issue',
  quality: 'a quality issue',
  other: 'an issue',
}

function issueWords(verb: string, e: Event): string {
  const kind = ISSUE_WORDS[text(e, 'issueType') ?? ''] ?? 'an issue'
  const project = text(e, 'projectName')
  return project ? `${verb} ${kind} · ${project}` : `${verb} ${kind}`
}
