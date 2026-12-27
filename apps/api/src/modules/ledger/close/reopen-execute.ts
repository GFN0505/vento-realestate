import {
  monthsText,
  REOPEN_COMPANY_CHANGED_MESSAGE,
  reopenedNotice,
  reopenLockChangedMessage,
  reopenTarget,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { periodLocks } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'

// The last approval of *Reopen a month* (Finance slice 6 plan §5 "The plug-in", decision 0075),
// in the approving transaction, as the maker:
//   1. The maker still reaches the company: in their scope, not limited to projects, and the
//      company live. Otherwise StaleError and the engine expires the request.
//   2. The company's posting lock (shared), then the books row FOR UPDATE: the same order as a
//      lock, so a lock and a reopen landing together serialise on the row.
//   3. The lock is still the one the request asked about (rule 5), else StaleError: a reopen
//      lands only on the lock it was asked about.
//   4. The event (kind reopened, the request or the sole-owner mark), then the date: the month-end
//      before `from`, or nothing when that is on or before the start. 0103's guard checks the pair.

export const reopenPayload = z.strictObject({
  entityId: z.uuid(),
  /** The first day of the earliest month to reopen; every later month reopens with it. */
  from: z.iso.date(),
  /** The lock date the maker saw. */
  lockedThrough: z.iso.date(),
  reason: z.string().trim().min(3).max(500),
})
export type ReopenPayload = z.infer<typeof reopenPayload>

const stale = (note: string) => new StaleError(note, { note })

type Head = {
  company_name: string
  archived: boolean
  ledger_start_on: string | null
  started_at: string | Date | null
  locked_through: string | null
}

async function booksForUpdate(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute<Head>(sql`
    select e.name as company_name, e.archived_at is not null as archived,
      b.ledger_start_on::text, b.started_at, b.locked_through::text
    from books_settings b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    where b.organization_id = ${organizationId} and b.entity_id = ${entityId}
    for update of b`)
  return result.rows[0] ?? null
}

export async function executeReopen(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ReopenPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const limit = ctx.member.entityIds
  if (ctx.member.projectIds !== null || (limit !== null && !limit.includes(p.entityId))) {
    throw stale(REOPEN_COMPANY_CHANGED_MESSAGE)
  }
  await holdBooks(tx, org, p.entityId)
  const b = await booksForUpdate(tx, org, p.entityId)
  if (!b || b.archived || !b.started_at) throw stale(REOPEN_COMPANY_CHANGED_MESSAGE)
  if (b.locked_through !== p.lockedThrough) throw stale(reopenLockChangedMessage(b.company_name))
  const through = reopenTarget(p.from, b.ledger_start_on)
  const span = { from: p.from, through: p.lockedThrough }
  const [event] = await tx
    .insert(periodLocks)
    .values({
      organizationId: org,
      entityId: p.entityId,
      kind: 'reopened',
      spanFrom: span.from,
      spanTo: span.through,
      previousThrough: p.lockedThrough,
      through,
      reason: p.reason,
      approvalRequestId: meta.approvalRequestId,
      noApprover: meta.noApprover,
      byUserId: ctx.user.id,
    })
    .returning({ id: periodLocks.id })
  if (!event) throw new Error('reopen: the event was not written')
  await tx.execute(sql`update books_settings set locked_through = ${through}, updated_at = now()
    where organization_id = ${org} and entity_id = ${p.entityId}`)
  const notice = reopenedNotice(span, b.company_name)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.period.reopened',
    actor: actorOf(ctx),
    target: { type: 'entity', id: p.entityId, label: b.company_name },
    before: { lockedThrough: p.lockedThrough },
    after: { lockedThrough: through },
    metadata: {
      entityId: p.entityId,
      span: monthsText(span),
      from: span.from,
      through: span.through,
      reason: p.reason,
      periodLockId: event.id,
      ...approvalMetadata(meta),
    },
  })
  // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
  return { notice, emails: [], afterCommit: async () => ({ notice }) }
}
