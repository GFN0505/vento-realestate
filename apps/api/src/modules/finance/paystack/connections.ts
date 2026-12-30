import {
  collectionAccountLabel,
  PAYSTACK_SETTLEMENT_UNAVAILABLE_MESSAGE,
  type PaystackMode,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { conflict, notFound } from '@/lib/errors'
import { type Company, companyInScope, companyInScopeForRead } from '@/modules/ledger/seam'

// Shared reads of Finance slice 11's connection procedures (plan §5 "Connections"). Paystack
// connections are kept per company: a member sees the companies in their limit, and a member
// limited to projects sees none (NOT_FOUND, as Taxes). Lock order (plan §12): the organization,
// the KYC-ids lock when a key is sealed or hashed, the settlement account FOR KEY SHARE, then the
// company's connections FOR UPDATE, then the gateway, then the chart.

/** What a procedure needs besides the context: Paystack, and two switches from the environment. */
export type PaystackServiceDeps = {
  transport: PaystackTransport
  /** `PAYSTACK_LIVE_KEYS=on`: production only (decision 0087). */
  liveKeys: boolean
  /** The app's public origin, for the webhook address. */
  webOrigin: string
}

export function paystackDepsOf(transport: PaystackTransport): PaystackServiceDeps {
  return { transport, liveKeys: env.PAYSTACK_LIVE_KEYS === 'on', webOrigin: env.WEB_ORIGIN }
}

/** The subject of `finance.paystack.connect`: one waiting request per company. */
export const PAYSTACK_SUBJECT = 'paystack_company'
export const CONNECT_ACTION = 'finance.paystack.connect' as const

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The company of a Paystack call in the caller's scope; NOT_FOUND otherwise. */
export async function paystackCompany(
  tx: DbOrTx,
  ctx: Ctx,
  entityId: string,
  o: { write: boolean },
): Promise<Company> {
  if (ctx.member.projectIds !== null) throw notFound()
  return o.write ? companyInScope(tx, ctx, entityId) : companyInScopeForRead(tx, ctx, entityId)
}

export type ConnectionRow = {
  id: string
  entity_id: string
  status: 'pending' | 'live' | 'replaced' | 'disconnected' | 'cancelled'
  mode: PaystackMode
  secret_key_last4: string
  settlement_account_id: string
  gateway_account_id: string | null
  account_ref: string
  dva_status: 'available' | 'unavailable'
  dva_bank_slug: string | null
  dva_bank_name: string | null
  dva_unavailable_message: string | null
  same_account: boolean | null
  buyers_expected: number
  approval_request_id: string | null
  prepared_by_user_id: string
  requested_by_user_id: string | null
  version: number
  created_at: string
}

const COLUMNS = sql.raw(`id, entity_id, status::text as status, mode::text as mode,
  secret_key_last4, settlement_account_id, gateway_account_id, account_ref,
  dva_status, dva_bank_slug, dva_bank_name, dva_unavailable_message, same_account,
  buyers_expected, approval_request_id, prepared_by_user_id, requested_by_user_id, version,
  created_at::text as created_at`)

/**
 * The company's connections FOR UPDATE, newest first (all of them: prepare, connect and
 * disconnect each decide from the set, so two of them serialise on it).
 */
export async function lockConnections(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<ConnectionRow[]> {
  const result = await tx.execute<ConnectionRow>(sql`
    select ${COLUMNS} from paystack_connections
    where organization_id = ${organizationId} and entity_id = ${entityId}
    order by created_at desc, id desc
    for update`)
  return result.rows
}

/** One connection of the organization by id (no scope: callers check its company). */
export async function connectionById(
  tx: DbOrTx,
  organizationId: string,
  id: string,
): Promise<ConnectionRow | null> {
  const result = await tx.execute<ConnectionRow>(sql`
    select ${COLUMNS} from paystack_connections
    where organization_id = ${organizationId} and id = ${id}`)
  return result.rows[0] ?? null
}

/**
 * The connection a new key is compared with (decision 0087): the company's latest one that isn't
 * pending or cancelled (live, replaced or disconnected), so its lineage and gateway are known.
 */
export function previousOf(rows: readonly ConnectionRow[]): ConnectionRow | null {
  return (
    rows.find(
      (r) => r.status === 'live' || r.status === 'replaced' || r.status === 'disconnected',
    ) ?? null
  )
}

export type SettlementAccount = { id: string; label: string }

/**
 * *Settles to* (plan §2 rule 4): a live NGN bank account of the company, FOR KEY SHARE when
 * asked (it can't be archived until the caller commits). CONFLICT `account_unavailable`.
 */
export async function settlementAccount(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  id: string,
  o: { lock: boolean } = { lock: false },
): Promise<SettlementAccount> {
  const result = await tx.execute<{
    id: string
    bank_name: string
    account_name: string
    account_number: string | null
  }>(sql`
    select id, bank_name, account_name, account_number from collection_accounts
    where organization_id = ${organizationId} and entity_id = ${entityId} and id = ${id}
      and kind = 'bank' and currency = 'NGN' and archived_at is null
    ${o.lock ? sql`for key share` : sql``}`)
  const row = result.rows[0]
  if (!row) throw conflict('account_unavailable', PAYSTACK_SETTLEMENT_UNAVAILABLE_MESSAGE)
  return {
    id: row.id,
    label: collectionAccountLabel({
      kind: 'bank',
      bankName: row.bank_name,
      accountName: row.account_name,
      accountNumber: row.account_number,
    }),
  }
}

/** The label of any of the company's accounts (a settlement account archived since). */
export async function accountLabel(
  tx: DbOrTx,
  organizationId: string,
  id: string,
): Promise<string> {
  const result = await tx.execute<{
    kind: 'bank' | 'gateway'
    bank_name: string
    account_name: string
    account_number: string | null
  }>(sql`
    select kind::text as kind, bank_name, account_name, account_number from collection_accounts
    where organization_id = ${organizationId} and id = ${id}`)
  const row = result.rows[0]
  if (!row) return 'An account'
  return collectionAccountLabel({
    kind: row.kind,
    bankName: row.bank_name,
    accountName: row.account_name,
    accountNumber: row.account_number,
  })
}

/**
 * Buyers who'll get a virtual account once the company is live (plan §2 rule 9; decision 0088):
 * contacts with an `offered` or `active` NGN sale in the company. Slice 11 PR 3's `seedNeeded`
 * subtracts those who already have one.
 */
export async function buyersNeeding(
  tx: DbOrTx,
  organizationId: string,
  entityIds: readonly string[],
): Promise<Map<string, number>> {
  if (entityIds.length === 0) return new Map()
  const result = await tx.execute<{ entity_id: string; n: number }>(sql`
    select s.entity_id, count(distinct s.contact_id)::int as n from subscriptions s
    where s.organization_id = ${organizationId}
      and s.entity_id in (${sql.join(
        entityIds.map((e) => sql`${e}::uuid`),
        sql`, `,
      )})
      and s.status in ('offered', 'active') and s.currency = 'NGN'
    group by s.entity_id`)
  return new Map(result.rows.map((r) => [r.entity_id, r.n]))
}

/** `${WEB_ORIGIN}/api/webhooks/paystack/<account_ref>`: the same across key changes (0087). */
export function webhookUrlOf(webOrigin: string, accountRef: string): string {
  return `${webOrigin.replace(/\/+$/, '')}/api/webhooks/paystack/${accountRef}`
}

/** Paystack can't reach a local address (the card says so). */
export function webhookReachable(webOrigin: string): boolean {
  const host = new URL(webOrigin).hostname
  return !(
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost')
  )
}
