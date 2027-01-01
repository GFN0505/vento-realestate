import { useQuery } from '@tanstack/react-query'
import type { ReceiptDraft, RecordReceiptOutput } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { todayInLagos } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ReceiptTextIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { orpc } from '@/lib/orpc'
import { HeldDone } from './held-done'
import { RecordForm } from './record-form'
import type { RecordReceiptProps } from './record-receipt-lazy'
import { SubscriptionPicker } from './subscription-picker'

/** "Adaeze Okonkwo · SUB-0142 · Victoria Gardens Phase 2 A-14". */
const lineOf = (d: ReceiptDraft) =>
  `${d.subscription.buyerName} · ${d.subscription.number} · ${d.subscription.projectName} ${d.subscription.unitNumber}`

/**
 * Record receipt (board RecordReceipt; payments plan §8): a sheet, full screen on phones with the
 * confirm stuck to the bottom. From a subscription it opens filled; from ⌘K it starts with the
 * subscription picker. Closing with anything typed asks first.
 */
export function RecordReceiptSheet(props: RecordReceiptProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(props.open)
  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      {props.open && <Body {...props} guard={guard} height={height} />}
    </Sheet>
  )
}

function Body({
  subscriptionId,
  onPick,
  onClose,
  notice,
  onRecorded,
  onCloseAutoFocus,
  guard,
  height,
}: RecordReceiptProps & { guard: Guard; height: number | null }) {
  const [today] = useState(todayInLagos)
  const [held, setHeld] = useState<{ out: RecordReceiptOutput; outcome: string[] } | null>(null)
  const draft = useQuery({
    ...orpc.finance.receipts.draft.queryOptions({
      input: { subscriptionId: subscriptionId ?? '' },
      // A fresh read each time the sheet opens: the rows' paid amounts move with every receipt.
      staleTime: 0,
      retry: 1,
    }),
    enabled: subscriptionId !== undefined,
  })
  const d = draft.data
  const change = onPick ? () => onPick(undefined) : null
  const description = held
    ? undefined
    : d
      ? lineOf(d)
      : subscriptionId
        ? 'Loading the subscription…'
        : 'Pick the subscription the money is for.'
  return (
    <SheetFrame
      height={height}
      className="sm:w-[min(100vw,560px)]"
      title={held ? `${held.out.receipt.number} held for AML review` : 'Record receipt'}
      description={description}
      lead={<ReceiptTextIcon aria-hidden className="size-5 text-muted-foreground" />}
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(event) => {
        // The title, not the first field: on phones the keyboard stays down until they tap.
        event.preventDefault()
        ;(event.currentTarget as HTMLElement)
          .querySelector<HTMLElement>('[data-slot="sheet-title"]')
          ?.focus()
      }}
    >
      {held ? (
        <HeldDone out={held.out} outcome={held.outcome} onClose={onClose} />
      ) : !subscriptionId ? (
        <SubscriptionPicker onPick={(id) => onPick?.(id)} />
      ) : draft.isError && !d ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-[13px] leading-relaxed">
            {apiErrorMessage(draft.error)}
          </p>
          <div className="flex flex-wrap gap-2">
            {change && (
              <Button variant="outline" onClick={change} className="max-md:h-11">
                Pick another subscription
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => void draft.refetch()}
              disabled={draft.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        </div>
      ) : !d ? (
        <div aria-hidden className="flex flex-col gap-4">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : (
        <RecordForm
          key={d.subscription.id}
          d={d}
          today={today}
          guard={guard}
          onChange={notice ? null : change}
          onClose={onClose}
          onRecorded={onRecorded}
          notice={notice}
          onHeld={setHeld}
        />
      )}
    </SheetFrame>
  )
}
