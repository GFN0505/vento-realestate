import {
  controlReasonNeededMessage,
  Decimal,
  MIN_JOURNAL_LINES,
  money,
  moneyText,
  notBalancedMessage,
  TOO_FEW_LINES_MESSAGE,
} from '@vento/shared'
import type { LineAccount } from '../../lines/line-accounts'
import { type LineValues, ngnOf } from '../../lines/line-values'
import { isBlank, type JournalLine, type JournalValues } from './journal-values'
import { incompleteLineText, JOURNAL_COPY } from './journal-words'

/*
 * The journal's balance as typed (plan §7 "Foot"): each line's naira, the totals and their
 * difference, the difference filled on a picked line, and why Send for approval is off. Exact
 * naira with Decimal: no automatic rounding line (owner Q7).
 */

/** An amount the server takes (the shared money rule, above zero), or null. */
function accepted(amount: string): string | null {
  const read = money.safeParse(amount)
  return read.success && read.data !== '0.00' ? read.data : null
}

/** The naira a line posts, or null until its amount (and a foreign line's rate) can be read. */
export function lineNgn(
  l: LineValues & Pick<JournalLine, 'fixed'>,
  account: LineAccount | undefined,
): Decimal | null {
  // The fixed clearing line posts what the server worked out (its rate, for a foreign line).
  if (l.fixed) return l.fixed.ngn ? new Decimal(l.fixed.ngn) : null
  const amount = accepted(l.amount)
  if (!amount) return null
  if (account?.currency) {
    const ngn = ngnOf(amount, l.fx.rate)
    return ngn ? new Decimal(ngn) : null
  }
  return new Decimal(amount)
}

export type Totals = { debits: string; credits: string; difference: string; balanced: boolean }

/** Debits, credits and their difference in naira; balanced once both sides agree above zero. */
export function totalsOf(
  lines: readonly (LineValues & Pick<JournalLine, 'fixed'>)[],
  accountOf: (id: string) => LineAccount | undefined,
): Totals {
  let debits = new Decimal(0)
  let credits = new Decimal(0)
  for (const l of lines) {
    const ngn = lineNgn(l, accountOf(l.accountId))
    if (!ngn) continue
    if (l.side === 'debit') debits = debits.plus(ngn)
    else credits = credits.plus(ngn)
  }
  const difference = debits.minus(credits).abs()
  return {
    debits: debits.toFixed(2),
    credits: credits.toFixed(2),
    difference: difference.toFixed(2),
    balanced: difference.isZero() && debits.gt(0),
  }
}

/**
 * Picking an account on a line with no amount, while the journal is out of balance, fills the
 * difference on the short side (plan §7). A foreign account's amount waits for its rate.
 */
export function fillOnPick(
  lines: readonly JournalLine[],
  key: string,
  account: LineAccount | undefined,
  accountOf: (id: string) => LineAccount | undefined,
): Partial<LineValues> {
  const line = lines.find((l) => l.key === key)
  if (!line || line.amount.trim() || !account || account.currency) return {}
  const t = totalsOf(
    lines.filter((l) => l.key !== key),
    accountOf,
  )
  if (t.difference === '0.00') return {}
  const side = new Decimal(t.debits).gt(t.credits) ? 'credit' : 'debit'
  return { side, amount: t.difference }
}

/** The first control line's account, whose name the reason field carries. */
export function controlAccount(
  v: JournalValues,
  accountOf: (id: string) => LineAccount | undefined,
): LineAccount | undefined {
  return v.lines.map((l) => accountOf(l.accountId)).find((a) => a?.control)
}

export type SendBlock = {
  message: string
  /** `reason`: the reason field says it; `unbalanced`: the difference in the foot says it. */
  kind: 'empty' | 'line' | 'few' | 'unbalanced' | 'reason'
}

/**
 * Why Send for approval is off, or null, in the order a person fixes them: nothing typed, too few
 * lines, the difference (the foot says it), a line that can't be read yet ("Line 3 needs an
 * amount": once the rest balance, it's what's left), then a reason on a control line.
 */
export function sendBlock(
  v: JournalValues,
  totals: Totals,
  accountOf: (id: string) => LineAccount | undefined,
): SendBlock | null {
  const typed = v.lines.map((l, i) => ({ l, position: i + 1 })).filter(({ l }) => !isBlank(l))
  if (typed.length === 0) return { message: JOURNAL_COPY.emptyBlock, kind: 'empty' }
  if (typed.length < MIN_JOURNAL_LINES) return { message: TOO_FEW_LINES_MESSAGE, kind: 'few' }
  if (!totals.balanced) {
    return { message: notBalancedMessage(moneyText(totals.difference, 'NGN')), kind: 'unbalanced' }
  }
  for (const { l, position } of typed) {
    // The fixed clearing line is complete by construction; the server checks it again.
    if (l.fixed) continue
    const account = accountOf(l.accountId)
    if (!l.accountId) return { message: incompleteLineText(position, 'account'), kind: 'line' }
    if (!accepted(l.amount))
      return { message: incompleteLineText(position, 'amount'), kind: 'line' }
    if (!lineNgn(l, account)) return { message: incompleteLineText(position, 'rate'), kind: 'line' }
  }
  const control = controlAccount(v, accountOf)
  if (control && v.reason.trim().length < 3) {
    return { message: controlReasonNeededMessage(control.name), kind: 'reason' }
  }
  return null
}
