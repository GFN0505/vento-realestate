import { CompanyPick, useAccountingCompany } from '../company-pick'
import { ClosePage } from './close-page'
import { closeRoute } from './close-route'
import { validateCloseSearch } from './close-search'
import { CLOSE_COPY } from './close-words'

/**
 * `/finance/accounting/month-locking`: one company's months, or Pick a company. (The All
 * companies overview takes the pick's place in the next PR.)
 */
export function CloseMain() {
  const raw = closeRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const entityId = useAccountingCompany(raw.entity)
  if (!entityId) {
    return <CompanyPick title={CLOSE_COPY.title} description={CLOSE_COPY.pickCompany} />
  }
  return <ClosePage key={entityId} entityId={entityId} search={validateCloseSearch(raw)} />
}
