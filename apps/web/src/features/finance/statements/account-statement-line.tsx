import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { LatestStatements } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { BalanceCheckLine } from './balance-check'
import { seesStatements } from './statement-access'
import { preloadStatementPage } from './statement-doors'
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

/**
 * Under the account: "Differs by ₦45,000.00 · Statement to 1 Jan 2027 · …", with **Open
 * statement** to its matching page.
 */
export function AccountStatementLine({ latest }: { latest: Latest | undefined }) {
  if (!latest) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pr-4 pb-3 pl-4 sm:pl-5">
      <BalanceCheckLine
        check={latest.balanceCheck}
        periodTo={latest.periodTo}
        className="text-xs"
      />
      <Link
        to="/finance/bank-accounts/statements/$statementId"
        params={{ statementId: latest.statementId }}
        search={(prev) => ({ entity: prev.entity })}
        onPointerEnter={preloadStatementPage}
        onFocus={preloadStatementPage}
        className="inline-flex min-h-11 items-center rounded-sm font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0"
      >
        Open statement
      </Link>
    </div>
  )
}
