import { useMatches } from '@tanstack/react-router'
import { useMe } from '@vento/ui/account/use-me'
import { VentoMark } from '@vento/ui/components/vento-mark'
import { OfflineStrip } from '@vento/ui/shell/offline-banner'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { lazy, Suspense } from 'react'
import { AskButton } from '@/features/ask/ask-button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { usesOutbox } from '@/lib/site-diary-device'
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

// The site diary's outbox chip (decision 0031): lazy, and only for members who use the diary.
const OutboxChip = lazy(() =>
  import('@/features/site-diary/chip/outbox-chip').then((m) => ({ default: m.OutboxChip })),
)

/**
 * Board ExecutiveHome top bar: entity, search, account. Tablets add the menu button for the
 * sidebar sheet. Phones get the ExecutiveHomeMobile header: mark, organization, entity, search.
 */
export function TopBar() {
  // Pages that don't follow the entity (route flag `orgWide`) hide the switcher.
  const organizationWide = useMatches({ select: (ms) => ms.some((m) => m.staticData?.orgWide) })
  const me = useMe()
  const organization = me.organization?.name ?? ''
  const outbox = usesOutbox(me)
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
    <header className="relative">
      <div className="flex h-(--topbar-height) items-center gap-2.5 border-b bg-card px-4 max-md:hidden lg:px-6">
        <NavSheet />
        {!organizationWide && <EntitySwitcher />}
        {filter(false)}
        <SearchButton variant="bar" />
        <AskButton />
        <div className="flex-1" />
        {outbox && (
          <Suspense fallback={null}>
            <OutboxChip />
          </Suspense>
        )}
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
        {outbox && (
          <Suspense fallback={null}>
            <OutboxChip compact />
          </Suspense>
        )}
        <SearchButton variant="icon" />
      </div>
      <OfflineStrip />
    </header>
  )
}
