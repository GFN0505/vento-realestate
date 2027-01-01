import { dueDateText, moneyText, type TransferNoticeRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon, TriangleAlertIcon } from 'lucide-react'
import {
  noticeLabel,
  noticeTone,
  outcomeText,
  rowName,
  saleLine,
  TRANSFERS_COPY,
  toldText,
} from './transfers-words'

type Props = {
  rows: readonly TransferNoticeRow[]
  onOpen: (row: TransferNoticeRow) => void
  /** On the way to a row (hover, focus): Record receipt's chunk. */
  onPreload?: () => void
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 py-2 align-middle first:pl-5 last:pr-5'
// The ring goes round the whole row (the button's overlay), not just the date.
const open =
  'text-left font-medium tabular-nums outline-hidden after:absolute after:inset-0 focus-visible:after:outline-solid focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring'
const muted = 'block truncate text-muted-foreground text-xs'

/** The line under the chip: what became of it, or when the buyer told us. */
function StatusWords({ r }: { r: TransferNoticeRow }) {
  const words = outcomeText(r) ?? toldText(r.createdAt)
  return (
    <span className="mt-0.5 line-clamp-2 text-muted-foreground text-xs tabular-nums" title={words}>
      {words}
    </span>
  )
}

/** "Shown details changed": a quiet amber marker, the icon never alone. */
export function ShownChanged({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-medium text-status-amber-fg text-xs',
        className,
      )}
    >
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      {TRANSFERS_COPY.shownChanged}
    </span>
  )
}

/**
 * Transfers to check (list archetype, no board): Sent on (and the company, when more than one is
 * in view) · Buyer (with the sale and unit) · Amount · Status (the chip, and when they told us
 * or what became of it). The whole row opens the notice.
 */
export function TransfersTable({ rows, onOpen, onPreload }: Props) {
  const companies = new Set(rows.map((r) => r.company.id)).size > 1
  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{TRANSFERS_COPY.title}</caption>
        <colgroup>
          <col className="w-[9.5rem]" />
          <col />
          <col className="w-[11rem]" />
          <col className="w-[18rem]" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              {TRANSFERS_COPY.sentOn}
            </th>
            <th scope="col" className={th}>
              Buyer
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.id} className="relative transition-colors hover:bg-muted/50">
              <td className={td}>
                <button
                  type="button"
                  aria-label={rowName(r)}
                  data-notice-id={r.id}
                  onClick={() => onOpen(r)}
                  onPointerEnter={onPreload}
                  onFocus={onPreload}
                  className={open}
                >
                  {dueDateText(r.sentOn)}
                </button>
                {companies && <span className={muted}>{r.company.name}</span>}
              </td>
              <td className={td}>
                <span className="block truncate">{r.subscription.buyerName}</span>
                <span className={cn(muted, 'tabular-nums')}>{saleLine(r)}</span>
              </td>
              <td className={cn(td, 'text-right font-medium tabular-nums')}>
                <span className="whitespace-nowrap">{moneyText(r.amount, r.currency)}</span>
                {r.shownChanged && <ShownChanged className="justify-end" />}
              </td>
              <td className={td}>
                <StatusBadge tone={noticeTone(r)}>{noticeLabel(r)}</StatusBadge>
                <StatusWords r={r} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Phones: "₦2,479,167.00 · 30 Dec 2026", the buyer and sale across the card (and what became of
 * it), then the chip and any "Shown details changed" on their own row.
 */
export function TransfersCards({ rows, onOpen, onPreload }: Props) {
  return (
    <ul aria-label={TRANSFERS_COPY.title} className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            data-notice-id={r.id}
            onClick={() => onOpen(r)}
            onPointerDown={onPreload}
            onFocus={onPreload}
            className="flex min-h-14 w-full items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold text-sm tabular-nums">
                {moneyText(r.amount, r.currency)} · {dueDateText(r.sentOn)}
              </span>
              <span className="truncate text-muted-foreground text-xs tabular-nums">
                {r.subscription.buyerName} · {r.subscription.number}
              </span>
              {outcomeText(r) && (
                <span className="truncate text-muted-foreground text-xs tabular-nums">
                  {outcomeText(r)}
                </span>
              )}
              <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <StatusBadge tone={noticeTone(r)}>{noticeLabel(r)}</StatusBadge>
                {r.shownChanged && <ShownChanged />}
              </span>
            </span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
  )
}
