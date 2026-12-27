import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { lagosDay } from '../../openings/sql'
import { type WorkedOutLine, workedOutAsAt } from '../../openings/worked-out'

// The records' side of the control checks (Finance slice 6 plan §5 "Sub-ledger side"): the
// openings' own worked-out rules (openings/worked-out.ts), asked as at a month-end, give what
// 2200, 2210, 2220 and 2120 should hold; deliveries give 1420's goods-received movements since the
// start. Deliveries count on their **entry date**: covered by the opening balances (the start), or
// the day their entry posted (a late one the first open day), so a delivery moved past a locked
// month is never a difference. Reversals likewise count on their entry's date.

export type Delivery = {
  id: string
  reference: string
  vendorId: string
  projectId: string
  receivedOn: string
  /** What the builders post: each phase's accepted value, phases worth nothing left out. */
  value: string
  covered: boolean
  /** The received entry's date and id (null: covered, or not posted yet). */
  postedOn: string | null
  entryId: string | null
  /**
   * The reversal entry's date, or for a reversal covered by the openings (on or before the start)
   * its Lagos day; null when not reversed, or not posted yet.
   */
  reversedOn: string | null
}

/** Every delivery of the company with a received posting (or covered), as the ledger has it. */
export async function deliveries(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<Delivery[]> {
  const result = await tx.execute<{
    id: string
    reference: string
    vendor_id: string
    project_id: string
    received_on: string
    value: string
    covered: boolean
    posted_on: string | null
    entry_id: string | null
    reversed_on: string | null
  }>(sql`
    with phases as (
      select gl.receipt_id, sum(gl.value) as value
      from goods_receipts g
      join goods_receipt_lines gl on gl.organization_id = g.organization_id and gl.receipt_id = g.id
      join purchase_order_lines pl
        on pl.organization_id = gl.organization_id and pl.id = gl.purchase_order_line_id
      where g.organization_id = ${organizationId} and g.entity_id = ${entityId}
      group by gl.receipt_id, pl.phase_id
      having sum(gl.value) > 0
    )
    select g.id, g.reference, g.vendor_id, g.project_id, g.received_on::text,
      coalesce((select sum(p.value) from phases p where p.receipt_id = g.id), 0)::text as value,
      rl.outcome = 'covered' as covered, re.entry_date::text as posted_on, rl.entry_id,
      case when vl.outcome = 'covered' then ${lagosDay('g.reversed_at')}
        else ve.entry_date end::text as reversed_on
    from goods_receipts g
    join posting_links rl on rl.organization_id = g.organization_id and rl.source_type = 'grn'
      and rl.source_id = g.id and rl.event = 'received'
    left join journal_entries re on re.organization_id = rl.organization_id and re.id = rl.entry_id
    left join posting_links vl on vl.organization_id = g.organization_id and vl.source_type = 'grn'
      and vl.source_id = g.id and vl.event in ('reversed', 'reversed_covered')
      and vl.outcome in ('posted', 'covered')
    left join journal_entries ve on ve.organization_id = vl.organization_id and ve.id = vl.entry_id
    where g.organization_id = ${organizationId} and g.entity_id = ${entityId}
      and rl.outcome in ('posted', 'covered')
    order by g.id`)
  return result.rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    vendorId: r.vendor_id,
    projectId: r.project_id,
    receivedOn: r.received_on,
    value: r.value,
    covered: r.covered,
    postedOn: r.posted_on,
    entryId: r.entry_id,
    reversedOn: r.reversed_on,
  }))
}

/** Whether the delivery sits on 2120 as at `through`. */
export function onGrniAt(d: Delivery, through: string): boolean {
  const received = d.covered || (d.postedOn !== null && d.postedOn <= through)
  const reversed = d.reversedOn !== null && d.reversedOn <= through
  return received && !reversed
}

export type ControlRecords = {
  /** Per subscription: 2200 and 2210 as their builders would leave them (credit positive). */
  held: Map<string, Decimal>
  charges: Map<string, Decimal>
  /** Per subscription (one refund per sale): 2220. */
  refunds: Map<string, Decimal>
  /** Per `vendor:project`: 2120. */
  goods: Map<string, Decimal>
}

const signed = (l: WorkedOutLine) => new Decimal(l.ngn).times(l.side === 'credit' ? 1 : -1)

function addTo(map: Map<string, Decimal>, key: string, amount: Decimal) {
  map.set(key, (map.get(key) ?? new Decimal(0)).plus(amount))
}

/** What the control accounts should hold as at `through`, by the openings' rules. */
export async function controlRecords(
  tx: DbOrTx,
  at: { organizationId: string; entityId: string; asAt: string },
  ds: readonly Delivery[],
): Promise<ControlRecords> {
  // 2120 from the deliveries already read: each one on GRNI at the day, at the value the
  // builders post (the same phases rule as the openings' goods-not-billed query), so the openings'
  // query isn't asked again with every delivery's id.
  const lines = await workedOutAsAt(tx, at, [])
  const out: ControlRecords = {
    held: new Map(),
    charges: new Map(),
    refunds: new Map(),
    goods: new Map(),
  }
  for (const l of lines) {
    const sale = l.dims.subscriptionId ?? ''
    if (l.kind === 'buyer_money_held') addTo(out.held, sale, signed(l))
    else if (l.kind === 'buyer_charges_held') addTo(out.charges, sale, signed(l))
    else if (l.kind === 'refunds_payable') addTo(out.refunds, sale, signed(l))
    else addTo(out.goods, `${l.dims.contactId ?? ''}:${l.dims.projectId ?? ''}`, signed(l))
  }
  for (const d of ds) {
    if (onGrniAt(d, at.asAt)) addTo(out.goods, `${d.vendorId}:${d.projectId}`, new Decimal(d.value))
  }
  return out
}

/**
 * Projects' actual cost from deliveries, per project, moved since the start and as at `through`
 * (debit positive): each delivery posted after the start, less each reversal posted after it.
 * Covered deliveries sit in the opening 1420 the accountant typed, so they never count here.
 */
export function constructionSinceStart(
  ds: readonly Delivery[],
  startOn: string,
  through: string,
): Map<string, Decimal> {
  const out = new Map<string, Decimal>()
  const inRange = (day: string | null) => day !== null && day > startOn && day <= through
  for (const d of ds) {
    if (!d.covered && inRange(d.postedOn)) addTo(out, d.projectId, new Decimal(d.value))
    if (inRange(d.reversedOn)) addTo(out, d.projectId, new Decimal(d.value).negated())
  }
  return out
}
