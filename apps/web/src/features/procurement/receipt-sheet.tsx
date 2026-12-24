import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { GrnRow, PoDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { EllipsisIcon, Undo2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { amountText } from '@/features/projects/costs/boq-words'
import { naira } from '@/features/projects/costs/money-words'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client, orpc } from '@/lib/orpc'
import { invalidateProcurement, poQuery } from './procurement-queries'
import { hasQuantity } from './quantity-math'
import { ReasonDialog } from './reason-dialog'
import { ReceiptPhotos } from './receipt-photos'
import { arrivalWords, rejectWords, reversedWords, reverseWords } from './receipt-words'

type Props = { po: PoDetail; grnId: string | undefined; onClose: () => void }

/**
 * A delivery's sheet on the PO page (`?grn=`; board GoodsReceived, detail): each line accepted
 * and rejected with why and its value, the delivery note number and photos, who signed and who
 * recorded it, and how it arrived ("Saved offline · synced 18:02"). ⋯ **Reverse** for those who
 * may (a reason, then struck through). Back closes it.
 */
export function ReceiptSheet({ po, grnId, onClose }: Props) {
  // Kept while the sheet slides out, so its content doesn't vanish mid-animation.
  const last = useRef(grnId)
  if (grnId) last.current = grnId
  const shown = grnId ?? last.current
  const listed = po.receipts.find((r) => r.id === shown)
  // Older than the page's latest 20: read it on its own.
  const fetched = useQuery({
    ...orpc.projects.goods.get.queryOptions({ input: { id: shown ?? '' }, retry: 1 }),
    enabled: shown !== undefined && listed === undefined,
  })
  const receipt = listed ?? fetched.data
  return (
    <Sheet open={grnId !== undefined} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        title={receipt?.reference ?? 'Delivery'}
        description={
          receipt
            ? `${po.reference} · ${po.vendor.name} · received ${formatDate(receipt.receivedOn)}`
            : po.reference
        }
      >
        {receipt ? (
          <ReceiptBody key={receipt.id} po={po} receipt={receipt} />
        ) : fetched.isError ? (
          <p role="alert" className="text-muted-foreground text-sm">
            This delivery couldn't load. Check your connection and try again.
          </p>
        ) : (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-24" />
            <Skeleton className="h-16" />
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}

function ReceiptBody({ po, receipt }: { po: PoDetail; receipt: GrnRow }) {
  const queryClient = useQueryClient()
  const [reversing, setReversing] = useState(false)
  const gone = receipt.reversed !== null
  const struck = gone && 'text-muted-foreground line-through'

  async function reverse(reason: string) {
    const done = await client.projects.goods.reverse({ id: receipt.id, reason }).catch((error) => {
      void queryClient.invalidateQueries({ queryKey: poQuery(po.id).queryKey })
      throw error
    })
    void queryClient.invalidateQueries({ queryKey: orpc.projects.goods.key() })
    invalidateProcurement(queryClient)
    toast.success(`${done.receipt.reference} reversed`)
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <StatusBadge tone={gone ? 'rose' : 'emerald'}>{gone ? 'Reversed' : 'Received'}</StatusBadge>
        {receipt.can.reverse && !gone && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More actions for ${receipt.reference}`}
              className={menuTrigger}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setReversing(true)}
                className="max-md:min-h-11"
              >
                <Undo2Icon aria-hidden />
                Reverse
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {receipt.reversed && (
        <p className="rounded-[10px] border border-status-rose-border bg-status-rose-bg px-4 py-3 text-[13px] text-status-rose-fg leading-relaxed">
          {reversedWords(receipt.reversed)}
        </p>
      )}
      <ul className="flex flex-col divide-y rounded-[10px] border">
        {receipt.lines.map((line) => {
          const why = rejectWords(line)
          return (
            <li key={line.poLineId} className="flex flex-col gap-1 px-4 py-3 text-[13px]">
              <div className="flex items-baseline justify-between gap-3">
                <span className={cn('font-semibold', struck)}>{line.description}</span>
                <span className={cn('shrink-0 font-medium tabular-nums', struck)}>
                  {naira(line.value)}
                </span>
              </div>
              <span className={cn('tabular-nums', struck)}>
                {line.kind === 'work' ? 'Certified' : 'Accepted'}{' '}
                {amountText(line.accepted, line.unit)}
              </span>
              {hasQuantity(line.rejected) && (
                <span className={cn('text-status-rose-fg tabular-nums', struck)}>
                  Rejected {amountText(line.rejected, line.unit)}
                  {why && ` · ${why}`}
                </span>
              )}
            </li>
          )
        })}
      </ul>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        {/* One line's value is already on it: the total only adds something for several. */}
        {receipt.lines.length > 1 && (
          <>
            <dt className="text-muted-foreground">Value</dt>
            <dd className={cn('font-semibold tabular-nums', struck)}>
              {naira(receipt.value)}{' '}
              <span className="font-normal text-muted-foreground">before VAT</span>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Delivery note</dt>
        <dd>{receipt.deliveryNoteNumber ?? 'No number'}</dd>
        <dt className="text-muted-foreground">Signed for by</dt>
        <dd>{receipt.signedForBy}</dd>
        <dt className="text-muted-foreground">Recorded by</dt>
        <dd>
          {receipt.recordedBy.name}
          <span className="block text-muted-foreground text-xs">{arrivalWords(receipt)}</span>
        </dd>
      </dl>
      <ReceiptPhotos receipt={receipt} />
      <ReasonDialog
        open={reversing}
        onClose={() => setReversing(false)}
        title={`Reverse ${receipt.reference}?`}
        confirmLabel="Reverse delivery"
        example="entered on the wrong PO"
        emptyMessage="Say why you're reversing it."
        onConfirm={reverse}
      >
        {reverseWords(receipt)}
      </ReasonDialog>
    </>
  )
}
