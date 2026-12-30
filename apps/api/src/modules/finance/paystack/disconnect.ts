import {
  type disconnectPaystackInput,
  PAYSTACK_NOT_LIVE_MESSAGE,
  PAYSTACK_STALE_MESSAGE,
  paystackDisconnectedNotice,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { cancelPendingFor } from '@/approvals/engine'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import {
  CONNECT_ACTION,
  connectionById,
  lockConnections,
  PAYSTACK_SUBJECT,
  paystackCompany,
} from './connections'

// **Disconnect** (plan §2 rule 8): Finance edit with a confirm, no approval (the spec puts
// approval on connect and change only). `live → disconnected`: no new virtual accounts, and
// documents stop showing them (slice 11 PR 3). The sealed key stays, so Paystack's events for
// money already on its way still verify and are stored. A settlement change waiting for the
// connection is cancelled with it. Connecting again is a new connection.

export async function disconnectPaystack(
  ctx: ServiceContext,
  input: z.output<typeof disconnectPaystackInput>,
): Promise<{ notice: string }> {
  return ctx.db.transaction(async (tx) => {
    const head = await connectionById(tx, ctx.organizationId, input.connectionId)
    if (!head) throw notFound()
    const company = await paystackCompany(tx, ctx, head.entity_id, { write: true })
    await lockOrganization(tx, ctx.organizationId)
    const row = (await lockConnections(tx, ctx.organizationId, company.id)).find(
      (r) => r.id === input.connectionId,
    )
    if (!row) throw notFound()
    if (row.status !== 'live') throw conflict('not_live', PAYSTACK_NOT_LIVE_MESSAGE)
    if (row.version !== input.version) throw conflict('stale', PAYSTACK_STALE_MESSAGE)
    // Only a settlement change can wait on a live connection (a new connection's request names
    // its own pending row and still applies: Connect again after disconnecting is allowed).
    const waiting = await tx.execute<{ kind: string }>(sql`
      select payload->>'kind' as kind from approval_requests
      where organization_id = ${ctx.organizationId} and action_key = ${CONNECT_ACTION}
        and subject_type = ${PAYSTACK_SUBJECT} and subject_id = ${company.id}
        and status = 'pending'`)
    if (waiting.rows[0]?.kind === 'settlement') {
      await cancelPendingFor(
        tx,
        ctx,
        CONNECT_ACTION,
        { type: PAYSTACK_SUBJECT, id: company.id },
        'Paystack was disconnected for this company.',
      )
    }
    await tx.execute(sql`
      update paystack_connections set status = 'disconnected', ended_at = now(),
        ended_by_user_id = ${ctx.user.id}, version = version + 1, updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${row.id}`)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.paystack.disconnected',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: {
        entityId: company.id,
        connectionId: row.id,
        mode: row.mode,
        keyLast4: row.secret_key_last4,
      },
    })
    return { notice: paystackDisconnectedNotice(company.name) }
  })
}
