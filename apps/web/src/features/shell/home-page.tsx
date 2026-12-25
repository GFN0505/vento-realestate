import type { PermissionModule } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { type ComponentType, lazy, Suspense } from 'react'
import { StatCard } from '@/components/stat-card'
import { HomeAsk } from '@/features/ask/home-ask'
import { canSeeChecklist } from '@/features/checklist/checklist-queries'
import { HomeChecklist } from '@/features/checklist/home-checklist'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { TrialLine } from '@/features/plan/trial-line'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { greeting, longDateInLagos } from './greeting'
import { type HomeDoor, LazyHomeSection, LazyHomeTile } from './home-doors'
import { HomeHero } from './home-hero'
import {
  homeKpis,
  showsAttention,
  showsFinanceSection,
  showsLandSection,
  showsProjectsSection,
  showsSalesQueue,
  showsSalesSection,
  waitingModules,
} from './home-kpis'
import { KpiIcon } from './kpi-icon'
import { workspaceModules } from './nav'
import { usePageTitle } from './use-page-title'

import { WorkspaceGrid } from './workspace-grid'

// The words under the numbers: the line is kept from the first paint, the sentence follows. A
// failed download (offline) keeps the line, empty, rather than breaking Home or moving it.
const KpiNote = lazy(() =>
  import('./kpi-note').then(
    (
      m,
    ): {
      default: ComponentType<{ modules: readonly PermissionModule[]; someLive?: boolean }>
    } => ({
      default: m.KpiNote,
    }),
    () => ({ default: () => <p aria-hidden className="h-4" /> }),
  ),
)

/** The module whose lazy chunk fills a live tile. */
const DOORS: Partial<Record<PermissionModule, HomeDoor>> = {
  land: 'land',
  sales: 'sales',
  finance: 'finance',
}

// Rare (every company of theirs archived): its code loads only then.
const NoCompanyCard = lazy(() =>
  import('./no-company-card').then((m) => ({ default: m.NoCompanyCard })),
)

/**
 * Home (boards ExecutiveHome and the role homes): a hero greeting on the brand's navy, the setup
 * checklist for owners and admins, the role's four numbers, the role's queue and panels as their
 * modules ship (Land & title, Projects, Sales and Finance so far), then the modules this member can open. The same shape for every role and
 * in Preview. Honest: a number appears only when the module that owns it ships.
 */
export function HomePage() {
  const me = useMe()
  const access = useEffectiveAccess()
  const entity = useCurrentEntity()
  usePageTitle('Home')

  const kpis = homeKpis(access, access.roleKey)
  const waiting = waitingModules(kpis)
  const modules = workspaceModules(access)

  const entityLabel =
    entity.status === 'pending' && !entity.locked ? (
      <Skeleton className="inline-block h-3.5 w-24 bg-auth-hairline align-middle" />
    ) : (
      (entity.entity?.name ?? (entity.noCompany ? 'No company' : 'All companies'))
    )

  const landSection = showsLandSection(access) && !entity.noCompany
  // The role's queue and panels, each module's from its own lazy chunk.
  const sections: HomeDoor[] = entity.noCompany
    ? []
    : [
        ...(landSection ? (['land'] as const) : []),
        ...(showsAttention(access) ? (['attention'] as const) : []),
        ...(showsProjectsSection(access) ? (['projects'] as const) : []),
        ...(showsSalesSection(access) ? (['sales'] as const) : []),
        ...(showsFinanceSection(access) ? (['finance'] as const) : []),
      ]
  // Phones: room at the foot of the page for Land & legal's sticky Upload document, and the
  // project manager's sticky Add diary entry.
  const stickyRoom =
    (landSection && can(access.permissions, 'land', 'create')) ||
    (access.roleKey === 'project_manager' &&
      showsProjectsSection(access) &&
      access.features.has('projects.site_diary') &&
      can(access.permissions, 'projects', 'create'))

  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-6xl flex-col gap-7 lg:gap-9',
        stickyRoom && 'max-md:pb-14',
      )}
    >
      <HomeHero
        greeting={greeting(me.user.name)}
        date={longDateInLagos()}
        context={
          <>
            {me.organization?.name} · {entityLabel}
          </>
        }
      />
      <HomeAsk />
      <TrialLine />
      {entity.noCompany && (
        <Suspense fallback={null}>
          <NoCompanyCard />
        </Suspense>
      )}
      {canSeeChecklist(access) && <HomeChecklist />}
      {kpis.length > 0 && !entity.noCompany && (
        <section aria-label="Your numbers" className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {kpis.map((kpi) =>
              kpi.live ? (
                <LazyHomeTile
                  key={kpi.label}
                  module={DOORS[kpi.module] ?? 'projects'}
                  live={kpi.live}
                  label={kpi.label}
                  icon={<KpiIcon name={kpi.icon} />}
                />
              ) : (
                <StatCard key={kpi.label} label={kpi.label} icon={<KpiIcon name={kpi.icon} />} />
              ),
            )}
          </div>
          {waiting.length > 0 && (
            <Suspense fallback={<p aria-hidden className="h-4" />}>
              <KpiNote modules={waiting} someLive={kpis.some((k) => k.live)} />
            </Suspense>
          )}
        </section>
      )}
      {sections.map((door) => (
        <LazyHomeSection
          key={door}
          module={door}
          split={door === 'sales' && access.roleKey === 'sales' && showsSalesQueue(access)}
        />
      ))}
      {!entity.noCompany && <WorkspaceGrid modules={modules} access={access} />}
    </div>
  )
}
