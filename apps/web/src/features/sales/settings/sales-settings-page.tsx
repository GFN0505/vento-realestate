import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { usePageTitle } from '@/features/shell/use-page-title'
import { salesSettingsQuery } from '../units/units-queries'
import { SalesSettingsForm } from './sales-settings-form'

/**
 * Settings → Sales (pattern: settings page; replaces "Fee and sales defaults"): the discount
 * limit and FX rate check (what needs approval), and how long holds and offers last. Owners and
 * admins with every company change them; everyone else reads them.
 */
export function SalesSettingsPage() {
  usePageTitle('Sales settings', { module: 'sales' })
  const query = useQuery(salesSettingsQuery())
  const data = query.data
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Sales" description="How your team sells units." />
      {query.isError && !data ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[13px] text-muted-foreground">
            Sales settings couldn't load. Check your connection and try again.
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
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-4">
          <Skeleton className="h-52 w-full rounded-[10px]" />
          <Skeleton className="h-72 w-full rounded-[10px]" />
        </div>
      ) : (
        <SalesSettingsForm settings={data} />
      )}
    </div>
  )
}
