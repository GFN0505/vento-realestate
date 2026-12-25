import type { UseQueryResult } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { OpeningRound } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon, ScaleIcon } from 'lucide-react'
import { cardLine, OPENING_COPY } from './opening-words'
import { PostedEntry } from './posted-entry'
import { useAdjust } from './use-adjust'

type Props = {
  entityId: string
  round: UseQueryResult<OpeningRound>
  canEdit: boolean
  /** Saves a start date not yet saved (the pre-fill) before the editor opens; false = stay. */
  beforeOpen: () => Promise<boolean>
}

/**
 * The Opening balances card on Books settings (plan §8): where the round stands and its one
 * action: **Start opening balances**, **Continue**, **View** or **Adjust opening balances**.
 */
export function OpeningCard({ entityId, round, canEdit, beforeOpen }: Props) {
  const navigate = useNavigate()
  const adjust = useAdjust(entityId)
  const r = round.data
  const open = async () => {
    if (!(await beforeOpen())) return
    await navigate({ to: '/finance/accounting/books/opening', search: { entity: entityId } })
  }
  const action = !r
    ? null
    : r.status === 'draft' && canEdit
      ? r.round === 1 && r.typed.length === 0
        ? OPENING_COPY.start
        : OPENING_COPY.continue
      : OPENING_COPY.view
  return (
    <section
      aria-labelledby="opening-card-title"
      className="flex flex-col gap-3 rounded-[12px] border bg-card px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground max-sm:hidden">
        <ScaleIcon aria-hidden className="size-5" strokeWidth={1.7} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2
          id="opening-card-title"
          className="flex flex-wrap items-center gap-2 font-heading font-semibold text-base"
        >
          {OPENING_COPY.title}
          {r?.status === 'sent' && <StatusBadge tone="amber">Waiting for approval</StatusBadge>}
          {r?.status === 'posted' && <StatusBadge tone="emerald">Posted</StatusBadge>}
        </h2>
        {r ? (
          <p className="text-muted-foreground text-sm tabular-nums">
            {r.status === 'posted' && r.posted ? <PostedEntry posted={r.posted} /> : cardLine(r)}
          </p>
        ) : round.isError ? (
          <p role="alert" className="text-muted-foreground text-sm">
            {OPENING_COPY.loadError}{' '}
            <button
              type="button"
              onClick={() => void round.refetch()}
              className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
            >
              Try again
            </button>
          </p>
        ) : (
          <Skeleton className="h-4 w-64 max-w-full" />
        )}
        {r?.cameBack && r.status === 'draft' && (
          <p className="text-sm">
            {r.cameBack.cancelled ? (
              <span className="text-muted-foreground">{r.cameBack.note}</span>
            ) : (
              <>
                <span className="font-medium">{r.cameBack.note}</span>{' '}
                <span className="text-muted-foreground">{OPENING_COPY.changeAndSend}</span>
              </>
            )}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 max-sm:flex-col">
        {r?.canAdjust && (
          <Button
            variant="outline"
            onClick={() => void adjust.adjust()}
            disabled={adjust.pending}
            aria-busy={adjust.pending || undefined}
            className="max-md:h-11"
          >
            {adjust.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {OPENING_COPY.adjust}
          </Button>
        )}
        {action && (
          <Button
            variant={action === OPENING_COPY.view ? 'outline' : 'default'}
            onClick={() => void open()}
            className="max-md:h-11"
          >
            {action}
          </Button>
        )}
      </div>
    </section>
  )
}
