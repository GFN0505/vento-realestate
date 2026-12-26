import { useQuery } from '@tanstack/react-query'
import { DRAFTS_EMPTY } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Clock3Icon, NotebookPenIcon, PlusIcon } from 'lucide-react'
import { useEffect } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { DraftsCards } from './drafts-cards'
import { DraftsTable } from './drafts-table'
import { DRAFTS_PAGE_SIZE, draftsListQuery } from './journals-queries'
import { JournalsSkeleton } from './journals-skeleton'
import { JOURNALS_COPY } from './journals-words'
import type { useJournalsAddress } from './use-journals-address'

type Props = {
  entityId: string
  status: 'draft' | 'sent'
  page: number
  phone: boolean
  /** Accounting create: the empty Drafts chip offers New journal. */
  canDraft: boolean
  address: ReturnType<typeof useJournalsAddress>
  /** Opens the sheet: a draft, or `new`. */
  onOpen: (journal: string) => void
}

/**
 * The Drafts and Waiting for approval chips (plan §7, owner Q9): newest change first, 50 a page,
 * with the list's loading, empty and Try again states.
 */
export function DraftsView({ entityId, status, page, phone, canDraft, address, onOpen }: Props) {
  const list = useQuery(draftsListQuery(entityId, status, page))
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && page > 1) address.correctPage(1)
  }, [pastEnd, page, address])
  const sent = status === 'sent'
  return (
    <div
      aria-busy={list.isFetching || undefined}
      className={cn(
        'flex flex-col gap-4 transition-opacity duration-150',
        list.isPlaceholderData && list.isFetching && 'opacity-60',
      )}
    >
      {list.isError && !data ? (
        <LoadError
          message={JOURNALS_COPY.draftsLoadError}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : !data || pastEnd ? (
        <JournalsSkeleton phone={phone} />
      ) : data.items.length === 0 ? (
        sent ? (
          <EmptyState icon={Clock3Icon}>{JOURNALS_COPY.waitingEmpty}</EmptyState>
        ) : (
          <EmptyState
            icon={NotebookPenIcon}
            action={
              canDraft && (
                <Button onClick={() => onOpen('new')} className="max-md:h-11">
                  <PlusIcon aria-hidden />
                  {JOURNALS_COPY.newJournal}
                </Button>
              )
            }
          >
            {DRAFTS_EMPTY}
          </EmptyState>
        )
      ) : phone ? (
        <DraftsCards rows={data.items} sent={sent} onOpen={onOpen} />
      ) : (
        <DraftsTable rows={data.items} sent={sent} onOpen={onOpen} />
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={DRAFTS_PAGE_SIZE}
          total={data.total}
          onPage={address.page}
        />
      )}
    </div>
  )
}
