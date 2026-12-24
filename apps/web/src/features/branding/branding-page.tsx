import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { BrandingView } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { isNotFound } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { usePageTitle } from '@/features/shell/use-page-title'
import { BrandingFormLayout } from './branding-form'
import { brandingQuery } from './branding-queries'
import { BRANDING_COPY } from './branding-words'
import { CompanyModeNotice, CompanySameCard } from './company-mode'

const route = getRouteApi('/_app/_shell/settings/branding')

/**
 * Settings → Branding (board SetBranding, J-ONB-14): the organization's brand, or with
 * `?company=` one company's own. Owners and admins change it; everyone else with Settings view
 * reads it.
 */
export function BrandingPage() {
  usePageTitle(BRANDING_COPY.title, { module: 'settings' })
  const { company } = route.useSearch()
  const me = useMe()
  const organization = me.organization?.name ?? 'your organization'
  const query = useQuery(brandingQuery(company))
  const view = query.data
  const missing = Boolean(company) && query.isError && !view && isNotFound(query.error)
  const title = view?.company ? BRANDING_COPY.companyTitle(view.company.name) : BRANDING_COPY.title
  const description = view?.company
    ? BRANDING_COPY.companyDescription(organization)
    : BRANDING_COPY.description

  return (
    <div className="flex flex-col gap-6">
      {company && (
        <Link
          to="/settings/companies"
          className="-mb-3 inline-flex w-fit items-center gap-1.5 rounded-sm text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:h-11"
        >
          <ArrowLeftIcon aria-hidden className="size-4" />
          {BRANDING_COPY.backToCompanies}
        </Link>
      )}
      <PageHeader
        title={view || !company || missing ? title : <Skeleton className="h-7 w-56" />}
        description={description}
      />
      {missing ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {BRANDING_COPY.companyMissing}
          </p>
          <Link
            to="/settings/companies"
            className="inline-flex items-center rounded-sm font-semibold text-[13px] text-link outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:h-11"
          >
            {BRANDING_COPY.goToCompanies}
          </Link>
        </div>
      ) : query.isError && !view ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {BRANDING_COPY.loadFailed}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            className="max-md:h-11"
          >
            Try again
          </Button>
        </div>
      ) : !view ? (
        <BrandingSkeleton />
      ) : (
        <BrandingBody
          // A company switched between its own and the organization's starts afresh.
          key={`${company ?? 'organization'}:${view.company?.mode ?? ''}`}
          view={view}
          organization={organization}
        />
      )}
    </div>
  )
}

function BrandingBody({ view, organization }: { view: BrandingView; organization: string }) {
  // **Use its own branding** on a company still on the organization's.
  const [startedOwn, setStartedOwn] = useState(false)
  if (view.company?.mode === 'same' && !startedOwn) {
    return (
      <CompanySameCard
        view={view}
        organization={organization}
        onUseOwn={() => setStartedOwn(true)}
      />
    )
  }
  const notice = view.company ? (
    <CompanyModeNotice view={view} organization={organization} />
  ) : view.can.edit ? null : (
    <ReadOnlyNote>{BRANDING_COPY.readOnly}</ReadOnlyNote>
  )
  return <BrandingFormLayout view={view} notice={notice} />
}

function BrandingSkeleton() {
  return (
    <div aria-hidden className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-40 rounded-[10px]" />
        <Skeleton className="h-48 rounded-[10px]" />
        <Skeleton className="h-64 rounded-[10px]" />
      </div>
      <Skeleton className="h-[46rem] rounded-[10px] max-xl:hidden" />
    </div>
  )
}
