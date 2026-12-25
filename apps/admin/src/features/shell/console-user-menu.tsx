import { useMe } from '@vento/ui/account/use-me'
import { Avatar } from '@vento/ui/components/avatar'
import { cn } from '@vento/ui/lib/utils'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import { ChevronsUpDownIcon } from 'lucide-react'
import type { ComponentType } from 'react'

export type ConsoleMenuVariant = { variant: 'sidebar' | 'topbar' }

export function menuTriggerClass(variant: ConsoleMenuVariant['variant']) {
  return cn(
    'outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
    variant === 'topbar'
      ? 'flex size-11 items-center justify-center rounded-full hover:bg-muted'
      : 'flex h-12 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-sidebar-hover data-[state=open]:bg-sidebar-hover',
  )
}

/** What the trigger shows; shared by the plain button and the loaded menu's trigger. */
export function TriggerContent({ variant }: ConsoleMenuVariant) {
  const me = useMe()
  if (variant === 'topbar') {
    return (
      <>
        <Avatar name={me.user.name} />
        <span className="sr-only">Account: {me.user.name}</span>
      </>
    )
  }
  return (
    <>
      <Avatar name={me.user.name} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold text-[13px] text-sidebar-foreground">
          <span className="sr-only">Account: </span>
          {me.user.name}
        </span>
        <span className="truncate text-[11.5px] text-sidebar-muted-foreground">Super-admin</span>
      </span>
      <ChevronsUpDownIcon aria-hidden className="size-4 text-sidebar-faint-foreground" />
    </>
  )
}

const load = (variant: ConsoleMenuVariant['variant']) => () =>
  import('./console-user-menu-panel').then(
    (m): ComponentType<LazyMenuProps> =>
      (props) => <m.ConsoleUserMenuPanel variant={variant} {...props} />,
  )
const loaders = { sidebar: load('sidebar'), topbar: load('topbar') }

/**
 * The console's account menu. Its menu code (Radix menu, popper, the sign-out) loads when
 * someone heads for it, keeping it out of the Dashboard's first load, as in the customer app.
 */
export function ConsoleUserMenu({ variant }: ConsoleMenuVariant) {
  return (
    <LazyMenu key={variant} load={loaders[variant]} className={menuTriggerClass(variant)}>
      <TriggerContent variant={variant} />
    </LazyMenu>
  )
}
