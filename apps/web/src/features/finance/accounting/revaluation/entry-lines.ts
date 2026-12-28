import type { RevaluationPreview } from '@vento/shared'

export type EntryLine = { key: string; side: 'Dr' | 'Cr'; account: string; amount: string }

const isZero = (amount: string) => /^-?0(\.0+)?$/.test(amount)

/**
 * The entry a preview would post (plan §2 rule 6): one line per balance that moves, on its
 * account (debit when it goes up), then each currency's net to the offset account (7110, or 3200
 * for the start). Debits equal credits by construction; amounts stay the server's strings.
 */
export function entryLines(
  p: Pick<RevaluationPreview, 'units' | 'totals' | 'offsetAccount'>,
): EntryLine[] {
  const lines: EntryLine[] = p.units.flatMap((u) =>
    u.difference === null || isZero(u.difference)
      ? []
      : [
          {
            key: u.key,
            side: u.difference.startsWith('-') ? ('Cr' as const) : ('Dr' as const),
            account: u.accountLabel,
            amount: u.difference.replace(/^-/, ''),
          },
        ],
  )
  const many = p.totals.length > 1
  for (const t of p.totals) {
    if (isZero(t.net)) continue
    lines.push({
      key: `offset:${t.currency}`,
      // A gain on the balances is a credit to the offset, a loss a debit.
      side: t.net.startsWith('-') ? 'Dr' : 'Cr',
      account: many ? `${p.offsetAccount} · ${t.currency}` : p.offsetAccount,
      amount: t.net.replace(/^-/, ''),
    })
  }
  return lines
}
