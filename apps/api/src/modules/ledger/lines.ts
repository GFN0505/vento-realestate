import { Decimal, type FxRateSource, type PostingRole, toMoneyString } from '@vento/shared'

// Journal lines as the builders write them (Finance slice 2 plan §2), before roles become
// accounts. Pure: no database. Amounts are decimal strings; every naira figure is rounded once,
// half up to the kobo (0056), from the currency amount at the line's own rate, so each line passes
// `journal_lines_amounts` as written. What that leaves over (a kobo per foreign line at most) goes
// to the `rounding` role on the short side; anything more is a builder bug and throws, which rolls
// the source back with it.

/** Where a line posts: a posting role, a company bank account's own ledger account, or an account
 * already known (a mirror copies its original's). */
export type LineTarget = { role: PostingRole } | { bank: string } | { accountId: string }

export type LineDims = {
  projectId?: string | null
  phaseId?: string | null
  subscriptionId?: string | null
  contactId?: string | null
  counterpartyEntityId?: string | null
  collectionAccountId?: string | null
}

export type LineFx = { rate: string; source: FxRateSource; date: string }

export type Side = 'debit' | 'credit'

export type DraftLine = {
  target: LineTarget
  side: Side
  /** The naira figure, above zero. */
  ngn: string
  currency: string
  /** The currency amount, unsigned (the side gives the sign); equals `ngn` for NGN. */
  amount: string
  fx: LineFx | null
  dims: LineDims
  memo?: string | null
}

/** A builder produced lines that can't balance by rounding alone. Never caught: it rolls back. */
export class LedgerBuildError extends Error {
  override name = 'LedgerBuildError'
}

/** Half up to the kobo, once: the line's own conversion. */
export function atRate(amount: string, rate: string): string {
  return toMoneyString(new Decimal(amount).times(rate))
}

/**
 * A line in `currency`: NGN as is; foreign at `fx`, naira rounded from the amount. A zero amount
 * gives no line (a receipt with no charges has no 2210 line).
 */
export function line(
  target: LineTarget,
  side: Side,
  currency: string,
  amount: string,
  fx: LineFx | null,
  dims: LineDims,
): DraftLine | null {
  if (new Decimal(amount).lte(0)) return null
  if (currency === 'NGN') return { target, side, ngn: amount, currency, amount, fx: null, dims }
  if (!fx) throw new LedgerBuildError(`A ${currency} line needs its rate`)
  return { target, side, ngn: atRate(amount, fx.rate), currency, amount, fx, dims }
}

/** An NGN line for a naira-only figure (FX difference, rounding). */
export function ngnLine(
  target: LineTarget,
  side: Side,
  ngn: string,
  dims: LineDims,
  memo: string | null = null,
): DraftLine | null {
  if (new Decimal(ngn).lte(0)) return null
  return { target, side, ngn, currency: 'NGN', amount: ngn, fx: null, dims, memo }
}

/**
 * A revaluation line (decision 0078): a foreign line with currency amount 0, carrying only the
 * naira the closing rate moves and the rate it was moved at. Null for a zero figure.
 */
export function revaluationLine(
  target: LineTarget,
  side: Side,
  currency: string,
  ngn: string,
  fx: LineFx,
  dims: LineDims,
): DraftLine | null {
  if (currency === 'NGN') throw new LedgerBuildError('A revaluation line is in a foreign currency')
  if (new Decimal(ngn).lte(0)) return null
  return { target, side, ngn, currency, amount: '0', fx, dims }
}

/** Throws unless debits equal credits exactly (no rounding line: revaluation, 0078). */
export function assertBalanced(lines: readonly DraftLine[]): void {
  const gap = imbalance(lines)
  if (!gap.isZero()) throw new LedgerBuildError(`Entry is ${gap.toFixed(2)} out of balance`)
}

/** Drops the lines a zero figure left out. */
export function present(lines: readonly (DraftLine | null)[]): DraftLine[] {
  return lines.filter((l): l is DraftLine => l !== null)
}

const sum = (lines: readonly DraftLine[], side: Side) =>
  lines.filter((l) => l.side === side).reduce((t, l) => t.plus(l.ngn), new Decimal(0))

/** Debits minus credits, in naira. */
export function imbalance(lines: readonly DraftLine[]): Decimal {
  return sum(lines, 'debit').minus(sum(lines, 'credit'))
}

/**
 * The one NGN line that balances `lines` exactly: debits above credits make it a credit (on FX,
 * a gain), below make it a debit (a loss). Null when they already balance.
 */
export function balancingLine(
  target: LineTarget,
  lines: readonly DraftLine[],
  dims: LineDims,
  memo: string,
): DraftLine | null {
  const gap = imbalance(lines)
  return ngnLine(target, gap.gt(0) ? 'credit' : 'debit', toMoneyString(gap.abs()), dims, memo)
}

/**
 * Throws unless the foreign lines net to zero in each currency. A naira difference between them
 * is exchange (7100); a currency difference is a builder bug that 7100 must never absorb.
 */
export function assertCurrencyBalanced(lines: readonly DraftLine[]): void {
  const net = new Map<string, Decimal>()
  for (const l of lines) {
    if (l.currency === 'NGN') continue
    const signed = l.side === 'debit' ? new Decimal(l.amount) : new Decimal(l.amount).negated()
    net.set(l.currency, (net.get(l.currency) ?? new Decimal(0)).plus(signed))
  }
  for (const [currency, gap] of net) {
    if (!gap.isZero()) {
      throw new LedgerBuildError(`Entry is ${currency} ${gap.toFixed(2)} out of balance`)
    }
  }
}

const KOBO = new Decimal('0.01')

/**
 * Balances the entry with one NGN line to the `rounding` role when its foreign lines round a
 * kobo or so apart (at most a kobo per foreign line). More than that, or any gap with no foreign
 * line, throws.
 */
export function withRounding(lines: readonly DraftLine[], dims: LineDims = {}): DraftLine[] {
  const gap = imbalance(lines)
  if (gap.isZero()) return [...lines]
  const foreign = lines.filter((l) => l.currency !== 'NGN').length
  if (gap.abs().gt(KOBO.times(foreign))) {
    throw new LedgerBuildError(`Entry is ${gap.toFixed(2)} out of balance`)
  }
  const fix = balancingLine({ role: 'rounding' }, lines, dims, 'Kobo rounding')
  return fix ? [...lines, fix] : [...lines]
}

/** A stored line, as `mirror` reads it back. */
export type StoredLine = {
  accountId: string
  debit: string
  credit: string
  currency: string
  currencyAmount: string
  fxRate: string | null
  fxRateSource: FxRateSource | null
  fxRateDate: string | null
  projectId: string | null
  phaseId: string | null
  subscriptionId: string | null
  contactId: string | null
  counterpartyEntityId: string | null
  collectionAccountId: string | null
  memo: string | null
}

/**
 * The reversal of an entry, line for line in its order: same account, dimensions, currency and
 * rate, the sides swapped. The original's accounts, never today's roles (0056's mirror guard).
 */
export function mirror(lines: readonly StoredLine[]): DraftLine[] {
  return lines.map((l) => {
    const wasDebit = new Decimal(l.debit).gt(0)
    return {
      target: { accountId: l.accountId },
      side: wasDebit ? 'credit' : 'debit',
      ngn: wasDebit ? l.debit : l.credit,
      currency: l.currency,
      amount: new Decimal(l.currencyAmount).abs().toFixed(2),
      fx:
        l.fxRate && l.fxRateSource && l.fxRateDate
          ? { rate: l.fxRate, source: l.fxRateSource, date: l.fxRateDate }
          : null,
      dims: {
        projectId: l.projectId,
        phaseId: l.phaseId,
        subscriptionId: l.subscriptionId,
        contactId: l.contactId,
        counterpartyEntityId: l.counterpartyEntityId,
        collectionAccountId: l.collectionAccountId,
      },
      memo: l.memo,
    }
  })
}

/** The signed currency amount stored on the line: debits positive, credits negative. */
export function signedAmount(l: DraftLine): string {
  const a = new Decimal(l.amount)
  if (a.isZero()) return '0.00'
  return (l.side === 'debit' ? a : a.negated()).toFixed(2)
}
