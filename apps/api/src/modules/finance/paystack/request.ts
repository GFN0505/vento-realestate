import {
  type changeSettlementInput,
  PAYSTACK_ALREADY_WAITING_MESSAGE,
  PAYSTACK_NOT_LIVE_MESSAGE,
  PAYSTACK_NOT_PENDING_MESSAGE,
  PAYSTACK_STALE_MESSAGE,
  type PaystackRequestOutput,
  type paystackRequestInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { expireOnRead, requestOrRun } from '@/approvals/engine'
import type { AfterCommit } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { EmailMessage } from '@/email/mailer'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import { type ConnectPayload, connectPlugin } from './connect-approval'
import {
  type ConnectionRow,
  connectionById,
  lockConnections,
  paystackCompany,
  settlementAccount,
} from './connections'

// **Send for approval** and **Change settlement account** (plan §2 rule 5, §5 "request.ts"): both
// go through `finance.paystack.connect`. Nothing changes while the request waits except that the
// pending row names it. Lock order: the organization, then the company's connections, as the
// approving transaction takes them. The router sends the approvers' emails after commit.

export type Requested = PaystackRequestOutput & {
  emails: EmailMessage[]
  /** Connected at once (a sole owner): the buyers' accounts start after commit. */
  afterCommit: AfterCommit | null
}

async function raise(
  tx: DbOrTx,
  ctx: ServiceContext,
  company: { id: string; name: string },
  payload: ConnectPayload,
  reason: string | undefined,
): Promise<Requested> {
  const outcome = await requestOrRun(tx, ctx, connectPlugin, { payload, reason })
  if (outcome.ran) {
    return {
      status: 'connected',
      notice: outcome.result.notice,
      emails: outcome.result.emails,
      afterCommit: outcome.result.afterCommit,
    }
  }
  if (payload.kind === 'connect') {
    await tx.execute(sql`
      update paystack_connections set approval_request_id = ${outcome.requestId},
        requested_by_user_id = ${ctx.user.id}, requested_at = now(), updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${payload.connectionId}`)
  }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.paystack.connect_requested',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    metadata: {
      entityId: company.id,
      connectionId: payload.connectionId,
      change: payload.kind,
      approvalRequestId: outcome.requestId,
      ...(reason && { reason }),
    },
  })
  return {
    status: 'waiting',
    requestId: outcome.requestId,
    emails: outcome.emails,
    afterCommit: null,
  }
}

/** The connection and its company in scope, the company's rows held. */
async function held(
  tx: DbOrTx,
  ctx: ServiceContext,
  connectionId: string,
): Promise<{ company: { id: string; name: string }; row: ConnectionRow }> {
  const head = await connectionById(tx, ctx.organizationId, connectionId)
  if (!head) throw notFound()
  const company = await paystackCompany(tx, ctx, head.entity_id, { write: true })
  await lockOrganization(tx, ctx.organizationId)
  const row = (await lockConnections(tx, ctx.organizationId, company.id)).find(
    (r) => r.id === connectionId,
  )
  if (!row) throw notFound()
  return { company, row }
}

/** `paystack.request`: the tested connection goes for approval, or live for a sole owner. */
export async function requestConnection(
  ctx: ServiceContext,
  input: z.output<typeof paystackRequestInput>,
): Promise<Requested> {
  // An unswept request past its 7 days releases its row first (cancelled, key wiped), in its own
  // transaction: it locks the request before the organization, the reverse of deciding.
  await expireOnRead(ctx.db, ctx.organizationId)
  return ctx.db.transaction(async (tx) => {
    const { company, row } = await held(tx, ctx, input.pendingId)
    if (row.status !== 'pending') throw conflict('not_pending', PAYSTACK_NOT_PENDING_MESSAGE)
    if (row.approval_request_id) {
      throw conflict('already_pending', PAYSTACK_ALREADY_WAITING_MESSAGE, {
        requestId: row.approval_request_id,
      })
    }
    await settlementAccount(tx, ctx.organizationId, company.id, row.settlement_account_id, {
      lock: true,
    })
    return raise(
      tx,
      ctx,
      company,
      {
        kind: 'connect',
        entityId: company.id,
        connectionId: row.id,
        ...(input.processorNoticeConfirmed && { noticeConfirmed: true as const }),
      },
      input.reason,
    )
  })
}

/** `paystack.changeSettlement`: the live connection's *Settles to*, through the same approval. */
export async function changeSettlement(
  ctx: ServiceContext,
  input: z.output<typeof changeSettlementInput>,
): Promise<Requested> {
  await expireOnRead(ctx.db, ctx.organizationId)
  return ctx.db.transaction(async (tx) => {
    const { company, row } = await held(tx, ctx, input.connectionId)
    if (row.status !== 'live') throw conflict('not_live', PAYSTACK_NOT_LIVE_MESSAGE)
    if (row.version !== input.version) throw conflict('stale', PAYSTACK_STALE_MESSAGE)
    await settlementAccount(tx, ctx.organizationId, company.id, input.settlementAccountId, {
      lock: true,
    })
    return raise(
      tx,
      ctx,
      company,
      {
        kind: 'settlement',
        entityId: company.id,
        connectionId: row.id,
        settlementAccountId: input.settlementAccountId,
        version: row.version,
      },
      input.reason,
    )
  })
}
