import { CompanyPick, useAccountingCompany } from '../company-pick'
import { RevaluationPage } from './revaluation-page'
import { revaluationRoute } from './revaluation-route'
import { REVALUATION_COPY } from './revaluation-words'

/**
 * `/finance/accounting/revaluation`: one company's revaluation, or with All companies the
 * company picker (owner Q9: each company is revalued on its own page).
 */
export function RevaluationMain() {
  const raw = revaluationRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const entityId = useAccountingCompany(raw.entity)
  if (!entityId) {
    return <CompanyPick title={REVALUATION_COPY.title} description={REVALUATION_COPY.pick} />
  }
  return <RevaluationPage key={entityId} entityId={entityId} />
}
