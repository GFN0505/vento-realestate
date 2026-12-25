import { uuidParam } from '@vento/ui/lib/search-params'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { usePageTitle } from '@/features/shell/use-page-title'
import { BooksCompanies } from './books-companies'
import { booksRoute } from './books-route'
import { BOOKS_COPY } from './books-words'
import { CompanyBooks } from './company-books'

/**
 * Finance → Accounting → Books settings (`pattern`: settings archetype, plan §8, SCREENS row 175).
 * With All companies, one card per company in scope; with a company (the top bar's, or a member's
 * only one), its start date, VAT on costs, opening balances and catch-up.
 */
export function BooksPage() {
  usePageTitle(BOOKS_COPY.title, { module: 'finance' })
  const raw = booksRoute.useSearch() as { entity?: unknown }
  const picked = uuidParam(raw.entity)
  const current = useCurrentEntity()
  const chosen = picked ?? (current.locked ? current.entity?.id : undefined)
  if (chosen) return <CompanyBooks key={chosen} entityId={chosen} />
  return <BooksCompanies />
}
