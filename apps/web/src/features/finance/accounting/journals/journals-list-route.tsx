import { CompanyPick, useAccountingCompany } from '../company-pick'
import { JournalsPage } from './journals-page'
import { journalsRoute } from './journals-route'
import { validateJournalsSearch } from './journals-search'
import { JOURNALS_COPY } from './journals-words'

/** `/finance/accounting/journals`: one company's list, or Pick a company under All companies. */
export function JournalsListRoute() {
  const raw = journalsRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = { ...validateJournalsSearch(raw), entity: raw.entity }
  const entityId = useAccountingCompany(raw.entity)
  if (!entityId) {
    return <CompanyPick title={JOURNALS_COPY.title} description={JOURNALS_COPY.pickCompany} />
  }
  return <JournalsPage key={entityId} entityId={entityId} search={search} />
}
