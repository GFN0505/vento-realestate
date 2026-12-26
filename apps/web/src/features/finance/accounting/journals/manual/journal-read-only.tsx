import { useQuery } from '@tanstack/react-query'
import {
  type DraftLine,
  ENTRY_BALANCED,
  FX_RATE_SOURCE_LABELS,
  type JournalDraft,
  moneyText,
  notBalancedMessage,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { orpc } from '@/lib/orpc'
import { journalDateText, totalsText } from './journal-words'

/** "£12,600.00 at ₦1,960.00 · CBN official · 13 Dec 2026". */
function rateText(l: DraftLine): string | null {
  if (!l.fx) return null
  const rate = `${moneyText(l.fx.rate, 'NGN')} · ${FX_RATE_SOURCE_LABELS[l.fx.source]} · ${journalDateText(l.fx.date)}`
  return `${moneyText(l.amount, l.currency)} at ${rate}`
}

/**
 * A journal that can't change here (plan §7): waiting for approval, discarded, or shown to
 * someone without Accounting create. Its date, what it's for, each line with its details, and
 * the totals, as the approver sees them.
 */
export function JournalReadOnly({ draft }: { draft: JournalDraft }) {
  const projects = useQuery({
    ...orpc.projects.options.queryOptions({
      input: { entityId: draft.entityId, pageSize: 100 },
      staleTime: 60_000,
    }),
    enabled: draft.lines.some((l) => l.projectId),
  }).data?.items
  const companies = useQuery({
    ...entitiesQuery(),
    enabled: draft.lines.some((l) => l.counterpartyEntityId),
  }).data?.items
  const detail = (l: DraftLine) =>
    [
      rateText(l),
      l.projectId ? (projects?.find((p) => p.id === l.projectId)?.name ?? null) : null,
      l.counterpartyEntityId
        ? (companies?.find((c) => c.id === l.counterpartyEntityId)?.name ?? null)
        : null,
      l.memo,
    ]
      .filter(Boolean)
      .join(' · ')
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Date</dt>
        <dd className="tabular-nums">{journalDateText(draft.entryOn)}</dd>
        <dt className="text-muted-foreground">Description</dt>
        <dd className="[overflow-wrap:anywhere]">{draft.description}</dd>
        {draft.reason && (
          <>
            <dt className="text-muted-foreground">Reason</dt>
            <dd className="[overflow-wrap:anywhere]">{draft.reason}</dd>
          </>
        )}
      </dl>
      <ol aria-label="Lines" className="flex flex-col divide-y rounded-[12px] border bg-card">
        {draft.lines.map((l) => (
          <li key={l.id} className="flex items-start gap-3 px-3.5 py-2.5 text-sm">
            <span
              aria-hidden
              className="w-5 shrink-0 pt-px text-right text-muted-foreground tabular-nums"
            >
              {l.position}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="[overflow-wrap:anywhere]">
                <span className="text-muted-foreground">{l.side === 'debit' ? 'Dr ' : 'Cr '}</span>
                {l.code} {l.accountName}
              </span>
              {detail(l) && (
                <span className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                  {detail(l)}
                </span>
              )}
            </span>
            <span className="shrink-0 font-medium tabular-nums">{moneyText(l.ngn, 'NGN')}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
        <span className="font-medium">{totalsText(draft.totals.debits, draft.totals.credits)}</span>
        {draft.balanced ? (
          <StatusBadge tone="emerald">{ENTRY_BALANCED}</StatusBadge>
        ) : (
          <span className="text-[13px] text-status-amber-fg">
            {notBalancedMessage(moneyText(draft.totals.difference, 'NGN'))}
          </span>
        )}
      </div>
    </div>
  )
}
