import { useQuery } from '@tanstack/react-query'
import type { TransferNoticeItem } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useRef, useState } from 'react'
import { useOpener } from '@/features/finance/unmatched/note-form'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { preloadRecordReceipt } from '../record/record-receipt-lazy'
import { NotInBankForm } from './not-in-bank-form'
import { NoticeFacts, NoticeHead, ShownAccounts } from './notice-facts'
import { NoticeLines } from './notice-lines'
import { noticeQuery } from './transfers-queries'
import { noticeTitle, TRANSFERS_COPY } from './transfers-words'

type Props = {
  /** The open notice, or undefined (closed). */
  id: string | undefined
  /** Not in the bank's form in place of the actions. */
  marking: boolean
  onRecord: () => void
  onNotInBank: () => void
  onBack: () => void
  onClose: () => void
}

/**
 * One transfer notice (side-sheet archetype, no board; full screen on phones): the amount and
 * status, what the buyer told us, the bank details they saw, their bank's receipt to download,
 * an imported statement line that may be it, then **Record receipt** and **Not in the bank**
 * for Finance create. Opened from the address; on close, focus goes back to its row.
 */
export function NoticeSheet(p: Props) {
  const query = useQuery({ ...noticeQuery(p.id ?? ''), enabled: p.id !== undefined })
  const height = useVisualViewportHeight(p.id !== undefined)
  const last = useRef(p.id)
  if (p.id) last.current = p.id
  const n = query.data
  const creates = can(useEffectiveAccess().permissions, 'finance', 'create')
  const opener = useOpener()
  // Someone else answered it while Not in the bank was open: the words outlive the form.
  const [answered, setAnswered] = useState<{ id: string; words: string } | null>(null)
  const form = p.marking && creates && n?.status === 'waiting'
  return (
    <Sheet open={p.id !== undefined} onOpenChange={(open) => !open && p.onClose()}>
      <SheetFrame
        height={height}
        title={n ? noticeTitle(n) : TRANSFERS_COPY.title}
        onEscapeKeyDown={(event) => {
          // Escape in Not in the bank goes back to the notice, as its Cancel does.
          if (!form) return
          event.preventDefault()
          p.onBack()
          opener.back()
        }}
        onCloseAutoFocus={(event) => {
          const row = document.querySelector<HTMLElement>(`[data-notice-id="${last.current}"]`)
          if (!row) return
          event.preventDefault()
          row.focus()
        }}
      >
        {n ? (
          <Body
            {...p}
            n={n}
            creates={creates}
            opener={opener}
            answered={answered?.id === n.id ? answered.words : null}
            onAnswered={(words) => setAnswered({ id: n.id, words })}
          />
        ) : query.isError ? (
          <Failed query={query} />
        ) : (
          <div aria-hidden className="flex flex-col gap-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-5 w-28 rounded-full" />
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-4 w-full" />
            ))}
            <Skeleton className="h-20 w-full" />
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}

function Failed({
  query,
}: {
  query: { error: unknown; isFetching: boolean; refetch: () => unknown }
}) {
  if (isNotFound(query.error)) {
    return <p className="text-[13px] text-muted-foreground">{TRANSFERS_COPY.itemGone}</p>
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="alert" className="text-[13px] text-muted-foreground">
        {TRANSFERS_COPY.itemError}
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
        className="max-md:h-11"
      >
        Try again
      </Button>
    </div>
  )
}

type BodyProps = Props & {
  n: TransferNoticeItem
  creates: boolean
  opener: ReturnType<typeof useOpener<HTMLButtonElement>>
  /** Why Not in the bank was refused, kept after the form goes. */
  answered: string | null
  onAnswered: (words: string) => void
}

function Body(p: BodyProps) {
  const { n, creates, opener } = p
  const records = creates && n.status !== 'received'
  const marks = creates && n.status === 'waiting'
  const form = p.marking && marks
  return (
    <div className="flex flex-1 flex-col gap-5">
      <NoticeHead n={n} />
      <NoticeFacts n={n} />
      <ShownAccounts n={n} />
      <NoticeLines n={n} />
      {p.answered && !form && (
        <p role="status" className="rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
          {p.answered}
        </p>
      )}
      {form ? (
        <NotInBankForm
          n={n}
          onAnswered={p.onAnswered}
          onDone={p.onClose}
          onCancel={() => {
            p.onBack()
            opener.back()
          }}
        />
      ) : (
        (records || marks) && (
          <div className="mt-auto flex flex-col gap-2 border-t pt-4 md:flex-row-reverse md:justify-start">
            {records && (
              <Button
                onClick={p.onRecord}
                onPointerEnter={preloadRecordReceipt}
                onFocus={preloadRecordReceipt}
                className="max-md:h-11"
              >
                {TRANSFERS_COPY.recordReceipt}
              </Button>
            )}
            {marks && (
              <Button
                ref={opener.ref}
                variant="outline"
                onClick={p.onNotInBank}
                className="max-md:h-11"
              >
                {TRANSFERS_COPY.notInBank}
              </Button>
            )}
          </div>
        )
      )}
    </div>
  )
}
