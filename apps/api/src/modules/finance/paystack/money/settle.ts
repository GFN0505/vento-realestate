import {
  allocateAcross,
  Decimal,
  dueDateText,
  keyRefusedFlagMessage,
  lagosTodayIso,
  type ScheduleLine,
  sumMoney,
  type UnmatchedReason,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { paystackFor } from '@/integrations/paystack/client'
import type {
  GatewayFailure,
  PaystackTransport,
  VerifiedTransaction,
} from '@/integrations/paystack/gateway'
import { recordAudit } from '@/modules/audit/audit.service'
import { closedFor, holdBooks, post, readBooks } from '@/modules/ledger/seam'
import { scheduleOf } from '@/modules/payments/money-read'
import { type MoneySubscription, subscriptionNow } from '@/modules/payments/receipt-access'
import { allocatable, lockBuyerKey, takesMoney } from '@/modules/payments/receipt-parts'
import { lockForMoney, onMoneyChanged } from '@/modules/sales/seam'
import { type Classified, classify, type Facts, type Signed } from './classify'
import { type Lineage, type LineageKey, lineageKey } from './lineage'
import { writePaystackReceipt } from './paystack-receipt'
import { writeUnmatched } from './unmatched'

// A reference settles once (Finance slice 12 plan §2 rule 1, decision 0089). Every path that
// learns of a Paystack payment (the webhook's follow-up, the event sweep, the pay page's
// callback, the checkout sweep and Requery's stored events) calls `settleReference`. It verifies with Paystack
// holding nothing, then writes in ONE transaction, in the lock order (plan §12):
//   reference lock → company posting lock (shared) → projects (KEY SHARE, sorted) → buyer (KEY
//   SHARE) → sales (FOR UPDATE, sorted) → checkout → event → books settings → chart.
// The unique key on paystack_transactions (org, company, lineage, mode, reference) and the
// reference's advisory lock make a second caller find the first's row and return what it made, so
// duplicate and out-of-order events are no-ops. No network call is made inside the transaction.

export type SettleDeps = {
  db: DbOrTx
  transport: PaystackTransport
  /** `PAYSTACK_LIVE_KEYS=on`: test-mode money is ignored (rule 4). */
  liveKeys: boolean
  /** The Lagos day for instalment statuses (tests pin it). */
  today?: string
}

export type SettleInput = Lineage & {
  reference: string
  /** The provider event being processed: marked in the same transaction. */
  eventId?: string
  /** Paystack's id from the event, for fetch-by-id when Verify doesn't know the reference. */
  paystackId?: string | null
  signed?: Signed | null
}

export type Settled =
  | { kind: 'receipted'; transactionId: string; receiptIds: string[]; fresh: boolean }
  | { kind: 'queued'; transactionId: string; unmatchedId: string; fresh: boolean }
  | { kind: 'ignored'; why: string }
  | { kind: 'retry'; failure: RetryFailure }

/** Paystack didn't answer, or answered that the payment isn't settled yet (`not_settled`). */
export type RetryFailure = {
  kind: GatewayFailure['kind'] | 'not_settled'
  message: string
}

/** The reference's own lock: two callers of one reference queue here. */
function referenceLock(tx: DbOrTx, i: SettleInput) {
  return lockReference(tx, i, i.reference)
}

/**
 * The reference's own lock, for another writer of it: a settlement being stored takes it for each
 * payment it couldn't place (settlements/store.ts), so a payment settling at that moment is
 * either seen by the store or sees the stored settlement, never neither.
 */
export function lockReference(tx: DbOrTx, l: Lineage, reference: string) {
  const key = `paystack-ref:${l.organizationId}:${l.accountRef}:${l.mode}:${reference}`
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`)
}

/** A 401 with the lineage's live key: flagged as slice 11's runner does, once. */
export async function flagRejected(db: DbOrTx, i: Lineage, key: LineageKey): Promise<void> {
  if (key.status !== 'live') return
  const words = keyRefusedFlagMessage(dueDateText(lagosTodayIso())).slice(0, 200)
  await db.transaction(async (tx) => {
    const done = await tx.execute(sql`update paystack_connections set flag = 'key_rejected',
      flag_message = ${words}, flagged_at = now(), updated_at = now()
      where organization_id = ${i.organizationId} and id = ${key.connectionId}
        and status = 'live' and flag is null`)
    if ((done.rowCount ?? 0) === 0) return
    const company = await tx.execute<{ name: string }>(sql`select name from entities
      where organization_id = ${i.organizationId} and id = ${i.entityId}`)
    await recordAudit(tx, {
      organizationId: i.organizationId,
      action: 'finance.paystack.flagged',
      actor: SYSTEM_ACTOR,
      target: { type: 'entity', id: i.entityId, label: company.rows[0]?.name ?? 'Company' },
      metadata: {
        entityId: i.entityId,
        connectionId: key.connectionId,
        flag: 'key_rejected',
        message: words,
      },
    })
  })
}

type Verified =
  | { ok: true; verified: VerifiedTransaction; key: LineageKey }
  | { ok: false; failure: Pick<GatewayFailure, 'kind' | 'message'> }

/** Verify by reference, else fetch by Paystack's id on a 404 (*unverified* for DVA transfers). */
async function verify(deps: SettleDeps, i: SettleInput): Promise<Verified> {
  const key = await lineageKey(deps.db, i)
  if (!key?.secretKey) {
    return { ok: false, failure: { kind: 'unavailable', message: 'no_key' } }
  }
  const gateway = await paystackFor(
    deps.db,
    { organizationId: i.organizationId, id: key.connectionId, secretKey: key.secretKey },
    { transport: deps.transport },
  )
  let answer = await gateway.verifyTransaction(i.reference)
  if (!answer.ok && answer.kind === 'not_found' && i.paystackId) {
    answer = await gateway.fetchTransaction(i.paystackId)
  }
  if (answer.ok) return { ok: true, verified: answer.data, key }
  if (answer.kind === 'rejected') await flagRejected(deps.db, i, key)
  return { ok: false, failure: { kind: answer.kind, message: answer.message } }
}

/** Verifies, then settles the reference once. Never holds a lock across Paystack's answer. */
export async function settleReference(deps: SettleDeps, i: SettleInput): Promise<Settled> {
  // Settled already (a repeat, or another path got there first): no call to Paystack.
  const known = await deps.db.transaction(async (tx) => {
    const found = await existingOf(tx, i)
    if (found) await markSettled(tx, i, found)
    return found
  })
  if (known) return known
  const v = await verify(deps, i)
  if (!v.ok) return { kind: 'retry', failure: v.failure }
  const c = classify({
    verified: v.verified,
    reference: i.reference,
    mode: i.mode,
    liveKeys: deps.liveKeys,
    signed: i.signed ?? null,
  })
  if (c.kind === 'ignore') return { kind: 'ignored', why: c.why }
  if (c.kind === 'retry') return { kind: 'retry', failure: { kind: 'not_settled', message: c.why } }
  const gateway = v.key.gatewayAccountId
  if (!gateway) return { kind: 'retry', failure: { kind: 'unavailable', message: 'no_gateway' } }
  const today = deps.today ?? lagosTodayIso()
  return deps.db.transaction((tx) =>
    write(tx, { ...i, connectionId: v.key.connectionId, gateway, today }, c),
  )
}

type WriteInput = SettleInput & { connectionId: string; gateway: string; today: string }

type Existing = { id: string; outcome: 'receipted' | 'queued' }

async function existingOf(tx: DbOrTx, i: SettleInput): Promise<Settled | null> {
  const found = await tx.execute<Existing>(sql`select id, outcome::text as outcome
    from paystack_transactions
    where organization_id = ${i.organizationId} and entity_id = ${i.entityId}
      and account_ref = ${i.accountRef} and mode = ${i.mode} and reference = ${i.reference}`)
  const t = found.rows[0]
  if (!t) return null
  if (t.outcome === 'queued') {
    const u = await tx.execute<{ id: string }>(sql`select id from unmatched_money
      where organization_id = ${i.organizationId} and paystack_transaction_id = ${t.id}`)
    const unmatchedId = u.rows[0]?.id
    // 0125 writes the two in one transaction; a queued transaction without its row is corrupt.
    if (!unmatchedId) throw new Error('settle: a queued Paystack transaction has no queue row')
    return { kind: 'queued', transactionId: t.id, unmatchedId, fresh: false }
  }
  const r = await tx.execute<{ id: string }>(sql`select id from receipts
    where organization_id = ${i.organizationId} and paystack_transaction_id = ${t.id}
    order by number`)
  return {
    kind: 'receipted',
    transactionId: t.id,
    receiptIds: r.rows.map((x) => x.id),
    fresh: false,
  }
}

/** Marks the event done in the settling transaction (a final status sets processed_at). */
export async function markEvent(
  tx: DbOrTx,
  organizationId: string,
  eventId: string | undefined,
  status: 'verified' | 'queued' | 'ignored',
  error: string | null = null,
) {
  if (!eventId) return
  await tx.execute(sql`update provider_events set status = ${status}::provider_event_status,
      processed_at = now(), next_attempt_at = null, error = ${error}, updated_at = now()
    where organization_id = ${organizationId} and id = ${eventId}
      and status in ('received', 'failed')`)
}

/**
 * The event (and the checkout of our reference) a settle found already done: verified or queued
 * as the transaction was. The checkout is the one the transaction names, so only ours.
 */
async function markSettled(tx: DbOrTx, i: SettleInput, s: Settled) {
  if (s.kind === 'receipted' || s.kind === 'queued') {
    await tx.execute(sql`update paystack_checkouts k set status = 'paid', next_check_at = null,
        updated_at = now()
      from paystack_transactions t
      where t.organization_id = ${i.organizationId} and t.id = ${s.transactionId}
        and k.organization_id = t.organization_id and k.id = t.checkout_id
        and k.status in ('open', 'expired')`)
  }
  await markEvent(tx, i.organizationId, i.eventId, s.kind === 'queued' ? 'queued' : 'verified')
}

/** The event row after the sales and before the books settings (the lock order). */
async function lockEvent(tx: DbOrTx, i: SettleInput) {
  if (!i.eventId) return
  await tx.execute(sql`select 1 from provider_events
    where organization_id = ${i.organizationId} and id = ${i.eventId} for update`)
}

type Buyer = { virtualAccountId: string; contactId: string }

/**
 * The buyer a transfer reached (rule 5): the company's virtual account on this lineage and mode,
 * any status (a retired one still receives while Paystack keeps it), by customer code, else by
 * the receiving account number.
 */
async function buyerOf(tx: DbOrTx, i: WriteInput, t: Facts): Promise<Buyer | null> {
  if (!t.customerCode && !t.receiverAccountNumber) return null
  const byCode = t.customerCode ? sql`va.paystack_customer_code = ${t.customerCode}` : sql`false`
  const byNumber = t.receiverAccountNumber
    ? sql`va.account_number = ${t.receiverAccountNumber}`
    : sql`false`
  const result = await tx.execute<{ id: string; contact_id: string }>(sql`
    select va.id, va.contact_id from virtual_accounts va
    join paystack_connections c on c.organization_id = va.organization_id
      and c.id = va.connection_id
    where va.organization_id = ${i.organizationId} and va.entity_id = ${i.entityId}
      and c.account_ref = ${i.accountRef} and c.mode = ${i.mode}
      and (${byCode} or ${byNumber})
    order by ${t.customerCode ? sql`(${byCode}) desc, ` : sql``}va.created_at desc
    limit 1`)
  const r = result.rows[0]
  return r ? { virtualAccountId: r.id, contactId: r.contact_id } : null
}

type Sale = { id: string; number: number; project_id: string }

/** The buyer's sales that may take this money (rule 6), by number. Read before any lock. */
async function openSales(tx: DbOrTx, i: WriteInput, contactId: string, on: string) {
  const result = await tx.execute<Sale>(sql`
    select id, number, project_id from subscriptions
    where organization_id = ${i.organizationId} and entity_id = ${i.entityId}
      and contact_id = ${contactId} and currency = 'NGN'
      and status in ('offered', 'active', 'completed') and subscribed_on <= ${on}::date
    order by number`)
  return result.rows
}

const eligible = (s: MoneySubscription, on: string) =>
  takesMoney(s) && s.currency === 'NGN' && s.subscribedOn <= on

type Target =
  | {
      kind: 'queue'
      reason: UnmatchedReason
      contactId: string | null
      subscriptionId: string | null
      checkoutId: string | null
    }
  | {
      kind: 'receipts'
      contactId: string
      virtualAccountId: string | null
      checkoutId: string | null
      sales: MoneySubscription[]
    }

const queue = (
  reason: UnmatchedReason,
  o: { contactId?: string | null; subscriptionId?: string | null; checkoutId?: string | null } = {},
): Target => ({
  kind: 'queue',
  reason,
  contactId: o.contactId ?? null,
  subscriptionId: o.subscriptionId ?? null,
  checkoutId: o.checkoutId ?? null,
})

type Checkout = { id: string; subscription_id: string; amount: string; contact_id: string }

/**
 * The checkout our own reference names, in THIS company's paystack_checkouts on this lineage and
 * mode (decision 0091): never one the metadata names. A read, no lock.
 */
async function checkoutOf(tx: DbOrTx, i: WriteInput, id: string): Promise<Checkout | null> {
  const r = await tx.execute<Checkout>(sql`select k.id, k.subscription_id, k.amount::text as amount,
      s.contact_id
    from paystack_checkouts k
    join subscriptions s on s.organization_id = k.organization_id and s.id = k.subscription_id
    where k.organization_id = ${i.organizationId} and k.entity_id = ${i.entityId}
      and k.account_ref = ${i.accountRef} and k.mode = ${i.mode}
      and k.id = ${id} and k.reference = ${i.reference}`)
  return r.rows[0] ?? null
}

/** The checkout row, after the sales and before the event (the lock order). */
async function lockCheckout(tx: DbOrTx, organizationId: string, id: string) {
  await tx.execute(sql`select 1 from paystack_checkouts
    where organization_id = ${organizationId} and id = ${id} for update`)
}

/**
 * A card payment link's money (rule 5, decision 0090): only on the checkout's own sale, and only
 * for the amount the checkout asked. The metadata's sale, when sent, must be the checkout's.
 */
async function checkoutTarget(tx: DbOrTx, i: WriteInput, t: Facts, id: string): Promise<Target> {
  const k = await checkoutOf(tx, i, id)
  if (!k) return queue('not_from_vento')
  const named = { contactId: k.contact_id, subscriptionId: k.subscription_id, checkoutId: k.id }
  if (t.claimedSale && t.claimedSale !== k.subscription_id) {
    await lockCheckout(tx, i.organizationId, k.id)
    return queue('checkout_mismatch', named)
  }
  const before = await subscriptionNow(tx, i.organizationId, k.subscription_id)
  await holdBooks(tx, i.organizationId, i.entityId, before.projectId)
  await lockBuyerKey(tx, i.organizationId, k.contact_id)
  await lockForMoney(tx, { organizationId: i.organizationId, actor: SYSTEM_ACTOR }, [before.id])
  await lockCheckout(tx, i.organizationId, k.id)
  const sale = await subscriptionNow(tx, i.organizationId, k.subscription_id)
  if (!new Decimal(t.amount).eq(k.amount)) return queue('amount_differs', named)
  if (!eligible(sale, t.receivedOn)) return queue('sale_closed', named)
  return {
    kind: 'receipts',
    contactId: k.contact_id,
    virtualAccountId: null,
    checkoutId: k.id,
    sales: [sale],
  }
}

/**
 * Where the money goes, with every lock taken in order. A sale created after the read isn't
 * locked and isn't used: it began after this payment was matched.
 */
async function target(
  tx: DbOrTx,
  i: WriteInput,
  c: Classified & { kind: 'queue' | 'match' },
): Promise<Target> {
  const t = c.facts
  await holdBooks(tx, i.organizationId, i.entityId)
  if (c.kind === 'queue') {
    // Not naira, or not what Paystack signed: queued whatever matches, naming the buyer when
    // their virtual account (or our checkout) says who it is (a read: nothing is allocated).
    if (t.checkout.kind === 'checkout') {
      const k = await checkoutOf(tx, i, t.checkout.id)
      if (k) {
        await lockCheckout(tx, i.organizationId, k.id)
        return queue(c.reason, {
          contactId: k.contact_id,
          subscriptionId: k.subscription_id,
          checkoutId: k.id,
        })
      }
    }
    const known = t.transfer ? await buyerOf(tx, i, t) : null
    return queue(c.reason, { contactId: known?.contactId ?? null })
  }
  // Our reference with metadata that disagrees (or metadata claiming a checkout on a reference
  // that isn't ours) is never guessed at: checkout_mismatch. Our reference with no checkout in
  // this company is not_from_vento, as is a card payment with no checkout (decision 0091).
  if (t.checkout.kind === 'conflict') return queue('checkout_mismatch')
  if (t.checkout.kind === 'checkout') return checkoutTarget(tx, i, t, t.checkout.id)
  if (t.channel === 'card') return queue('not_from_vento')
  const buyer = t.transfer ? await buyerOf(tx, i, t) : null
  if (!buyer) return queue('unknown_account')
  const read = await openSales(tx, i, buyer.contactId, t.receivedOn)
  for (const project of [...new Set(read.map((s) => s.project_id))].sort()) {
    await holdBooks(tx, i.organizationId, i.entityId, project)
  }
  await lockBuyerKey(tx, i.organizationId, buyer.contactId)
  const ids = read.map((s) => s.id).sort()
  await lockForMoney(tx, { organizationId: i.organizationId, actor: SYSTEM_ACTOR }, ids)
  const now: MoneySubscription[] = []
  for (const id of ids) now.push(await subscriptionNow(tx, i.organizationId, id))
  const sales = now.filter((s) => eligible(s, t.receivedOn)).sort((a, b) => a.number - b.number)
  return {
    kind: 'receipts',
    contactId: buyer.contactId,
    virtualAccountId: buyer.virtualAccountId,
    checkoutId: null,
    sales,
  }
}

/** A checkout whose reference settled is paid, whatever became of the money (still final). */
async function markCheckout(tx: DbOrTx, organizationId: string, id: string | null) {
  if (!id) return
  await tx.execute(sql`update paystack_checkouts set status = 'paid', next_check_at = null,
      updated_at = now()
    where organization_id = ${organizationId} and id = ${id} and status in ('open', 'expired')`)
}

async function insertTransaction(
  tx: DbOrTx,
  i: WriteInput,
  t: Facts,
  outcome: 'receipted' | 'queued',
  via: { virtualAccountId: string | null; checkoutId: string | null },
): Promise<{ id: string; fees: string | null }> {
  // A settlement already stored that listed this payment (it was `unknown` then) pays it out:
  // linked as it is written, its fee taken from Paystack's line when Verify gave none (0129's
  // link guard checks the lineage, mode and gateway again).
  const result = await tx.execute<{ id: string; fees: string | null }>(sql`
    with paid_out as (
      select r.settlement_id, r.fees from paystack_settlement_references r
      join paystack_settlements s on s.organization_id = r.organization_id
        and s.id = r.settlement_id
      where r.organization_id = ${i.organizationId} and r.entity_id = ${i.entityId}
        and r.reference = ${i.reference} and s.account_ref = ${i.accountRef}
        and s.mode = ${i.mode} and s.gateway_account_id = ${i.gateway}
      order by s.settled_on, s.id
      limit 1
    )
    insert into paystack_transactions (organization_id, entity_id, connection_id, account_ref,
      mode, reference, paystack_id, channel, amount, charged_amount, asked_amount, fees, currency,
      paid_at,
      received_on, customer_code, receiver_account_number, virtual_account_id, checkout_id,
      gateway_account_id, outcome, settlement_id)
    values (${i.organizationId}, ${i.entityId}, ${i.connectionId}, ${i.accountRef}, ${i.mode},
      ${i.reference}, ${t.paystackId}, ${t.channel}, ${t.amount}, ${t.charged}, ${t.asked},
      coalesce(${t.fees}::numeric, (select fees from paid_out)),
      ${t.currency}, ${t.paidAt.toISOString()}, ${t.receivedOn}, ${t.customerCode},
      ${t.receiverAccountNumber}, ${via.virtualAccountId}, ${via.checkoutId}, ${i.gateway},
      ${outcome}::paystack_transaction_outcome, (select settlement_id from paid_out))
    returning id, fees::text as fees`)
  const row = result.rows[0]
  if (!row) throw new Error('paystack transaction insert returned nothing')
  return row
}

async function organizationName(tx: DbOrTx, organizationId: string): Promise<string> {
  const r = await tx.execute<{ name: string }>(
    sql`select name from organizations where id = ${organizationId}`,
  )
  return r.rows[0]?.name ?? ''
}

async function write(
  tx: DbOrTx,
  i: WriteInput,
  c: Classified & { kind: 'queue' | 'match' },
): Promise<Settled> {
  await referenceLock(tx, i)
  const existing = await existingOf(tx, i)
  if (existing) {
    await markSettled(tx, i, existing)
    return existing
  }
  const t = c.facts
  let to = await target(tx, i, c)
  await lockEvent(tx, i)
  if (to.kind === 'receipts') {
    // Rule 7 first: a payment dated in a locked month or before the books start isn't
    // receipted, whatever the buyer's sales; then a buyer with none open on the day.
    const closed = closedFor(await readBooks(tx, i.organizationId, i.entityId), t.receivedOn)
    const reason: UnmatchedReason | null = closed
      ? closed === 'books_locked'
        ? 'books_locked'
        : 'before_books_start'
      : to.sales.length === 0
        ? 'no_open_sale'
        : null
    if (reason) {
      const sale = to.checkoutId ? (to.sales[0]?.id ?? null) : null
      to = queue(reason, {
        contactId: to.contactId,
        subscriptionId: sale,
        checkoutId: to.checkoutId,
      })
    }
  }
  if (to.kind === 'queue') {
    const { id: transactionId, fees } = await insertTransaction(tx, i, t, 'queued', {
      virtualAccountId: null,
      checkoutId: to.checkoutId,
    })
    const unmatchedId = await writeUnmatched(
      tx,
      { organizationId: i.organizationId, entityId: i.entityId, transactionId },
      to.reason,
      t,
      { contactId: to.contactId, subscriptionId: to.subscriptionId },
    )
    await postFee(tx, i.organizationId, transactionId, fees)
    await markCheckout(tx, i.organizationId, to.checkoutId)
    await markEvent(tx, i.organizationId, i.eventId, 'queued')
    return { kind: 'queued', transactionId, unmatchedId, fresh: true }
  }
  const schedules = new Map<string, ScheduleLine[]>()
  for (const s of to.sales)
    schedules.set(s.id, await scheduleOf(tx, i.organizationId, s.id, i.today))
  const spread = allocateAcross(
    to.sales.map((s) => ({
      id: s.id,
      number: s.number,
      rows: allocatable(schedules.get(s.id) ?? []),
    })),
    t.amount,
  )
  // The receipts add up to the money, to the kobo, or nothing is written.
  if (!new Decimal(sumMoney(spread.receipts.map((r) => r.amount))).eq(t.amount)) {
    throw new Error('settle: the receipts do not add up to the payment')
  }
  const { id: transactionId, fees } = await insertTransaction(tx, i, t, 'receipted', {
    virtualAccountId: to.virtualAccountId,
    checkoutId: to.checkoutId,
  })
  const ctx = {
    organizationId: i.organizationId,
    organizationName: await organizationName(tx, i.organizationId),
    transactionId,
    gatewayAccountId: i.gateway,
    today: i.today,
  }
  const byId = new Map(to.sales.map((s) => [s.id, s]))
  const receiptIds: string[] = []
  for (const part of spread.receipts) {
    const s = byId.get(part.subscriptionId)
    if (!s) throw new Error('settle: a receipt for a sale not locked')
    receiptIds.push(await writePaystackReceipt(tx, ctx, s, schedules.get(s.id) ?? [], part, t))
  }
  await onMoneyChanged(
    tx,
    { organizationId: i.organizationId, actor: SYSTEM_ACTOR },
    spread.receipts.map((r) => r.subscriptionId),
    i.today,
  )
  await postFee(tx, i.organizationId, transactionId, fees)
  await markCheckout(tx, i.organizationId, to.checkoutId)
  await markEvent(tx, i.organizationId, i.eventId, 'verified')
  return { kind: 'receipted', transactionId, receiptIds, fresh: true }
}

/**
 * Paystack's fee, once per transaction (Finance slice 13 plan §2 rule 1, decision 0092), after its
 * receipts or queue row in the same transaction: one entry however many receipts share the
 * reference. Its fee as stored: Verify's, or the line of a settlement already stored that listed
 * it. Unknown still, it waits for the settlement that fills it (settlements/store.ts).
 */
async function postFee(
  tx: DbOrTx,
  organizationId: string,
  transactionId: string,
  fees: string | null,
) {
  if (fees === null) return
  await post(
    tx,
    { organizationId, ...SYSTEM_ACTOR },
    { source: 'paystack_transaction', id: transactionId, event: 'fee' },
  )
}
