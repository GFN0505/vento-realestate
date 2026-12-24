import { useMe } from '@vento/ui/account/use-me'
import { cn } from '@vento/ui/lib/utils'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

/** "+ Add company" in the menu: the server's answer, narrowed by a preview (spec). */
export function useCanAddCompany(): boolean {
  const me = useMe()
  const { permissions } = useEffectiveAccess()
  return me.canAddCompany && can(permissions, 'settings', 'create')
}

type Variant = { compact: boolean }

export const entityTriggerClass = ({ compact }: Variant) =>
  compact
    ? // Phones: the organization and the entity are one 44px button.
      '-mx-1.5 flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-lg px-1.5 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'
    : 'inline-flex h-9 min-w-0 max-w-[280px] items-center gap-2 rounded-lg border bg-background px-3 font-semibold text-[13px] text-foreground outline-hidden transition-colors hover:border-input-hover focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:border-input-hover'

/** What the trigger shows; shared by the plain button and the loaded menu's trigger. */
export function EntityTriggerContent({
  compact,
  organization,
  label,
  menu,
}: Variant & { organization: string; label: string; menu: boolean }) {
  if (compact) {
    return (
      <>
        <span
          className="max-w-full truncate font-heading font-semibold text-[17px] leading-snug"
          title={organization}
        >
          {organization}
        </span>
        <span className="flex max-w-full items-center gap-1 font-semibold text-muted-foreground text-xs">
          <span className="truncate" title={label}>
            {label}
          </span>
          {menu && <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />}
        </span>
        {menu && <span className="sr-only">, change company</span>}
      </>
    )
  }
  return (
    <>
      <span className="font-bold text-[10px] text-muted-foreground uppercase tracking-[0.04em]">
        Company
      </span>
      <span className="truncate" title={label}>
        {label}
      </span>
      {menu && <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
    </>
  )
}

const loadMenu = (compact: boolean) => () =>
  import('./entity-menu').then(
    (m): ComponentType<LazyMenuProps> =>
      (props) => <m.EntityMenu {...props} compact={compact} />,
  )
const loaders = { compact: loadMenu(true), bar: loadMenu(false) }

/**
 * Board ExecutiveHome: "ENTITY All entities ▾". A filter for the pages that use it; it never
 * grants access (decision 0014). One-entity members see a label without a menu. On phones it
 * is the header's organization-and-entity block. The menu itself loads on first approach.
 */
export function EntitySwitcher({ compact = false }: { compact?: boolean }) {
  const me = useMe()
  const current = useCurrentEntity()
  const canAdd = useCanAddCompany()
  const organization = me.organization?.name ?? 'Vento Real Estate'
  const label = switcherLabel(current)

  if (current.status === 'pending' && !current.locked) {
    return compact ? (
      <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center">
        <span className="truncate font-heading font-semibold text-[17px] leading-snug">
          {organization}
        </span>
        <Skeleton className="mt-1 h-3.5 w-24" />
      </div>
    ) : (
      <Skeleton className="h-9 w-[168px] rounded-lg" />
    )
  }

  // One company (or none left) and nothing to add: a label, not a menu of one.
  if ((current.locked || current.noCompany) && !canAdd) {
    return (
      <div className={cn(entityTriggerClass({ compact }), 'cursor-default active:bg-transparent')}>
        <EntityTriggerContent
          compact={compact}
          organization={organization}
          label={label}
          menu={false}
        />
      </div>
    )
  }

  return (
    <LazyMenu
      load={compact ? loaders.compact : loaders.bar}
      className={entityTriggerClass({ compact })}
    >
      <EntityTriggerContent compact={compact} organization={organization} label={label} menu />
    </LazyMenu>
  )
}

/** The company name, "All companies", or "No company" when every one of theirs is archived. */
export function switcherLabel(current: ReturnType<typeof useCurrentEntity>): string {
  if (current.entity) return current.entity.name
  return current.noCompany ? 'No company' : 'All companies'
}
