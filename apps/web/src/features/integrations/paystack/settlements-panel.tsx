import { useQuery } from '@tanstack/react-query'
import { NO_SETTLEMENTS_YET, type PaystackCompanyCard } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { BanknoteIcon, LoaderCircleIcon, RefreshCwIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { canOpenAccounting } from '@/features/finance/accounting/accounting-nav'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { SETTLEMENTS_PAGE_SIZE, settlementsQuery } from './paystack-queries'
import type { SettlementsChip } from './paystack-search'
import { SettlementRow } from './settlement-row'
import { SETTLEMENTS_CHIPS, SETTLEMENTS_COPY } from './settlements-words'
import { useIntegrationsAddress } from './use-integrations-address'
import type { PaystackActions } from './use-paystack-actions'

export type SettlementsPanelProps = {
  open: boolean
  card: PaystackCompanyCard | null
  chip: SettlementsChip
  page: number
  actions: PaystackActions
  onClose: () => void
}

/**
 * Paystack settlements (plan §7, no board: the buyers' accounts panel's pattern): *Flagged* · *All*,
 * 25 a page, newest first. Each says what Paystack paid and whether it adds up to its payments,
 * with its journal entry; one that doesn't takes **Mark explained**. **Read settlements now** asks
 * Paystack at once instead of waiting for 06:00.
 */
export function SettlementsPanel(props: SettlementsPanelProps) {
  return (
    <Sheet open={props.open} onOpenChange={(next) => !next && props.onClose()}>
      {props.open && props.card?.connection && <Body {...props} card={props.card} />}
    </Sheet>
  )
}

function Body({
  card,
  chip,
  page,
  actions,
}: SettlementsPanelProps & { card: PaystackCompanyCard }) {
  const address = useIntegrationsAddress()
  const access = useEffectiveAccess()
  const entityId = card.entity.id
  const query = useQuery(settlementsQuery(entityId, chip === 'flagged', page))
  const canCreate = can(access.permissions, 'finance', 'create')
  const canOpenJournal = canOpenAccounting(access)
  const reading = actions.pending?.kind === 'read-settlements' && actions.pending.key === entityId
  const data = query.data
  return (
    <SheetFrame
      title={SETTLEMENTS_COPY.title}
      description={card.entity.name}
      className="sm:w-[min(100vw,560px)]"
      lead={<BanknoteIcon aria-hidden className="size-5 text-muted-foreground" />}
      // Integrations puts focus back on what opened it (useReturnFocus).
      onCloseAutoFocus={(event) => event.preventDefault()}
      footer={
        canCreate ? (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => void actions.readSettlements(entityId)}
              disabled={actions.pending !== null}
              aria-busy={reading || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {reading ? (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              ) : (
                <RefreshCwIcon aria-hidden />
              )}
              {SETTLEMENTS_COPY.readNow}
            </Button>
          </div>
        ) : undefined
      }
    >
      <FilterChips
        label={SETTLEMENTS_COPY.chipsLabel}
        chips={SETTLEMENTS_CHIPS}
        value={chip}
        onChange={address.settlementsChip}
      />
      {query.isError && !data ? (
        <LoadError
          message={SETTLEMENTS_COPY.loadError}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState icon={BanknoteIcon}>
          {chip === 'flagged' ? SETTLEMENTS_COPY.flaggedEmpty : NO_SETTLEMENTS_YET}
        </EmptyState>
      ) : (
        <ul
          aria-label={SETTLEMENTS_COPY.title}
          aria-busy={query.isPlaceholderData || undefined}
          className={cn('flex flex-col divide-y', query.isPlaceholderData && 'opacity-60')}
        >
          {data.items.map((row) => (
            <SettlementRow
              key={row.id}
              row={row}
              entityId={entityId}
              canExplain={canCreate}
              canOpenJournal={canOpenJournal}
            />
          ))}
        </ul>
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={SETTLEMENTS_PAGE_SIZE}
          total={data.total}
          onPage={address.page}
        />
      )}
    </SheetFrame>
  )
}
