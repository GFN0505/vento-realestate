import { journalsRoute } from '../journals-route'
import { validateJournalsSearch } from '../journals-search'
import { EntryPage } from './entry-page'

/** `/finance/accounting/journals/<id>?page=`: one entry, its lines' page in the address. */
export function EntryRoute() {
  const { entryId } = journalsRoute.useParams()
  const raw = journalsRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateJournalsSearch(raw)
  if (!entryId) return null
  return (
    <EntryPage
      key={entryId}
      id={entryId}
      page={search.page ?? 1}
      entity={raw.entity}
      reversing={search.sheet === 'reverse'}
    />
  )
}
