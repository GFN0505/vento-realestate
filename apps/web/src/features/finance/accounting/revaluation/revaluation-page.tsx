import { useQuery, useQueryClient } from '@tanstack/react-query'
import { revaluationArchivedMessage } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { orpc } from '@/lib/orpc'
import { useReturnFocus } from '@/lib/use-return-focus'
import { canAddFxRates } from '../accounting-nav'
import { booksQuery } from '../books/books-queries'
import { BooksNotice } from '../books-notice'
import { DateSelect, DateSelectSkeleton } from './date-select'
import { PostedRuns } from './posted-runs'
import { refusalText } from './preview-refusal'
import { POST_ID } from './revaluation-footer'
import { NothingYet } from './revaluation-nothing-yet'
import { RevaluationPreviewView } from './revaluation-preview'
import { revaluationCompanyQuery, revaluationPreviewQuery } from './revaluation-queries'
import { revaluationRoute } from './revaluation-route'
import { picksOf, validateRevaluationSearch } from './revaluation-search'
import { loadRevaluationSheets, RevaluationSheetsDoor } from './revaluation-sheets-door'
import { RevaluationSkeleton } from './revaluation-skeleton'
import { lastRevaluedText, REVALUATION_COPY } from './revaluation-words'
import { useRevaluationAddress } from './use-revaluation-address'
import { useRevaluationDate } from './use-revaluation-date'
import { useRevaluationFollowUps } from './use-revaluation-follow-ups'

const warm = () => void loadRevaluationSheets().catch(() => {})

/**
 * Finance → Accounting → Revaluation, one company (no board: the FX rates table and Month
 * locking's card and footer; plan §7): the date, its closing rates, every foreign balance with
 * what it moves, **Post revaluation** (confirmed in a sheet frozen on what it showed), and the
 * company's posted runs. Sheets open from the address, so Back closes them.
 */
export function RevaluationPage({ entityId }: { entityId: string }) {
  usePageTitle(REVALUATION_COPY.title, { module: 'finance' })
  const queryClient = useQueryClient()
  const search = validateRevaluationSearch(revaluationRoute.useSearch() as Record<string, unknown>)
  const canCreate = canAddFxRates(useEffectiveAccess())
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useRevaluationAddress()
  const company = useQuery(revaluationCompanyQuery(entityId))
  const c = company.data
  const on = useRevaluationDate(search, c)
  const ready = c?.state === 'ready'
  const picks = picksOf(search)
  const preview = useQuery({
    ...revaluationPreviewQuery({ entityId, on: on ?? '', rates: picks }),
    enabled: ready && on !== null,
  })
  // The books' own notice (not started, waiting, posting, stopped) reads the books' status.
  const catching = c?.state === 'posting' || c?.state === 'stopped'
  const books = useQuery({ ...booksQuery(entityId), enabled: catching })
  // `revaluation_changed`: said above the fresh figures until the date or a rate changes.
  const [changedAt, setChangedAt] = useState<string | null>(null)
  const changedKey = `${on}|${picks.map((x) => x.rateId).join(',')}`
  const follow = useRevaluationFollowUps({ on, search, preview, address })
  useReturnFocus(search.sheet !== undefined, () => document.getElementById(POST_ID))
  const canPost = canCreate && c?.canRun === true
  const archived = canCreate && c !== undefined && !c.canRun && c.dates.length > 0
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: orpc.accounting.fx.revaluation.key() })
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <PageHeader
        title={REVALUATION_COPY.title}
        description={
          // Two lines of real height while the company reads, so nothing below moves.
          <span className={c ? 'flex flex-col' : 'invisible flex flex-col'}>
            <span className="font-medium text-foreground">{c?.companyName ?? 'Loading'}</span>
            <span className="tabular-nums">{c ? lastRevaluedText(c) : 'Loading'}</span>
          </span>
        }
        className="items-end"
        actions={
          c && on && ready ? (
            <DateSelect company={c} on={on} onDate={address.date} />
          ) : !c && !company.isError ? (
            <DateSelectSkeleton />
          ) : null
        }
      />
      {company.isError && !c ? (
        <LoadError
          message={refusalText(company.error, REVALUATION_COPY.loadError)}
          onRetry={() => void company.refetch()}
          retrying={company.isFetching}
        />
      ) : !c ? (
        <RevaluationSkeleton />
      ) : (
        <>
          {!ready && catching && books.isError && !books.data && (
            <LoadError
              message={REVALUATION_COPY.booksError}
              onRetry={() => void books.refetch()}
              retrying={books.isFetching}
            />
          )}
          {!ready && (!catching || books.data) && (
            <BooksNotice
              books={{
                entityId: c.entityId,
                companyName: c.companyName,
                state: c.state,
                ledgerStartOn: c.startOn,
                lockedThrough: c.lockedThrough,
                catchUp: books.data?.catchUp ?? null,
              }}
              onSettled={refresh}
            />
          )}
          {ready && on === null && <NothingYet c={c} />}
          {ready && on !== null && (
            <RevaluationPreviewView
              query={preview}
              phone={phone}
              canPost={canCreate}
              companyReason={archived ? revaluationArchivedMessage(c.companyName) : null}
              changed={changedAt === changedKey}
              pickGone={follow.pickGone}
              picked={picks.length > 0}
              onPick={address.pick}
              onAdd={canCreate ? (currency) => address.open('add', { currency }) : null}
              onPost={() => {
                warm()
                setChangedAt(null)
                address.open('post')
              }}
            />
          )}
          <PostedRuns
            entityId={c.entityId}
            runs={c.history}
            on={on}
            onSee={(r) => address.open('run', { run: r.id })}
          />
          <RevaluationSheetsDoor
            search={search}
            preview={preview.data}
            canPost={canPost}
            canAdd={canCreate}
            address={address}
            onChanged={() => setChangedAt(changedKey)}
            onPosted={follow.onPosted}
          />
        </>
      )}
    </div>
  )
}
