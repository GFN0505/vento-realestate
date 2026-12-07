import type { PoDetail } from '@vento/shared'
import { DeliveryRowContent, deliveryRow } from './delivery-row'

/**
 * *Deliveries* on the PO page (board PODetail; plan §9): its goods-received notes, newest first
 * (the server's latest 20), each opening the receipt sheet (`?grn=`). A reversed one is struck
 * through. Shown once the PO is issued.
 */
export function PoDeliveries({ po, onOpen }: { po: PoDetail; onOpen: (id: string) => void }) {
  if (po.status === 'draft' || (po.status === 'cancelled' && po.receipts.length === 0)) return null
  const more = po.receiptsTotal - po.receipts.length
  return (
    <section aria-labelledby="po-deliveries" className="rounded-[10px] border bg-card">
      <header className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-3">
        <h2 id="po-deliveries" className="font-heading font-semibold text-base">
          Deliveries
        </h2>
        {po.receiptsTotal > 0 && (
          <span className="text-muted-foreground text-xs tabular-nums">{po.receiptsTotal}</span>
        )}
      </header>
      {po.receipts.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-muted-foreground">
          Nothing delivered yet. Each delivery received against this PO shows here.
        </p>
      ) : (
        <ul className="divide-y border-t">
          {po.receipts.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)} className={deliveryRow}>
                <DeliveryRowContent receipt={r} withPo={false} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="border-t px-5 py-3 text-muted-foreground text-xs">
          Showing the latest {po.receipts.length} of {po.receiptsTotal} deliveries.
        </p>
      )}
    </section>
  )
}
