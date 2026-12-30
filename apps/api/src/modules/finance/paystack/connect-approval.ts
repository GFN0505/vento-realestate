import {
  type ApprovalChange,
  buyersExpectedWords,
  id,
  PAYSTACK_DVA_UNAVAILABLE_MESSAGE,
  PAYSTACK_NOTICE_UNCONFIRMED_MESSAGE,
  PAYSTACK_OWN_REQUEST_MESSAGE,
  PAYSTACK_PROCESSOR_NOTICE,
  PAYSTACK_STALE_MESSAGE,
  paystackConnectedNotice,
  sameAccountWords,
  settlementChangedNotice,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { StaleError } from '@/approvals/errors'
import {
  type AfterCommit,
  type ApprovalPlugin,
  approvalMetadata,
  type ExecuteMeta,
  type ExecuteResult,
} from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import {
  accountLabel,
  CONNECT_ACTION,
  type ConnectionRow,
  connectionById,
  lockConnections,
  PAYSTACK_SUBJECT,
  paystackCompany,
  previousOf,
  settlementAccount,
} from './connections'
import { cancelPending } from './discard'
import { createGateway } from './gateway-account'
import { seedNeeded } from './virtual-accounts/needed'
import { startVirtualAccounts } from './virtual-accounts/runner'

// `finance.paystack.connect` (Finance slice 11 plan §2 rules 5–7, §5 "connect-approval.ts";
// decisions 0061, 0087): Owner by default, refused with no rule, a sole owner may approve their
// own (audited as such), otherwise never the asker. The subject is the company, so one request
// waits per company, for a connection or a settlement change. The payload names rows only, never
// a key or its last 4. `execute` runs in the approving transaction as the maker and never calls
// Paystack: the key was tested before it was stored. Approving asks the Owner to confirm the
// processor notice (plan §13 Q1, the catalog's `confirmOnApprove`); the confirmation is audited
// with the decision and the connection.

export const connectPayload = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('connect'),
    entityId: id,
    connectionId: id,
    /** The asker confirmed the processor notice; required when it connects at once. */
    noticeConfirmed: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal('settlement'),
    entityId: id,
    connectionId: id,
    settlementAccountId: id,
    version: z.number().int().min(1),
  }),
])
export type ConnectPayload = z.infer<typeof connectPayload>

const isId = (x: string | null): x is string => x !== null

const modeWord = (mode: 'test' | 'live') => (mode === 'live' ? 'Live' : 'Test')

/** Buyers whose own account a different Paystack account would replace (their active ones). */
async function buyersAffected(tx: DbOrTx, org: string, entityId: string): Promise<number> {
  const result = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from virtual_accounts
    where organization_id = ${org} and entity_id = ${entityId} and status = 'active'`)
  return result.rows[0]?.n ?? 0
}

/**
 * A different Paystack account (decision 0087): the company's pending, active and failed virtual
 * accounts are retired in the approving transaction, one audit event per buyer (never the
 * number) and one for the company with the count; new ones are assigned on the new account by
 * the runner.
 */
async function retireVirtualAccounts(
  tx: DbOrTx,
  ctx: ServiceContext,
  company: { id: string; name: string },
  connectionId: string,
  approvalRequestId: string | null,
): Promise<number> {
  const done = await tx.execute<{
    id: string
    contact_id: string
    contact_name: string
    was: string
    bank_name: string | null
  }>(sql`
    with was as (select id, status::text as was from virtual_accounts
      where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
        and status in ('pending', 'active', 'failed')
      for update)
    update virtual_accounts va set status = 'retired', retired_at = now(),
      retired_reason = 'account_changed', lease_token = null, lease_until = null,
      updated_at = now()
    from was, contacts c
    where va.organization_id = ${ctx.organizationId} and va.id = was.id
      and c.organization_id = va.organization_id and c.id = va.contact_id
    returning va.id, va.contact_id, c.name as contact_name, was.was, va.bank_name`)
  const retired = done.rows.length
  if (retired === 0) return 0
  const actor = actorOf(ctx)
  const request = approvalRequestId ? { approvalRequestId } : {}
  await recordAudits(
    tx,
    done.rows.map((r) => ({
      organizationId: ctx.organizationId,
      action: 'finance.virtual_account.retired' as const,
      actor,
      target: { type: 'contact' as const, id: r.contact_id, label: r.contact_name },
      metadata: {
        entityId: company.id,
        connectionId,
        virtualAccountId: r.id,
        previousStatus: r.was,
        bank: r.bank_name,
        reason: 'account_changed',
        ...request,
      },
    })),
  )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.virtual_account.retired',
    actor,
    target: { type: 'entity', id: company.id, label: company.name },
    metadata: {
      entityId: company.id,
      connectionId,
      retired,
      reason: 'account_changed',
      ...request,
    },
  })
  return retired
}

async function describeConnect(
  tx: DbOrTx,
  ctx: ServiceContext,
  company: { id: string; name: string },
  row: ConnectionRow,
) {
  const settles = await accountLabel(tx, ctx.organizationId, row.settlement_account_id)
  const affected =
    row.same_account === false ? await buyersAffected(tx, ctx.organizationId, company.id) : 0
  const accounts =
    row.dva_status === 'available'
      ? `${row.dva_bank_name ?? 'Available'} · ${buyersExpectedWords(row.buyers_expected)}`
      : PAYSTACK_DVA_UNAVAILABLE_MESSAGE
  const changes: ApprovalChange[] = [
    { field: 'Mode', before: null, after: modeWord(row.mode) },
    { field: 'Settles to', before: null, after: settles },
    {
      field: 'Paystack account',
      before: null,
      after: sameAccountWords(row.same_account, affected),
    },
    { field: "Buyers' own accounts", before: null, after: accounts },
  ]
  return {
    entityId: company.id,
    summary: {
      title: `Connect Paystack · ${company.name}`,
      recordLabel: 'Paystack settings',
      recordLink: `/settings/integrations?entity=${company.id}`,
      amount: null,
      changes,
      actionLabel: 'Approve connection',
      note: PAYSTACK_PROCESSOR_NOTICE,
      confirm: {
        title: `Connect Paystack for ${company.name}?`,
        body: `${PAYSTACK_PROCESSOR_NOTICE} Approving confirms this.`,
        label: 'Approve connection',
      },
    },
  }
}

async function describeSettlement(
  tx: DbOrTx,
  ctx: ServiceContext,
  company: { id: string; name: string },
  row: ConnectionRow,
  settlementAccountId: string,
) {
  const before = await accountLabel(tx, ctx.organizationId, row.settlement_account_id)
  const after = await accountLabel(tx, ctx.organizationId, settlementAccountId)
  return {
    entityId: company.id,
    summary: {
      title: `Change Paystack's settlement account · ${company.name}`,
      recordLabel: 'Paystack settings',
      recordLink: `/settings/integrations?entity=${company.id}`,
      amount: null,
      changes: [{ field: 'Settles to', before, after }],
      actionLabel: 'Approve settlement account',
      confirm: {
        title: `Change where Paystack settles for ${company.name}?`,
        body: `Paystack's payouts are expected in ${after} from now on.`,
        label: 'Approve settlement account',
      },
    },
  }
}

/**
 * Connect: the pending row goes live (plan §2 rule 6). The old live connection is replaced; on
 * the same Paystack account the new one keeps its lineage and gateway, on a different one it
 * gets a new gateway and the buyers' virtual accounts are retired.
 */
export async function executeConnect(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: Extract<ConnectPayload, { kind: 'connect' }>,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  // Nobody else approves a sole owner's own: they confirm the processor notice themselves (plan
  // §13 Q1). An approver confirms it with the decision (`attested`, the engine checks).
  if (meta.noApprover && p.noticeConfirmed !== true) {
    throw badRequest('notice_unconfirmed', PAYSTACK_NOTICE_UNCONFIRMED_MESSAGE)
  }
  const org = ctx.organizationId
  const company = await paystackCompany(tx, ctx, p.entityId, { write: true })
  const rows = await lockConnections(tx, org, company.id)
  const row = rows.find((r) => r.id === p.connectionId)
  const stale = () => new StaleError('The connection changed', { note: PAYSTACK_STALE_MESSAGE })
  if (row?.status !== 'pending') throw stale()
  if (meta.approvalRequestId && row.approval_request_id !== meta.approvalRequestId) throw stale()
  const previous = previousOf(rows)
  // What the test compared with must still be the company's last connection.
  if (row.same_account === null ? previous !== null : previous === null) throw stale()
  if (row.same_account === true && previous?.account_ref !== row.account_ref) throw stale()
  await settlementAccount(tx, org, company.id, row.settlement_account_id, { lock: true }).catch(
    () => {
      throw stale()
    },
  )
  const live = rows.find((r) => r.status === 'live') ?? null
  const gatewayId =
    row.same_account === true && previous?.gateway_account_id
      ? previous.gateway_account_id
      : await createGateway(tx, ctx, company)
  if (live) {
    await tx.execute(sql`
      update paystack_connections set status = 'replaced', ended_at = now(),
        ended_by_user_id = ${ctx.user.id}, updated_at = now()
      where organization_id = ${org} and id = ${live.id}`)
  }
  await tx.execute(sql`
    update paystack_connections set status = 'live', gateway_account_id = ${gatewayId},
      approved_at = now(), updated_at = now()
    where organization_id = ${org} and id = ${row.id}`)
  // A row whose test found a different account (or none to compare) starts afresh.
  const retired =
    row.same_account === false
      ? await retireVirtualAccounts(tx, ctx, company, row.id, meta.approvalRequestId ?? null)
      : 0
  const approvers = meta.approvedBy.map((a) => a.name)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.paystack.connected',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    metadata: {
      entityId: company.id,
      connectionId: row.id,
      mode: row.mode,
      keyLast4: row.secret_key_last4,
      sameAccount: row.same_account,
      gatewayAccountId: gatewayId,
      settlementAccountId: row.settlement_account_id,
      ...(live && { replacedConnectionId: live.id }),
      ...(retired > 0 && { virtualAccountsRetired: retired }),
      // Plan §13 Q1: who confirmed buyers were told, with the words they confirmed.
      processorNotice: PAYSTACK_PROCESSOR_NOTICE,
      processorNoticeConfirmedBy: approvers.length > 0 ? approvers : [ctx.user.name],
      ...approvalMetadata(meta),
    },
  })
  return {
    notice: paystackConnectedNotice(company.name),
    emails: [],
    afterCommit: row.dva_status === 'available' ? startBuyersAccounts(org, company.id) : null,
  }
}

/**
 * After commit (plan §2 rule 6): the company's buyers who need an account are queued and the
 * first batch starts in this process, on the pool, not awaited. `finance paystack-sweep` carries
 * on what this can't (a deploy, a crash, a caller with no Paystack transport).
 */
function startBuyersAccounts(organizationId: string, entityId: string): AfterCommit {
  return async (deps) => {
    await seedNeeded(deps.db, organizationId, { entityId })
    if (deps.paystack) {
      void startVirtualAccounts(deps.db, organizationId, entityId, { transport: deps.paystack })
    }
    return undefined
  }
}

/** Settlement: only `settlement_account_id` moves on the live row (plan §2 rule 6). */
export async function executeSettlement(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: Extract<ConnectPayload, { kind: 'settlement' }>,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const company = await paystackCompany(tx, ctx, p.entityId, { write: true })
  const rows = await lockConnections(tx, org, company.id)
  const row = rows.find((r) => r.id === p.connectionId)
  const stale = () => new StaleError('The connection changed', { note: PAYSTACK_STALE_MESSAGE })
  if (row?.status !== 'live' || row.version !== p.version) throw stale()
  const next = await settlementAccount(tx, org, company.id, p.settlementAccountId, {
    lock: true,
  }).catch(() => {
    throw stale()
  })
  const before = await accountLabel(tx, org, row.settlement_account_id)
  await tx.execute(sql`
    update paystack_connections set settlement_account_id = ${next.id}, version = version + 1,
      updated_at = now()
    where organization_id = ${org} and id = ${row.id}`)
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.paystack.settlement_changed',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    before: { settlesTo: before },
    after: { settlesTo: next.label },
    metadata: {
      entityId: company.id,
      connectionId: row.id,
      settlementAccountId: next.id,
      ...approvalMetadata(meta),
    },
  })
  return { notice: settlementChangedNotice(next.label), emails: [], afterCommit: null }
}

export const connectPlugin: ApprovalPlugin<ConnectPayload> = {
  key: CONNECT_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'edit' },
  payload: connectPayload,
  subject: (p) => ({ type: PAYSTACK_SUBJECT, id: p.entityId }),
  async describe(tx, ctx, p) {
    const company = await paystackCompany(tx, ctx, p.entityId, { write: false })
    const row = await connectionById(tx, ctx.organizationId, p.connectionId)
    if (!row || row.entity_id !== company.id) throw notFound()
    return p.kind === 'connect'
      ? describeConnect(tx, ctx, company, row)
      : describeSettlement(tx, ctx, company, row, p.settlementAccountId)
  },
  // Whoever tested the key or sent it never approves it (the engine already refuses the asker;
  // a sole owner's own is the engine's case). Asked again with the decider's context, so it
  // names the row's people, never the caller.
  async excluded(tx, ctx, p) {
    if (p.kind !== 'connect') return []
    const row = await connectionById(tx, ctx.organizationId, p.connectionId)
    if (!row) return []
    const ids = new Set([row.prepared_by_user_id, row.requested_by_user_id].filter(isId))
    return [...ids].map(
      (userId): ApprovalExclusion => ({ userId, reason: PAYSTACK_OWN_REQUEST_MESSAGE }),
    )
  },
  execute: (tx, ctx, p, meta) =>
    p.kind === 'connect' ? executeConnect(tx, ctx, p, meta) : executeSettlement(tx, ctx, p, meta),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== PAYSTACK_SUBJECT) return { applies: false, entityId: null }
    const company = await paystackCompany(tx, ctx, subject.id, { write: false }).catch(() => null)
    if (!company) throw notFound()
    return { applies: true, entityId: company.id }
  },
  /** Rejected, cancelled or expired: the waiting connection is cancelled and its key wiped. */
  async released(tx, organizationId, p, ended) {
    if (p.kind !== 'connect') return
    const rows = await lockConnections(tx, organizationId, p.entityId)
    const row = rows.find((r) => r.id === p.connectionId)
    if (row?.status !== 'pending' || row.approval_request_id !== ended.requestId) return
    await cancelPending(tx, organizationId, row, SYSTEM_ACTOR, 'not_approved', ended.requestId)
  },
}
