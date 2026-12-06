import { ORPCError } from '@orpc/client'
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { RequestRow } from '@vento/shared'
import { BanIcon, ClipboardPlusIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { quantityText } from '@/features/projects/costs/boq-words'
import { formatDate, todayInLagos } from '@/lib/format'
import { client, orpc } from '@/lib/orpc'
import { invalidateProcurement, requestQuery } from './procurement-queries'
import {
  estimateText,
  leftAtText,
  neededByText,
  overLeftText,
  PROCUREMENT_COPY,
  requestState,
} from './procurement-words'
import { moreThan } from './quantity-math'
import { ReasonDialog } from './reason-dialog'

/** The request from the tab's list already read, so a row opens at once. */
function cached(queryClient: QueryClient, projectId: string, id: string) {
  const pages = queryClient.getQueriesData<{ items: RequestRow[] }>({
    queryKey: orpc.projects.requests.list.key({ input: { projectId } }),
  })
  for (const [, data] of pages) {
    const row = data?.items.find((r) => r.id === id)
    if (row) return row
  }
  return undefined
}

/**
 * A material request (board MaterialRequest, detail): its lines with "On PO-0007" or "Waiting
 * for a PO", the estimate, who asked and by when. **Raise PO** for those who draft (pick lines
 * to order in parts; all waiting by default) and **Cancel request** with a reason. No Reject:
 * requests need no approval (spec question 8).
 */
export function RequestDetail({
  projectId,
  requestId,
  onClose,
}: {
  projectId: string
  requestId: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const query = useQuery({
    ...requestQuery(requestId),
    initialData: () => cached(queryClient, projectId, requestId),
  })
  const r = query.data
  if (!r) {
    const gone = query.error instanceof ORPCError && query.error.code === 'NOT_FOUND'
    if (gone) {
      return (
        <p role="alert" className="text-muted-foreground text-sm">
          This request isn't available any more.
        </p>
      )
    }
    if (query.isError) {
      return (
        <div role="alert" className="flex flex-col items-start gap-3 text-muted-foreground text-sm">
          This request couldn't load. Check your connection and try again.
          <Button variant="outline" onClick={() => void query.refetch()} className="max-md:h-11">
            Try again
          </Button>
        </div>
      )
    }
    return (
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-24 w-full rounded-[10px]" />
      </div>
    )
  }
  return <LoadedRequest request={r} onClose={onClose} />
}

function LoadedRequest({ request: r, onClose }: { request: RequestRow; onClose: () => void }) {
  const queryClient = useQueryClient()
  const today = todayInLagos()
  const waiting = r.lines.filter((l) => l.onPo === null)
  const [picked, setPicked] = useState<string[]>(() => waiting.map((l) => l.id))
  const [cancelling, setCancelling] = useState(false)
  const state = requestState(r)
  const canRaise = r.can.raisePo && r.status === 'open' && waiting.length > 0
  const choose = canRaise && waiting.length > 1
  const all = picked.length === waiting.length

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-heading font-semibold text-lg">{r.reference}</span>
          <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
        </div>
        <p className="text-[13px] text-muted-foreground">
          {neededByText(r.neededBy, today)} · {r.requestedBy.name} · {formatDate(r.requestedAt)}
          {r.area && ` · ${r.area.name}`}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold text-sm">
          {choose ? 'Items · pick what to order now' : 'Items'}
        </legend>
        <ul className="flex flex-col divide-y rounded-[10px] border">
          {r.lines.map((l) => {
            const box = `pick-${l.id}`
            const pickable = choose && l.onPo === null
            return (
              <li key={l.id} className="flex items-start gap-3 px-3.5 py-3">
                {pickable && (
                  <Checkbox
                    id={box}
                    checked={picked.includes(l.id)}
                    onCheckedChange={(on) =>
                      setPicked((p) => (on ? [...p, l.id] : p.filter((x) => x !== l.id)))
                    }
                    className="mt-0.5"
                  />
                )}
                <label
                  htmlFor={pickable ? box : undefined}
                  className="flex min-w-0 flex-1 flex-col gap-0.5"
                >
                  <span className="flex items-start justify-between gap-3 text-sm">
                    <span className="min-w-0 font-medium">{l.description}</span>
                    <span className="shrink-0 tabular-nums">
                      {quantityText(l.quantity)} {l.unit}
                    </span>
                  </span>
                  {l.quantityLeft !== null && moreThan(l.quantity, l.quantityLeft) ? (
                    <span className="font-semibold text-status-amber-fg text-xs tabular-nums">
                      {overLeftText(l.quantity, l.quantityLeft, l.unit)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {leftAtText(l.quantityLeft, l.unit, l.boqRate)}
                    </span>
                  )}
                  {l.onPo ? (
                    <Link
                      to="/purchase-orders/$poId"
                      params={{ poId: l.onPo.poId }}
                      preload="intent"
                      className="w-fit font-semibold text-link text-xs underline-offset-4 hover:underline max-md:py-2"
                    >
                      On {l.onPo.reference}
                    </Link>
                  ) : (
                    r.status !== 'cancelled' && (
                      <span className="font-semibold text-status-amber-fg text-xs">
                        Waiting for a PO
                      </span>
                    )
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      </fieldset>
      <p className="text-[13px] tabular-nums">{estimateText(r.estimate, r.notInBoq)}</p>
      {r.note && (
        <div className="flex flex-col gap-1">
          <span className="font-semibold text-sm">Note from site</span>
          <p className="whitespace-pre-line text-[13px]">“{r.note}”</p>
        </div>
      )}
      {r.cancelled && (
        <p className="text-[13px] text-muted-foreground">
          Cancelled by {r.cancelled.by.name} on {formatDate(r.cancelled.at)}: “{r.cancelled.reason}”
        </p>
      )}
      {(canRaise || r.can.cancel) && (
        <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto flex flex-wrap justify-end gap-2 border-t bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
          {r.can.cancel && r.status === 'open' && (
            <Button variant="ghost" onClick={() => setCancelling(true)} className="max-md:h-11">
              <BanIcon aria-hidden />
              {PROCUREMENT_COPY.cancelRequest}
            </Button>
          )}
          {canRaise &&
            (picked.length === 0 ? (
              <Button disabled className="max-md:h-11 max-md:flex-1">
                <ClipboardPlusIcon aria-hidden />
                {PROCUREMENT_COPY.raisePo}
              </Button>
            ) : (
              <Button asChild className="max-md:h-11 max-md:flex-1">
                <Link
                  to="/purchase-orders/$poId"
                  params={{ poId: 'new' }}
                  search={{
                    project: r.project.id,
                    request: r.id,
                    lines: all ? undefined : picked.join(','),
                  }}
                >
                  <ClipboardPlusIcon aria-hidden />
                  {all
                    ? PROCUREMENT_COPY.raisePo
                    : `${PROCUREMENT_COPY.raisePo} for ${picked.length}`}
                </Link>
              </Button>
            ))}
        </div>
      )}
      <ReasonDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={`Cancel ${r.reference}?`}
        confirmLabel="Cancel request"
        example="ordered by phone already"
        onConfirm={async (reason) => {
          const saved = await client.projects.requests.cancel({ id: r.id, reason })
          queryClient.setQueryData(requestQuery(r.id).queryKey, saved)
          invalidateProcurement(queryClient)
          toast.success(`${r.reference} cancelled`)
          onClose()
        }}
      >
        Nobody will order it. {r.requestedBy.name} can see that it was cancelled and why.
      </ReasonDialog>
    </div>
  )
}
