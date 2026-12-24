import { Link } from '@tanstack/react-router'
import { useMe } from '@vento/ui/account/use-me'
import { setTheme, type Theme, useTheme } from '@vento/ui/lib/theme'
import { THEME_OPTIONS } from '@vento/ui/shell/theme-icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { type LazyMenuProps, useAutoFocus } from '@vento/ui/ui/lazy-menu'
import { LogOutIcon, UserRoundIcon } from 'lucide-react'
import { type ConsoleMenuVariant, menuTriggerClass, TriggerContent } from './console-user-menu'
import { useLeaveConsole } from './use-leave-console'

/** Name and email, My account, theme, Sign out (plan §1b.13). Loads on first approach. */
export function ConsoleUserMenuPanel({
  variant,
  defaultOpen,
  autoFocus,
}: ConsoleMenuVariant & LazyMenuProps) {
  const me = useMe()
  const theme = useTheme()
  const leave = useLeaveConsole()
  const trigger = useAutoFocus<HTMLButtonElement>(autoFocus)
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <DropdownMenuTrigger ref={trigger} className={menuTriggerClass(variant)}>
        <TriggerContent variant={variant} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={variant === 'topbar' ? 'end' : 'start'}
        side={variant === 'topbar' ? 'bottom' : 'top'}
        className="w-[272px]"
      >
        <div className="px-2.5 pt-2 pb-2.5">
          <p className="truncate font-semibold text-sm">{me.user.name}</p>
          <p className="truncate text-muted-foreground text-xs" title={me.user.email}>
            {me.user.email}
          </p>
        </div>
        <DropdownMenuItem asChild>
          <Link to="/account" preload="intent">
            <UserRoundIcon aria-hidden />
            My account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(value as Theme)}>
          {THEME_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              <option.icon aria-hidden />
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void leave.signOut()}>
          <LogOutIcon aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
