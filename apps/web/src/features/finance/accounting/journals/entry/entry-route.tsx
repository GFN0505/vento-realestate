import { journalsRoute } from '../journals-route'
import { validateJournalsSearch } from '../journals-search'
import { EntryPage } from './entry-page'

/** `/finance/accounting/journals/<id>?page=`: one entry, its lines' page in the address. */
export function EntryRoute() {
  const { entryId } = journalsRoute.useParams()
  const raw = journalsRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const page = validateJournalsSearch(raw).page ?? 1
  if (!entryId) return null
  return <EntryPage key={entryId} id={entryId} page={page} entity={raw.entity} />
}
