import { Link } from '@tanstack/react-router'
import { dueDateText, type JournalRow, moneyText } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { foreignText, sideText, sourceRepeats } from './journals-words'
import { SourceLink } from './source-link'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-top first:pl-5 last:pr-5'

export const ENTRY = '/finance/accounting/journals/{-$entryId}' as const
export const keepEntity = (prev: Record<string, unknown>) => ({
  entity: (prev as { entity?: string }).entity,
})

/** *Reversed* on an original, *Reversal* on its mirror (slate: both are settled facts). */
export function ReversalBadge({ row }: { row: JournalRow }) {
  if (row.reversedBy) return <StatusBadge tone="slate">Reversed</StatusBadge>
  if (row.reverses) return <StatusBadge tone="slate">Reversal</StatusBadge>
  return null
}

/**
 * Journals (board Finance "Ledger & journals", tablets and computers): Entry (date under it) ·
 * Description · Accounts (Dr over Cr) · Amount (foreign under it) · Source. Columns follow the
 * table's own width, not the screen's: the sidebar and Accounting's section nav leave about
 * 460 px at 1024 and 715 px at 1280. Accounts from 42rem, Source from 64rem (below, the source
 * sits under the description unless the description names it). Description takes what's left
 * and never collapses. The whole row opens the entry; the source keeps its own link above it.
 */
export function JournalsTable({ rows }: { rows: readonly JournalRow[] }) {
  return (
    <div className="@container overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Journal entries</caption>
        <colgroup>
          <col className="w-32" />
          <col />
          <col className="hidden w-[30%] @2xl:table-column" />
          <col className="w-48" />
          <col className="hidden w-[16%] @5xl:table-column" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Entry
            </th>
            <th scope="col" className={th}>
              Description
            </th>
            <th scope="col" className={cn(th, 'hidden @2xl:table-cell')}>
              Accounts
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
            <th scope="col" className={cn(th, 'hidden @5xl:table-cell')}>
              Source
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <Row key={r.id} r={r} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({ r }: { r: JournalRow }) {
  const repeats = sourceRepeats(r)
  return (
    <tr className="relative transition-colors hover:bg-muted/50">
      <td className={td}>
        <Link
          to={ENTRY}
          params={{ entryId: r.id }}
          search={keepEntity}
          preload="intent"
          className="rounded-sm font-semibold tabular-nums outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {r.number}
        </Link>
        <span className="mt-0.5 block whitespace-nowrap text-muted-foreground text-xs tabular-nums">
          {dueDateText(r.entryDate)}
        </span>
        <div className="mt-1 empty:hidden">
          <ReversalBadge row={r} />
        </div>
      </td>
      <td className={td}>
        <span className="line-clamp-2 [overflow-wrap:anywhere]" title={r.description}>
          {r.description}
        </span>
        {!repeats && (
          <span className="relative z-10 mt-0.5 block truncate text-muted-foreground text-xs @5xl:hidden">
            <SourceLink target={r.source.target}>{r.source.label}</SourceLink>
          </span>
        )}
      </td>
      <td className={cn(td, 'hidden text-[13px] @2xl:table-cell')}>
        <span className="block truncate" title={r.debit.name}>
          <span className="text-muted-foreground">Dr </span>
          {sideText(r.debit)}
        </span>
        <span className="block truncate pl-3.5" title={r.credit.name}>
          <span className="text-muted-foreground">Cr </span>
          {sideText(r.credit)}
        </span>
      </td>
      <td className={cn(td, 'whitespace-nowrap text-right tabular-nums')}>
        <span className="block font-medium">{moneyText(r.totalNgn, 'NGN')}</span>
        {foreignText(r.foreign).map((text) => (
          <span key={text} className="block text-muted-foreground text-xs">
            {text}
          </span>
        ))}
      </td>
      <td className={cn(td, 'hidden text-[13px] @5xl:table-cell')}>
        <span className="relative z-10 block truncate" title={r.source.label}>
          <SourceLink
            target={r.source.target}
            fallback={<span className="text-muted-foreground">{r.source.label}</span>}
          >
            {r.source.label}
          </SourceLink>
        </span>
      </td>
    </tr>
  )
}
