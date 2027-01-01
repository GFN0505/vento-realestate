import { dueDateText, paidText, UNMATCHED_REASON_LABELS, type UnmatchedRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import {
  clearedText,
  fromText,
  lagosDayText,
  leftText,
  rowLabel,
  rowTone,
  UNMATCHED_COPY,
} from './unmatched-words'

type Props = {
  rows: readonly UnmatchedRow[]
  /**
   * The payment whose details show beside the list (wide screens). The panel says the reason in
   * words and where it came from, so the list keeps to the board's columns there.
   */
  selected?: string | undefined
  onOpen: (row: UnmatchedRow) => void
  /** On the way to a row (hover, focus): the match panel's chunk. */
  onPreload?: () => void
}

/** "left for later by Aisha Bello · 2 Jan 2027" */
const leftWords = (r: UnmatchedRow) =>
  r.left ? `left for later by ${r.left.by} · ${lagosDayText(r.left.at)}` : null

/**
 * The line under the chip: the reason while it waits (and who left it for later, when), else what
 * became of it ("RCT-0212 · by Aisha Bello · 2 Jan 2027", "Refunded in Paystack · by …").
 * Beside the details panel the reason is in the chip and the panel, so it's left out.
 */
function statusWords(r: UnmatchedRow, beside = false): string {
  if (r.status === 'resolved' && r.resolved)
    return `${r.resolved.receipt.number} · by ${r.resolved.by} · ${lagosDayText(r.resolved.at)}`
  if (r.status === 'dismissed' && r.closed)
    return `Refunded in Paystack · by ${r.closed.by} · ${lagosDayText(r.closed.at)}`
  if (r.status === 'dismissed') return 'Refunded in Paystack'
  if (r.status === 'cleared' && r.cleared) return clearedText(r.cleared)
  if (r.status === 'cleared') return 'Cleared with a journal'
  const left = leftWords(r)
  if (beside) return r.left ? leftText(r.left) : ''
  return left ? `${r.reasonWords} · ${left}` : r.reasonWords
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 py-2 align-middle first:pl-5 last:pr-5'
// The ring goes round the whole row (the button's overlay), not just the date.
const open =
  'text-left font-medium tabular-nums outline-hidden after:absolute after:inset-0 focus-visible:after:outline-solid focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring'
const muted = 'block truncate text-muted-foreground text-xs'

/** "12 Dec 2026 · ₦2,479,167.00 · KELECHI OBI": each row's button names its payment. */
const rowName = (r: UnmatchedRow) =>
  [
    dueDateText(r.receivedOn),
    paidText(r.amount, r.currency),
    r.payer ?? UNMATCHED_REASON_LABELS[r.reason],
  ].join(' · ')

function Payer({ r }: { r: UnmatchedRow }) {
  return r.payer ? (
    r.payer
  ) : (
    <span className="text-muted-foreground">{UNMATCHED_COPY.notGiven}</span>
  )
}

/**
 * Unmatched money in (board UnmatchedReceipts' list): Received (and which company, when there's more
 * than one) · Payer · Amount · Reason (the chip, and the line it stands for). Beside the details panel: Received
 * (with the payer) · Amount · Reason. Oldest first; the whole row opens it.
 */
export function UnmatchedTable({ rows, selected, onOpen, onPreload }: Props) {
  const beside = selected !== undefined
  // "Paystack · company" only tells payments apart when more than one company is in view.
  const companies = new Set(rows.map((r) => r.company.id)).size > 1
  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{UNMATCHED_COPY.title}</caption>
        <colgroup>
          <col className={beside ? undefined : 'w-[9.5rem]'} />
          {!beside && <col />}
          <col className="w-[11rem]" />
          <col className="w-[12rem]" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Received
            </th>
            {!beside && (
              <th scope="col" className={th}>
                Payer
              </th>
            )}
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
            <th scope="col" className={th}>
              {rows[0] && rows[0].status !== 'open' ? UNMATCHED_COPY.statusHeader : 'Reason'}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => {
            const on = r.id === selected
            return (
              <tr
                key={r.id}
                className={cn(
                  'relative transition-colors hover:bg-muted/50',
                  // Muted grey fails AA on the selected tint: its words take the tint's ink.
                  on &&
                    'bg-selected hover:bg-selected [&_.text-muted-foreground]:text-selected-foreground',
                )}
              >
                <td className={td}>
                  <button
                    type="button"
                    aria-current={on || undefined}
                    aria-label={rowName(r)}
                    data-unmatched-id={r.id}
                    onClick={() => onOpen(r)}
                    onPointerEnter={onPreload}
                    onFocus={onPreload}
                    className={open}
                  >
                    {dueDateText(r.receivedOn)}
                  </button>
                  {beside ? (
                    <span className={muted} title={r.payer ?? undefined}>
                      <Payer r={r} />
                    </span>
                  ) : (
                    companies && <span className={muted}>{fromText(r.company.name)}</span>
                  )}
                </td>
                {!beside && (
                  <td className={td}>
                    <span className="block truncate" title={r.payer ?? undefined}>
                      <Payer r={r} />
                    </span>
                    {r.sale && (
                      <span className={cn(muted, 'tabular-nums')}>
                        {r.buyer ? `${r.buyer.name} · ` : ''}
                        {r.sale.number}
                      </span>
                    )}
                  </td>
                )}
                <td className={cn(td, 'text-right font-medium tabular-nums')}>
                  <span className="whitespace-nowrap">{paidText(r.amount, r.currency)}</span>
                </td>
                <td className={td}>
                  <StatusBadge tone={rowTone(r)}>{rowLabel(r)}</StatusBadge>
                  {(!beside || r.status !== 'open' || r.left) && (
                    <span
                      className="mt-0.5 line-clamp-2 text-muted-foreground text-xs tabular-nums"
                      title={statusWords(r, beside)}
                    >
                      {statusWords(r, beside)}
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Phones (board UnmatchedMobile): "₦4,600,000.00 · 25 Nov 2026", then the payer and the chip. */
export function UnmatchedCards({ rows, onOpen, onPreload }: Omit<Props, 'selected'>) {
  return (
    <ul aria-label={UNMATCHED_COPY.title} className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            data-unmatched-id={r.id}
            onClick={() => onOpen(r)}
            onPointerDown={onPreload}
            onFocus={onPreload}
            className="flex min-h-14 w-full items-center gap-3 rounded-[14px] border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold text-sm tabular-nums">
                {paidText(r.amount, r.currency)} · {dueDateText(r.receivedOn)}
              </span>
              <span className="flex items-center justify-between gap-2.5">
                <span className="flex min-w-0 flex-col text-muted-foreground text-xs">
                  {r.status === 'open' ? (
                    <>
                      <span className="truncate">{r.payer ?? r.reasonWords}</span>
                      {r.left && <span className="text-pretty">{leftWords(r)}</span>}
                    </>
                  ) : (
                    <span className="truncate">{statusWords(r)}</span>
                  )}
                </span>
                <StatusBadge tone={rowTone(r)}>{rowLabel(r)}</StatusBadge>
              </span>
            </span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
  )
}
