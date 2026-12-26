import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  BOOKS_ASK_TO_START,
  type BooksStatus,
  booksNotStartedText,
  booksPostingText,
  booksSentText,
  booksStoppedText,
  dueDateText,
  firstBooksDay,
} from '@vento/shared'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { CircleAlertIcon, Clock3Icon, LoaderCircleIcon, ScaleIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canEditBooks } from './accounting-nav'
import { booksQuery, catchingUp } from './books/books-queries'

const LINK =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

type Props = {
  books: BooksStatus
  /** The catch-up finished or stopped while this was shown: the view reads its figures again. */
  onSettled?: () => void
}

/**
 * What every ledger view says about the company's books (Finance slice 4 plan §7): not started,
 * waiting for approval, still posting (read again every 3 s, as Books settings does), or
 * stopped. Nothing once they're ready. One polite region, so a change is announced once.
 */
export function BooksNotice({ books, onSettled }: Props) {
  const live = useLiveCatchUp(books, onSettled)
  const state = live.state
  return (
    <div aria-live="polite" className="empty:hidden">
      {state === 'not_started' && <NotStarted books={books} />}
      {state === 'sent' && (
        <Alert variant="warning" role="none">
          <Clock3Icon aria-hidden />
          <AlertDescription>{booksSentText(books.companyName)}</AlertDescription>
        </Alert>
      )}
      {state === 'posting' && books.ledgerStartOn && (
        <Alert variant="info" role="none">
          <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" />
          <AlertDescription className="tabular-nums">
            {booksPostingText(
              dueDateText(firstBooksDay(books.ledgerStartOn)),
              Math.min(live.done, live.total),
              live.total,
            )}
          </AlertDescription>
        </Alert>
      )}
      {state === 'stopped' && (
        // Warning, not destructive: nothing is lost, the figures are behind until it's fixed.
        <Alert variant="warning" role="none">
          <CircleAlertIcon aria-hidden />
          <AlertDescription className="block">
            {booksStoppedText(live.stopLabel ?? 'a record', Math.max(0, live.total - live.done))}{' '}
            <Link
              to="/finance/accounting/books"
              search={{ entity: books.entityId }}
              className={LINK}
            >
              Open Books settings
            </Link>{' '}
            to fix it.
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

function NotStarted({ books }: { books: BooksStatus }) {
  const canStart = canEditBooks(useEffectiveAccess())
  return (
    <Alert variant="default" role="none">
      <ScaleIcon aria-hidden className="text-muted-foreground" />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{booksNotStartedText(books.companyName)}</span>
        {canStart ? (
          <Link
            to="/finance/accounting/books"
            search={{ entity: books.entityId }}
            preload="intent"
            className={LINK}
          >
            Start the books
          </Link>
        ) : (
          <span className="text-muted-foreground">{BOOKS_ASK_TO_START}</span>
        )}
      </AlertDescription>
    </Alert>
  )
}

type Live = {
  state: BooksStatus['state']
  done: number
  total: number
  stopLabel: string | null
}

/** While posting, the counts come from Books settings' read, every 3 s; else the view's own. */
function useLiveCatchUp(books: BooksStatus, onSettled?: () => void): Live {
  const posting = books.state === 'posting'
  const row = useQuery({ ...booksQuery(books.entityId), enabled: posting }).data
  const c = (posting ? row?.catchUp : null) ?? books.catchUp
  const state: Live['state'] =
    posting && row && !catchingUp(row) ? (c?.stopped ? 'stopped' : 'ready') : books.state
  const settled = useRef(false)
  useEffect(() => {
    if (!posting || state === 'posting' || settled.current) return
    settled.current = true
    onSettled?.()
  }, [posting, state, onSettled])
  return {
    state,
    done: c?.done ?? 0,
    total: c?.total ?? 0,
    stopLabel: c?.stopped?.label ?? null,
  }
}
