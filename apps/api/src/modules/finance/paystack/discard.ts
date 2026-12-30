import { PAYSTACK_ALREADY_WAITING_MESSAGE, PAYSTACK_NOT_PENDING_MESSAGE } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import type { AuditActor } from '@/modules/audit/audit.service'
import { recordAudit } from '@/modules/audit/audit.service'
import { type ConnectionRow, connectionById, lockConnections, paystackCompany } from './connections'

// Ending a pending connection that never went live (decision 0087): `cancelled`, with its sealed
// key wiped in the same transaction (the last 4 stay). Four ways in: **Discard** in the sheet,
// testing again on the same company, the request ending without running (rejected, cancelled,
// expired: the plug-in's `released`), and the sweep for rows never sent within 24 hours.

export type CancelWhy = 'discarded' | 'tested_again' | 'not_approved' | 'never_sent'

/** Cancels a pending row and wipes its key, audited. The caller holds the company's rows. */
export async function cancelPending(
  tx: DbOrTx,
  organizationId: string,
  row: Pick<ConnectionRow, 'id' | 'entity_id' | 'mode' | 'secret_key_last4'>,
  actor: AuditActor,
  why: CancelWhy,
  requestId: string | null = null,
): Promise<boolean> {
  const done = await tx.execute(sql`
    update paystack_connections set status = 'cancelled', secret_key_ciphertext = null,
      secret_key_key_id = null, secret_key_hash = null, ended_at = now(),
      ended_by_user_id = ${actor.userId}, updated_at = now()
    where organization_id = ${organizationId} and id = ${row.id} and status = 'pending'`)
  if ((done.rowCount ?? 0) === 0) return false
  const company = await tx.execute<{ name: string }>(sql`
    select name from entities where organization_id = ${organizationId} and id = ${row.entity_id}`)
  await recordAudit(tx, {
    organizationId,
    action: 'finance.paystack.cancelled',
    actor,
    target: { type: 'entity', id: row.entity_id, label: company.rows[0]?.name ?? 'A company' },
    metadata: {
      entityId: row.entity_id,
      connectionId: row.id,
      mode: row.mode,
      keyLast4: row.secret_key_last4,
      why,
      ...(requestId && { approvalRequestId: requestId }),
    },
  })
  return true
}

/** `paystack.discard`: the sheet's unsent row, its key wiped. A sent one is cancelled as a request. */
export async function discardPending(ctx: ServiceContext, pendingId: string): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const head = await connectionById(tx, ctx.organizationId, pendingId)
    if (!head) throw notFound()
    const company = await paystackCompany(tx, ctx, head.entity_id, { write: true })
    const row = (await lockConnections(tx, ctx.organizationId, company.id)).find(
      (r) => r.id === pendingId,
    )
    if (row?.status !== 'pending') {
      throw conflict('not_pending', PAYSTACK_NOT_PENDING_MESSAGE)
    }
    if (row.approval_request_id) {
      throw conflict('already_pending', PAYSTACK_ALREADY_WAITING_MESSAGE, {
        requestId: row.approval_request_id,
      })
    }
    await cancelPending(tx, ctx.organizationId, row, actorOf(ctx), 'discarded')
  })
}

/** Unsent rows live this long before the sweep wipes them (a product rule, plan Sources). */
export const UNSENT_HOURS = 24

// TODO(finance slice 11 PR 3): call cancelUnsent from `finance paystack-sweep`
// (platform/cli/finance.ts); until then unsent keys wait for the next test or discard.
/**
 * The sweep's step (slice 11 PR 3 wires it into `finance paystack-sweep`): pending rows never
 * sent within 24 hours are cancelled and their keys wiped, each in its own short transaction.
 * Returns how many.
 */
export async function cancelUnsent(db: DbOrTx, now: Date = new Date()): Promise<number> {
  const due = await db.execute<{ organization_id: string; id: string }>(sql`
    select organization_id, id from paystack_connections
    where status = 'pending' and approval_request_id is null
      and created_at <= ${now.toISOString()}::timestamptz - make_interval(hours => ${UNSENT_HOURS})
    order by created_at
    limit 500`)
  let cancelled = 0
  for (const d of due.rows) {
    const done = await db.transaction(async (tx) => {
      const row = await connectionById(tx, d.organization_id, d.id)
      if (!row) return false
      const held = (await lockConnections(tx, d.organization_id, row.entity_id)).find(
        (r) => r.id === d.id,
      )
      if (held?.status !== 'pending' || held.approval_request_id) return false
      return cancelPending(tx, d.organization_id, held, SYSTEM_ACTOR, 'never_sent')
    })
    if (done) cancelled += 1
  }
  return cancelled
}
