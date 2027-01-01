import { useQuery } from '@tanstack/react-query'
import { continuityWords, type StatementDetail, type StatementTab } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { FileSearchIcon, TriangleAlertIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { BackToAccounts } from './back-link'
import { BalanceCheckLine } from './balance-check'
import { ConfirmExactButton, ConfirmExactNotes } from './confirm-exact'
import { importsStatements, recordsBankItems } from './statement-access'
import { StatementMenu } from './statement-menu'
import { statementQuery } from './statement-queries'
import { validateStatementSearch } from './statement-search'
import { StatementSheets } from './statement-sheets'
import { StatementTabLines } from './statement-tab-lines'
import { StatementTabs } from './statement-tabs'
import { STATEMENT_COPY, statementLine } from './statement-words'
import { useConfirmExact } from './use-confirm-exact'
import { statementRoute, useStatementAddress } from './use-statement-address'

/**
 * A bank statement's matching page (boards PaymentMatching, MatchingMobile, manual mode; plan
 * §7): the statement in one line with its balance check, the tabs *Exact* · *Check* ·
 * *Unmatched* · *Debits* · *Done*, each tab's lines, and **Confirm all exact matches**. Each line
 * opens its sheet; Not buyer money and a clearing journal open over it.
 */
export function StatementPage() {
  usePageTitle(STATEMENT_COPY.pageTitle, { module: 'finance', recent: false })
  const { statementId } = statementRoute.useParams()
  const search = validateStatementSearch(statementRoute.useSearch() as Record<string, unknown>)
  const read = useQuery(statementQuery(statementId))
  const d = read.data
  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <BackToAccounts />
      {d ? (
        <Loaded detail={d} tab={search.tab ?? 'exact'} page={search.page} />
      ) : read.isError && isNotFound(read.error) ? (
        <EmptyState icon={FileSearchIcon}>{STATEMENT_COPY.gone}</EmptyState>
      ) : read.isError ? (
        <LoadError
          message={STATEMENT_COPY.loadError}
          retrying={read.isFetching}
          onRetry={() => void read.refetch()}
        />
      ) : (
        <HeaderSkeleton />
      )}
    </div>
  )
}

function Loaded({
  detail,
  tab,
  page,
}: {
  detail: StatementDetail
  tab: StatementTab
  page: number | undefined
}) {
  const access = useEffectiveAccess()
  const address = useStatementAddress()
  const canMatch = importsStatements(access)
  const bulk = useConfirmExact(detail.statement.id)
  const s = detail.statement
  const c = detail.continuity
  return (
    <>
      <PageHeader
        className="max-md:[&>div:first-child]:w-full"
        title={STATEMENT_COPY.pageTitle}
        // On a phone ⋯ sits in the title row; the bulk button is the bottom bar.
        badge={
          canMatch ? (
            <span className="ml-auto md:hidden">
              <StatementMenu detail={detail} />
            </span>
          ) : undefined
        }
        description={
          <span className="flex flex-col gap-1.5">
            <span className="tabular-nums">{statementLine(s)}</span>
            <BalanceCheckLine check={detail.balanceCheck} periodTo={s.periodTo} />
          </span>
        }
        actions={
          <span className="flex items-center gap-2">
            {canMatch && <ConfirmExactButton bulk={bulk} exact={detail.exact} />}
            {canMatch && (
              <span className="max-md:hidden">
                <StatementMenu detail={detail} />
              </span>
            )}
          </span>
        }
      />
      {c && (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>
            {continuityWords(c.opening, c.lastClosing, c.lastPeriodTo, s.account.currency)}
          </AlertDescription>
        </Alert>
      )}
      <ConfirmExactNotes bulk={bulk} />
      <StatementTabs counts={detail.counts} tab={tab} onTab={address.tab} />
      <StatementTabLines
        statementId={s.id}
        tab={tab}
        page={page}
        canMatch={canMatch}
        canItem={recordsBankItems(access)}
        address={address}
        counts={detail.counts}
      />
      <StatementSheets
        detail={detail}
        tab={tab}
        page={page}
        canMatch={canMatch}
        canItem={recordsBankItems(access)}
        address={address}
      />
    </>
  )
}

function HeaderSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-64 w-full rounded-[10px]" />
    </div>
  )
}
