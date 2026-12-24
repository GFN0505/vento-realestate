import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { PlanTemplateRow } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CalendarRangeIcon, PlusIcon } from 'lucide-react'
import { useFeature } from '@/features/availability/use-available-features'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { PlanMenu } from './plan-menu'
import { PlanSheet } from './plan-sheet'
import { plansQuery } from './plans-queries'
import type { PlansSearch } from './plans-search'
import { PlansCards, PlansTable } from './plans-table'
import { PLANS_COPY } from './plans-words'
import { RemindersSwitch } from './reminders-switch'
import { usePlanActions } from './use-plan-actions'

const route = getRouteApi('/_app/_shell/settings/payment-plans')

/**
 * Settings → Payment plans (board PlanTemplates, payments spec slice 1): the plans a sale picks
 * from, Live and Retired. Owners and admins with every company change them; everyone else with
 * Sales view reads them. Above them, **Automatic reminders** (payments slice 4) for Finance view.
 */
export function PlansPage() {
  usePageTitle(PLANS_COPY.title, { module: 'settings' })
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  // Below xl the settings column is too narrow for seven columns: cards.
  const compact = useMediaQuery('(max-width: 1279px)')
  const status = search.status ?? 'live'
  const list = useQuery(plansQuery(status))
  const actions = usePlanActions()
  // Payments slice 4: the reminders switch, for Finance view with `finance` (Finance edit changes it).
  const perms = useEffectiveAccess().permissions
  const reminders = useFeature('finance') && can(perms, 'finance', 'view')
  const data = list.data
  const canEdit = data?.can.edit === true
  const go = (patch: Partial<PlansSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const open = (plan: PlanTemplateRow | 'new') =>
    overlay.opened(go({ plan: plan === 'new' ? 'new' : plan.id }))
  const close = () => overlay.close(() => void go({ plan: undefined }, true))
  const target =
    search.plan === 'new'
      ? canEdit
        ? 'new'
        : undefined
      : data?.items.find((p) => p.id === search.plan && p.retiredAt === null && canEdit)
  const menu = (plan: PlanTemplateRow) =>
    canEdit ? <PlanMenu plan={plan} actions={actions} onEdit={() => open(plan)} /> : null
  const rows = data?.items ?? []

  return (
    <div className={cn('flex flex-col gap-5', canEdit && 'pb-20 md:pb-0')}>
      <PageHeader
        title={PLANS_COPY.title}
        description={PLANS_COPY.description}
        actions={canEdit && <NewPlanButton onClick={() => open('new')} className="max-md:hidden" />}
      />
      {reminders && <RemindersSwitch />}
      {data && !canEdit && <ReadOnlyNote>{PLANS_COPY.readOnly}</ReadOnlyNote>}
      <FilterChips
        label="Status"
        chips={[
          { value: 'live', label: PLANS_COPY.live },
          { value: 'retired', label: PLANS_COPY.retired },
        ]}
        value={status}
        onChange={(v) => void go({ status: v === 'retired' ? 'retired' : undefined }, true)}
      />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn('transition-opacity duration-150', list.isPlaceholderData && 'opacity-60')}
      >
        {list.isError && !data ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[13px] text-muted-foreground">
              {PLANS_COPY.loadFailed}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void list.refetch()}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : !data ? (
          <Skeleton aria-hidden className="h-72 w-full rounded-[10px]" />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CalendarRangeIcon}
            action={status === 'live' && canEdit && <NewPlanButton onClick={() => open('new')} />}
          >
            {status === 'live' ? PLANS_COPY.empty : PLANS_COPY.emptyRetired}
          </EmptyState>
        ) : compact ? (
          <PlansCards rows={rows} onOpen={canEdit ? open : null} menu={menu} />
        ) : (
          <PlansTable rows={rows} onOpen={canEdit ? open : null} menu={menu} />
        )}
        {data && data.total > rows.length && (
          <p className="mt-3 text-[13px] text-muted-foreground">
            {PLANS_COPY.capped(rows.length, data.total)}
          </p>
        )}
      </div>
      {canEdit && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <NewPlanButton onClick={() => open('new')} className="w-full shadow-lg" />
        </div>
      )}
      <PlanSheet target={target} actions={actions} onClose={close} />
      <ConfirmDialog
        open={actions.deleting !== null}
        onOpenChange={(o) => !o && actions.cancelDelete()}
        title={PLANS_COPY.deleteTitle(actions.deleting?.name ?? '')}
        confirmLabel={PLANS_COPY.delete}
        destructive
        pending={actions.pending}
        onConfirm={() => void actions.confirmDelete()}
      >
        {PLANS_COPY.deleteBody}
      </ConfirmDialog>
    </div>
  )
}

function NewPlanButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button onClick={onClick} className={cn('max-md:h-11', className)}>
      <PlusIcon aria-hidden />
      {PLANS_COPY.newPlan}
    </Button>
  )
}
