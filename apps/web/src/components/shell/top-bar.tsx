import { useMatches } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { Skeleton } from '@/components/ui/skeleton'
import { VentoMark } from '@/components/vento-mark'
import { useEffectiveAccess, useMe } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { ApprovalsTopBarLink } from './approvals-count'
import { EntitySwitcher } from './entity-switcher'
import { NavSheet } from './nav-sheet'
import { SearchButton } from './search-button'
import { UserMenu } from './user-menu'

// The project filter's code and its read come after the shell (plan §7). On wide screens a
// placeholder of the select's size holds its place, so the search box doesn't jump.
const ProjectFilter = lazy(() =>
  import('@/features/projects/filter/project-filter').then((m) => ({ default: m.ProjectFilter })),
)

/**
 * Board ExecutiveHome top bar: entity, search, account. Tablets add the menu button for the
 * sidebar sheet. Phones get the ExecutiveHomeMobile header: mark, organization, entity, search.
 */
export function TopBar() {
  // Pages that don't follow the entity (route flag `orgWide`) hide the switcher.
  const organizationWide = useMatches({ select: (ms) => ms.some((m) => m.staticData?.orgWide) })
  const organization = useMe().organization?.name ?? ''
  const access = useEffectiveAccess()
  const projects =
    useMatches({ select: (ms) => ms.some((m) => m.staticData?.projectFilter) }) &&
    canViewModule(access, 'projects')
  const filter = (compact: boolean) =>
    projects && (
      <Suspense
        fallback={compact ? null : <Skeleton className="h-9 w-[168px] shrink-0 rounded-lg" />}
      >
        <ProjectFilter compact={compact} sync={!compact} />
      </Suspense>
    )
  return (
    <header>
      <div className="flex h-(--topbar-height) items-center gap-2.5 border-b bg-card px-4 max-md:hidden lg:px-6">
        <NavSheet />
        {!organizationWide && <EntitySwitcher />}
        {filter(false)}
        <SearchButton variant="bar" />
        <div className="flex-1" />
        <ApprovalsTopBarLink />
        <div className="lg:hidden">
          <UserMenu variant="topbar" />
        </div>
      </div>
      <div className="flex items-center gap-3 border-b bg-card px-[18px] py-2 md:hidden">
        <VentoMark size={26} wordmark={false} />
        {organizationWide ? (
          <span
            className="min-w-0 flex-1 truncate font-heading font-semibold text-[17px] leading-snug"
            title={organization}
          >
            {organization}
          </span>
        ) : (
          <EntitySwitcher compact />
        )}
        {filter(true)}
        <SearchButton variant="icon" />
      </div>
    </header>
  )
}
