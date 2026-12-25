import { APPROVAL_CANCELLED_WORDS } from '../approvals/copy'
import type { AuditAction } from '../audit/actions'
import {
  type AuditFieldChange,
  auditDateText,
  auditFieldChanges,
  auditWhat,
  FIELD_LABELS,
} from '../audit/labels'

// What Ask may say about a record's history (spec point 3, plan ask-brick-2 §6 *Allowlists*):
// per record kind, the actions it words, the metadata keys their label functions may read, and
// the before/after keys it shows. Anything not listed stays out: an unlisted action reads "Other
// change"; an unlisted key is never read. A test fails when a listed key can carry a name.

export type AskRecordKind = 'sale' | 'unit' | 'parcel' | 'project'

/**
 * `code`: `metadata.reason` is a code the label function maps to words, so it stays.
 * `free`: the event carries free text, read from `reasonFrom`, which goes through `cleanReason`
 * into the event's `reason` (never into `what`).
 * `fixed`: the event's stored note can name staff, so the reason is fixed words for the code in
 * `reasonFrom` (a cancelled request's `endedReason`), never the note.
 */
export type AskActionRule = {
  reason?: 'free' | 'code' | 'fixed'
  reasonFrom?:
    | 'metadata.reason'
    | 'metadata.note'
    | 'metadata.comment'
    | 'metadata.endedReason'
    | 'ending.note'
}

type Rules = Readonly<Partial<Record<AuditAction, AskActionRule>>>

/** The words for an action that isn't on the kind's list (a later brick's). */
export const ASK_OTHER_CHANGE = 'Other change'

const NONE: AskActionRule = {}
/** The ending's **Why?** (on the ending record, not the event). */
const ENDING_NOTE: AskActionRule = { reason: 'free', reasonFrom: 'ending.note' }

// Events whose target is the sale (`subscriptionTarget`), as its Activity section lists them.
const SALE: Rules = {
  'sales.subscription.created': NONE,
  'sales.subscription.offer_extended': NONE,
  'sales.subscription.activated': NONE,
  'sales.subscription.completed': NONE,
  'sales.subscription.lapsed': NONE,
  'sales.subscription.end_requested': NONE,
  'sales.subscription.cancelled': ENDING_NOTE,
  'sales.subscription.defaulted': ENDING_NOTE,
  'sales.schedule.created': NONE,
  // `reason: 'rescheduled'` picks "Replaced the unpaid rows with a new schedule".
  'sales.schedule.voided': { reason: 'code' },
  'sales.schedule.deposit_moved': NONE,
  'sales.schedule.reschedule_requested': NONE,
  'sales.schedule.rescheduled': NONE,
  'sales.allocation.issued': NONE,
  'sales.allocation.recorded': NONE,
  'sales.allocation.ended': NONE,
  'sales.document.uploaded': NONE,
  'sales.contract.removed': NONE,
  'sales.contract.link_issued': NONE,
  'sales.call.logged': NONE,
  'sales.call.note_removed': NONE,
  'sales.reminder.sent': NONE,
  'finance.reminder.sent': NONE,
  'finance.statement.issued': NONE,
  'finance.statement.not_issued': NONE,
  'finance.refund.due_recorded': NONE,
  'finance.refund.payment_recorded': NONE,
  // Requests about the sale (ending, reschedule). Asked and approved are folded into the
  // module's own events by the Activity read, so they never arrive.
  'approval.step_approved': NONE,
  'approval.rejected': { reason: 'free', reasonFrom: 'metadata.comment' },
  // The note can be "Cancelled because Grace Umeh left": fixed words for the code instead. No
  // cancel path keeps text the maker typed.
  'approval.cancelled': { reason: 'fixed', reasonFrom: 'metadata.endedReason' },
  'approval.expired': { reason: 'free', reasonFrom: 'metadata.note' },
}

// Events whose target is the unit (`unitTarget`, and the discount request's subject).
const UNIT: Rules = {
  'sales.unit.updated': NONE,
  'sales.unit.released': NONE,
  'sales.unit.held_back': NONE,
  'sales.unit.archived': NONE,
  'sales.unit.restored': NONE,
  'sales.discount.requested': NONE,
  'approval.requested': NONE,
  'approval.approved': NONE,
  'approval.step_approved': NONE,
  'approval.rejected': NONE,
  'approval.cancelled': NONE,
  'approval.expired': NONE,
}

export const ASK_HISTORY_ACTIONS: Record<AskRecordKind, Rules> = {
  sale: SALE,
  unit: UNIT,
  // PR 2 (parcels and projects) fills these.
  parcel: {},
  project: {},
}

/** Metadata keys a label function may read, per kind. `reason` only reaches it for `code` rules. */
export const ASK_HISTORY_METADATA: Record<AskRecordKind, readonly string[]> = {
  sale: [
    'count',
    'number',
    'kind',
    'versionNo',
    'outcome',
    'promiseOn',
    'months',
    'nextDueOn',
    'firstDueOn',
    'approvedBy',
    'delivery',
    'noOtherVerifier',
    'noOtherClearer',
    'allocatedOn',
    'replacesId',
    'mode',
    'sales',
    'units',
    // "Approved step 2": a step number.
    'position',
    'reason',
  ],
  unit: ['count', 'first', 'last', 'position', 'reason'],
  parcel: [],
  project: [],
}

/** Raw before/after keys Ask shows, per kind. */
export const ASK_HISTORY_FIELDS: Record<AskRecordKind, readonly string[]> = {
  sale: [
    'status',
    'version',
    'months',
    'regular',
    'last',
    'firstDueOn',
    'endsOn',
    'takesEffectOn',
    'received',
    // The stored END_REASON label ("Buyer asked to cancel"), never free text.
    'reason',
  ],
  unit: ['status', 'number', 'block', 'sizeSqm', 'unitKind', 'bedrooms', 'type', 'listPrice'],
  parcel: [],
  project: [],
}

/** Keys that can carry a name, contact detail or free text: never on any list above. */
export const ASK_NEVER_METADATA = [
  'vendorName',
  'fileName',
  'documentName',
  'parcelName',
  'companyName',
  'description',
  'body',
  'note',
  'comment',
  'message',
  'typeName',
  'name',
] as const

export const ASK_NEVER_FIELDS = [
  'name',
  'notes',
  'note',
  'seller',
  'reference',
  'issuedBy',
  'claimant',
  'lawyer',
  'clearanceNote',
  'acquisitionCost',
  'vendor',
  'manager',
  'siteContactName',
  'siteContactPhone',
  'lines',
  'workDone',
  'specification',
  'phone',
  'email',
  'address',
  'directorName',
  'identityNumber',
] as const

/** Labels for Ask's keys the audit log doesn't label (FIELD_LABELS wins where both have one). */
export const ASK_FIELD_LABELS: Readonly<Record<string, string>> = {
  version: 'Schedule version',
  months: 'Months',
  regular: 'Regular instalment',
  last: 'Last instalment',
  firstDueOn: 'First due',
  takesEffectOn: 'Takes effect on',
  received: 'Received',
  reason: 'Reason',
}

/** Stored decimals Ask formats as money in the record's currency. */
export const ASK_MONEY_FIELDS: ReadonlySet<string> = new Set([
  'regular',
  'last',
  'listPrice',
  'subtotal',
  'total',
  'originalTotal',
  'amount',
  'rate',
])

/** Lagos days the audit log shows as stored; Ask reads them as dates ("1 Feb 2027"). */
const ASK_DATE_FIELDS: ReadonlySet<string> = new Set(['firstDueOn', 'takesEffectOn', 'endsOn'])

type Json = Readonly<Record<string, unknown>> | null | undefined

/** The kind's rule for an action; null when Ask doesn't word it ("Other change"). */
export function askActionRule(kind: AskRecordKind, action: string): AskActionRule | null {
  return (ASK_HISTORY_ACTIONS[kind] as Readonly<Record<string, AskActionRule>>)[action] ?? null
}

function pick(obj: Json, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!obj) return out
  for (const key of keys) if (key in obj) out[key] = obj[key]
  return out
}

/**
 * The metadata a label function may read: the kind's keys only, and `reason` only when the
 * rule maps it as a code. Free `reason` and `note` text never reach the words.
 */
export function askHistoryMetadata(
  kind: AskRecordKind,
  action: string,
  metadata: Json,
): Record<string, unknown> {
  const picked = pick(metadata, ASK_HISTORY_METADATA[kind])
  if (askActionRule(kind, action)?.reason !== 'code') delete picked.reason
  delete picked.note
  return picked
}

/** The event's words, as the Activity tab's label function says them without the record's name. */
export function askHistoryWhat(kind: AskRecordKind, action: string, metadata: Json): string {
  if (!askActionRule(kind, action)) return ASK_OTHER_CHANGE
  return auditWhat(action, {
    targetLabel: null,
    metadata: askHistoryMetadata(kind, action, metadata),
  })
}

const CANCELLED_WORDS: Readonly<Record<string, string>> = APPROVAL_CANCELLED_WORDS

/**
 * The rule's reason text from the event's metadata: free text (cleaned by the caller), or the
 * fixed words for a code. `ending.note` is the caller's to read.
 */
export function askFreeReasonText(rule: AskActionRule | null, metadata: Json): string | null {
  if (!rule?.reasonFrom?.startsWith('metadata.')) return null
  const value = metadata?.[rule.reasonFrom.slice('metadata.'.length)]
  if (rule.reason === 'fixed')
    return typeof value === 'string' ? (CANCELLED_WORDS[value] ?? null) : null
  if (rule.reason !== 'free') return null
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function plain(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  return null
}

/**
 * Before → after on the kind's keys only, labelled, keeping the rows whose value changed. Money
 * keys go through `money` (the record's currency); the rest read as the audit log reads them.
 */
export function askFieldChanges(
  kind: AskRecordKind,
  before: Json,
  after: Json,
  money: (amount: string) => string,
): AuditFieldChange[] {
  const rows: AuditFieldChange[] = []
  for (const key of ASK_HISTORY_FIELDS[kind]) {
    const inBefore = before != null && key in before
    const inAfter = after != null && key in after
    if (!inBefore && !inAfter) continue
    const label = FIELD_LABELS[key] ?? ASK_FIELD_LABELS[key]
    if (!label) continue
    const was = before?.[key]
    const now = after?.[key]
    let b: string | null
    let a: string | null
    if (ASK_MONEY_FIELDS.has(key)) {
      b = typeof was === 'string' ? money(was) : plain(was)
      a = typeof now === 'string' ? money(now) : plain(now)
    } else if (ASK_DATE_FIELDS.has(key)) {
      b = typeof was === 'string' ? auditDateText(was) : plain(was)
      a = typeof now === 'string' ? auditDateText(now) : plain(now)
    } else {
      const [row] = auditFieldChanges({ [key]: was }, { [key]: now })
      const readable = row && row.label === FIELD_LABELS[key]
      b = readable ? row.before : plain(was)
      a = readable ? row.after : plain(now)
    }
    if (b !== a) rows.push({ label, before: b, after: a })
  }
  return rows
}
