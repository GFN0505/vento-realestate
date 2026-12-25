import type { AccountLedger, AccountLine } from '@vento/shared'
import { yearRollBefore } from './ledger-words'

/*
 * What a page shows, in order (plan §7): "Balance brought forward" (the server's, the balance
 * after the line before the page) heading every page after the first, then the lines, with a
 * quiet marker where the financial year rolled (decision 0072: no line of its own, the balance
 * just starts again), also between the line before the page and its first line.
 */

export type LedgerRow =
  | { kind: 'forward'; amount: string }
  | { kind: 'roll'; key: string; start: string }
  | { kind: 'line'; line: AccountLine }

export function ledgerRows(data: AccountLedger, fyStartMonth: number): LedgerRow[] {
  if (data.items.length === 0) return []
  const rows: LedgerRow[] = []
  const forward = data.broughtForward
  let before = forward ? forward.balance.ngn : data.opening.ngn
  let previousDay = forward ? forward.entryDate : data.from
  if (forward) rows.push({ kind: 'forward', amount: forward.balance.ngn })
  for (const line of data.items) {
    const start = yearRollBefore(line, before, previousDay, fyStartMonth)
    if (start) rows.push({ kind: 'roll', key: `roll-${line.lineId}`, start })
    rows.push({ kind: 'line', line })
    before = line.balance.ngn
    previousDay = line.entryDate
  }
  return rows
}
