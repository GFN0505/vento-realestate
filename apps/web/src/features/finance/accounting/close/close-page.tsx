import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useEffect, useRef } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { orpc } from '@/lib/orpc'
import { canEditBooks } from '../accounting-nav'
import { booksQuery } from '../books/books-queries'
import { BooksNotice } from '../books-notice'
import { CloseChecklist } from './close-checklist'
import { CLOSE_IDS, focusFirst } from './close-focus'
import { CloseHistory } from './close-history'
import { CloseNotes } from './close-notes'
import { closeChecklistQuery, closeCompanyQuery } from './close-queries'
import { type CloseSearch, throughOf } from './close-search'
import { CloseSheetsDoor } from './close-sheets-door'
import { CloseWaiting } from './close-waiting'
import { CLOSE_COPY, statusLine } from './close-words'
import { MonthCard } from './month-card'
import { useCloseAddress } from './use-close-address'

type Props = { entityId: string; search: CloseSearch }

/**
 * Finance → Accounting → Month locking, one company (board PeriodClose; plan §7): where the
 * lock stands, the month to lock with its worked-out checklist and **Lock November**, the two
 * notes, and every lock and reopen. Lock and Reopen open over it from the address.
 */
export function ClosePage({ entityId, search }: Props) {
  usePageTitle(CLOSE_COPY.title, { module: 'finance' })
  const queryClient = useQueryClient()
  const address = useCloseAddress()
  const canEdit = canEditBooks(useEffectiveAccess())
  const company = useQuery(closeCompanyQuery(entityId))
  const c = company.data
  const through = c ? throughOf(search, c) : null
  const started = c !== undefined && c.state !== 'not_started' && c.state !== 'sent'
  const checklist = useQuery({
    ...closeChecklistQuery(entityId, through ?? ''),
    enabled: started && through !== null,
  })
  // The books' own notice (not started, waiting, posting, stopped) reads the books' status.
  // Posting or stopped: the catch-up's counts come from Books settings' read.
  const catching = c?.state === 'posting' || c?.state === 'stopped'
  const books = useQuery({ ...booksQuery(entityId), enabled: catching })
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: orpc.accounting.close.key() })
  // Cancel request takes the banner away; focus goes to Reopen once the page has it back.
  const afterCancel = useRef(false)
  useEffect(() => {
    if (!afterCancel.current || c?.reopenWaiting) return
    afterCancel.current = false
    focusFirst('reopen', 'lock', 'history')
  }, [c?.reopenWaiting])
  // A view-only person who follows a Lock or Reopen link gets the page, and the address is tidied.
  const strip = !canEdit && search.sheet !== undefined
  const { clear } = address
  useEffect(() => {
    if (strip) clear()
  }, [strip, clear])
  const line = c ? statusLine(c) : null
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <PageHeader
        title={<span id={CLOSE_IDS.title}>{CLOSE_COPY.title}</span>}
        description={
          <span className={c ? 'flex flex-col' : 'invisible'}>
            <span className="font-medium text-foreground">{c?.companyName ?? 'Loading'}</span>
            {line && <span className="tabular-nums">{line}</span>}
          </span>
        }
      />
      {company.isError && !c ? (
        <LoadError
          message={CLOSE_COPY.loadError}
          onRetry={() => void company.refetch()}
          retrying={company.isFetching}
        />
      ) : !c ? (
        <CloseSkeleton />
      ) : (
        <>
          {c.state !== 'ready' && (!catching || books.data) && (
            <BooksNotice
              books={{
                entityId: c.entityId,
                companyName: c.companyName,
                state: c.state,
                ledgerStartOn: c.ledgerStartOn,
                lockedThrough: c.lockedThrough,
                catchUp: books.data?.catchUp ?? null,
              }}
              onSettled={refresh}
            />
          )}
          {c.reopenWaiting && (
            <CloseWaiting
              c={c}
              onCancelled={() => {
                afterCancel.current = true
                refresh()
              }}
            />
          )}
          {started && through && (
            <MonthCard
              c={c}
              through={through}
              checklist={checklist.data}
              checklistFailed={checklist.isError && !checklist.data}
              canEdit={canEdit}
              onThrough={address.through}
              onLock={() => address.open('lock')}
            />
          )}
          {started && through && <CloseChecklist query={checklist} />}
          {checklist.data && <CloseNotes checklist={checklist.data} />}
          {started && <CloseHistory c={c} onReopen={() => address.open('reopen')} />}
          {canEdit && (
            <CloseSheetsDoor
              c={c}
              checklist={checklist.data}
              sheet={search.sheet}
              onClose={address.close}
            />
          )}
        </>
      )}
    </div>
  )
}

/** The month card and three checklist rows, at their own height. */
function CloseSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-3.5 rounded-[12px] border bg-card p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
          <Skeleton className="h-10 w-36 rounded-md max-sm:hidden" />
        </div>
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
      <div className="flex flex-col divide-y rounded-[12px] border bg-card">
        {['a', 'b', 'c'].map((k) => (
          <div key={k} className="flex gap-3 px-4 py-3.5 sm:px-5">
            <Skeleton className="size-[18px] rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-48 max-w-full" />
              <Skeleton className="h-3 w-72 max-w-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
