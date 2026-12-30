import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type TaxesMonth, WHT_DUE_UNVERIFIED_TEXT } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, TriangleAlertIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canOpenAccounting } from '../accounting/accounting-nav'
import { CompanySection } from './company-section'
import { MonthPicker } from './month-picker'
import { taxesMonthQuery } from './taxes-queries'
import { taxesRoute } from './taxes-route'
import { validateTaxesSearch } from './taxes-search'
import { TaxesSheets } from './taxes-sheets'
import { quietCompaniesText, TAXES_COPY } from './taxes-words'
import { useEmailDone } from './use-credit-notes'
import { usePinnedMonth } from './use-pinned-month'
import { useTaxesAddress } from './use-taxes-address'

/**
 * Finance → Taxes (Finance slice 10 plan §7; no board: the detail archetype with the Finance
 * board's Taxes cards). The month ("December 2026", previous and next; it opens on the earliest
 * month with WHT left), then per company the earlier months still to remit and one card per tax
 * office with its due date, remittances and credit notes. Follows the shell's company; All
 * companies lists each company in its own section.
 */
export function TaxesPage() {
  usePageTitle(TAXES_COPY.title, { module: 'finance' })
  const raw = taxesRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateTaxesSearch(raw)
  const access = useEffectiveAccess()
  const address = useTaxesAddress()
  const query = useQuery(taxesMonthQuery({ entity: raw.entity, month: search.month }))
  const data = query.data
  useEmailDone(data, query.dataUpdatedAt)
  usePinnedMonth(raw.entity, search.month, query.isPlaceholderData ? undefined : data)
  const named = (data?.companies.length ?? 0) > 1
  // Companies with WHT first (this month or earlier); with several, the rest collapse.
  const has = (c: TaxesMonth['companies'][number]) => c.periods.length > 0 || c.earlier.length > 0
  const all = data?.companies ?? []
  const withWht = named ? [...all.filter(has), ...(all.some(has) ? [] : all.slice(0, 1))] : all
  const quiet = named ? all.filter((c) => !withWht.includes(c)) : []
  return (
    <div className="flex max-w-6xl flex-col gap-5">
      <PageHeader
        title={TAXES_COPY.title}
        description={TAXES_COPY.description}
        actions={
          data ? (
            <MonthPicker
              month={search.month ?? data.month}
              label={data.label}
              latest={data.today.slice(0, 7)}
              onPick={address.month}
            />
          ) : (
            <Skeleton aria-hidden className="h-10 w-60" />
          )
        }
      />
      {data && !data.verified && (
        <p className="flex items-start gap-1.5 text-[13px] text-status-amber-fg">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {WHT_DUE_UNVERIFIED_TEXT}
        </p>
      )}
      {query.isError && !data ? (
        <LoadError
          message={TAXES_COPY.loadError}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data ? (
        <TaxesSkeleton />
      ) : data.companies.length === 0 ? (
        <EmptyState
          icon={Building2Icon}
          action={
            canOpenAccounting(access) && (
              <Button asChild variant="outline" className="max-md:h-11">
                <Link to="/finance/accounting" search={(prev) => ({ entity: prev.entity })}>
                  {TAXES_COPY.openAccounting}
                </Link>
              </Button>
            )
          }
        >
          {TAXES_COPY.noCompanies}
        </EmptyState>
      ) : (
        <div
          aria-busy={query.isPlaceholderData || undefined}
          className="flex flex-col gap-8 transition-opacity aria-busy:opacity-60"
        >
          {withWht.map((c) => (
            <CompanySection
              key={c.entityId}
              company={c}
              label={data.label}
              named={named}
              search={search}
              canSeeBooks={canOpenAccounting(access)}
            />
          ))}
          {/* Under All companies, those with nothing this month and nothing earlier: one line. */}
          {quiet.length > 0 && (
            <p className="text-[13px] text-muted-foreground">
              {quietCompaniesText(
                quiet.map((c) => c.name),
                data.label,
              )}
            </p>
          )}
        </div>
      )}
      {data && <TaxesSheets month={data} search={search} settled={!query.isPlaceholderData} />}
    </div>
  )
}

/** The cards in their final shape while the month loads. */
function TaxesSkeleton() {
  return (
    <div aria-hidden className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {[0, 1].map((i) => (
        <div key={i} className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="mt-2 h-10 w-44" />
        </div>
      ))}
    </div>
  )
}
