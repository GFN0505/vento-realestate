import { CompanyPick, useAccountingCompany } from '../company-pick'
import { TbPage } from './tb-page'
import { tbRoute } from './tb-route'
import { validateTbSearch } from './tb-search'
import { TB_COPY } from './tb-words'

/** `/finance/accounting/trial-balance`: one company's, or Pick a company. */
export function TbMain() {
  const raw = tbRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateTbSearch(raw)
  const entityId = useAccountingCompany(raw.entity)
  if (!entityId) {
    return <CompanyPick title={TB_COPY.title} description={TB_COPY.pickCompany} />
  }
  return <TbPage key={entityId} entityId={entityId} search={search} />
}
