import { addDays, toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type {
  GatewayFailure,
  PaystackGateway,
  PaystackSettlement,
  PaystackTransport,
  SettlementTransaction,
  VerifiedTransaction,
} from '@/integrations/paystack/gateway'
import { paystackFailure, paystackOk } from '@/integrations/paystack/scripted'
import { TODAY } from '@/modules/sales/sales.test-world'
import { processEvent } from '../money/events'
import { moneyWorld } from '../money/money.test-world'
import { noSleep } from '../virtual-accounts/virtual-accounts.test-world'
import { type PullDeps, readSettlements } from './pull'

// Finance slice 13 PR 1's world (plan §9 "Settlements"): slice 12's money world (Victoria Gardens
// connected to the fake Paystack, Adaeze's own account given), with a Paystack whose settlement
// listing, settlement lines and Verify answers are scripted per test. No test reaches Paystack.

let sequence = 0

/** A Paystack settlement of `naira` (what it paid), dated 06:00 Lagos on `day`. */
export function settlementOf(
  naira: string,
  o: Partial<PaystackSettlement> & { day?: string } = {},
): PaystackSettlement {
  const { day = TODAY, ...rest } = o
  return {
    id: String(9_000_000 + ++sequence),
    status: 'success',
    currency: 'NGN',
    totalProcessedKobo: toKobo(naira),
    totalFeesKobo: '0',
    totalAmountKobo: toKobo(naira),
    effectiveAmountKobo: toKobo(naira),
    deductionsKobo: null,
    settlementDate: `${day}T05:00:00.000Z`,
    domain: 'test',
    ...rest,
  }
}

/** A settlement line for a verified transaction, with Paystack's fee on it. */
export const lineOf = (
  v: Pick<VerifiedTransaction, 'reference' | 'amountKobo' | 'feesKobo'>,
  o: Partial<SettlementTransaction> = {},
): SettlementTransaction => ({
  reference: v.reference,
  amountKobo: v.amountKobo,
  requestedAmountKobo: v.amountKobo,
  feesKobo: v.feesKobo,
  currency: 'NGN',
  ...o,
})

export type Script = {
  /** Pages of settlements (each call answers the next page; past the last, empty). */
  settlements?: PaystackSettlement[][]
  /** Each settlement's lines, one page each. */
  lines?: Record<string, SettlementTransaction[][]>
  /** Verify answers by reference; an unknown one is a 404. */
  verify?: VerifiedTransaction[]
  /** The list call fails with this, every time. */
  failList?: GatewayFailure
}

/** A Paystack answering from `script`; `calls` records every method called. */
export function paystackScript(script: Script) {
  const calls: { method: string; args: unknown[] }[] = []
  const byRef = new Map((script.verify ?? []).map((v) => [v.reference, v]))
  const pages = script.settlements ?? [[]]
  const transport: PaystackTransport & { calls: typeof calls } = {
    kind: 'scripted',
    calls,
    bind: () =>
      ({
        listSettlements: async (input: { page: number }) => {
          calls.push({ method: 'listSettlements', args: [input] })
          if (script.failList) return script.failList
          return paystackOk({
            items: pages[input.page - 1] ?? [],
            pageCount: pages.length,
            skipped: 0,
          })
        },
        listSettlementTransactions: async (id: string, input: { page: number }) => {
          calls.push({ method: 'listSettlementTransactions', args: [id, input] })
          const p = script.lines?.[id] ?? [[]]
          return paystackOk({ items: p[input.page - 1] ?? [], pageCount: p.length, skipped: 0 })
        },
        verifyTransaction: async (reference: string) => {
          calls.push({ method: 'verifyTransaction', args: [reference] })
          const v = byRef.get(reference)
          return v ? paystackOk(v) : paystackFailure('not_found', 404)
        },
      }) as unknown as PaystackGateway,
  }
  return transport
}

export async function settlementsWorld(tx: DbOrTx, o: Parameters<typeof moneyWorld>[1] = {}) {
  const w = await moneyWorld(tx, o)
  /** Adaeze pays `naira` into her own account, verified and receipted (Verify gave the fee). */
  const paid = async (naira: string, v: Partial<VerifiedTransaction> = {}) => {
    const t = w.transfer(naira, v)
    const outcome = await processEvent(w.deps(w.answer(t)), w.org.id, await w.store(t))
    if (outcome !== 'verified' && outcome !== 'queued') throw new Error(`settled as ${outcome}`)
    return t
  }
  const pullDeps = (transport: PaystackTransport, o: Partial<PullDeps> = {}): PullDeps => ({
    db: tx,
    transport,
    liveKeys: false,
    sleep: noSleep,
    today: TODAY,
    mailer: w.mailer,
    storage: w.storage,
    ...o,
  })
  const pull = (script: Script, o: { force?: boolean; deps?: Partial<PullDeps> } = {}) =>
    readSettlements(pullDeps(paystackScript(script), o.deps), w.lineage, { force: o.force })
  /** The pull row's backoff cleared, as if its wait had passed. */
  const clearWait = () =>
    tx.execute(sql`update paystack_settlement_pulls set next_at = null, lease_until = null
      where organization_id = ${w.org.id}`)
  return { ...w, tx, paid, pull, pullDeps, clearWait }
}
export type SettlementsWorld = Awaited<ReturnType<typeof settlementsWorld>>

export type StoredSettlement = {
  id: string
  paystack_id: string
  settled_on: string
  effective_amount: string
  total_amount: string
  expected: string
  difference: string
  payments: number
  check: string
  unknown_references: string[]
  explained_note: string | null
}

export async function settlementsOf(tx: DbOrTx, organizationId: string) {
  const r = await tx.execute<StoredSettlement>(sql`select id, paystack_id,
      settled_on::text as settled_on, effective_amount::text as effective_amount,
      total_amount::text as total_amount, expected::text as expected,
      difference::text as difference, payments, "check"::text as "check", unknown_references,
      explained_note
    from paystack_settlements where organization_id = ${organizationId}
    order by settled_on, id`)
  return r.rows
}

/** Credit less debit on the gateway's 1180 child (what Paystack still owes is its negation). */
export async function gatewayBalance(tx: DbOrTx, organizationId: string, gatewayId: string) {
  const r = await tx.execute<{ owed: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as owed
    from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId} and a.collection_account_id = ${gatewayId}`)
  return r.rows[0]?.owed ?? '0'
}

export const daysAgo = (n: number) => addDays(TODAY, -n)
