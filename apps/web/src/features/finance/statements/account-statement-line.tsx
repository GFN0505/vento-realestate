import { useQuery } from '@tanstack/react-query'
import type { LatestStatements } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { BalanceCheckLine } from './balance-check'
import { seesStatements } from './statement-access'
import { latestStatementsQuery } from './statement-queries'

type Latest = LatestStatements['items'][number]

/**
 * Each bank account's latest statement (the Bank accounts card, plan §7; slice 4's "Reconciled"
 * line): read after the cards so they never wait on it, and only with `finance.bank_import`.
 */
export function useLatestStatements(entityId: string | undefined) {
  const on = seesStatements(useEffectiveAccess())
  const read = useQuery({ ...latestStatementsQuery(entityId), enabled: on })
  const byAccount = new Map<string, Latest>()
  for (const item of read.data?.items ?? []) byAccount.set(item.collectionAccountId, item)
  return { on, of: (accountId: string) => byAccount.get(accountId) }
}

/** "Agrees with the bank · Statement to 31 Dec 2026", or "Differs by ₦45,000.00 · 6 lines to match". */
export function AccountStatementLine({ latest }: { latest: Latest | undefined }) {
  if (!latest) return null
  return (
    <BalanceCheckLine
      check={latest.balanceCheck}
      periodTo={latest.periodTo}
      className="mt-1 text-xs"
    />
  )
}
