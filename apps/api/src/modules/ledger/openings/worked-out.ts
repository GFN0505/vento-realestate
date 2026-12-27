import { createHash } from 'node:crypto'
import {
  Decimal,
  type FxRateSource,
  toMoneyString,
  WORKED_OUT_ROLES,
  type WorkedOutKind,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { atRate, type DraftLine, type LineDims, type LineFx, line } from '../lines'
import { splitOf } from '../split'
import { lagosDay, uuidArray } from './sql'

// The four worked-out opening lines (Finance slice 3 plan §2 "What the worked-out lines count",
// decisions 0057 and 0068), as at the start date S, from Vento Real Estate's own rows, by the
// rules the slice 2 builders post with, so 2200, 2210, 2220 and 2120 later clear to exactly zero:
//  - Buyer money held (2200) and buyer charges held (2210): every receipt dated on or before S and
//    every opening position (all are covered on approval, whatever their as-at day), not reversed
//    on or before S, of sales with no refund whose ending is dated on or before S. Each receipt
//    split as its posting splits it (split.ts) and converted at its own rate, rounded once per
//    receipt (lines.ts). NGN sales: one line per sale; foreign sales: one line per receipt, at
//    its own rate, as the refund due will debit them.
//  - Refunds payable (2220): per refund whose ending is dated on or before S, the due less the
//    payments paid on or before S. The naira totals what the builders post: the due at the
//    refund's rate less each payment at the refund's rate, each rounded once. A foreign refund
//    part paid can differ by a kobo from the remainder converted at once; that kobo is its own
//    zero-amount line (see refundLines), so every line passes journal_lines_amounts.
//  - Goods received not billed (2120): per vendor and project, the accepted value of the counted
//    deliveries, frozen at send (0068): received on or before S, not reversed on or before S, and
//    recorded before the send.
// One query per kind; the arithmetic runs in TypeScript with the builders' own functions. The
// queries take the day as a parameter: the close checklist asks the same rules at a month-end.

export type WorkedOutLine = DraftLine & { kind: WorkedOutKind }

export type WorkedOutInput = {
  organizationId: string
  entityId: string
  startOn: string
  /** The counted deliveries (countedGrnIds at send; the stored set afterwards). */
  countedGrnIds: readonly string[]
}

export type WorkedOutResult = {
  lines: WorkedOutLine[]
  /** Sales, refunds or deliveries each kind was worked out from. */
  counts: Record<WorkedOutKind, number>
}

type ReceiptRow = {
  id: string
  subscription_id: string
  contact_id: string
  project_id: string
  amount: string
  amount_ngn: string
  currency: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  charges: string
}

/** Where and as at which day the worked-out rules are asked (the start; the close a month-end). */
export type AsAt = { organizationId: string; entityId: string; asAt: string }

/**
 * The receipts the rules hold as at `asAt`. With `groupNaira`, naira receipts come summed per
 * sale and buyer (amount, and charges each capped at its receipt's amount), which is what
 * `heldLines` adds up for them anyway (one line per sale and buyer, no rounding in naira), so the
 * lines are the same; foreign receipts stay one row each (each has its own rate). The close
 * checklist asks grouped, over a whole company's receipts; the openings ask per receipt.
 */
async function heldReceipts(
  tx: DbOrTx,
  input: AsAt,
  o: { groupNaira?: boolean } = {},
): Promise<ReceiptRow[]> {
  const { organizationId: org, entityId, asAt: startOn } = input
  const rows = sql`
    select r.id, r.subscription_id, r.contact_id, s.project_id, r.amount, r.amount_ngn,
      r.currency, r.fx_rate, r.fx_rate_source, r.fx_rate_date::text as fx_rate_date,
      r.received_on,
      coalesce((select sum(a.amount) from receipt_allocations a
        join schedule_rows sr on sr.organization_id = a.organization_id and sr.id = a.schedule_row_id
        where a.organization_id = r.organization_id and a.receipt_id = r.id
          and a.moved_from_allocation_id is null and sr.kind = 'charge'), 0) as charges
    from receipts r
    join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
    where r.organization_id = ${org} and r.entity_id = ${entityId}
      and (r.kind = 'opening' or r.received_on <= ${startOn})
      and not exists (select 1 from receipt_reversals v
        where v.organization_id = r.organization_id and v.receipt_id = r.id
          and ${lagosDay('v.created_at')} <= ${startOn})
      and not exists (select 1 from refunds f
        join subscription_endings e on e.organization_id = f.organization_id and e.id = f.ending_id
        where f.organization_id = r.organization_id and f.subscription_id = r.subscription_id
          and e.ended_on <= ${startOn})`
  const columns = sql`id, subscription_id, contact_id, project_id, amount, amount_ngn, currency,
    fx_rate, fx_rate_source, fx_rate_date`
  const result = o.groupNaira
    ? await tx.execute<ReceiptRow>(sql`
        with held as (${rows})
        select ${columns}, charges::text as charges from held where currency <> 'NGN'
        union all
        select (array_agg(id order by id))[1], subscription_id, contact_id, project_id,
          sum(amount), sum(amount_ngn), currency, null, null, null,
          sum(least(charges, amount))::text
        from held where currency = 'NGN'
        group by subscription_id, contact_id, project_id, currency
        order by 2, 1`)
    : await tx.execute<ReceiptRow>(sql`
        with held as (${rows})
        select ${columns}, charges::text as charges from held
        order by subscription_id, received_on, id`)
  return result.rows
}

const fxOf = (rate: string | null, source: FxRateSource | null, date: string | null) =>
  rate && source && date ? ({ rate, source, date } satisfies LineFx) : null

type Sum = { dims: LineDims; currency: string; fx: LineFx | null; ngn: Decimal; amount: Decimal }

function add(map: Map<string, Sum>, key: string, base: Omit<Sum, 'ngn' | 'amount'>, l: DraftLine) {
  const sign = l.side === 'credit' ? 1 : -1
  const sum = map.get(key) ?? { ...base, ngn: new Decimal(0), amount: new Decimal(0) }
  sum.ngn = sum.ngn.plus(new Decimal(l.ngn).times(sign))
  sum.amount = sum.amount.plus(new Decimal(l.amount).times(sign))
  map.set(key, sum)
}

/** A credit when the sum is held, a debit when it is negative; nothing at zero. */
function toLine(kind: WorkedOutKind, s: Sum): WorkedOutLine | null {
  if (s.ngn.isZero() && s.amount.isZero()) return null
  const side = s.ngn.gte(0) ? 'credit' : 'debit'
  return {
    kind,
    target: { role: WORKED_OUT_ROLES[kind] },
    side,
    ngn: toMoneyString(s.ngn.abs()),
    currency: s.currency,
    amount: toMoneyString(s.amount.abs()),
    fx: s.currency === 'NGN' ? null : s.fx,
    dims: s.dims,
  }
}

function heldLines(rows: readonly ReceiptRow[]): WorkedOutLine[] {
  const held = new Map<string, Sum>()
  const charges = new Map<string, Sum>()
  for (const r of rows) {
    const split = splitOf(r)
    const dims = {
      projectId: r.project_id,
      subscriptionId: r.subscription_id,
      contactId: r.contact_id,
    }
    // NGN: one line per sale (and buyer); foreign: one per receipt, at its own rate.
    const key = r.currency === 'NGN' ? `${r.subscription_id}:${r.contact_id}` : r.id
    const base = { dims, currency: r.currency, fx: split.fx }
    const h = line({ role: 'contract_liability' }, 'credit', r.currency, split.held, split.fx, dims)
    const c = line(
      { role: 'buyer_charges_held' },
      'credit',
      r.currency,
      split.charges,
      split.fx,
      dims,
    )
    if (h) add(held, key, base, h)
    if (c) add(charges, key, base, c)
  }
  const lines = [
    ...[...held.values()].map((s) => toLine('buyer_money_held', s)),
    ...[...charges.values()].map((s) => toLine('buyer_charges_held', s)),
  ].filter((l): l is WorkedOutLine => l !== null)
  return lines
}

export type RefundRow = {
  id: string
  subscription_id: string
  contact_id: string
  project_id: string
  currency: string
  due: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  paid: string[]
}

async function refundsDue(tx: DbOrTx, input: AsAt): Promise<RefundRow[]> {
  const { organizationId: org, entityId, asAt: startOn } = input
  const result = await tx.execute<RefundRow>(sql`
    select f.id, f.subscription_id, s.contact_id, s.project_id, f.currency, f.due, f.fx_rate,
      s.fx_rate_source, s.fx_rate_date::text as fx_rate_date,
      coalesce((select array_agg(p.amount::text order by p.paid_on, p.id) from refund_payments p
        where p.organization_id = f.organization_id and p.refund_id = f.id
          and p.paid_on <= ${startOn}), '{}') as paid
    from refunds f
    join subscription_endings e on e.organization_id = f.organization_id and e.id = f.ending_id
    join subscriptions s on s.organization_id = f.organization_id and s.id = f.subscription_id
    where f.organization_id = ${org} and f.entity_id = ${entityId} and e.ended_on <= ${startOn}
    order by f.id
  `)
  return result.rows
}

/**
 * Each refund's due less its payments. The builders convert the due and each payment at the
 * refund's rate, each rounded once, so a foreign 2220 they leave part-paid can hold a kobo more
 * or less than the remainder converted at once. One line carries the remainder at the rate (so it
 * passes `journal_lines_amounts`); any kobo left over goes on a second 2220 line with the same
 * dims and a zero currency amount, the state the builders leave 2220 in, so later payments clear
 * both to exactly zero.
 */
export function refundLines(rows: readonly RefundRow[]): {
  lines: WorkedOutLine[]
  refunds: number
} {
  const lines: WorkedOutLine[] = []
  let refunds = 0
  for (const f of rows) {
    const fx = fxOf(f.fx_rate, f.fx_rate_source, f.fx_rate_date)
    const ngnOf = (amount: string | Decimal) =>
      new Decimal(fx ? atRate(new Decimal(amount).toFixed(), fx.rate) : amount)
    const paid = f.paid.reduce((t, p) => t.plus(p), new Decimal(0))
    const builders = f.paid.reduce((t, p) => t.minus(ngnOf(p)), ngnOf(f.due))
    const remaining = new Decimal(f.due).minus(paid)
    const remainingNgn = remaining.isNeg() ? ngnOf(remaining.abs()).negated() : ngnOf(remaining)
    const dims = {
      projectId: f.project_id,
      subscriptionId: f.subscription_id,
      contactId: f.contact_id,
    }
    const base = { dims, currency: f.currency, fx }
    const main = toLine('refunds_payable', { ...base, ngn: remainingNgn, amount: remaining })
    const residue = builders.minus(remainingNgn)
    const kobo = toLine('refunds_payable', { ...base, ngn: residue, amount: new Decimal(0) })
    if (main) lines.push(main)
    if (kobo) lines.push(kobo)
    if (main || kobo) refunds += 1
  }
  return { lines, refunds }
}

/**
 * The deliveries the opening balances count, as at `startOn` now: received on or before it and
 * not reversed on or before it. Frozen on the round at send (0068); a delivery recorded later is
 * never counted, whatever its day.
 */
export async function countedGrnIds(
  tx: DbOrTx,
  input: Omit<WorkedOutInput, 'countedGrnIds'>,
): Promise<string[]> {
  const result = await tx.execute<{ id: string }>(sql`
    select g.id from goods_receipts g
    where g.organization_id = ${input.organizationId} and g.entity_id = ${input.entityId}
      and g.received_on <= ${input.startOn}
      and (g.reversed_at is null or ${lagosDay('g.reversed_at')} > ${input.startOn})
    order by g.id
  `)
  return result.rows.map((r) => r.id)
}

type GrnRow = { vendor_id: string; project_id: string; value: string; deliveries: number }

/** What the counted deliveries accepted, per vendor and project (phases worth nothing left out). */
async function goodsNotBilled(
  tx: DbOrTx,
  input: Pick<WorkedOutInput, 'organizationId' | 'entityId' | 'countedGrnIds'>,
): Promise<GrnRow[]> {
  if (input.countedGrnIds.length === 0) return []
  const result = await tx.execute<GrnRow>(sql`
    with phases as (
      select g.id, g.vendor_id, g.project_id, sum(gl.value) as value
      from goods_receipts g
      join goods_receipt_lines gl on gl.organization_id = g.organization_id and gl.receipt_id = g.id
      join purchase_order_lines pl
        on pl.organization_id = gl.organization_id and pl.id = gl.purchase_order_line_id
      where g.organization_id = ${input.organizationId} and g.entity_id = ${input.entityId}
        and g.id = any(${uuidArray(input.countedGrnIds)})
      group by g.id, g.vendor_id, g.project_id, pl.phase_id
      having sum(gl.value) > 0
    )
    select vendor_id, project_id, sum(value)::text as value, count(distinct id)::int as deliveries
    from phases group by vendor_id, project_id
    order by vendor_id, project_id
  `)
  return result.rows
}

function grnLines(rows: readonly GrnRow[]): { lines: WorkedOutLine[]; deliveries: number } {
  const lines = rows
    .map((r) =>
      toLine('goods_not_billed', {
        dims: { projectId: r.project_id, contactId: r.vendor_id },
        currency: 'NGN',
        fx: null,
        ngn: new Decimal(r.value),
        amount: new Decimal(r.value),
      }),
    )
    .filter((l): l is WorkedOutLine => l !== null)
  return { lines, deliveries: rows.reduce((t, r) => t + r.deliveries, 0) }
}

/** The four worked-out lines as at the start date, in canonical order. */
export async function workedOutLines(tx: DbOrTx, input: WorkedOutInput): Promise<WorkedOutResult> {
  const at = { organizationId: input.organizationId, entityId: input.entityId, asAt: input.startOn }
  const held = heldLines(await heldReceipts(tx, at))
  const refunds = refundLines(await refundsDue(tx, at))
  const grns = grnLines(await goodsNotBilled(tx, input))
  const sales = (kind: WorkedOutKind) =>
    new Set(held.filter((l) => l.kind === kind).map((l) => l.dims.subscriptionId)).size
  return {
    lines: canonicalOrder([...held, ...refunds.lines, ...grns.lines]),
    counts: {
      buyer_money_held: sales('buyer_money_held'),
      buyer_charges_held: sales('buyer_charges_held'),
      refunds_payable: refunds.refunds,
      goods_not_billed: grns.deliveries,
    },
  }
}

/**
 * The same rules as at any day (the close checklist's sub-ledger side, Finance slice 6 plan §5):
 * buyer money and charges held, refunds payable, and what a set of deliveries accepted, each as
 * the lines the builders would leave on the control accounts. Openings ask at the start with the
 * counted deliveries; the checklist at a month-end with the deliveries posted by then.
 */
export async function workedOutAsAt(
  tx: DbOrTx,
  at: AsAt,
  grnIds: readonly string[],
): Promise<WorkedOutLine[]> {
  const held = heldLines(await heldReceipts(tx, at, { groupNaira: true }))
  const refunds = refundLines(await refundsDue(tx, at))
  const grns = grnLines(await goodsNotBilled(tx, { ...at, countedGrnIds: grnIds }))
  return [...held, ...refunds.lines, ...grns.lines]
}

/** The fields that make a line what it is, in a fixed order. */
function lineKey(l: WorkedOutLine): string[] {
  return [
    l.kind,
    l.currency,
    l.dims.subscriptionId ?? '',
    l.dims.contactId ?? '',
    l.dims.projectId ?? '',
    l.fx?.rate ?? '',
    l.fx?.source ?? '',
    l.fx?.date ?? '',
    l.side,
    l.ngn,
    l.amount,
  ]
}

const KIND_ORDER = Object.keys(WORKED_OUT_ROLES)

/** Sorted by kind (2200, 2210, 2220, 2120), then by what the line names: the same every time. */
export function canonicalOrder(lines: readonly WorkedOutLine[]): WorkedOutLine[] {
  return [...lines].sort((a, b) => {
    const byKind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
    if (byKind !== 0) return byKind
    const ka = lineKey(a).join('|')
    const kb = lineKey(b).join('|')
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
}

/** SHA-256 hex of the canonical lines: stored at send, compared by execute (0068). */
export function fingerprint(lines: readonly WorkedOutLine[]): string {
  const canonical = JSON.stringify(canonicalOrder(lines).map(lineKey))
  return createHash('sha256').update(canonical).digest('hex')
}
