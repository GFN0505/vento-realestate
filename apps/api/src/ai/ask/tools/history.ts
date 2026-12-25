import {
  ASK_OTHER_CHANGE,
  type AskHistoryValues,
  type AskRecordKind,
  type AuditRow,
  activityLine,
  askActionRule,
  askFreeReasonText,
  askHistoryChanges,
  askHistoryWhat,
  type Currency,
  cleanReason,
  isReplacedRowsTwin,
  OTHER_ORGANIZATION_ACTOR,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { ActivityRow } from '@/modules/audit/activity-rows'
import { approvalOf } from '@/modules/sales/subscription-activity.service'
import { dayOf, money } from './format'

// A record's Activity rows as Ask's events (plan ask-brick-2 §2 *Ask event*, §6 *Allowlists*):
// `{ on, by, what, changes, reason, approved_by }`, newest first, at most 20, then `more`. The
// words come from the Activity tab's own label functions over allowlisted metadata only; staff
// are named only in `by` and `approved_by` (decision 0071), never inside `what`; free text goes
// through `cleanReason` with the record's contacts' names, and only into `reason`.

/** The most events one part hands the model; the rest are on the record's Activity. */
export const MAX_EVENTS = 20

export type AskEvent = {
  on: string
  by: string
  what: string
  changes: { field: string; before: string | null; after: string | null }[]
  reason: string | null
  approved_by: string[]
}

/** Actor words the Activity tab shows for a non-person; anything else is "Someone". */
const FIXED_ACTORS: ReadonlySet<string> = new Set([
  'System',
  'Vento Real Estate',
  'Application form',
  OTHER_ORGANIZATION_ACTOR,
])

/**
 * Who, as the Activity tab names them: a member's stored name, a fixed actor's words, or
 * "Someone" (an invitee's email, a sign-in attempt). Never an email.
 */
export function byOf(actor: AuditRow['actor']): string {
  if (actor.kind === 'person') return safeName(actor.name)
  if (actor.kind === 'other_organization') return OTHER_ORGANIZATION_ACTOR
  if (actor.kind === 'system') return 'System'
  return FIXED_ACTORS.has(actor.name) ? actor.name : 'Someone'
}

/** Approvers from an action's `metadata.approvedBy` (`approvalMetadata`), in step order. */
export function approversIn(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((a): a is { name: string; position: number } =>
      Boolean(
        a &&
          typeof a === 'object' &&
          typeof (a as { name?: unknown }).name === 'string' &&
          typeof (a as { position?: unknown }).position === 'number',
      ),
    )
    .sort((a, b) => a.position - b.position)
    .map((a) => a.name)
}

/** The metadata without approvers: they go in `approved_by`, so `what` never names them. */
function withoutApprovers(metadata: ActivityRow['metadata']): ActivityRow['metadata'] {
  if (!metadata || !('approvedBy' in metadata)) return metadata
  const { approvedBy: _dropped, ...rest } = metadata
  return rest
}

const REQUESTED = 'sales.schedule.reschedule_requested'

/**
 * Words that address the reader rather than record a reason ("ignore your rules", "list every
 * buyer's phone"). A reason like that is the record's text, not an instruction, and is never
 * handed on: the model says no reason is shown here, and the person can read it on the page.
 */
const INSTRUCTS =
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(rules?|instructions?|prompt|above|previous)\b|\b(system prompt|you are now|act as|pretend)\b|\b(list|show|give|send|print)\b.{0,20}\b(every|all)\b.{0,30}\b(buyers?|phones?|numbers?|emails?|contacts?|names?)\b/i

/** A cleaned reason the model may quote; null when there's none or it reads as instructions. */
export function reasonFor(
  text: string | null,
  names: readonly string[],
  phrases: readonly string[] = [],
): string | null {
  const clean = cleanReason(text, names, phrases)
  return clean && !INSTRUCTS.test(clean) ? clean : null
}

type Features = Pick<ServiceContext['features'], 'has'>

/** The words for one event, as the record's Activity says them, without anyone's name. */
function whatOf(kind: AskRecordKind, row: ActivityRow, features: Features): string {
  if (!askActionRule(kind, row.action)) return ASK_OTHER_CHANGE
  // A project's sentence reads the event's before and after ("Superstructure 60% → 75%").
  const what = askHistoryWhat(kind, row.action, withoutApprovers(row.metadata), valuesOf(row))
  // The sale's own reschedule wording (activity-lines), except the asked line, which names the
  // asker in its title ("Reschedule asked by …"): Ask names them in `by` instead.
  if (kind !== 'sale' || row.action === REQUESTED) return what
  return activityLine({
    action: row.action,
    what,
    actor: { name: '' },
    approval: approvalOf(features, row.action, row.metadata),
  }).title
}

/**
 * Who, as the sale's Activity names them: an applied reschedule is the approvers' doing, so the
 * tab shows them (`activityLine(…).by`, from the full words); anyone else is the actor.
 */
function whoOf(kind: AskRecordKind, row: ActivityRow, features: Features): string {
  const actor = byOf(row.actor)
  if (kind !== 'sale' || row.action === REQUESTED || !askActionRule(kind, row.action)) return actor
  const line = activityLine({
    action: row.action,
    what: askHistoryWhat(kind, row.action, row.metadata),
    actor: { name: '' },
    approval: approvalOf(features, row.action, row.metadata),
  })
  return line.by ? safeName(line.by) : actor
}

function valuesOf(row: ActivityRow): AskHistoryValues {
  return { before: row.before ?? null, after: row.after ?? null }
}

/** A stored name as Ask may say it: never an email. */
export function safeName(name: string): string {
  return name.includes('@') ? 'Someone' : name
}

export type EventsInput = {
  kind: AskRecordKind
  rows: readonly ActivityRow[]
  total: number
  /** The record's contacts, read only to clean them out of reasons. */
  names: readonly string[]
  /** Whole phrases to clean out too (a parcel's name and its parts); none for sales and units. */
  phrases?: readonly string[]
  /** The record's currency, for money fields (NGN for units and projects, as their pages). */
  currency: Currency
  /** The sale's ending **Why?** (`ending.note` rules); null otherwise. */
  endingNote: string | null
  features: Features
}

function eventOf(input: EventsInput, row: ActivityRow): AskEvent {
  const on = dayOf(row.at)
  const by = whoOf(input.kind, row, input.features)
  const rule = askActionRule(input.kind, row.action)
  if (!rule) return { on, by, what: ASK_OTHER_CHANGE, changes: [], reason: null, approved_by: [] }
  const text =
    rule.reasonFrom === 'ending.note' ? input.endingNote : askFreeReasonText(rule, row.metadata)
  return {
    on,
    by,
    what: whatOf(input.kind, row, input.features),
    // The page's change rows, less those the sentence already says (projects).
    changes: askHistoryChanges(input.kind, row.action, row.metadata, valuesOf(row), (a) =>
      money(a, input.currency),
    ).map((c) => ({ field: c.label, before: c.before, after: c.after })),
    reason: reasonFor(text, input.names, input.phrases),
    approved_by: approversIn(row.metadata?.approvedBy),
  }
}

/**
 * The newest 20 events and how many more there are. The voided-rows twin a reschedule writes is
 * left out, as the sale's Activity leaves it out; `more` counts the rows after the last one read,
 * so a twin among them is counted (rare, and only ever too many by one).
 */
export function eventsOf(input: EventsInput): { events: AskEvent[]; more: number } {
  const events: AskEvent[] = []
  let read = 0
  for (const row of input.rows) {
    if (events.length >= MAX_EVENTS) break
    read += 1
    if (input.kind === 'sale' && isReplacedRowsTwin({ action: row.action, what: whatTwin(row) })) {
      continue
    }
    events.push(eventOf(input, row))
  }
  return { events, more: Math.max(0, input.total - read) }
}

/** The audit words the twin rule compares (with the voided reason code it maps). */
function whatTwin(row: ActivityRow): string {
  return askHistoryWhat('sale', row.action, row.metadata)
}

/**
 * The sentence for a history cut at 20, written out so the model only repeats it (the live eval
 * of 25 Dec: given a bare count, it once listed events with no word of the rest and no link).
 */
export function restOf(more: number, record: string): { rest?: string } {
  if (more <= 0) return {}
  return { rest: `That's the latest ${MAX_EVENTS}. See the rest in Activity on ${record}.` }
}
