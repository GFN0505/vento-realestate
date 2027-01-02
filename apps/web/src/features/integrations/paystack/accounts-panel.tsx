import { useQuery } from '@tanstack/react-query'
import type { PaystackCompanyCard } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CirclePauseIcon, LoaderCircleIcon, RotateCwIcon, UsersIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { AccountRow } from './account-row'
import { ACCOUNTS_CHIPS, ACCOUNTS_PAUSED, accountsEmpty } from './accounts-words'
import { ACCOUNTS_PAGE_SIZE, virtualAccountsQuery } from './paystack-queries'
import type { AccountsChip } from './paystack-search'
import { useIntegrationsAddress } from './use-integrations-address'
import type { PaystackActions } from './use-paystack-actions'

export type AccountsPanelProps = {
  open: boolean
  card: PaystackCompanyCard | null
  status: AccountsChip
  page: number
  actions: PaystackActions
  onClose: () => void
}

/**
 * Buyers' accounts (plan §7, no board): *Need attention* · *Being set up* · *Have one*, 25 a page.
 * Each buyer who needs attention says why and offers the fix (the contact's edit sheet, or
 * **Try again**); **Try all again** retries every failed one.
 */
export function AccountsPanel(props: AccountsPanelProps) {
  return (
    <Sheet open={props.open} onOpenChange={(next) => !next && props.onClose()}>
      {props.open && props.card?.connection && <Body {...props} card={props.card} />}
    </Sheet>
  )
}

function Body({ card, status, page, actions }: AccountsPanelProps & { card: PaystackCompanyCard }) {
  const address = useIntegrationsAddress()
  const entityId = card.entity.id
  const counts = card.connection?.virtualAccounts
  // Read again while buyers are still getting accounts, so rows move between chips.
  const query = useQuery(virtualAccountsQuery(entityId, status, page, (counts?.pending ?? 0) > 0))
  const canEditContacts = can(useEffectiveAccess().permissions, 'sales', 'edit')
  const data = query.data
  const failed = counts?.failed ?? 0
  const retryingAll = actions.pending?.kind === 'retry' && actions.pending.key === entityId
  // While Vento Real Estate has Paystack paused no account can be made, so nothing to retry (U13).
  const canRetry = card.canConnect && !card.paused
  return (
    <SheetFrame
      title="Buyers' accounts"
      description={card.entity.name}
      className="sm:w-[min(100vw,560px)]"
      lead={<UsersIcon aria-hidden className="size-5 text-muted-foreground" />}
      // Integrations puts focus back on **Show** (useReturnFocus).
      onCloseAutoFocus={(event) => event.preventDefault()}
      footer={
        canRetry && status === 'failed' && failed > 0 ? (
          <div className="flex justify-end">
            <Button
              type="button"
              onClick={() => void actions.retry(entityId)}
              disabled={actions.pending !== null}
              aria-busy={retryingAll || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {retryingAll ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <RotateCwIcon aria-hidden />
              )}
              Try all again
            </Button>
          </div>
        ) : undefined
      }
    >
      {card.paused && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-md border border-status-amber-border bg-status-amber-bg px-3 py-2.5 text-[13px] text-status-amber-fg"
        >
          <CirclePauseIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{ACCOUNTS_PAUSED}</span>
        </p>
      )}
      <FilterChips
        label="Show buyers"
        chips={ACCOUNTS_CHIPS}
        value={status}
        onChange={address.chip}
        className="flex-wrap"
      />
      {query.isError && !data ? (
        <LoadError
          message="Buyers' accounts couldn't load. Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={UsersIcon}>{accountsEmpty(status)}</EmptyState>
      ) : (
        <ul
          aria-busy={query.isPlaceholderData || undefined}
          className={cn('flex flex-col divide-y', query.isPlaceholderData && 'opacity-60')}
        >
          {data.items.map((row) => (
            <AccountRow
              key={row.id}
              row={row}
              canRetry={canRetry}
              canEditContacts={canEditContacts}
              actions={actions}
              entityId={entityId}
            />
          ))}
        </ul>
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={ACCOUNTS_PAGE_SIZE}
          total={data.total}
          onPage={address.page}
        />
      )}
    </SheetFrame>
  )
}
