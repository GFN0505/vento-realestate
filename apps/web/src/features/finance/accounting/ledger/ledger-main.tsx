import { CompanyPick, useAccountingCompany } from '../company-pick'
import { LedgerPage } from './ledger-page'
import { ledgerRoute } from './ledger-route'
import { validateLedgerSearch } from './ledger-search'
import { LEDGER_COPY } from './ledger-words'

/** `/finance/accounting/ledger`: one company's account ledger, or Pick a company. */
export function LedgerMain() {
  const raw = ledgerRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateLedgerSearch(raw)
  const entityId = useAccountingCompany(raw.entity)
  if (!entityId) {
    return <CompanyPick title={LEDGER_COPY.title} description={LEDGER_COPY.pickCompany} />
  }
  return <LedgerPage key={entityId} entityId={entityId} search={search} />
}
