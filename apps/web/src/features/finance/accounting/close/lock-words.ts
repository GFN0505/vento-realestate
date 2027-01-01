import {
  type CloseCheck,
  type CloseCheckKey,
  type CompanyLock,
  Decimal,
  type MonthSpan,
  moneyText,
  paidText,
} from '@vento/shared'

// The Lock sheet's words beyond the page's (Finance slice 6 fix pass).

/**
 * The span was locked while the sheet was open (by someone else, or by this lock whose answer was
 * lost): "October 2026 was just locked by Tunde Ola.", else "October 2026 is locked.".
 */
export function coveredText(c: CompanyLock, span: MonthSpan): string {
  const last = c.history[0]
  return last?.kind === 'locked' && last.through === c.lockedThrough
    ? `${span.label} was just locked by ${last.by}.`
    : `${span.label} is locked.`
}

/** "Lock December instead": the next month, only when asked for. */
export const lockInsteadText = (label: string): string => `${label} instead`

/** Before the month ends: "So far: 5 of 8". */
export const soFarText = (done: number, total: number): string => `So far: ${done} of ${total}`

/** The checks that compare a control account with its records: their rows are differences. */
const CONTROLS = new Set<CloseCheckKey>([
  'buyer_money',
  'refunds_payable',
  // Finance slice 8: 2100 per vendor against open bills.
  'trade_payables',
  'goods_not_billed',
  'construction_cost',
  // Finance slice 14: each bank account against its statement.
  'bank_statements',
])

/** A row's figure: "differs by ₦250,000.00" on a control check, else the amount as it leans. */
export function rowAmountText(check: CloseCheck, amount: string, currency?: string): string {
  // Foreign money (Unmatched money in, a pound bank account) in its own currency, never as naira.
  const money = (v: string) =>
    currency && currency !== 'NGN' ? paidText(v, currency) : moneyText(v, 'NGN')
  if (!CONTROLS.has(check.key)) return money(amount)
  return `differs by ${money(new Decimal(amount).abs().toFixed(2))}`
}

/** The keys whose state or amount moved between two looks at the list (marked "Changed"). */
export function changedKeys(
  before: readonly CloseCheck[],
  after: readonly CloseCheck[],
): Set<string> {
  const was = new Map(before.map((i) => [i.key, i]))
  return new Set(
    after
      .filter((i) => {
        const old = was.get(i.key)
        return !old || old.state !== i.state || old.amount !== i.amount
      })
      .map((i) => i.key),
  )
}

/** The checklist's collapsed done items: "5 done". */
export const doneItemsText = (n: number): string => `${n} done`
