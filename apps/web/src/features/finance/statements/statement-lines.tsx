import { dueDateText, type StatementLineRow, type StatementTab } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon } from 'lucide-react'
import {
  lineAmountText,
  lineName,
  matchToText,
  recordable,
  STATEMENT_COPY,
} from './statement-words'

/** What a row can do, by tab and by who's looking. */
export type LineActions = {
  open: (line: StatementLineRow) => void
  notBuyer: (line: StatementLineRow) => void
  /** Finance create: Confirm, Find buyer, Not buyer money. */
  canMatch: boolean
  /** Accounting create with the ledger: Record bank item on a debit. */
  canItem: boolean
  onPreload?: () => void
}

type Props = LineActions & {
  rows: readonly StatementLineRow[]
  tab: StatementTab
  /** Under the date: the line's bank account, where lines from several accounts are listed. */
  accountOf?: (line: StatementLineRow) => string
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-middle first:pl-5 last:pr-5'

/** The Match to column: the proposal (amber for a Check) or what became of it, and any moved date. */
function MatchTo({ l }: { l: StatementLineRow }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span
        className={cn(
          'line-clamp-2 text-[13px] [overflow-wrap:anywhere]',
          l.match ? 'text-status-emerald-fg' : l.proposal === 'check' && 'text-status-amber-fg',
          !l.match && l.proposal !== 'check' && l.proposal !== 'none' && 'font-medium',
          l.proposal === 'none' && !l.match && 'text-muted-foreground',
        )}
      >
        {matchToText(l)}
      </span>
      {l.left && !l.match && (
        <span className="line-clamp-1 text-muted-foreground text-xs">
          Left for later · {l.left.note}
        </span>
      )}
      {l.movedWords && <span className="text-muted-foreground text-xs">{l.movedWords}</span>}
    </span>
  )
}

/** The row's one action, quieter than the bulk button (board: Confirm · Match · Record). */
export function RowAction({
  l,
  tab,
  ...a
}: LineActions & { l: StatementLineRow; tab: StatementTab }) {
  const small = 'max-md:h-11'
  if (tab === 'done' || l.match) return null
  // A journal to clear it is on its way: the sheet says where it stands.
  if (l.clearing) {
    return (
      <Button variant="ghost" size="sm" onClick={() => a.open(l)} className={small}>
        {STATEMENT_COPY.review}
      </Button>
    )
  }
  if (l.direction === 'debit') {
    if (!recordable(l)) return null
    if (!a.canItem) {
      return <span className="text-muted-foreground text-xs">{STATEMENT_COPY.notMatchedR1}</span>
    }
    return (
      <Button variant="outline" size="sm" onClick={() => a.notBuyer(l)} className={small}>
        {STATEMENT_COPY.recordItem}
      </Button>
    )
  }
  if (!a.canMatch || l.proposal === 'before_start') return null
  if (tab === 'unmatched') {
    return (
      <span className="flex justify-end gap-2 whitespace-nowrap">
        <Button variant="outline" size="sm" onClick={() => a.open(l)} className={small}>
          {STATEMENT_COPY.findBuyer}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => a.notBuyer(l)} className={small}>
          {STATEMENT_COPY.notBuyer}
        </Button>
      </span>
    )
  }
  // One click confirms an exact match; anything else is looked at first.
  return (
    <Button variant="outline" size="sm" onClick={() => a.open(l)} className={small}>
      {l.proposal === 'check' || tab === 'check' ? STATEMENT_COPY.review : STATEMENT_COPY.confirm}
    </Button>
  )
}

/**
 * A tab's lines (board PaymentMatching): Date · Narration · Amount · Match to · the action. The
 * date opens the line's sheet; money out shows "−₦2,350.00". Lines are the bank's text, shown as
 * printed.
 */
export function StatementTable({ rows, tab, accountOf, ...actions }: Props) {
  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Statement lines</caption>
        <colgroup>
          <col className="w-[8.5rem]" />
          <col />
          <col className="w-[10rem]" />
          <col className="w-[30%]" />
          <col className={tab === 'unmatched' ? 'w-[15.5rem]' : 'w-[13rem]'} />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Date
            </th>
            <th scope="col" className={th}>
              Bank narration
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
            <th scope="col" className={th}>
              {tab === 'done' ? 'Matched to' : 'Match to'}
            </th>
            <th scope="col" className={th}>
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((l) => (
            <tr
              key={l.id}
              className={cn(
                'transition-colors hover:bg-muted/40',
                l.match && 'bg-status-emerald-bg/40',
              )}
            >
              <td className={td}>
                <button
                  type="button"
                  aria-label={lineName(l)}
                  data-line-id={l.id}
                  onClick={() => actions.open(l)}
                  onPointerEnter={actions.onPreload}
                  onFocus={actions.onPreload}
                  className="rounded-sm text-left font-medium tabular-nums underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {dueDateText(l.lineOn)}
                </button>
              </td>
              <td className={td}>
                <span
                  className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]"
                  title={l.narration}
                >
                  {l.narration}
                </span>
                {/* Under the narration, where the account number has room to show in full. */}
                {accountOf && (
                  <span className="block text-muted-foreground text-xs tabular-nums">
                    {accountOf(l)}
                  </span>
                )}
              </td>
              <td className={cn(td, 'whitespace-nowrap text-right font-medium tabular-nums')}>
                {lineAmountText(l)}
              </td>
              <td className={td}>
                <MatchTo l={l} />
              </td>
              <td className={cn(td, 'text-right')}>
                <RowAction l={l} tab={tab} {...actions} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Phones (board MatchingMobile): amount and date, the narration, the match, then the action. */
export function StatementCards({ rows, tab, accountOf, ...actions }: Props) {
  return (
    <ul aria-label="Statement lines" className="flex flex-col gap-2">
      {rows.map((l) => (
        <li key={l.id} className="flex flex-col gap-2 rounded-[14px] border bg-card px-3.5 py-3">
          <button
            type="button"
            data-line-id={l.id}
            // Named by what it shows (amount, day, narration, match): a shorter label would
            // drop words a voice-control user reads off the card (WCAG 2.5.3).
            onClick={() => actions.open(l)}
            onPointerDown={actions.onPreload}
            className="flex min-h-11 w-full items-start gap-3 text-left outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold text-sm tabular-nums">
                {lineAmountText(l)} · {dueDateText(l.lineOn)}
              </span>
              {accountOf && <span className="text-muted-foreground text-xs">{accountOf(l)}</span>}
              <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                {l.narration}
              </span>
              <MatchTo l={l} />
            </span>
            <ChevronRightIcon
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
          </button>
          <RowActionRow l={l} tab={tab} {...actions} />
        </li>
      ))}
    </ul>
  )
}

function RowActionRow(props: LineActions & { l: StatementLineRow; tab: StatementTab }) {
  const action = RowAction(props)
  return action ? <div className="flex justify-end border-t pt-2">{action}</div> : null
}
