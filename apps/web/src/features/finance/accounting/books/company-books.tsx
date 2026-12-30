import { useQuery } from '@tanstack/react-query'
import type { BooksRow } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import type { ReactNode } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { canEditBooks } from '../accounting-nav'
import { booksQuery, openingsQuery } from './books-queries'
import { BooksSettingsForm } from './books-settings-form'
import { BOOKS_COPY } from './books-words'
import { CatchUpBanner } from './catch-up-banner'
import { OpeningCard } from './opening-card'
import { useBooksForm } from './use-books-form'

/** One company's books: the catch-up, the settings, and the opening balances card. */
export function CompanyBooks({ entityId }: { entityId: string }) {
  const books = useQuery(booksQuery(entityId))
  const b = books.data
  if (books.isError && !b) {
    return (
      <Frame description={null}>
        <LoadError
          message={BOOKS_COPY.loadError}
          onRetry={() => void books.refetch()}
          retrying={books.isFetching}
        />
      </Frame>
    )
  }
  if (!b) {
    return (
      <Frame description={<Skeleton className="h-4 w-48" />}>
        <BooksSkeleton />
      </Frame>
    )
  }
  return <Loaded b={b} />
}

function Loaded({ b }: { b: BooksRow }) {
  const access = useEffectiveAccess()
  const canEdit = canEditBooks(access)
  const bills = access.features.has('finance.vendor_bills')
  const round = useQuery(openingsQuery(b.entityId))
  const form = useBooksForm(b)
  // "Start opening balances" saves what's unsaved first (a pre-filled start, a VAT change): one
  // click, not two, and no toast as the page moves on.
  const beforeOpen = async () => {
    if (!canEdit || !form.dirty) return true
    return (await form.save({ quiet: true })) !== null
  }
  return (
    <Frame description={b.companyName}>
      {!canEdit && <ReadOnlyNote>{BOOKS_COPY.readOnly}</ReadOnlyNote>}
      {b.state === 'started' && <CatchUpBanner b={b} canEdit={canEdit} />}
      <BooksSettingsForm b={b} form={form} canEdit={canEdit} bills={bills} />
      <OpeningCard entityId={b.entityId} round={round} canEdit={canEdit} beforeOpen={beforeOpen} />
    </Frame>
  )
}

function Frame({ description, children }: { description: ReactNode; children: ReactNode }) {
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <PageHeader title={BOOKS_COPY.title} description={description} />
      {children}
    </div>
  )
}

/** The settings card and the opening card in their final shape, so nothing moves on arrival. */
function BooksSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="divide-y rounded-[12px] border bg-card">
        {[0, 1].map((i) => (
          <div key={i} className="grid gap-3 px-4 py-4 sm:px-5 md:grid-cols-[15rem_1fr] md:gap-6">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-3 w-56 max-w-full" />
            </div>
            <Skeleton className="h-11 w-full md:max-w-56" />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-4 rounded-[12px] border bg-card px-4 py-4 sm:px-5">
        <Skeleton className="size-10 rounded-xl max-sm:hidden" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-40 max-sm:hidden" />
      </div>
    </div>
  )
}
