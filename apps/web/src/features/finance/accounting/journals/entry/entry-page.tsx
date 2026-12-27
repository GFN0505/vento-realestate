import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ENTRY_NOT_FOUND } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon, BookOpenTextIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { ENTRY_LINES_PAGE_SIZE, entryQuery } from '../journals-queries'
import { JOURNALS_COPY } from '../journals-words'
import {
  lastJournalsList,
  useJournalsAddress,
  useReverseSheetAddress,
} from '../use-journals-address'
import { EntryHeader } from './entry-header'
import { EntryLines } from './entry-lines'
import { ENTRY_MENU_ID, EntryMenu } from './entry-menu'
import { EntryReversal } from './entry-reversal'
import { EntryWaiting } from './entry-waiting'
import { ReverseDoor } from './reverse-door'

type Props = {
  id: string
  page: number
  entity: string | undefined
  /** `?sheet=reverse`: the Reverse journal sheet is open. */
  reversing?: boolean
}

/**
 * A journal entry (detail archetype, `pattern`, needs-design: no board): the header with its
 * source, who posted it and *Balanced*, and ⋯ **Reverse journal** on a manual journal (slice 5);
 * a reversal waiting for approval; the reversal sentences; then its lines. Back returns to the
 * list as it was left.
 */
export function EntryPage({ id, page, entity, reversing = false }: Props) {
  const query = useQuery(entryQuery(id))
  // Another company's entry under this company's address isn't in these books.
  const elsewhere =
    query.data !== undefined && entity !== undefined && query.data.entityId !== entity
  const e = elsewhere ? undefined : query.data
  const address = useJournalsAddress()
  const lastPage = e ? Math.max(1, Math.ceil(e.lineCount / ENTRY_LINES_PAGE_SIZE)) : page
  useEffect(() => {
    if (page > lastPage) address.correctPage(lastPage)
  }, [page, lastPage, address])
  const reverse = useReverseSheetAddress()
  const canReverse = Boolean(e?.reversal?.canReverse && !e.reversal.waitingRequestId)
  // Kept once opened, so what was typed survives closing it.
  const [door, setDoor] = useState(false)
  if (reversing && canReverse && !door) setDoor(true)
  // Only an entry that can be reversed opens it; once open, a refusal that changes the entry
  // (a reversal now waiting) stays on the sheet until it's closed.
  const open = reversing && (canReverse || door)
  const [sent, setSent] = useState(false)
  // Cancel request: the banner leaves and ⋯ comes back once the entry is read again.
  const menuNext = useRef(false)
  useEffect(() => {
    if (!canReverse || !menuNext.current) return
    menuNext.current = false
    document.getElementById(ENTRY_MENU_ID)?.focus()
  }, [canReverse])
  usePageTitle(e ? `${e.number} · ${e.companyName}` : JOURNALS_COPY.entryTitle, {
    module: 'finance',
    recent: e !== undefined,
  })
  return (
    <div className="flex max-w-7xl flex-col gap-5 pb-6">
      <Link
        to="/finance/accounting/journals/{-$entryId}"
        params={{ entryId: undefined }}
        search={lastJournalsList(entity)}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {JOURNALS_COPY.title}
      </Link>
      {elsewhere || (query.isError && !e) ? (
        elsewhere || isNotFound(query.error) ? (
          <EmptyState icon={BookOpenTextIcon}>
            <h1 className="mb-1 font-heading font-semibold text-[17px] text-foreground">
              {JOURNALS_COPY.notFoundTitle}
            </h1>
            {ENTRY_NOT_FOUND}
          </EmptyState>
        ) : (
          <>
            <h1 className="sr-only">{JOURNALS_COPY.entryTitle}</h1>
            <LoadError
              message={JOURNALS_COPY.entryLoadError}
              retrying={query.isFetching}
              onRetry={() => void query.refetch()}
            />
          </>
        )
      ) : !e ? (
        <EntrySkeleton />
      ) : (
        <>
          <EntryHeader e={e} actions={<EntryMenu e={e} onReverse={reverse.open} />} />
          <EntryWaiting
            e={e}
            focus={sent}
            onCancelled={() => {
              setSent(false)
              menuNext.current = true
            }}
          />
          <EntryReversal e={e} />
          {door && (
            <ReverseDoor
              e={e}
              open={open}
              onClose={reverse.close}
              onSent={() => {
                setSent(true)
                reverse.close()
              }}
            />
          )}
          <EntryLines e={e} page={Math.min(page, lastPage)} onPage={address.page} />
        </>
      )}
    </div>
  )
}

function EntrySkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <h1 className="sr-only">{JOURNALS_COPY.entryTitle}</h1>
      <div aria-hidden className="contents">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-5 w-80 max-w-full" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <Skeleton className="h-64 rounded-lg" />
      </div>
    </div>
  )
}
