import { Decimal, toMoneyString } from '../common/decimal'
import { type AllocatableRow, type AllocationLine, allocationOrder } from './allocate'

// Money one buyer sent that may reach several of their sales (Finance slice 12 plan §2 rule 6,
// decision 0089): a transfer to the buyer's own virtual account is spread over every live unpaid
// row of the buyer's open naira sales in the company, in one order: oldest due first, then
// deposit, charges and instalments, then schedule position, then sale number. Each sale the
// money reaches gets one receipt with its lines. What's left after every row is credit on the
// last sale reached; when nothing was owed anywhere it all goes on the newest sale. Exact to the
// kobo: the receipts always add up to the amount.

export type SaleRows = { id: string; number: number; rows: readonly AllocatableRow[] }

export type SaleReceipt = {
  subscriptionId: string
  /** What this receipt is for: its lines plus its credit. */
  amount: string
  lines: AllocationLine[]
  credit: string
}

export type AcrossAllocation = { receipts: SaleReceipt[] }

type Ranked = { sale: SaleRows; row: AllocatableRow }

function byOrder(a: Ranked, b: Ranked): number {
  return allocationOrder(a.row, b.row) || a.sale.number - b.sale.number
}

/** Spreads `amount` over `sales` (the buyer's open sales); an empty list gets no receipts. */
export function allocateAcross(sales: readonly SaleRows[], amount: string): AcrossAllocation {
  if (sales.length === 0) return { receipts: [] }
  let left = new Decimal(amount)
  const reached = new Map<string, { lines: AllocationLine[]; credit: Decimal }>()
  const ranked: Ranked[] = sales
    .flatMap((sale) => sale.rows.filter((r) => !r.voided).map((row) => ({ sale, row })))
    .sort(byOrder)
  let last: string | null = null
  for (const { sale, row } of ranked) {
    if (left.lte(0)) break
    const owing = new Decimal(row.amount).minus(row.paid)
    if (owing.lte(0)) continue
    const take = Decimal.min(owing, left)
    left = left.minus(take)
    const entry = reached.get(sale.id) ?? { lines: [], credit: new Decimal(0) }
    entry.lines.push({
      scheduleRowId: row.id,
      label: row.label,
      dueOn: row.dueOn,
      amount: toMoneyString(take),
      leftAfter: toMoneyString(owing.minus(take)),
    })
    reached.set(sale.id, entry)
    last = sale.id
  }
  if (left.gt(0)) {
    const target = last ?? sales.reduce((a, b) => (b.number > a.number ? b : a)).id
    const entry = reached.get(target) ?? { lines: [], credit: new Decimal(0) }
    entry.credit = entry.credit.plus(left)
    reached.set(target, entry)
  }
  return {
    receipts: [...reached].map(([subscriptionId, e]) => ({
      subscriptionId,
      amount: toMoneyString(e.lines.reduce((s, l) => s.plus(l.amount), e.credit)),
      lines: e.lines,
      credit: toMoneyString(e.credit),
    })),
  }
}
