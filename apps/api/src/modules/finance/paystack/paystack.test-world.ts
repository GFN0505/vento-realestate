import { preparePaystackInput } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents } from '@/db/schema'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackOk, type ScriptedGateway, scriptedGateway } from '@/integrations/paystack/scripted'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { contextFor, createEntity, createMember, createOrganization } from '@/test/factories'
import type { PaystackServiceDeps } from './connections'
import { preparePaystack } from './prepare'
import { requestConnection } from './request'

// Finance slice 11's connection world (plan §9): Vento Homes Ltd with the default rules
// (*Connect or change Paystack*: Owner), Victoria Gardens Dev. Ltd (Wema ··6789, NGN) and
// Parkview Homes Ltd (Access ··4321), Aisha Bello in Finance and Olumide the only owner. No test
// reaches Paystack: each passes a scripted gateway naming every call, or the fake.

export const WEB_ORIGIN = 'https://app.realestate.test'

/** A test secret key ending in `a91c` (letters and digits only, as Paystack's are). */
export const testKey = (tag = 'Main') =>
  `sk_test_${tag}${'0'.repeat(Math.max(0, 36 - tag.length))}a91c`
export const KEY = testKey()

export const TEST_BANK = { slug: 'test-bank', bankName: 'Test Bank', bankId: '9999' }

/** A gateway that accepts the key and offers DVAs at Test Bank: the two test calls. */
export function acceptingGateway(): ScriptedGateway {
  return scriptedGateway({
    checkKey: [paystackOk({ currencies: ['NGN'] })],
    providers: [paystackOk([TEST_BANK])],
  })
}

export const depsOf = (
  transport: PaystackTransport,
  o: Partial<PaystackServiceDeps> = {},
): PaystackServiceDeps => ({ transport, liveKeys: false, webOrigin: WEB_ORIGIN, ...o })

export async function paystackWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
  const wema = await bankAccount(tx, org, victoria.id)
  const access = await bankAccount(tx, org, parkview.id, {
    bankName: 'Access Bank',
    number: '0987654321',
  })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const ctx = {
    aisha: await contextFor(tx, aisha.user, org),
    owner: await contextFor(tx, org.owner, org),
  }
  return { org, victoria, parkview, wema, access, aisha, ctx }
}
export type PaystackWorld = Awaited<ReturnType<typeof paystackWorld>>

type PrepareOptions = {
  key?: string
  entityId?: string
  account?: string
  transport?: PaystackTransport
  deps?: Partial<PaystackServiceDeps>
}

/** **Test connection** on Victoria with Wema, as `ctx`. */
export function prepareAs(ctx: ServiceContext, w: PaystackWorld, o: PrepareOptions = {}) {
  const input = preparePaystackInput.parse({
    entityId: o.entityId ?? w.victoria.id,
    secretKey: o.key ?? KEY,
    settlementAccountId: o.account ?? w.wema,
  })
  return preparePaystack(ctx, input, depsOf(o.transport ?? acceptingGateway(), o.deps))
}

export const approve = (ctx: ServiceContext, requestId: string) =>
  decide(ctx, { requestId, decision: 'approve', attested: true }, approvalPlugins())

export const reject = (ctx: ServiceContext, requestId: string, comment = 'Not this account') =>
  decide(ctx, { requestId, decision: 'reject', comment }, approvalPlugins())

export const WHY = 'Buyers want to pay by transfer.'

/** Tested by Aisha, sent for approval, approved by Olumide: Victoria is live. */
export async function connected(w: PaystackWorld, o: PrepareOptions = {}) {
  const prepared = await prepareAs(w.ctx.aisha, w, o)
  const sent = await requestConnection(w.ctx.aisha, { pendingId: prepared.pendingId, reason: WHY })
  if (sent.status !== 'waiting') throw new Error('expected a waiting request')
  await approve(w.ctx.owner, sent.requestId)
  return { connectionId: prepared.pendingId, requestId: sent.requestId }
}

export type StoredConnection = {
  id: string
  status: string
  mode: string
  secret_key_ciphertext: Buffer | null
  secret_key_key_id: string | null
  secret_key_hash: Buffer | null
  secret_key_last4: string
  gateway_account_id: string | null
  account_ref: string
  settlement_account_id: string
  approval_request_id: string | null
  same_account: boolean | null
  dva_status: string
  dva_bank_slug: string | null
  dva_unavailable_message: string | null
  buyers_expected: number
  version: number
}

/** The organization's connections as stored, oldest first. */
export async function connections(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<StoredConnection>(sql`
    select id, status::text as status, mode::text as mode, secret_key_ciphertext,
      secret_key_key_id, secret_key_hash, secret_key_last4, gateway_account_id, account_ref,
      settlement_account_id, approval_request_id, same_account, dva_status, dva_bank_slug,
      dva_unavailable_message, buyers_expected, version
    from paystack_connections where organization_id = ${organizationId}
    order by created_at, id`)
  return result.rows
}

/** The organization's audit events of `action`, newest first. */
export const auditsOf = (tx: DbOrTx, organizationId: string, action: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, organizationId), eq(auditEvents.action, action)))
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))

export async function requestOf(tx: DbOrTx, id: string) {
  const [row] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id))
  return row
}

/** The company's gateway accounts. */
export async function gatewaysOf(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute<{ id: string; account_name: string; show_on_letters: boolean }>(
    sql`select id, account_name, show_on_letters from collection_accounts
      where organization_id = ${organizationId} and entity_id = ${entityId} and kind = 'gateway'
      order by created_at, id`,
  )
  return result.rows
}
