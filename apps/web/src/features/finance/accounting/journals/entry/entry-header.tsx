import {
  approvedByText,
  draftedAndApprovedText,
  ENTRY_BALANCED,
  type EntryDetail,
  POSTED_AUTOMATICALLY,
  postedByText,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import type { ReactNode } from 'react'
import { ReversalBadge } from '../journals-table'
import { entryTitle, postedAtText, SOURCE_ACTIONS } from '../journals-words'
import { SourceLink, TAP, useCanOpenSource } from '../source-link'
import { reversalSentences, sourceLine } from './entry-words'

/**
 * The entry's header (detail archetype): the company, "JE-0214 · 12 Dec 2026" with *Balanced*,
 * the description, then where it came from (with its link), who posted it and, for the opening
 * balances, who approved them; a manual journal's drafter and approver, and its reason when it
 * gave one (a control account) and no reversal sentence already shows it.
 */
export function EntryHeader({ e, actions }: { e: EntryDetail; actions?: ReactNode }) {
  const target = e.source.target
  const canOpen = useCanOpenSource(target)
  // The opening entry's link sits on its approval line instead.
  const sourceAction = canOpen && !e.approvedBy
  const reasonHere = e.reason && reversalSentences(e).length === 0
  return (
    <header className="flex flex-col gap-2">
      <p className="truncate font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]">
        {e.companyName}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h1
          id="entry-title"
          tabIndex={-1}
          className="font-heading font-semibold text-2xl tabular-nums tracking-[-0.02em] outline-hidden"
        >
          {entryTitle(e)}
        </h1>
        <StatusBadge tone="emerald">{ENTRY_BALANCED}</StatusBadge>
        <ReversalBadge row={e} />
        {actions}
      </div>
      <p className="text-[15px] [overflow-wrap:anywhere]">{e.description}</p>
      <ul className="flex flex-col gap-1 text-[13px] text-muted-foreground tabular-nums">
        <li>
          <span className="text-foreground">{sourceLine(e.source.label)}</span>
          {sourceAction && (
            <>
              {' · '}
              <SourceLink target={target} className={TAP}>
                {SOURCE_ACTIONS[target.kind]}
              </SourceLink>
            </>
          )}
        </li>
        <li>
          {e.postedBy ? postedByText(postedAtText(e.postedAt), e.postedBy) : POSTED_AUTOMATICALLY}
        </li>
        {e.draftedBy && <li>{draftedAndApprovedText(e.draftedBy, e.approvedBy)}</li>}
        {e.approvedBy && !e.draftedBy && (
          <li>
            {approvedByText(e.approvedBy)}
            {canOpen && target && (
              <>
                {' · '}
                <SourceLink target={target} className={TAP}>
                  {SOURCE_ACTIONS[target.kind]}
                </SourceLink>
              </>
            )}
          </li>
        )}
        {reasonHere && <li className="[overflow-wrap:anywhere]">Reason: {e.reason}</li>}
      </ul>
    </header>
  )
}
