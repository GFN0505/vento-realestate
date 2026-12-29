import type { ApprovalRequestRow, ApprovalsTab } from '@vento/shared'
import { Avatar } from '@vento/ui/components/avatar'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Badge } from '@vento/ui/ui/badge'
import { ageText, amountText, requestState } from './approval-words'

/**
 * The row's look, shared by the list's links (desktop: `?id=`, phones: `/approvals/$id`). The
 * open row's muted words turn violet on its tint via `aria-current`, whatever its value: the
 * router writes "page" over our "true" when the address matches exactly (muted grey on the tint
 * was 4.28:1, under AA).
 */
export const approvalRowClass =
  'group flex w-full gap-3 border-b border-l-[3px] border-l-transparent px-4 py-3.5 text-left outline-hidden transition-colors last:border-b-0 hover:bg-muted/60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'

/**
 * ApprovalRow (board Approvals): the maker's initials, the title and amount, who asked and why,
 * the type chip and age. My requests and Decided add where the request stands.
 */
export function ApprovalRowContent({ row, tab }: { row: ApprovalRequestRow; tab: ApprovalsTab }) {
  const amount = row.amount ? amountText(row.amount) : null
  const state = tab === 'waiting' ? null : requestState(row)
  const when = tab === 'decided' && row.decidedAt ? row.decidedAt : row.createdAt
  return (
    <>
      <Avatar name={row.makerName} className="size-8 border bg-muted text-[11px] text-foreground" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 font-semibold text-[13px] line-clamp-2" title={row.title}>
            {row.title}
          </span>
          {amount && (
            <span className="shrink-0 font-semibold text-[13px] tabular-nums">{amount.main}</span>
          )}
        </span>
        <span className="truncate text-muted-foreground text-xs group-aria-[current]:text-selected-foreground">
          {tab === 'mine' ? '' : `${row.makerName} · `}“{row.reason}”
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge variant="outline">{row.chip}</Badge>
          {state && (
            <StatusBadge tone={state.tone} className="max-w-full truncate">
              <span className="truncate">{state.label}</span>
            </StatusBadge>
          )}
          {row.entity && (
            <span className="truncate text-muted-foreground text-xs group-aria-[current]:text-selected-foreground">
              {row.entity.name}
            </span>
          )}
          <span className="ml-auto text-muted-foreground text-[11px] tabular-nums group-aria-[current]:text-selected-foreground">
            {ageText(when)}
          </span>
        </span>
      </span>
    </>
  )
}
