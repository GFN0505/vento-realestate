import { Link } from '@tanstack/react-router'
import { type DraftRow, dueDateText, moneyText } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import type { MouseEvent } from 'react'
import { linesText } from '../books/opening-words'
import { CameBackBadge, CameBackLine } from './draft-came-back'
import { loadJournalSheet } from './journal-sheet-door'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-3 align-top first:pl-5 last:pr-5'

export type DraftsProps = {
  rows: readonly DraftRow[]
  /** Waiting for approval: when each was sent. */
  sent: boolean
  onOpen: (id: string) => void
}

/** A plain click opens the sheet through the address (Back closes it); a new tab keeps the link. */
export function openOnClick(id: string, onOpen: (id: string) => void) {
  return (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    onOpen(id)
  }
}

export const draftSearch = (id: string) => (prev: Record<string, unknown>) => ({
  ...prev,
  journal: id,
})

/**
 * Drafts and Waiting for approval (plan §7): Date · Description (its lines under it) · Total ·
 * Drafted by, and Sent on the waiting chip. A row opens the Manual journal sheet. Drafts have no
 * JE number: they're numbered when they post (decision 0065).
 */
export function DraftsTable({ rows, sent, onOpen }: DraftsProps) {
  return (
    <div className="@container overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">
          {sent ? 'Journals waiting for approval' : 'Journal drafts'}
        </caption>
        <colgroup>
          {/* Date and Total stay narrow; Drafted by and Sent join only where the description
              keeps 16rem or more beside them. */}
          <col className="w-28" />
          <col />
          <col className="w-36" />
          <col className="hidden w-[16%] @3xl:table-column" />
          {sent && <col className="hidden w-32 @4xl:table-column" />}
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Date
            </th>
            <th scope="col" className={th}>
              Description
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Total
            </th>
            <th scope="col" className={cn(th, 'hidden @3xl:table-cell')}>
              Drafted by
            </th>
            {sent && (
              <th scope="col" className={cn(th, 'hidden @4xl:table-cell')}>
                Sent
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.id} className="relative transition-colors hover:bg-muted/50">
              <td className={cn(td, 'whitespace-nowrap tabular-nums')}>{dueDateText(r.entryOn)}</td>
              <td className={td}>
                <Link
                  to="."
                  search={draftSearch(r.id)}
                  preload="intent"
                  onClick={openOnClick(r.id, onOpen)}
                  onPointerEnter={() => void loadJournalSheet().catch(() => {})}
                  onFocus={() => void loadJournalSheet().catch(() => {})}
                  className="line-clamp-2 rounded-sm font-medium outline-hidden [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {r.description}
                </Link>
                {/* The badge on its own line, so the description keeps the cell's width. */}
                {r.cameBack && (
                  <span className="mt-1.5 flex flex-col items-start gap-0.5">
                    <CameBackBadge cameBack={r.cameBack} />
                    <CameBackLine cameBack={r.cameBack} />
                  </span>
                )}
                <span className="mt-0.5 block text-muted-foreground text-xs">
                  {linesText(r.lineCount)}
                  {/* Below the columns' breakpoints, who drafted it and when it was sent. */}
                  <span className="@3xl:hidden"> · {r.createdBy}</span>
                  {sent && r.sentAt && (
                    <span className="@4xl:hidden"> · sent {formatDate(r.sentAt)}</span>
                  )}
                </span>
              </td>
              <td className={cn(td, 'whitespace-nowrap text-right font-medium tabular-nums')}>
                {moneyText(r.totalNgn, 'NGN')}
              </td>
              <td className={cn(td, 'hidden truncate @3xl:table-cell')} title={r.createdBy}>
                {r.createdBy}
              </td>
              {sent && (
                <td className={cn(td, 'hidden whitespace-nowrap tabular-nums @4xl:table-cell')}>
                  {r.sentAt ? formatDate(r.sentAt) : ''}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
