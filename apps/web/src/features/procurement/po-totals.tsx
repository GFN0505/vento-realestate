import { cn } from '@vento/ui/lib/utils'
import { ShieldIcon } from 'lucide-react'
import { naira } from '@/features/projects/costs/money-words'
import { vatLabel } from './po-lines-table'

type Props = {
  subtotal: string
  /** The VAT when its rate is known; null without VAT. */
  vat: { rate: string; amount: string } | null
  /** A VAT-registered vendor on a PO not saved yet: VAT is added from the rule on save. */
  vatOnSave: boolean
  total: string
  /** "Needs approval by Finance, then Owner." or the refusal; null while it's asked. */
  approval: { text: string; blocked: boolean } | null
}

/**
 * The PO's totals (board POCreate, Approval card): Subtotal, VAT and Total, then who approves
 * it at this total, from the organization's rules. The amounts are the browser's working of the
 * same rounding the server uses; the server's figures replace them once saved.
 */
export function PoTotals({ subtotal, vat, vatOnSave, total, approval }: Props) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-col gap-1.5 text-sm tabular-nums">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd>{naira(subtotal)}</dd>
        </div>
        {(vat || vatOnSave) && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{vat ? vatLabel(vat.rate) : 'VAT'}</dt>
            <dd className={cn(!vat && 'text-muted-foreground')}>
              {vat ? naira(vat.amount) : 'Added on save'}
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-3 border-t pt-1.5 font-semibold">
          <dt>Total</dt>
          <dd>
            {naira(total)}
            {vatOnSave && <span className="font-normal text-muted-foreground"> + VAT</span>}
          </dd>
        </div>
      </dl>
      {approval && (
        <p
          aria-live="polite"
          className={cn(
            'flex items-start gap-2 text-[13px]',
            approval.blocked ? 'text-status-rose-fg' : 'text-muted-foreground',
          )}
        >
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {approval.text}
        </p>
      )}
    </div>
  )
}
