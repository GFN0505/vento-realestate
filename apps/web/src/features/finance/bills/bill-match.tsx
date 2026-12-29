import {
  type Bill,
  type BillLine,
  Decimal,
  moneyText,
  PHASE_LABELS,
  type PoMatch,
  PROJECT_COST_ROLE_LABELS,
  quantityWithUnit,
  WHT_CATEGORY_LABELS,
} from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'

type MatchLine = PoMatch['lines'][number]

/** "Matches", "₦100.00 a bag above the PO", or more than is received and not billed. */
function result(l: MatchLine, voided: boolean): { tone: StatusTone; label: string } {
  if (voided) return { tone: 'slate', label: 'Released' }
  if (l.result === 'over_unbilled') return { tone: 'rose', label: 'More than is unbilled' }
  if (l.result === 'rate_differs') {
    const by = new Decimal(l.billRate).minus(l.poRate)
    const unit = l.unit.trim() || 'unit'
    return {
      tone: 'amber',
      label: `${moneyText(by.abs(), 'NGN')} a ${unit} ${by.isPositive() ? 'above' : 'below'} the PO`,
    }
  }
  return { tone: 'emerald', label: 'Matches' }
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]">
        {label}
      </dt>
      <dd className="truncate font-medium text-[13px] tabular-nums">{children}</dd>
    </div>
  )
}

/**
 * The 3-way match (board VendorBill): per PO line, Ordered · Received · Billed before · This
 * bill, the PO's rate against the bill's, the deliveries this bill takes ("GRN-0003 · 3 Dec ·
 * 1,200 bags") and a result. A void bill took nothing: its lines read "Released".
 */
export function BillMatch({ bill }: { bill: Bill }) {
  const match = bill.match
  if (!match || match.lines.length === 0) return null
  const voided = bill.status === 'void'
  return (
    <section aria-labelledby="bill-match" className={CARD}>
      <h2 id="bill-match" className={CARD_TITLE}>
        Match with {match.purchaseOrder.reference}
      </h2>
      <ul className="flex flex-col divide-y">
        {match.lines.map((l) => {
          const r = result(l, voided)
          const q = (value: string) => quantityWithUnit(value, l.unit)
          return (
            <li
              key={l.purchaseOrderLineId}
              className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0 font-semibold text-[13px]">{l.description}</span>
                <StatusBadge tone={r.tone}>{r.label}</StatusBadge>
              </div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Cell label="Ordered">{q(l.ordered)}</Cell>
                <Cell label="Received">{q(l.received)}</Cell>
                <Cell label="Billed before">{q(l.billedBefore)}</Cell>
                <Cell label="This bill">{q(l.thisBill)}</Cell>
                <Cell label="PO rate">{moneyText(l.poRate, 'NGN')}</Cell>
                <Cell label="Bill rate">{moneyText(l.billRate, 'NGN')}</Cell>
              </dl>
              {!new Decimal(l.heldByOthers).isZero() && (
                <p className="text-muted-foreground text-xs tabular-nums">
                  {q(l.heldByOthers)} held by other bills not yet approved
                </p>
              )}
              {l.deliveries.length > 0 && (
                <ul aria-label="Deliveries" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {l.deliveries.map((d) => (
                    <li key={d.reference} className="text-muted-foreground tabular-nums">
                      <span className="font-medium text-foreground">{d.reference}</span> ·{' '}
                      {formatDate(d.receivedOn).slice(0, -5)} · {q(d.quantity)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** A free line's target in plain words: "Project cost · Victoria Gardens · Roof". */
export function lineTarget(l: BillLine): string {
  switch (l.kind) {
    case 'project':
      return [
        l.costRole
          ? `Project cost: ${PROJECT_COST_ROLE_LABELS[l.costRole].toLowerCase()}`
          : 'Project cost',
        l.project?.name,
        l.phase && PHASE_LABELS[l.phase.phase],
      ]
        .filter(Boolean)
        .join(' · ')
    case 'account':
      return [l.account && `${l.account.code} ${l.account.name}`, l.project?.name]
        .filter(Boolean)
        .join(' · ')
    case 'old_books':
      return 'Invoice from the old books · clears accrued expenses'
    default:
      return [l.project?.name, l.phase && PHASE_LABELS[l.phase.phase]].filter(Boolean).join(' · ')
  }
}

/**
 * Every line as billed: what it is, where it goes, its amount and VAT, the WHT category, and a
 * PO line's quantity × rate with the amber price difference beside it.
 */
export function BillLines({ bill }: { bill: Bill }) {
  return (
    <section aria-labelledby="bill-lines" className={CARD}>
      <h2 id="bill-lines" className={CARD_TITLE}>
        Lines
      </h2>
      <ol className="flex flex-col divide-y">
        {bill.lines.map((l) => (
          <li key={l.id} className="flex flex-col gap-1 py-2.5 text-[13px] first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 font-medium">{l.description}</span>
              <span className="shrink-0 font-semibold tabular-nums">
                {moneyText(l.amount, 'NGN')}
              </span>
            </div>
            <span className="text-muted-foreground text-xs">{lineTarget(l)}</span>
            {l.quantity && l.rate && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {quantityWithUnit(l.quantity, l.unit ?? '')} × {moneyText(l.rate, 'NGN')}
              </span>
            )}
            {l.rateDiffers && (
              <span className="font-semibold text-status-amber-fg text-xs tabular-nums">
                {l.rateDiffers}
              </span>
            )}
            <span className="text-muted-foreground text-xs tabular-nums">
              {l.vat === 'standard'
                ? `VAT ${moneyText(l.vatAmount, 'NGN')}`
                : `No VAT${l.noVatReason ? ` · ${l.noVatReason}` : ''}`}
              {' · WHT '}
              {WHT_CATEGORY_LABELS[l.whtCategory].toLowerCase()}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
