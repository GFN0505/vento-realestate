import { useQuery } from '@tanstack/react-query'
import type { UnmatchedReason } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleAlertIcon } from 'lucide-react'
import type { Ref } from 'react'
import { AllocationPreview } from '@/features/finance/record/allocation-preview'
import type { PickerItem } from '@/features/finance/record/subscription-picker'
import { orpc } from '@/lib/orpc'
import { MATCH_COPY, postingLines } from './match-words'
import type { useMatch } from './use-match'

/** Sales picked this visit, so the panel names the buyer at once (and after Back). */
const picks = new Map<string, PickerItem>()
export const rememberPick = (item: PickerItem) => void picks.set(item.id, item)

/** The picked sale's buyer and number: from the pick, or (a reload, a shared link) the sale. */
export function usePickedSale(sale: string | undefined) {
  const known = sale ? picks.get(sale) : undefined
  const draft = useQuery({
    ...orpc.finance.receipts.draft.queryOptions({ input: { subscriptionId: sale ?? '' } }),
    // Nothing is asked until a sale is picked.
    enabled: sale !== undefined && !known,
    staleTime: 60_000,
    retry: 1,
  })
  if (known) return { state: 'ready' as const, sale: known }
  if (draft.data) {
    const s = draft.data.subscription
    return {
      state: 'ready' as const,
      sale: { title: s.buyerName, line: `${s.number} · ${s.projectName} ${s.unitNumber}` },
    }
  }
  return { state: draft.isError ? ('error' as const) : ('loading' as const), sale: null }
}

export type PickedSaleState = ReturnType<typeof usePickedSale>

/**
 * "Adaeze Okonkwo · SUB-0142 · Victoria Gardens C-09" with **Change**. Focus lands here once a
 * sale is picked (it's focusable by script only), so keyboards and screen readers follow.
 */
export function PickedSale({
  picked,
  onChange,
  ref,
}: {
  picked: PickedSaleState
  onChange: () => void
  ref?: Ref<HTMLDivElement>
}) {
  const sale = picked.sale
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="flex items-center gap-3 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        {sale ? (
          <>
            <span className="font-semibold text-sm [overflow-wrap:anywhere]">{sale.title}</span>
            {/* Wraps on a phone, never cut: the unit is at its end. */}
            <span className="text-muted-foreground text-xs tabular-nums [overflow-wrap:anywhere]">
              {sale.line}
            </span>
          </>
        ) : picked.state === 'error' ? (
          <span role="alert" className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
            {MATCH_COPY.saleError}
          </span>
        ) : (
          <>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-44" />
          </>
        )}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onChange}
        aria-label={sale ? `${MATCH_COPY.change} sale ${sale.line}` : `${MATCH_COPY.change} sale`}
        className="shrink-0 max-md:h-11"
      >
        {MATCH_COPY.change}
      </Button>
    </div>
  )
}

/** A refusal about the sale itself: pick another. Anything else can be tried again. */
const SALE_REFUSALS = new Set(['subscription_closed', 'wrong_currency', 'currency_not_ngn'])
/** Matched or closed by someone else: the panel reads the payment again (useMatch says who). */
const PAYMENT_GONE = 'unmatched_not_open'

/**
 * Where the money goes on the picked sale (the board's instalment table, Record receipt's
 * preview), then where it comes from and the receipt's date. Loading holds the preview's shape.
 */
export function MatchAllocation({
  match,
  amount,
  buyer,
  reason,
  onChange,
}: {
  match: ReturnType<typeof useMatch>
  amount: string
  buyer: string | null
  reason: UnmatchedReason
  onChange: () => void
}) {
  const { preview } = match
  if (preview.isError && !preview.data) {
    const why = errorReason(preview.error)
    if (why === PAYMENT_GONE) return null
    // A sale out of reach (another company's, gone) is a refusal too, not a connection problem.
    const notFound = isNotFound(preview.error)
    const pickAnother = notFound || SALE_REFUSALS.has(why ?? '')
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-[13px]">
        <p className="flex items-start gap-2 text-muted-foreground">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {notFound
            ? MATCH_COPY.saleGone
            : pickAnother
              ? apiErrorMessage(preview.error)
              : MATCH_COPY.previewError}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => (pickAnother ? onChange() : void preview.refetch())}
          disabled={preview.isFetching}
          className="max-md:h-11"
        >
          {pickAnother ? MATCH_COPY.change : 'Try again'}
        </Button>
      </div>
    )
  }
  if (!preview.data) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-3 w-36" />
        <Skeleton className="h-14 w-full rounded-[10px]" />
        <Skeleton className="h-4 w-4/5" />
      </div>
    )
  }
  const p = preview.data
  return (
    <div
      aria-busy={preview.isFetching || undefined}
      className="flex flex-col gap-3 transition-opacity duration-150 aria-busy:opacity-60"
    >
      <AllocationPreview
        allocation={{ lines: p.lines, credit: p.credit }}
        currency="NGN"
        depositRowId={null}
      />
      <ul className="flex flex-col gap-1 text-[13px] text-muted-foreground">
        {postingLines(p, amount, buyer, reason).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  )
}
