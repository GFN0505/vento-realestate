import { toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import type { PaystackTransport, VerifiedTransaction } from '@/integrations/paystack/gateway'
import {
  paystackFailure,
  paystackOk,
  type ScriptedGateway,
  scriptedGateway,
} from '@/integrations/paystack/scripted'
import { TODAY } from '@/modules/sales/sales.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { startBooks } from '@/test/factories'
import { vaOf, vaWorld } from '../virtual-accounts/virtual-accounts.test-world'
import type { EventDeps } from './events'
import type { Lineage } from './lineage'

// Finance slice 12 PR 1's world (plan §9 "Settling"): slice 11's virtual-accounts world
// (Victoria Gardens Dev. Ltd, Adaeze and Chidi as buyers, Tunde Ola in Finance) with Victoria's
// books started a month ago, connected to Paystack (the fake) and Adaeze's own account given.
// Paystack's Verify answers are scripted per test (`answer`), so each names exactly what Paystack
// confirmed; webhook events are stored as the route stores them. No test reaches Paystack.

export const START_OFFSET_DAYS = 30

/** 09:00 UTC on `day`: 10:00 in Lagos, the same day. */
export const paidAtOn = (day: string) => `${day}T09:00:00.000Z`

let sequence = 0
export const nextReference = (tag = 'T') =>
  `${tag}${Date.now().toString(36)}${(++sequence).toString(36)}`

export async function moneyWorld(
  tx: DbOrTx,
  o: { started?: boolean; startOn?: string; lockedThrough?: string } = {},
) {
  const w = await vaWorld(tx)
  const startOn =
    o.startOn ??
    new Date(Date.parse(`${TODAY}T00:00:00Z`) - START_OFFSET_DAYS * 864e5)
      .toISOString()
      .slice(0, 10)
  // The chart first, so the gateway gets its 1180 child when the connection goes live.
  if (o.started !== false)
    await startBooks(tx, w.org, w.victoria.id, {
      startOn,
      ...(o.lockedThrough && { lockedThrough: o.lockedThrough }),
    })
  const adaezeSale = await w.sell('A-02', w.adaeze.id)
  await w.connect()
  await w.seed()
  await w.run()
  const conn = await tx.execute<{
    id: string
    account_ref: string
    mode: 'test' | 'live'
    gateway_account_id: string
  }>(sql`select id, account_ref, mode::text as mode, gateway_account_id from paystack_connections
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} and status = 'live'`)
  const live = conn.rows[0]
  if (!live) throw new Error('Victoria is not connected')
  const lineage: Lineage = {
    organizationId: w.org.id,
    entityId: w.victoria.id,
    accountRef: live.account_ref,
    mode: live.mode,
  }
  const va = async (contactId: string) => {
    const row = await vaOf(tx, w.org.id, contactId)
    if (!row?.paystack_customer_code || !row.account_number) throw new Error('no account yet')
    return {
      id: row.id,
      customerCode: row.paystack_customer_code,
      accountNumber: row.account_number,
    }
  }
  const adaezeVa = await va(w.adaeze.id)
  /** What Verify answers for a transfer of `naira` into `to`'s own account (Adaeze's). */
  const transfer = (
    naira: string,
    v: Partial<VerifiedTransaction> & { to?: { customerCode: string; accountNumber: string } } = {},
  ): VerifiedTransaction => {
    const { to = adaezeVa, ...rest } = v
    return {
      id: String(4_000_000_000 + ++sequence),
      reference: nextReference(),
      status: 'success',
      domain: 'test',
      amountKobo: toKobo(naira),
      requestedAmountKobo: toKobo(naira),
      feesKobo: '30000',
      currency: 'NGN',
      paidAt: paidAtOn(TODAY),
      channel: 'dedicated_nuban',
      customerCode: to.customerCode,
      receiverAccountNumber: to.accountNumber,
      senderName: 'ADAEZE OKONKWO',
      narration: 'SUB payment',
      metadata: null,
      ...rest,
    }
  }
  /** Stores an event as the webhook does (signed by the live key); its id. */
  const store = async (
    v: Pick<VerifiedTransaction, 'reference' | 'id' | 'amountKobo' | 'customerCode'>,
    e: { event?: string; payload?: unknown; mode?: 'test' | 'live'; on?: DbOrTx } = {},
  ) => {
    const payload = e.payload ?? {
      event: e.event ?? 'charge.success',
      data: {
        id: Number(v.id),
        reference: v.reference,
        amount: Number(v.amountKobo),
        customer: { customer_code: v.customerCode, email: 'adaeze@example.com' },
        authorization: { channel: 'dedicated_nuban', sender_name: 'ADAEZE OKONKWO' },
      },
    }
    const r = await (e.on ?? tx).execute<{ id: string }>(sql`
      insert into provider_events (organization_id, entity_id, connection_id, account_ref,
        provider, event, reference, mode, payload)
      values (${w.org.id}, ${w.victoria.id}, ${live.id}, ${live.account_ref}, 'paystack',
        ${e.event ?? 'charge.success'}, ${v.reference}, ${e.mode ?? live.mode},
        ${JSON.stringify(payload)}::jsonb)
      returning id`)
    const id = r.rows[0]?.id
    if (!id) throw new Error('no event')
    return id
  }
  /** A scripted Paystack answering Verify with each of `answers` in turn. */
  const answer = (...answers: VerifiedTransaction[]): ScriptedGateway =>
    scriptedGateway({ verifyTransaction: answers.map((a) => paystackOk(a)) })
  /**
   * Paystack answering Verify by reference, from `answers` (any order, any caller at once);
   * an unknown reference is a 404. `calls` counts every Verify.
   */
  const answerBy = (...answers: VerifiedTransaction[]) => {
    const byRef = new Map(answers.map((v) => [v.reference, v]))
    const calls: string[] = []
    const gateway = scriptedGateway()
    const transport: PaystackTransport & { calls: string[] } = {
      kind: 'scripted',
      calls,
      bind: (key) => {
        const g = gateway.bind(key)
        return {
          ...g,
          verifyTransaction: async (reference: string) => {
            calls.push(reference)
            const v = byRef.get(reference)
            return v ? paystackOk(v) : paystackFailure('not_found', 404)
          },
        }
      },
    }
    return transport
  }
  const mailer = createMemoryTransport()
  const storage = createMemoryStorage()
  const deps = (transport: PaystackTransport, o: Partial<EventDeps> = {}): EventDeps => ({
    db: tx,
    transport,
    liveKeys: false,
    mailer,
    storage,
    today: TODAY,
    ...o,
  })
  return {
    ...w,
    startOn,
    adaezeSale,
    live,
    lineage,
    va,
    adaezeVa,
    transfer,
    store,
    answer,
    answerBy,
    mailer,
    storage,
    deps,
  }
}
export type MoneyWorld = Awaited<ReturnType<typeof moneyWorld>>

export type StoredEvent = {
  status: string
  attempts: number
  next_attempt_at: string | null
  processed_at: string | null
  error: string | null
}

export async function eventOf(tx: DbOrTx, id: string): Promise<StoredEvent> {
  const r = await tx.execute<StoredEvent>(sql`select status::text as status, attempts,
    next_attempt_at::text as next_attempt_at, processed_at::text as processed_at, error
    from provider_events where id = ${id}`)
  const row = r.rows[0]
  if (!row) throw new Error('no such event')
  return row
}

export type StoredReceipt = {
  id: string
  subscription_id: string
  amount: string
  method: string
  status: string
  collection_account_id: string
  bank_reference: string | null
  recorded_by_user_id: string | null
  paystack_transaction_id: string | null
  recorded_by_name: string
}

export async function paystackReceipts(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<StoredReceipt>(sql`select id, subscription_id, amount::text as amount,
      method::text as method, status::text as status, collection_account_id, bank_reference,
      recorded_by_user_id, paystack_transaction_id,
      snapshot->>'recordedByName' as recorded_by_name
    from receipts where organization_id = ${organizationId}
      and paystack_transaction_id is not null
    order by number`)
  return r.rows
}

export async function unmatchedOf(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<{
    id: string
    reason: string
    amount: string
    currency: string
    contact_id: string | null
    received_on: string
    payer: string | null
  }>(sql`select id, reason::text as reason, amount::text as amount, currency, contact_id,
      received_on::text as received_on, payer
    from unmatched_money where organization_id = ${organizationId} order by created_at, id`)
  return r.rows
}

export async function transactionsOf(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<{ id: string; reference: string; outcome: string; amount: string }>(
    sql`select id, reference, outcome::text as outcome, amount::text as amount
      from paystack_transactions where organization_id = ${organizationId} order by created_at`,
  )
  return r.rows
}
