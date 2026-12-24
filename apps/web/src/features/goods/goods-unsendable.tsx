import { Link, useNavigate } from '@tanstack/react-router'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { Button } from '@vento/ui/ui/button'
import { PackageXIcon } from 'lucide-react'
import { useState } from 'react'
import { entryMeta } from '../site-diary/chip/queue-words'
import { removeEntry } from '../site-diary/outbox/outbox'
import type { GoodsEntry } from '../site-diary/outbox/types'

/** Why a refused delivery can't go on its PO any more, in the person's words. */
export function unsendableWords(entry: Pick<GoodsEntry, 'refusal' | 'label'>): string {
  const refusal = entry.refusal
  if (refusal && (refusal.reason === 'po_not_open' || refusal.reason === 'not_found')) {
    return `${refusal.message} This delivery can't be saved.`
  }
  return `${entry.label.poReference} has been fully received, so this delivery can't be saved.`
}

/**
 * Edit and send again on a PO that no longer takes deliveries: why, what the delivery held, and
 * the two ways out (remove it from the phone, or back to the PO). Never a form that can't save.
 */
export function GoodsUnsendable({ entry }: { entry: GoodsEntry }) {
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const po = { poId: entry.label.poId }
  return (
    <section className="flex flex-col gap-4 rounded-[14px] border bg-card p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <PackageXIcon aria-hidden className="size-6 shrink-0 text-status-rose" />
        <p role="status" className="text-pretty text-sm leading-relaxed">
          {unsendableWords(entry)}
        </p>
      </div>
      <div className="rounded-[10px] bg-muted/50 px-4 py-3 text-[13px]">
        <p className="font-medium">
          {entry.label.vendorName} · {entry.label.summary}
        </p>
        <p className="text-muted-foreground text-xs tabular-nums">{entryMeta(entry)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" className="max-md:h-11" onClick={() => setAsking(true)}>
          Remove from this phone
        </Button>
        <Button asChild variant="outline" className="max-md:h-11">
          <Link to="/purchase-orders/$poId" params={po}>
            Back to {entry.label.poReference}
          </Link>
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Remove this delivery?"
        confirmLabel="Remove delivery"
        destructive
        onConfirm={() => {
          setAsking(false)
          void removeEntry(entry.clientId).then(() =>
            navigate({ to: '/purchase-orders/$poId', params: po, replace: true }),
          )
        }}
      >
        It hasn't reached Vento Real Estate. What was received and its photos will be deleted from
        this phone.
      </ConfirmDialog>
    </section>
  )
}
