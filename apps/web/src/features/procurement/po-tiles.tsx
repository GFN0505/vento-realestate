import type { PoDetail } from '@vento/shared'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { naira } from '@/features/projects/costs/money-words'
import { Fact } from '@/features/projects/detail/project-facts'
import { vatLabel } from './po-lines-table'
import { PROCUREMENT_COPY, receivedText } from './procurement-words'

/**
 * Ordered (incl. VAT) · Received · Billed · Paid (board PODetail). Received shows when the lines
 * share a unit ("1,200 of 2,000 bag"); Billed and Paid are Finance's, muted "With Finance" until
 * vendor bills ship.
 */
export function PoTiles({ po }: { po: PoDetail }) {
  const received = receivedText(po.received)
  const open = po.status === 'approved' || po.status === 'partially_received'
  const dueToday = open && po.deliverBy === todayInLagos()
  const due = dueToday ? 'Due today' : `Deliver by ${formatDate(po.deliverBy)}`
  return (
    <dl className={cn('grid grid-cols-2 gap-3', received ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
      <Fact
        label="Ordered"
        value={naira(po.total)}
        note={po.vat ? `incl. ${vatLabel(po.vat.rate)}` : 'No VAT'}
        className="max-sm:col-span-2"
      />
      {received && <Fact label="Received" value={received} note={due} amber={dueToday} />}
      <Fact
        label="Billed"
        value="—"
        note={PROCUREMENT_COPY.withFinance}
        className="text-muted-foreground"
      />
      <Fact
        label="Paid"
        value="—"
        note={po.paymentTerms ? `Terms: ${po.paymentTerms}` : PROCUREMENT_COPY.withFinance}
        className="text-muted-foreground"
      />
    </dl>
  )
}

/** Deliver to, deliver by and payment terms: what the vendor reads on the PDF. */
export function PoTerms({ po }: { po: PoDetail }) {
  const to = po.deliverTo
  const contact = [to.siteContactName, to.siteContactPhone].filter(Boolean).join(' · ')
  const rows = [
    { label: 'Deliver to', value: [po.project.name, to.area?.name].filter(Boolean).join(' · ') },
    { label: 'Site contact', value: contact },
    {
      label: 'Deliver by',
      value:
        (po.status === 'approved' || po.status === 'partially_received') &&
        po.deliverBy === todayInLagos()
          ? `${formatDate(po.deliverBy)} · due today`
          : formatDate(po.deliverBy),
    },
    { label: 'Payment terms', value: po.paymentTerms ?? '' },
    { label: 'Company', value: po.entity.name },
    { label: 'PO date', value: formatDate(po.poDate) },
  ].filter((r) => r.value)
  return (
    <section aria-labelledby="po-terms" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="po-terms"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Delivery and terms
      </h2>
      <dl className="flex flex-col divide-y px-4 sm:px-5">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4 py-2.5 text-[13px]">
            <dt className="shrink-0 text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 text-right tabular-nums">
              {r.label === 'Site contact' && to.siteContactPhone ? (
                <a
                  href={`tel:${to.siteContactPhone.replace(/[^\d+]/g, '')}`}
                  className="font-medium text-link underline-offset-4 hover:underline max-md:-my-3 max-md:inline-block max-md:py-3"
                >
                  {r.value}
                </a>
              ) : (
                r.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
