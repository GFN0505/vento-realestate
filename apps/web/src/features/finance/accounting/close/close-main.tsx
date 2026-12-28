import { useAccountingCompany } from '../company-pick'
import { CloseOverview } from './close-overview'
import { ClosePage } from './close-page'
import { closeRoute } from './close-route'
import { validateCloseSearch } from './close-search'

/**
 * `/finance/accounting/month-locking`: one company's months, or with All companies the overview
 * of every company in scope, with Lock many.
 */
export function CloseMain() {
  const raw = closeRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const entityId = useAccountingCompany(raw.entity)
  const search = validateCloseSearch(raw)
  if (!entityId) return <CloseOverview search={search} />
  return <ClosePage key={entityId} entityId={entityId} search={search} />
}
