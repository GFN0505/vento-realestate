import {
  approvalSummary,
  BOQ_APPROVAL_SUBJECT,
  type BoqChangeKind,
  type BoqPendingChange,
  Decimal,
  isBoqChangeKind,
  joinNames,
  MAX_WAITING_BOQ_CHANGES,
  stepText,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { CAN_DECIDE } from '@/approvals/eligibility'
import { expireOnRead, pendingRequestId } from '@/approvals/engine'
import { SYSTEM_ORDER } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { approvalRequests } from '@/db/schema'
import { conflict } from '@/lib/errors'

// BoQ changes waiting for approval (decision 0038): the project's pending strip and item rows,
// and the refusal of a second change to a record while one waits. Nothing is stored on the item
// itself: the open `projects.boq.change` request is the waiting state.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The records a BoQ change request is about (its subject's type), as the web names them. */
export const BOQ_SUBJECT = BOQ_APPROVAL_SUBJECT

/** "Olumide Bankole" (one or two people can decide it), else the step's roles. */
function waitingOn(people: readonly string[] | null, roles: readonly string[] | null): string {
  if (people && people.length > 0 && people.length <= 2) return joinNames(people)
  return stepText(roles ?? [])
}

/** The pending strip lists at most this many; `pendingTotal` says how many wait in all. */
export const MAX_PENDING_SHOWN = 50

/** What a change does to the budget, signed (the request's amount is unsigned). */
function deltaOf(kind: BoqChangeKind, amount: string, editDelta: string | null): string {
  if (kind === 'edit') return editDelta ?? '0.00'
  if (kind === 'remove' || kind === 'undo') return toMoneyString(new Decimal(amount).negated())
  return amount
}

/** The fields whose change makes an edit wait, the first one found leading its line. */
const MONEY_FIELDS = ['Quantity', 'Rate', 'Phase']
/** Rows that follow from the others rather than being changed themselves. */
const DERIVED = (field: string) => field === 'Amount' || field.startsWith('Budget')

/**
 * "Rate ₦8,600 → ₦9,800", from the approval summary's own rows (computed once, when asked):
 * the main money field, and "and N more" for every other field the edit changes.
 */
function editLine(summary: unknown): string | null {
  const parsed = approvalSummary.safeParse(summary)
  if (!parsed.success) return null
  const rows = parsed.data.changes.filter((c) => !DERIVED(c.field))
  const main = MONEY_FIELDS.map((f) => rows.find((c) => c.field === f)).find(Boolean) ?? rows[0]
  if (!main) return null
  const more = rows.length - 1
  const words = `${main.field} ${main.before ?? '—'} → ${main.after ?? '—'}`
  return more > 0 ? `${words} and ${more} more` : words
}

/** Open requests on the project: pending and inside their 7 days, on the partial index. */
const openOnProject = (organizationId: string, projectId: string) => sql`
  r.organization_id = ${organizationId} and r.project_id = ${projectId}
    and r.action_key = 'projects.boq.change' and r.status = 'pending' and r.expires_at > now()`

/**
 * The project's open requests, oldest first, at most 50 (security M2), with how many there are
 * in all, in one query: each with its item's phase as it is now, who can decide its step (up to
 * three names) and the step's roles. The per-row lookups run only for the 50 kept.
 */
export async function pendingChanges(
  db: DbOrTx,
  ctx: ReadCtx,
  projectId: string,
): Promise<{ pending: BoqPendingChange[]; pendingTotal: number }> {
  const result = await db.execute<{
    id: string
    payload: Record<string, unknown>
    summary: unknown
    label: string
    ngn_amount: string | null
    edit_delta: string | null
    maker_member_id: string
    item_phase_id: string | null
    people: string[] | null
    roles: string[] | null
    viewer_decides: boolean
    total: number
  }>(sql`
    select r.id, r.payload, r.summary, r.ngn_amount::text as ngn_amount, r.maker_member_id,
      -- The item as it is now (nothing changes it while its change waits), the new item's own
      -- words, or the import's file.
      coalesce(b.description, r.payload->>'description', j.file_name, '') as label,
      b.phase_id as item_phase_id,
      (round(coalesce((r.payload->'changes'->>'quantity')::numeric, b.quantity)
        * coalesce((r.payload->'changes'->>'rate')::numeric, b.rate), 2) - b.amount
      )::numeric(14, 2)::text as edit_delta,
      (select array_agg(x.name order by lower(x.name)) from (
        select u.name from members m join users u on u.id = m.user_id
        where m.organization_id = r.organization_id and ${CAN_DECIDE}
        order by lower(u.name), m.id
        limit 3) x) as people,
      (select array_agg(ro.name order by array_position(${SYSTEM_ORDER}, ro.key) nulls last,
          lower(ro.name))
        from approval_request_step_roles sr
        join roles ro on ro.id = sr.role_id and ro.organization_id = sr.organization_id
        where sr.request_id = r.id and sr.position = r.current_step) as roles,
      exists (select 1 from members m
        where m.organization_id = r.organization_id and m.id = ${ctx.member.id}
          and ${CAN_DECIDE}) as viewer_decides,
      (select count(*)::int from approval_requests r where ${openOnProject(ctx.organizationId, projectId)}) as total
    from (
      select * from approval_requests r
      where ${openOnProject(ctx.organizationId, projectId)}
      order by r.created_at, r.id
      limit ${MAX_PENDING_SHOWN}
    ) r
    left join boq_items b on b.organization_id = r.organization_id
      and b.id = (r.payload->>'itemId')::uuid
    left join import_jobs j on j.organization_id = r.organization_id
      and j.id = (r.payload->>'jobId')::uuid
    order by r.created_at, r.id`)
  const pending = result.rows.flatMap((r) => {
    const kind = r.payload.kind
    if (typeof kind !== 'string' || !isBoqChangeKind(kind)) return []
    const text = (key: string) =>
      typeof r.payload[key] === 'string' ? (r.payload[key] as string) : null
    const mine = r.maker_member_id === ctx.member.id
    // A waiting import is its maker's alone, and its approvers', who may read its rows (security
    // L6, M1); an Undo is about an import everyone on the project already sees.
    const showJob = kind === 'undo' || mine || r.viewer_decides
    return [
      {
        requestId: r.id,
        kind: kind as BoqChangeKind,
        description: r.label,
        phaseId: kind === 'add' ? text('phaseId') : r.item_phase_id,
        itemId: text('itemId'),
        jobId: showJob ? text('jobId') : null,
        amount: r.ngn_amount ?? '0.00',
        delta: deltaOf(kind as BoqChangeKind, r.ngn_amount ?? '0.00', r.edit_delta),
        line: kind === 'edit' ? editLine(r.summary) : null,
        waitingOn: waitingOn(r.people, r.roles),
        mine,
      },
    ]
  })
  return { pending, pendingTotal: result.rows[0]?.total ?? 0 }
}

/**
 * CONFLICT `waiting_for_approval` while a change to this record waits: nothing else changes it
 * until the request is decided or cancelled. Requests past their 7 days are expired first, so a
 * forgotten one never blocks the record. The request's id goes back only to its maker, who can
 * cancel it (security L6).
 */
export async function assertNotWaiting(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  subject: { type: string; id: string },
  message: string,
): Promise<void> {
  await expireOnRead(tx, ctx.organizationId)
  const pending = await pendingRequestId(tx, ctx.organizationId, 'projects.boq.change', subject)
  if (!pending) return
  const [request] = await tx
    .select({ makerMemberId: approvalRequests.makerMemberId })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        eq(approvalRequests.id, pending),
      ),
    )
  const mine = request?.makerMemberId === ctx.member.id
  throw conflict('waiting_for_approval', message, mine ? { requestId: pending } : undefined)
}

/**
 * CONFLICT `too_many_waiting` once the caller has 50 changes waiting on this project (security
 * M2): each one emails its approvers. Asked under the project's lock, so two saves can't both
 * slip under the cap.
 */
export async function assertRoomToAsk(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  projectId: string,
): Promise<void> {
  const result = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from approval_requests r
    where ${openOnProject(ctx.organizationId, projectId)}
      and r.maker_member_id = ${ctx.member.id}`)
  if ((result.rows[0]?.n ?? 0) >= MAX_WAITING_BOQ_CHANGES) {
    throw conflict(
      'too_many_waiting',
      `You have ${MAX_WAITING_BOQ_CHANGES} changes to this BoQ waiting for approval. Wait for decisions, or cancel some, before sending more.`,
    )
  }
}
