import { PHASE_LABELS, type PoDetail, type PoLine } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { amountText, quantityText } from '@/features/projects/costs/boq-words'
import { naira } from '@/features/projects/costs/money-words'
import { PROCUREMENT_COPY } from './procurement-words'
import { hasQuantity, minusQuantity } from './quantity-math'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-2.5 align-top first:pl-5 last:pr-5'

/** Under the description: the phase, then "Not in the BoQ" or "₦1,200 above BoQ" (amber). */
function LineNotes({ line }: { line: PoLine }) {
  return (
    <span className="text-muted-foreground text-xs">
      {PHASE_LABELS[line.phase.phase]}
      {line.kind === 'work' && ' · Work'}
      {line.notInBoq && ` · ${PROCUREMENT_COPY.notInBoq}`}
      {line.aboveBoq && (
        <span className="font-semibold text-status-amber-fg">
          {' '}
          · {naira(line.aboveBoq)} above BoQ
        </span>
      )}
    </span>
  )
}

/** "1,200 received" once anything has arrived on the line. */
function receivedOn(line: PoLine): string | null {
  const got = minusQuantity(line.quantity, line.leftQuantity)
  return hasQuantity(got) ? `${quantityText(got)} received` : null
}

/**
 * The PO's lines (board PODetail, Lines): Item · Qty · Rate · Amount, then VAT and the total.
 * Phones: one block per line with the same facts, so nothing scrolls sideways.
 */
export function PoLinesTable({ po }: { po: PoDetail }) {
  return (
    <section aria-labelledby="po-lines" className="flex flex-col rounded-[10px] border bg-card">
      <h2
        id="po-lines"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        Lines
      </h2>
      <table className="w-full table-fixed text-sm max-md:hidden">
        <caption className="sr-only">Lines on {po.reference}</caption>
        <colgroup>
          <col />
          <col className="w-32" />
          <col className="w-28" />
          <col className="w-40" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Item
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Qty
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Rate
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {po.lines.map((line) => {
            const got = receivedOn(line)
            return (
              <tr key={line.id}>
                <td className={td}>
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{line.description}</span>
                    <LineNotes line={line} />
                  </span>
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>
                  {amountText(line.quantity, line.unit)}
                  {got && <span className="block text-muted-foreground text-xs">{got}</span>}
                </td>
                <td className={cn(td, 'text-right tabular-nums')}>{naira(line.rate)}</td>
                <td className={cn(td, 'text-right font-semibold tabular-nums')}>
                  {naira(line.amount)}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot className="border-t">
          <Totals po={po} />
        </tfoot>
      </table>
      <ul className="flex flex-col divide-y md:hidden">
        {po.lines.map((line) => {
          const got = receivedOn(line)
          return (
            <li key={line.id} className="flex flex-col gap-1 px-4 py-3">
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0 font-medium text-sm">{line.description}</span>
                <span className="shrink-0 font-semibold text-sm tabular-nums">
                  {naira(line.amount)}
                </span>
              </span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {amountText(line.quantity, line.unit)} × {naira(line.rate)}
                {got && ` · ${got}`}
              </span>
              <LineNotes line={line} />
            </li>
          )
        })}
      </ul>
      <dl className="flex flex-col gap-1.5 border-t px-4 py-3 text-sm tabular-nums md:hidden">
        <TotalRow label="Subtotal" value={naira(po.subtotal)} />
        {po.vat && <TotalRow label={vatLabel(po.vat.rate)} value={naira(po.vat.amount)} />}
        <TotalRow label="Total" value={naira(po.total)} strong />
      </dl>
    </section>
  )
}

/** "VAT 7.5%" from the rule's rate ("7.5000"). */
export const vatLabel = (rate: string) =>
  `VAT ${rate.includes('.') ? rate.replace(/\.?0+$/, '') : rate}%`

function Totals({ po }: { po: PoDetail }) {
  const row = 'px-3 py-2 text-right tabular-nums first:pl-5 last:pr-5'
  return (
    <>
      <tr>
        <th scope="row" colSpan={3} className={cn(row, 'font-normal text-muted-foreground')}>
          Subtotal
        </th>
        <td className={row}>{naira(po.subtotal)}</td>
      </tr>
      {po.vat && (
        <tr>
          <th scope="row" colSpan={3} className={cn(row, 'font-normal text-muted-foreground')}>
            {vatLabel(po.vat.rate)}
          </th>
          <td className={row}>{naira(po.vat.amount)}</td>
        </tr>
      )}
      <tr className="border-t">
        <th scope="row" colSpan={3} className={cn(row, 'font-semibold')}>
          Total
        </th>
        <td className={cn(row, 'font-semibold')}>{naira(po.total)}</td>
      </tr>
    </>
  )
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-3', strong && 'border-t pt-1.5 font-semibold')}>
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
