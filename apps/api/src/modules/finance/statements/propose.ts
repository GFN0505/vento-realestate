import {
  ALREADY_RECORDED_DAYS,
  type BankLineProposal,
  type CheckWhy,
  checkWords,
  collectionAccountLabel,
  coversOf,
  dueBy,
  looksLikeCash,
  MAX_CANDIDATES,
  receiptRef,
  SETTLEMENT_MATCH_DAYS,
  type SubReference,
  subReferenceOf,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { readBooks } from '@/modules/ledger/seam'
import { schedulesOf } from '@/modules/payments/money-read'
import { allocatable, takesMoney } from '@/modules/payments/receipt-parts'

// The exact rules (Finance slice 14 plan §2 rule 5; decision 0094), credits only, first that
// applies wins (an existing record always beats a new receipt):
//  (1) Already recorded: one receipt into this account, same currency and amount, within 3 days,
//      not reversed or held, not linked to another line, references agreeing when both have one.
//  (2) Paystack settlement: one settlement into this account for the amount within 2 days, not
//      linked; (2b) none here but one into another of the company's accounts: Check, never linked.
//  (3) SUB number: the one sale the narration names, in this company and the account's currency,
//      taking money; Exact when the amount is the next row's balance or everything due on the
//      line's day and the account is naira and it isn't a cash deposit; Check otherwise. A
//      payment reference with the wrong check letter (SUB0142X) is always a Check (plan §3 rule 3).
// Anything else is `none` (the queue). Lines on or before the books' start get rule (1) only, else
// `before_start`. Debits are `none` (or `before_start`). A line a receipt's reversal reopened is
// never Exact again (a person matches it). Each rule is one set-based read over the lines; only
// lines whose proposal changes are written (proposed_at moves with it, so the digest does).

type Line = {
  id: string
  entity_id: string
  collection_account_id: string
  currency: string
  line_on: string
  narration: string
  reference: string | null
  direction: 'credit' | 'debit'
  amount: string
  proposal: BankLineProposal
  proposed_receipt_id: string | null
  proposed_settlement_id: string | null
  proposed_subscription_id: string | null
  candidate_ids: string[]
  proposal_note: string | null
  reopened: boolean
}

type Proposal = {
  proposal: BankLineProposal
  receiptId: string | null
  settlementId: string | null
  subscriptionId: string | null
  candidates: string[]
  note: string | null
}

const NONE: Proposal = {
  proposal: 'none',
  receiptId: null,
  settlementId: null,
  subscriptionId: null,
  candidates: [],
  note: null,
}

const check = (why: CheckWhy, o: Partial<Proposal> = {}): Proposal => ({
  ...NONE,
  proposal: 'check',
  note: checkWords(why).slice(0, 200),
  ...o,
})

async function linesOf(
  tx: DbOrTx,
  organizationId: string,
  statementId: string,
  lineIds?: readonly string[],
): Promise<Line[]> {
  const only = lineIds ? sql`and l.id = any(${`{${lineIds.join(',')}}`}::uuid[])` : sql``
  const r = await tx.execute<Line>(sql`
    select l.id, l.entity_id, l.collection_account_id, l.currency, l.line_on::text as line_on,
      l.narration, l.reference, l.direction::text as direction, l.amount::text as amount,
      l.proposal::text as proposal, l.proposed_receipt_id, l.proposed_settlement_id,
      l.proposed_subscription_id, l.candidate_ids::text[] as candidate_ids, l.proposal_note,
      (l.reopened_at is not null) as reopened
    from bank_statement_lines l
    where l.organization_id = ${organizationId} and l.statement_id = ${statementId}
      and l.match is null ${only}
    order by l.row_number`)
  return r.rows
}

type Hit = { line_id: string; id: string; number: number | null; held: boolean }

/**
 * Rule (1)'s candidates, nearest day first, up to six a line (two make it a Check). Receipts
 * held for AML review are candidates too (the money is in the bank), but only ever a Check.
 */
export async function receiptsFor(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  const out = new Map<string, Hit[]>()
  if (ids.length === 0) return out
  const r = await tx.execute<Hit>(sql`
    select l.id as line_id, c.id, c.number, c.held
    from bank_statement_lines l
    cross join lateral (
      select r.id, r.number, (r.status = 'held') as held from receipts r
      where r.organization_id = l.organization_id
        and r.collection_account_id = l.collection_account_id
        and r.received_on between l.line_on - ${ALREADY_RECORDED_DAYS}::int
          and l.line_on + ${ALREADY_RECORDED_DAYS}::int
        and r.kind = 'receipt' and r.status in ('recorded', 'held')
        and r.currency = l.currency and r.amount = l.amount
        and (r.bank_reference is null or l.reference is null
          or lower(regexp_replace(r.bank_reference, '\\s', '', 'g'))
            = lower(regexp_replace(l.reference, '\\s', '', 'g')))
        and not exists (select 1 from bank_statement_lines o
          where o.organization_id = r.organization_id and o.receipt_id = r.id
            and o.match in ('receipt_linked', 'receipt_recorded'))
      order by abs(r.received_on - l.line_on), r.number
      limit ${MAX_CANDIDATES + 1}) c
    where l.organization_id = ${organizationId} and l.id = any(${`{${ids.join(',')}}`}::uuid[])`)
  for (const h of r.rows) out.set(h.line_id, [...(out.get(h.line_id) ?? []), h])
  return out
}

type SettlementHit = {
  line_id: string
  id: string
  paystack_id: string
  here: boolean
  kind: 'bank' | 'gateway'
  bank_name: string
  account_name: string
  account_number: string | null
}

/** Rule (2) and (2b): settlements of the company for the amount within 2 days, not linked. */
async function settlementsFor(tx: DbOrTx, organizationId: string, ids: readonly string[]) {
  const out = new Map<string, SettlementHit[]>()
  if (ids.length === 0) return out
  const r = await tx.execute<SettlementHit>(sql`
    select l.id as line_id, p.id, p.paystack_id,
      (p.bank_account_id = l.collection_account_id) as here,
      a.kind::text as kind, a.bank_name, a.account_name, a.account_number
    from bank_statement_lines l
    join paystack_settlements p on p.organization_id = l.organization_id
      and p.entity_id = l.entity_id
      and p.settled_on between l.line_on - ${SETTLEMENT_MATCH_DAYS}::int
        and l.line_on + ${SETTLEMENT_MATCH_DAYS}::int
      and p.check <> 'not_naira' and p.currency = l.currency and p.effective_amount = l.amount
      and not exists (select 1 from bank_statement_lines o
        where o.organization_id = p.organization_id and o.paystack_settlement_id = p.id)
    join collection_accounts a on a.organization_id = p.organization_id and a.id = p.bank_account_id
    where l.organization_id = ${organizationId} and l.id = any(${`{${ids.join(',')}}`}::uuid[])
    order by p.settled_on, p.id`)
  for (const h of r.rows) out.set(h.line_id, [...(out.get(h.line_id) ?? []), h])
  return out
}

type Sale = {
  id: string
  number: number
  currency: string
  status: string
}

async function salesFor(tx: DbOrTx, organizationId: string, entityId: string, numbers: number[]) {
  const out = new Map<number, Sale>()
  if (numbers.length === 0) return out
  const r = await tx.execute<Sale>(sql`
    select id, number, currency, status::text as status from subscriptions
    where organization_id = ${organizationId} and entity_id = ${entityId}
      and number = any(${`{${numbers.join(',')}}`}::int[])`)
  for (const s of r.rows) out.set(s.number, s)
  return out
}

/** Rule (1) as a proposal, or null when no receipt fits. */
function byReceipt(hits: readonly Hit[] | undefined): Proposal | null {
  if (!hits || hits.length === 0) return null
  const held = hits.find((h) => h.held)
  if (held) {
    return check(
      { why: 'held', receipt: receiptRef(held.number ?? 0) },
      { candidates: hits.slice(0, MAX_CANDIDATES).map((h) => h.id) },
    )
  }
  const [only] = hits
  if (hits.length === 1 && only) {
    return { ...NONE, proposal: 'already_recorded', receiptId: only.id, candidates: [only.id] }
  }
  return check(
    {
      why: 'two_receipts',
      receipts: hits.slice(0, MAX_CANDIDATES).map((h) => receiptRef(h.number ?? 0)),
    },
    { candidates: hits.slice(0, MAX_CANDIDATES).map((h) => h.id) },
  )
}

function bySettlement(hits: readonly SettlementHit[] | undefined): Proposal | null {
  if (!hits || hits.length === 0) return null
  const here = hits.filter((h) => h.here)
  const [only] = here
  if (here.length === 1 && only) {
    return { ...NONE, proposal: 'settlement', settlementId: only.id, candidates: [only.id] }
  }
  if (here.length > 1) {
    return check(
      { why: 'two_settlements' },
      { candidates: here.slice(0, MAX_CANDIDATES).map((h) => h.id) },
    )
  }
  const [elsewhere] = hits
  if (!elsewhere) return null
  // (2b): Paystack posted it to another of the company's accounts. Never linked (slice 13 §12).
  return check({
    why: 'settlement_elsewhere',
    paystackId: elsewhere.paystack_id,
    account: collectionAccountLabel({
      kind: elsewhere.kind,
      bankName: elsewhere.bank_name,
      accountName: elsewhere.account_name,
      accountNumber: elsewhere.account_number,
    }),
  })
}

function bySale(
  line: Line,
  named: SubReference | null | undefined,
  sale: Sale | undefined,
  schedule: ReturnType<typeof allocatable> | undefined,
): Proposal | null {
  if (!sale || sale.currency !== line.currency) return null
  const ref = subscriptionRef(sale.number)
  const on = { subscriptionId: sale.id }
  // The digits may be another buyer's sale: no sale is proposed, the person picks it (review 8).
  if (named?.letter === 'wrong') return check({ why: 'wrong_letter', sale: ref })
  if (!takesMoney({ status: sale.status as never }))
    return check({ why: 'sale_closed', sale: ref }, on)
  if (line.currency !== 'NGN') {
    return check({ why: 'foreign', sale: ref, currency: line.currency }, on)
  }
  if (looksLikeCash(line.narration)) return check({ why: 'cash', sale: ref }, on)
  const covers = coversOf(dueBy(schedule ?? [], line.line_on), line.amount)
  if (!covers || line.reopened) return check({ why: 'amount_differs', sale: ref }, on)
  return { ...NONE, proposal: 'exact', subscriptionId: sale.id, note: covers }
}

/** The same receipt or settlement the only fit for two lines: both become Checks. */
function shareOut(
  props: Map<string, Proposal>,
  pick: (p: Proposal) => string | null,
  why: (target: string) => CheckWhy,
) {
  const by = new Map<string, string[]>()
  for (const [lineId, p] of props) {
    const target = pick(p)
    if (target) by.set(target, [...(by.get(target) ?? []), lineId])
  }
  for (const [target, lineIds] of by) {
    if (lineIds.length < 2) continue
    for (const lineId of lineIds) {
      const p = props.get(lineId)
      if (p) props.set(lineId, check(why(target), { candidates: p.candidates }))
    }
  }
}

const same = (l: Line, p: Proposal) =>
  l.proposal === p.proposal &&
  l.proposed_receipt_id === p.receiptId &&
  l.proposed_settlement_id === p.settlementId &&
  l.proposed_subscription_id === p.subscriptionId &&
  l.proposal_note === p.note &&
  [...l.candidate_ids].sort().join() === [...p.candidates].sort().join()

/**
 * Works out the proposals of the statement's unmatched lines (or of `lineIds` among them) and
 * writes the ones that changed. Returns how many changed. The caller holds the account's lock.
 */
export async function propose(
  tx: DbOrTx,
  organizationId: string,
  statementId: string,
  today: string,
  lineIds?: readonly string[],
): Promise<number> {
  const lines = await linesOf(tx, organizationId, statementId, lineIds)
  const first = lines[0]
  if (!first) return 0
  const books = await readBooks(tx, organizationId, first.entity_id, { lock: false })
  const startOn = books?.ledgerStartOn ?? null
  const credits = lines.filter((l) => l.direction === 'credit')
  const ids = credits.map((l) => l.id)
  const receipts = await receiptsFor(tx, organizationId, ids)
  const settlements = await settlementsFor(tx, organizationId, ids)
  const named = new Map(credits.map((l) => [l.id, subReferenceOf(l.narration)]))
  const wanted = [...new Set([...named.values()].flatMap((r) => (r ? [r.number] : [])))]
  const sales = await salesFor(tx, organizationId, first.entity_id, wanted)
  const schedules = await schedulesOf(
    tx,
    organizationId,
    [...sales.values()].map((s) => s.id),
    today,
  )
  const props = new Map<string, Proposal>()
  for (const l of lines) {
    const beforeStart = startOn !== null && l.line_on <= startOn
    if (l.direction === 'debit') {
      props.set(l.id, beforeStart ? { ...NONE, proposal: 'before_start' } : NONE)
      continue
    }
    const fromReceipt = byReceipt(receipts.get(l.id))
    if (beforeStart) {
      props.set(l.id, fromReceipt ?? { ...NONE, proposal: 'before_start' })
      continue
    }
    const n = named.get(l.id)
    const sale = n ? sales.get(n.number) : undefined
    const rows = sale ? schedules.get(sale.id) : undefined
    const found =
      fromReceipt ??
      bySettlement(settlements.get(l.id)) ??
      bySale(l, n, sale, rows ? allocatable(rows) : undefined) ??
      NONE
    // A line a reversal reopened is matched by a person: never Exact again, and it keeps saying
    // why it was reopened, unless a record already explains it (recorded twice → the other).
    const kept =
      l.reopened && found.proposal !== 'already_recorded' && found.proposal !== 'settlement'
        ? { ...found, proposal: 'check' as const, note: l.proposal_note ?? found.note }
        : found
    props.set(l.id, kept)
  }
  shareOut(
    props,
    (p) => (p.proposal === 'already_recorded' ? p.receiptId : null),
    () => ({ why: 'shared' }),
  )
  shareOut(
    props,
    (p) => (p.proposal === 'settlement' ? p.settlementId : null),
    () => ({ why: 'shared' }),
  )
  const changed = lines
    .map((l) => ({ l, p: props.get(l.id) ?? NONE }))
    .filter(({ l, p }) => !same(l, p))
  if (changed.length === 0) return 0
  const rows = changed.map(({ l, p }) => ({
    id: l.id,
    proposal: p.proposal,
    r: p.receiptId,
    s: p.settlementId,
    sub: p.subscriptionId,
    c: p.candidates.slice(0, MAX_CANDIDATES),
    note: p.note,
  }))
  await tx.execute(sql`
    update bank_statement_lines l set proposal = v.proposal::bank_line_proposal,
      proposed_receipt_id = v.r, proposed_settlement_id = v.s, proposed_subscription_id = v.sub,
      candidate_ids = v.c, proposal_note = v.note, proposed_at = clock_timestamp(),
      updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      as v(id uuid, proposal text, r uuid, s uuid, sub uuid, c uuid[], note text)
    where l.organization_id = ${organizationId} and l.id = v.id and l.match is null`)
  return changed.length
}
