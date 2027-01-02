import { type AccountWaiting, BANK_ACCOUNT_SHOW_ACTION, BANK_ACCOUNT_SUBJECT } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { uuidArray } from '@/approvals/eligibility'
import { pendingApprovals } from '@/approvals/pending'
import type { DbOrTx } from '@/db/client'
import { showPayload } from './account-show.payload'

// B7: each bank account's change waiting for the Owner, for its row and sheet. Two queries for a
// page of accounts: who it waits for (the shared reader), then what it would show buyers.

/**
 * The accounts whose latest show request the Owner rejected or that expired, among `ids` (hidden
 * ones only matter: the caller checks). One query for a page.
 */
export async function accountsDeclined(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await db.execute<{ id: string; status: string }>(sql`
    select distinct on (subject_id) subject_id as id, status from approval_requests
    where organization_id = ${ctx.organizationId} and action_key = ${BANK_ACCOUNT_SHOW_ACTION}
      and subject_type = ${BANK_ACCOUNT_SUBJECT} and subject_id = any(${uuidArray([...ids])})
    order by subject_id, created_at desc, id desc`)
  return new Set(
    rows.rows.filter((r) => r.status === 'rejected' || r.status === 'expired').map((r) => r.id),
  )
}

export async function accountsWaiting(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  ids: readonly string[],
): Promise<Map<string, AccountWaiting>> {
  const pending = await pendingApprovals(
    db,
    ctx,
    BANK_ACCOUNT_SHOW_ACTION,
    BANK_ACCOUNT_SUBJECT,
    ids,
  )
  if (pending.size === 0) return new Map()
  const requestIds = [...pending.values()].map((p) => p.requestId)
  const payloads = await db.execute<{ id: string; payload: unknown }>(sql`
    select id, payload from approval_requests
    where organization_id = ${ctx.organizationId} and id = any(${uuidArray(requestIds)})`)
  const byRequest = new Map(payloads.rows.map((r) => [r.id, r.payload]))
  const out = new Map<string, AccountWaiting>()
  for (const [accountId, p] of pending) {
    // A payload from an older release that no longer parses shows no proposal, only that it waits.
    const parsed = showPayload.safeParse(byRequest.get(p.requestId))
    if (!parsed.success) continue
    const { after, change } = parsed.data
    out.set(accountId, {
      ...p,
      change,
      proposed: {
        bankName: after.bankName,
        accountName: after.accountName,
        accountNumber: after.accountNumber,
        currency: after.currency,
      },
    })
  }
  return out
}
