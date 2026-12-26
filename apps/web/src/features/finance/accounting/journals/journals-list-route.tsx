import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { CompanyPick, useAccountingCompany } from '../company-pick'
import { JournalSheetDoor, useReturnFocus } from './journal-sheet-door'
import { JournalsPage } from './journals-page'
import { journalsListInput, journalsListQuery } from './journals-queries'
import { journalsRoute } from './journals-route'
import { validateJournalsSearch } from './journals-search'
import { JOURNALS_COPY } from './journals-words'

/**
 * `/finance/accounting/journals`: one company's list, or Pick a company under All companies. The
 * Manual journal sheet sits over either (⌘K New journal with no company picked asks for one), and
 * stays mounted as the page behind it changes to the draft's company.
 */
export function JournalsListRoute() {
  const raw = journalsRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = { ...validateJournalsSearch(raw), entity: raw.entity }
  const entityId = useAccountingCompany(raw.entity)
  // The list's own read (shared): the sheet needs the company's books.
  const books = useQuery({
    ...journalsListQuery(journalsListInput(entityId ?? '', search)),
    enabled: Boolean(entityId),
  }).data?.books
  // The sheet's chunk is fetched once a journal is first opened here, not on every visit.
  const [opened, setOpened] = useState(Boolean(search.journal))
  if (search.journal && !opened) setOpened(true)
  useReturnFocus(Boolean(search.journal))
  return (
    <>
      {entityId ? (
        <JournalsPage key={entityId} entityId={entityId} search={search} />
      ) : (
        <CompanyPick title={JOURNALS_COPY.title} description={JOURNALS_COPY.pickCompany} />
      )}
      {opened && (
        <JournalSheetDoor
          journal={search.journal}
          entityId={entityId}
          books={books?.entityId === entityId ? books : undefined}
        />
      )}
    </>
  )
}
