import { useQueryClient } from '@tanstack/react-query'
import type { BooksRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, LoaderCircleIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { booksQuery, catchingUp } from './books-queries'
import { BOOKS_COPY, caughtUpToast, postingLine, stoppedLine } from './books-words'

type Props = { b: BooksRow; canEdit: boolean }

/**
 * The catch-up after the books start (plan §8, decision 0064): "Posting records since 1 Dec 2026 ·
 * 120 of 214" with a bar while it runs (the page reads it every 3 s); stopped, the record and why,
 * with **Try again**; finished, gone, with one toast if this page watched it finish.
 */
export function CatchUpBanner({ b, canEdit }: Props) {
  useFinishedToast(b)
  const c = b.catchUp
  const running = Boolean(c && b.ledgerStartOn && !c.stopped && !c.finished)
  // One polite region that stays mounted and says only the state as it changes (started,
  // stopped, done): the count every 3 s would chatter, so it stays on the bar.
  // Short, as the banner itself is read in full when reached.
  const said =
    c?.stopped && b.ledgerStartOn ? 'Posting stopped.' : running ? 'Posting started.' : ''
  return (
    <>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      {c && b.ledgerStartOn && c.stopped ? (
        <Stopped b={b} stop={c.stopped} canEdit={canEdit} />
      ) : c && b.ledgerStartOn && !c.finished ? (
        <Alert variant="info" role="none">
          <LoaderCircleIcon aria-hidden className="motion-safe:animate-spin" />
          <AlertDescription className="flex flex-col gap-2">
            <span className="tabular-nums">{postingLine(b.ledgerStartOn, c.done, c.total)}</span>
            <span
              role="progressbar"
              aria-label="Records posted"
              aria-valuemin={0}
              aria-valuemax={c.total}
              aria-valuenow={Math.min(c.done, c.total)}
              className="block h-1.5 overflow-hidden rounded-full bg-status-blue-border"
            >
              <span
                className="block h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{
                  width: `${c.total === 0 ? 100 : Math.round((Math.min(c.done, c.total) / c.total) * 100)}%`,
                }}
              />
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}

function Stopped({
  b,
  stop,
  canEdit,
}: {
  b: BooksRow
  stop: { label: string; message: string }
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const [pending, setPending] = useState(false)

  async function resume() {
    if (pending) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      const row = await client.accounting.books.resumeCatchUp({ entityId: b.entityId })
      queryClient.setQueryData(booksQuery(b.entityId).queryKey, row)
    } catch (error) {
      toastApiError(error)
    } finally {
      setPending(false)
    }
  }

  return (
    <Alert variant="destructive" role="none">
      <CircleAlertIcon aria-hidden />
      <AlertDescription className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="min-w-0 flex-1 basis-64">{stoppedLine(stop)}</span>
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void resume()}
            disabled={pending || !online}
            aria-busy={pending || undefined}
            className="shrink-0 max-md:h-11"
          >
            {pending ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <RefreshCwIcon aria-hidden />
            )}
            {BOOKS_COPY.tryAgain}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** One toast when a catch-up this page was watching finishes (not on a later visit). */
function useFinishedToast(b: BooksRow) {
  const watched = useRef(false)
  const running = catchingUp(b)
  const finished = b.catchUp?.finished === true
  useEffect(() => {
    if (running) watched.current = true
    else if (finished && watched.current && b.ledgerStartOn && b.catchUp) {
      watched.current = false
      toast.success(caughtUpToast(b.ledgerStartOn, b.catchUp.total))
    }
  }, [running, finished, b.ledgerStartOn, b.catchUp])
}
