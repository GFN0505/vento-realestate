import { APPROVAL_CANCELLED_WORDS } from '../approvals/copy'
import type { AuditAction } from '../audit/actions'
import {
  type AuditFieldChange,
  auditDateText,
  auditFieldChanges,
  auditWhat,
  FIELD_LABELS,
} from '../audit/labels'
import { projectActivityLine } from '../audit/projects-activity'
import { cleanReason } from './clean-reason'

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

const FREE_REASON: AskActionRule = { reason: 'free', reasonFrom: 'metadata.reason' }

// Events whose target is the parcel, and the approval events of its encumbrances' clearing
// requests (their subject), as the parcel's Activity lists them. Links issued stay out (access
// records, not changes).
const PARCEL: Rules = {
  'land.parcel.created': NONE,
  'land.parcel.updated': NONE,
  'land.parcel.archived': NONE,
  'land.parcel.restored': NONE,
  'land.title_stage.updated': NONE,
  'land.title_stages.changed': NONE,
  'land.document.uploaded': NONE,
  // The person's reason for removing a version ("Wrong scan").
  'land.document.removed': FREE_REASON,
  'land.document.restored': NONE,
  'land.encumbrance.recorded': NONE,
  'land.encumbrance.updated': NONE,
  'land.encumbrance.cleared': NONE,
  'land.boundary.set': NONE,
  'land.boundary.removed': NONE,
  // Clearing requests are not folded: the parcel's Activity shows each step. The tab adds the
  // request's title, which names the parcel; Ask's words stop before it.
  'approval.requested': NONE,
  'approval.step_approved': NONE,
  'approval.approved': NONE,
  'approval.rejected': { reason: 'free', reasonFrom: 'metadata.comment' },
  'approval.cancelled': { reason: 'fixed', reasonFrom: 'metadata.endedReason' },
  'approval.expired': { reason: 'free', reasonFrom: 'metadata.note' },
}

// Events whose target is the project, as its Activity lists them (Sales' only for viewers with
// Sales view, which the read applies). No approval event targets a project: a PO's and a BoQ
// change's requests are about the PO and the BoQ, so they aren't listed.
const PROJECT: Rules = {
  'projects.project.created': NONE,
  'projects.project.updated': NONE,
  'projects.project.status_changed': NONE,
  'projects.project.archived': NONE,
  'projects.project.restored': NONE,
  'projects.project.parcel_linked': NONE,
  'projects.project.parcel_unlinked': NONE,
  'projects.phases.changed': NONE,
  'projects.progress.updated': NONE,
  'projects.milestone.created': NONE,
  'projects.milestone.updated': NONE,
  'projects.milestone.removed': NONE,
  'projects.milestone.done': NONE,
  // "Reopened Roofing · <reason>": the reason goes to `reason`, cleaned.
  'projects.milestone.undone': FREE_REASON,
  'projects.boq.item_changed': NONE,
  'projects.boq.imported': NONE,
  'projects.boq.import_undone': NONE,
  'projects.budget.baselined': NONE,
  'projects.budget.superseded': FREE_REASON,
  'projects.request.created': NONE,
  'projects.request.cancelled': FREE_REASON,
  'projects.po.created': NONE,
  'projects.po.updated': NONE,
  'projects.po.sent': NONE,
  'projects.po.approved': NONE,
  'projects.po.closed': FREE_REASON,
  'projects.po.cancelled': FREE_REASON,
  'projects.goods.received': NONE,
  'projects.goods.reversed': FREE_REASON,
  'sales.unit_type.created': NONE,
  'sales.unit_type.updated': NONE,
  'sales.unit_type.removed': NONE,
  'sales.units.created': NONE,
  'sales.price_sheet.issued': NONE,
  'sales.price_sheet_link.created': NONE,
  // `reason` is a code: "(project archived)", "(company archived)", "(Sales not available)".
  'sales.price_sheet_link.turned_off': { reason: 'code' },
  'sales.price_sheet_link.restored': NONE,
  'sales.letter_terms.updated': NONE,
  'sales.import.imported': NONE,
  'sales.import.undone': NONE,
  'finance.opening_position.imported': NONE,
  'finance.opening_position.undone': NONE,
}

export const ASK_HISTORY_ACTIONS: Record<AskRecordKind, Rules> = {
  sale: SALE,
  unit: UNIT,
  parcel: PARCEL,
  project: PROJECT,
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
  parcel: [
    'stageType',
    'status',
    'undoneStatus',
    'undo',
    'documentType',
    'versionNo',
    'encumbranceType',
    'blocksSales',
    'automatic',
    'replaced',
    'beaconCount',
    'areaSqm',
    'wasBeaconCount',
    'wasAreaSqm',
    'systemLabel',
    'position',
  ],
  project: [
    'status',
    'back',
    'milestoneName',
    'phaseLabel',
    'undo',
    'evidenceCount',
    'reference',
    'poReference',
    'value',
    'total',
    'originalTotal',
    'fromTotal',
    'toTotal',
    'trigger',
    'change',
    'items',
    'outcome',
    'rate',
    'source',
    'issueType',
    'entryOn',
    // A linked parcel by reference only, and whether the viewer can't see it (the read sets
    // both); never its name.
    'parcelReference',
    'parcelHidden',
    // Sales' project events: unit counts and numbers ("Added 60 units, A-01 to C-20"), sales and
    // units counted.
    'count',
    'first',
    'last',
    'sales',
    'units',
    'reason',
  ],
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
  parcel: [
    'status',
    'size',
    'statusOn',
    'state',
    'lga',
    'area',
    // The company's name, or "Another company" outside the viewer's (`viewLandEvents`).
    'company',
    'issuedOn',
    'nextOn',
    'servedOn',
    'clearedOn',
    'coordinateSystem',
    'areaSqm',
    'surveyPlanAreaSqm',
  ],
  project: [
    'status',
    'plannedStartOn',
    'plannedHandoverOn',
    'plannedUnits',
    'percent',
    'actualStartOn',
    'actualEndOn',
    'plannedOn',
    'forecastOn',
    'doneOn',
    'phase',
    'phases',
    'originalTotal',
    'subtotal',
    'total',
    'deliverBy',
    'quantity',
    'rate',
    'amount',
  ],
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
  'projectName',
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
  'signedForBy',
  'paymentTerms',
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
  return kind === 'project' ? cleanTyped(picked, PROJECT_TYPED_METADATA) : picked
}

/**
 * Project text people type that reaches the words ("Roof slab · Mr Okafor's block"): it goes
 * through the cleaner's title, number and address rules (no contacts to match), and a value left
 * empty is dropped, so the sentence falls back to "Added a milestone".
 */
const PROJECT_TYPED_METADATA = ['milestoneName', 'phaseLabel'] as const
const PROJECT_TYPED_FIELDS = ['phase'] as const

function cleanTyped(
  obj: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out = { ...obj }
  for (const key of keys) {
    const value = out[key]
    if (typeof value !== 'string') continue
    const clean = cleanReason(value, [])
    if (clean === null) delete out[key]
    else out[key] = clean
  }
  return out
}

/** A project event's before or after on the allowed keys, its typed text cleaned. */
function projectValue(value: Json): Record<string, unknown> {
  return cleanTyped(pick(value, ASK_HISTORY_FIELDS.project), PROJECT_TYPED_FIELDS)
}

/** An event's stored before and after, which a project's sentence reads too. */
export type AskHistoryValues = { before: Json; after: Json }

/** The project's sentence over allowlisted metadata and before/after keys only. */
function projectLine(action: string, metadata: Json, values: AskHistoryValues | undefined) {
  return projectActivityLine({
    action,
    metadata: askHistoryMetadata('project', action, metadata),
    before: projectValue(values?.before),
    after: projectValue(values?.after),
  })
}

/**
 * The event's words, as the Activity tab's label function says them without the record's name.
 * A project's are its Activity's sentence ("Superstructure 60% → 75%"), which also reads the
 * event's before and after: pass them as `values` for projects.
 */
export function askHistoryWhat(
  kind: AskRecordKind,
  action: string,
  metadata: Json,
  values?: AskHistoryValues,
): string {
  if (!askActionRule(kind, action)) return ASK_OTHER_CHANGE
  if (kind === 'project') return projectLine(action, metadata, values).what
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

/**
 * `askFieldChanges` for one event, without the rows its words already say: a project's
 * sentence covers some ("% complete" in "Superstructure 60% → 75%"), as on its Activity. An
 * unlisted action has none.
 */
export function askHistoryChanges(
  kind: AskRecordKind,
  action: string,
  metadata: Json,
  values: AskHistoryValues,
  money: (amount: string) => string,
): AuditFieldChange[] {
  if (!askActionRule(kind, action)) return []
  if (kind !== 'project') return askFieldChanges(kind, values.before, values.after, money)
  const before = projectValue(values.before)
  const after = projectValue(values.after)
  const rows = askFieldChanges(kind, before, after, money)
  const listed = new Set(projectLine(action, metadata, values).changes.map((c) => c.label))
  return rows.filter((r) => listed.has(r.label))
}
