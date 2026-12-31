import {
  fromKobo,
  lagosTodayIso,
  SETTLEMENT_UNKNOWN_KEPT,
  type SettlementCheck,
  settlementCheckWords,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import type { PaystackSettlement, SettlementTransaction } from '@/integrations/paystack/gateway'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks, post } from '@/modules/ledger/seam'
import type { Lineage } from '../money/lineage'
import { lockReference } from '../money/settle'
import { numericArray, textArray, uuidList } from './arrays'
import { checkSettlement, type KnownPayment } from './check'

// Storing one Paystack settlement (Finance slice 13 plan §2 rules 3–4, decision 0092), in ONE
// transaction, after every network call (pull.ts reads Paystack holding nothing). Lock order:
// the company's posting lock (shared) → the lineage's pull row → the settlement's transactions
// FOR UPDATE, sorted by id (the order settleReference's single insert can't cross). Then: the
// check (pure, check.ts), the settlement row (its unique key makes a repeat a no-op), the
// transactions linked and their missing fees filled in one update, each fee that just became
// known posted, the payout posted (Dr bank / Cr gateway, what Paystack paid, never the
// difference), and the audit by System with ids and amounts only.

export type StoreInput = Lineage & {
  connectionId: string
  /** The connection's *Settles to*: the bank account it reached. */
  bankAccountId: string
  gatewayAccountId: string
  settlement: PaystackSettlement
  lines: readonly SettlementTransaction[]
}

export type Stored =
  | { kind: 'stored'; id: string; check: SettlementCheck; fresh: true }
  | { kind: 'already'; id: string; fresh: false }

type Txn = {
  id: string
  reference: string
  charged_amount: string
  fees: string | null
  settlement_id: string | null
}

const naira = (kobo: string | null) => (kobo === null ? null : fromKobo(kobo))

async function existing(tx: DbOrTx, i: StoreInput): Promise<string | null> {
  const r = await tx.execute<{ id: string }>(sql`select id from paystack_settlements
    where organization_id = ${i.organizationId} and entity_id = ${i.entityId}
      and account_ref = ${i.accountRef} and mode = ${i.mode}
      and paystack_id = ${i.settlement.id}`)
  return r.rows[0]?.id ?? null
}

/** The settlement's transactions of this lineage and mode, locked in id order. */
async function lockPayments(tx: DbOrTx, i: StoreInput, only?: readonly string[]): Promise<Txn[]> {
  const refs = only ? [...only] : [...new Set(i.lines.map((l) => l.reference))]
  if (refs.length === 0) return []
  const r = await tx.execute<Txn>(sql`
    select id, reference, charged_amount::text as charged_amount, fees::text as fees,
      settlement_id
    from paystack_transactions
    where organization_id = ${i.organizationId} and entity_id = ${i.entityId}
      and account_ref = ${i.accountRef} and mode = ${i.mode}
      and reference = any(${textArray(refs)})
    order by id
    for update`)
  return r.rows
}

async function companyName(tx: DbOrTx, i: Lineage): Promise<string> {
  const r = await tx.execute<{ name: string }>(sql`select name from entities
    where organization_id = ${i.organizationId} and id = ${i.entityId}`)
  return r.rows[0]?.name ?? 'Company'
}

export async function storeSettlement(tx: DbOrTx, i: StoreInput): Promise<Stored> {
  await holdBooks(tx, i.organizationId, i.entityId)
  await tx.execute(sql`select 1 from paystack_settlement_pulls
    where organization_id = ${i.organizationId} and entity_id = ${i.entityId}
      and account_ref = ${i.accountRef} and mode = ${i.mode} for update`)
  const already = await existing(tx, i)
  if (already) return { kind: 'already', id: already, fresh: false }
  const first = await lockPayments(tx, i)
  // A payment Vento hasn't got yet may be settling right now: its reference's lock (settle.ts)
  // waits for that, then it is read here; one settling later sees this settlement's references.
  const seen = new Set(first.map((t) => t.reference))
  const missing = [...new Set(i.lines.map((l) => l.reference))].filter((r) => !seen.has(r)).sort()
  for (const reference of missing) await lockReference(tx, i, reference)
  const rows = [...first, ...(await lockPayments(tx, i, missing))]
  const known = new Map<string, KnownPayment & { id: string }>(
    rows.map((t) => [
      t.reference,
      {
        id: t.id,
        reference: t.reference,
        charged: t.charged_amount,
        fees: t.fees,
        settledElsewhere: t.settlement_id !== null,
      },
    ]),
  )
  const s = i.settlement
  const result = checkSettlement({
    currency: s.currency,
    totalAmount: fromKobo(s.totalAmountKobo),
    effectiveAmount: fromKobo(s.effectiveAmountKobo),
    deductions: naira(s.deductionsKobo),
    lines: i.lines.map((l) => ({ reference: l.reference, fees: naira(l.feesKobo) })),
    known,
  })
  const settledOn = lagosTodayIso(new Date(s.settlementDate))
  const unknown = result.unknown.slice(0, SETTLEMENT_UNKNOWN_KEPT)
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref, mode,
      paystack_id, currency, total_processed, total_fees, total_amount, effective_amount,
      deductions, settled_on, bank_account_id, gateway_account_id, payments, expected,
      difference, "check", unknown_references)
    values (${i.organizationId}, ${i.entityId}, ${i.connectionId}, ${i.accountRef}, ${i.mode},
      ${s.id}, ${s.currency}, ${fromKobo(s.totalProcessedKobo)}, ${fromKobo(s.totalFeesKobo)},
      ${fromKobo(s.totalAmountKobo)}, ${fromKobo(s.effectiveAmountKobo)},
      ${naira(s.deductionsKobo)}, ${settledOn}, ${i.bankAccountId}, ${i.gatewayAccountId},
      ${result.payments}, ${result.expected}, ${result.difference},
      ${result.check}::paystack_settlement_check, ${textArray(unknown)})
    on conflict on constraint paystack_settlements_paystack_unique do nothing
    returning id`)
  const id = inserted.rows[0]?.id
  if (!id) {
    // Another run stored it between the read and the insert (the pull row's lock makes this rare).
    const other = await existing(tx, i)
    if (!other) throw new Error('settlement: the insert returned nothing')
    return { kind: 'already', id: other, fresh: false }
  }
  // Every payment it listed, once each with the fee on its first line: a payment confirmed only
  // later (an `unknown` one) is linked to it as it settles (settle.ts).
  const listed = new Map<string, string | null>()
  for (const l of i.lines) if (!listed.has(l.reference)) listed.set(l.reference, naira(l.feesKobo))
  if (listed.size > 0) {
    await tx.execute(sql`
      insert into paystack_settlement_references (organization_id, entity_id, settlement_id,
        reference, fees)
      select ${i.organizationId}, ${i.entityId}, ${id}, v.reference, v.fees
      from unnest(${textArray([...listed.keys()])}, ${numericArray([...listed.values()])})
        as v(reference, fees)`)
  }
  // One update for every payment not yet paid out: the link, and the fee when Verify gave none.
  const link = rows.filter((t) => t.settlement_id === null)
  if (link.length > 0) {
    const fees = link.map((t) => result.fillFees.get(t.reference) ?? null)
    await tx.execute(sql`
      update paystack_transactions t set settlement_id = ${id},
        fees = coalesce(t.fees, v.fee), updated_at = now()
      from unnest(${uuidList(link.map((t) => t.id))}, ${numericArray(fees)}) as v(id, fee)
      where t.organization_id = ${i.organizationId} and t.id = v.id
        and t.settlement_id is null`)
  }
  // Each fee that just became known posts now, once (a known one posted when it was settled).
  for (const t of link) {
    if (t.fees !== null || !result.fillFees.has(t.reference)) continue
    await post(
      tx,
      { organizationId: i.organizationId, ...SYSTEM_ACTOR },
      { source: 'paystack_transaction', id: t.id, event: 'fee' },
    )
  }
  await post(
    tx,
    { organizationId: i.organizationId, ...SYSTEM_ACTOR },
    { source: 'paystack_settlement', id, event: 'settled' },
  )
  await audit(tx, i, { id, settledOn, ...result, unknown })
  return { kind: 'stored', id, check: result.check, fresh: true }
}

async function audit(
  tx: DbOrTx,
  i: StoreInput,
  r: { id: string; settledOn: string; check: SettlementCheck; expected: string } & {
    difference: string
    payments: number
    unknown: string[]
  },
) {
  const s = i.settlement
  const name = await companyName(tx, i)
  const metadata = {
    entityId: i.entityId,
    settlementId: r.id,
    paystackId: s.id,
    connectionId: i.connectionId,
    settledOn: r.settledOn,
    currency: s.currency,
    paid: fromKobo(s.effectiveAmountKobo),
    totalAmount: fromKobo(s.totalAmountKobo),
    expected: r.expected,
    difference: r.difference,
    payments: r.payments,
    check: r.check,
    unknown: r.unknown.length,
  }
  const target = { type: 'entity', id: i.entityId, label: name }
  await recordAudit(tx, {
    organizationId: i.organizationId,
    action: 'finance.paystack.settlement_recorded',
    actor: SYSTEM_ACTOR,
    target,
    metadata,
  })
  if (r.check === 'agrees') return
  await recordAudit(tx, {
    organizationId: i.organizationId,
    action: 'finance.paystack.settlement_flagged',
    actor: SYSTEM_ACTOR,
    target,
    metadata: {
      ...metadata,
      message: settlementCheckWords({
        check: r.check,
        difference: r.difference,
        currency: s.currency,
        deductions: s.deductionsKobo === null ? null : fromKobo(s.deductionsKobo),
        unknownCount: r.unknown.length,
      }),
    },
  })
}
