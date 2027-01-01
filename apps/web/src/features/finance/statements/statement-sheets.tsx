import { useQuery } from '@tanstack/react-query'
import type { StatementDetail, StatementTab } from '@vento/shared'
import { LineSheets } from './line-sheets'
import { statementLinesQuery } from './statement-queries'
import { validateStatementSearch } from './statement-search'
import { type StatementAddress, statementRoute } from './use-statement-address'

type Props = {
  detail: StatementDetail
  tab: StatementTab
  page: number | undefined
  canMatch: boolean
  canItem: boolean
  address: StatementAddress
}

/** The matching page's sheets: the open line is the one on the tab's page as read. */
export function StatementSheets({ detail, tab, page, canMatch, canItem, address }: Props) {
  const search = validateStatementSearch(statementRoute.useSearch() as Record<string, unknown>)
  const lines = useQuery(statementLinesQuery(detail.statement.id, tab, page))
  const s = detail.statement
  return (
    <LineSheets
      line={lines.data?.items.find((l) => l.id === search.line)}
      ready={lines.data !== undefined}
      account={s.account.label}
      companyId={s.account.company.id}
      canMatch={canMatch}
      canItem={canItem}
      search={search}
      address={address}
    />
  )
}
