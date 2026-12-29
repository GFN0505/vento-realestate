import { Link } from '@tanstack/react-router'
import { Decimal, type PoDetail } from '@vento/shared'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { amountText, quantityText } from '@/features/projects/costs/boq-words'
import { naira } from '@/features/projects/costs/money-words'
import { Fact } from '@/features/projects/detail/project-facts'
import { vatLabel } from './po-lines-table'
import { PROCUREMENT_COPY, receivedText } from './procurement-words'

/**
 * Ordered (incl. VAT) · Received · Billed · Paid (board PODetail). Received shows when the lines
 * share a unit ("1,200 of 2,000 bag"); Billed counts approved bills (slice 8); Paid stays muted
 * "With Finance" until payments ship.
 */
export function PoTiles({ po, billsOpen = false }: { po: PoDetail; billsOpen?: boolean }) {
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
      <BilledFact po={po} billsOpen={billsOpen} />
      <Fact
        label="Paid"
        value="—"
        note={po.paymentTerms ? `Terms: ${po.paymentTerms}` : PROCUREMENT_COPY.withFinance}
        className="text-muted-foreground"
      />
    </dl>
  )
}

/**
 * Billed (Finance slice 8): what approved bills took from the PO, before VAT. "1,200 of 2,000
 * bag" over its amount when the lines share a unit, else the amount. Without vendor bills,
 * "With Finance".
 */
export function billedText(
  po: Pick<PoDetail, 'billed' | 'received'>,
): { value: string; note: string } | null {
  const billed = po.billed
  if (!billed) return null
  if (billed.lines.length === 0) return { value: '—', note: PROCUREMENT_COPY.nothingBilled }
  if (!po.received) {
    return { value: naira(billed.amount), note: `${PROCUREMENT_COPY.approvedBills}, before VAT` }
  }
  const quantity = billed.lines.reduce((sum, l) => sum.plus(l.quantity), new Decimal(0)).toFixed(3)
  return {
    value: `${quantityText(quantity)} of ${amountText(po.received.of, po.received.unit)}`,
    note: `${naira(billed.amount)} before VAT`,
  }
}

/**
 * What is left to bill on the PO: nothing received yet, everything received already on approved
 * bills, or some. Drafts and waiting bills holding goods are New bill's to say.
 */
export function billLeft(
  po: Pick<PoDetail, 'billed' | 'lines'>,
): 'none_received' | 'all_billed' | 'some' {
  const billed = new Map(
    (po.billed?.lines ?? []).map((l) => [l.purchaseOrderLineId, new Decimal(l.quantity)]),
  )
  const accepted = po.lines.filter((l) => new Decimal(l.acceptedQuantity).gt(0))
  if (accepted.length === 0) return 'none_received'
  const left = accepted.some((l) =>
    new Decimal(l.acceptedQuantity).gt(billed.get(l.id) ?? new Decimal(0)),
  )
  return left ? 'some' : 'all_billed'
}

const billsLink =
  'rounded-sm font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

function BilledFact({ po, billsOpen }: { po: PoDetail; billsOpen: boolean }) {
  const billed = billedText(po)
  if (!billed) {
    return (
      <Fact
        label="Billed"
        value="—"
        note={PROCUREMENT_COPY.withFinance}
        className="text-muted-foreground"
      />
    )
  }
  const all = billed.value !== '—' && billLeft(po) === 'all_billed'
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[10px] border bg-card px-4 py-3 sm:py-3.5">
      <dt className="font-semibold text-muted-foreground text-xs">Billed</dt>
      <dd className="font-heading font-semibold text-[19px] tabular-nums">{billed.value}</dd>
      <dd className="text-muted-foreground text-xs tabular-nums">
        {billed.note}
        {all && <span className="block">{PROCUREMENT_COPY.allBilled(po.reference)}</span>}
        {billsOpen && billed.value !== '—' && (
          <Link
            to="/finance/bills/{-$billId}"
            params={{ billId: undefined }}
            search={{ entity: po.entity.id, vendor: po.vendor.id, chip: 'all' }}
            preload="intent"
            className={`${billsLink} block w-fit`}
          >
            {PROCUREMENT_COPY.seeBills}
          </Link>
        )}
      </dd>
    </div>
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
