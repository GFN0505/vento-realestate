import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { formatDayMonth, todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon, PackageXIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useOutbox } from '../site-diary/chip/use-outbox'
import type { OutboxEntry } from '../site-diary/outbox/types'
import { GoodsForm } from './goods-form'
import { queuedByLine } from './goods-outbox'
import type { GoodsData } from './goods-setup'
import { GoodsUnsendable } from './goods-unsendable'
import { newGoodsValues, type SetupPo, valuesFromPayload } from './goods-values'
import { PoPicker } from './po-picker'
import { lastSigner } from './use-goods-values'

export type GoodsSearch = { po?: string; from?: string }

const back =
  'inline-flex w-fit max-w-full items-center gap-1 truncate rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11'

/**
 * /goods/new (boards GoodsReceived, GoodsReceivedMobile; plan §9): Receive goods on a PO, or
 * the PO picker when the link names none. One 640 px column, phone first; opens offline from the
 * phone's copy of the open POs (decision 0031).
 */
export function GoodsPage({ data, search }: { data: GoodsData; search: GoodsSearch }) {
  const editing = data.editing
  const poId = search.po ?? editing?.entry.payload.purchaseOrderId
  const po = data.setup.openPos.find((p) => p.id === poId)
  const entries = useOutbox(data.owner)
  const today = todayInLagos()
  // The PO as the page names it: from the open POs, or the refused delivery's own label.
  const reference = po?.reference ?? editing?.entry.label.poReference
  const backTo = po?.id ?? editing?.entry.label.poId

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5">
      {backTo && (
        <Link to="/purchase-orders/$poId" params={{ poId: backTo }} className={back}>
          <ArrowLeftIcon aria-hidden className="size-4" />
          {reference}
        </Link>
      )}
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading font-semibold text-2xl tracking-[-0.02em]">
          {reference ? `Receive goods · ${reference}` : 'Receive goods'}
        </h1>
        {po && (
          <p className="text-pretty text-muted-foreground text-sm">
            {po.vendorName} · {po.project.name} · deliver by {formatDayMonth(po.deliverBy)}
          </p>
        )}
      </header>
      {editing?.entry.refusal && po && (
        <p
          role="status"
          className="rounded-[14px] border border-status-amber-border bg-status-amber-bg px-4 py-3 text-[13px] leading-relaxed"
        >
          <b className="text-status-amber-fg">This delivery wasn't sent.</b>{' '}
          {editing.entry.refusal.message} Change what's needed, then save it again.
        </p>
      )}
      {!poId ? (
        <PoPicker pos={data.setup.openPos} today={today} />
      ) : !po && editing ? (
        <GoodsUnsendable entry={editing.entry} />
      ) : !po ? (
        <EmptyState
          icon={PackageXIcon}
          action={
            <Button asChild variant="outline" className="max-md:h-11">
              <Link to="/goods/new">Pick another PO</Link>
            </Button>
          }
        >
          This purchase order isn't open for deliveries. It may be fully received, closed or
          cancelled.
        </EmptyState>
      ) : entries === null ? (
        <FormSkeleton />
      ) : (
        <Loaded key={`${po.id}:${search.from ?? ''}`} data={data} po={po} entries={entries} />
      )}
    </div>
  )
}

/** The form, its starting values taken once: Edit and send again's, else what's left. */
function Loaded({ data, po, entries }: { data: GoodsData; po: SetupPo; entries: OutboxEntry[] }) {
  const editing = data.editing?.entry.payload.purchaseOrderId === po.id ? data.editing : null
  const replaces = editing?.entry.clientId
  const queued = useMemo(() => queuedByLine(entries, replaces), [entries, replaces])
  const [start] = useState(() => ({
    values: editing
      ? valuesFromPayload(po, editing.entry.payload)
      : newGoodsValues(po, lastSigner(data.owner.userId) ?? data.setup.signedForDefault, queued),
    // The phone kept the prepared files; their size isn't needed again.
    photos: (editing?.photos ?? []).map(({ full, thumb, takenAt, timeSource, ...p }) => ({
      full,
      thumb,
      takenAt,
      timeSource,
      location: p.location,
      locationSource: p.locationSource,
      width: 0,
      height: 0,
    })),
  }))
  return (
    <GoodsForm
      data={data}
      po={po}
      initial={start.values}
      initialPhotos={start.photos}
      queued={queued}
      replaces={replaces ?? null}
    />
  )
}

function FormSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3">
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-44 rounded-[14px]" />
      <Skeleton className="h-11" />
      <Skeleton className="h-28 rounded-[10px]" />
    </div>
  )
}
