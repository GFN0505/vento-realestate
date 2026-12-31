import { useQuery } from '@tanstack/react-query'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { firstChip } from './accounts-words'
import { integrationsRoute } from './integrations-route'
import { IntegrationsSheets } from './integrations-sheets'
import { INTEGRATIONS_COPY } from './integrations-words'
import { type CardHandlers, PaystackCard } from './paystack-card'
import { paystackCompaniesQuery } from './paystack-queries'
import { validateIntegrationsSearch } from './paystack-search'
import {
  preloadAccounts,
  preloadConnect,
  preloadSettlement,
  preloadSettlements,
} from './sheets-lazy'
import { useIntegrationsAddress } from './use-integrations-address'
import { usePaystackActions } from './use-paystack-actions'

/**
 * Settings → Integrations (Finance slice 11 plan §7; board SetIntegrations, connected card only):
 * one Paystack card per company in scope, by name. Follows the top bar's company. The other
 * integrations on the board come with their own slices.
 */
export function IntegrationsPage() {
  usePageTitle(INTEGRATIONS_COPY.title, { module: 'finance' })
  const raw = integrationsRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateIntegrationsSearch(raw)
  const address = useIntegrationsAddress()
  const actions = usePaystackActions()
  const query = useQuery(paystackCompaniesQuery(raw.entity))
  const cards = query.data?.items
  const on: CardHandlers = {
    connect: (id) => address.openSheet('connect', id),
    settlement: (id) => {
      preloadSettlement()
      address.openSheet('settlement', id)
    },
    disconnect: (id) => address.openSheet('disconnect', id),
    showAccounts: (id, c) => address.openPanel(id, firstChip(c.virtualAccounts)),
    preloadConnect: () => {
      preloadConnect()
      preloadSettlement()
    },
    preloadAccounts,
    showSettlements: (id, chip) => address.openSettlements(id, chip),
    preloadSettlements,
  }
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={INTEGRATIONS_COPY.title} description={INTEGRATIONS_COPY.description} />
      {query.isError && !cards ? (
        <LoadError
          message={INTEGRATIONS_COPY.loadError}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !cards ? (
        <div aria-hidden className="grid items-start gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-[10px]" />
          <Skeleton className="h-40 w-full rounded-[10px]" />
        </div>
      ) : cards.length === 0 ? (
        <EmptyState icon={Building2Icon}>{INTEGRATIONS_COPY.noCompany}</EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {cards.map((card) => (
            <PaystackCard key={card.entity.id} card={card} actions={actions} on={on} />
          ))}
        </div>
      )}
      {cards && (
        <IntegrationsSheets
          cards={cards}
          search={search}
          actions={actions}
          settled={!query.isPlaceholderData && !query.isFetching}
        />
      )}
    </div>
  )
}
