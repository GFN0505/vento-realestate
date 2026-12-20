import type { SubscriptionDetail } from '@vento/shared'
import { BanIcon, CircleSlashIcon, EllipsisIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { preloadEndSheet } from './end-lazy'
import { END_COPY, type EndSheet } from './ending-words'

/** Each is null when the viewer can't take it; `defaultOff` says why Mark as defaulted is off. */
export type EndMenuActions = {
  cancel: (() => void) | null
  markDefaulted: (() => void) | null
  defaultOff: string | null
}

/**
 * The header's ⋯ (board SubscriptionDetail, plan §6): **Cancel subscription** and, on an active
 * sale, **Mark as defaulted** (off with "Only overdue subscriptions can be marked as defaulted."
 * while nothing is overdue). The sheet's code starts loading on the way to the menu.
 */
export function EndMenu({ number, actions }: { number: string; actions: EndMenuActions }) {
  const { cancel, markDefaulted, defaultOff } = actions
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${number}`}
        className={menuTrigger}
        onPointerEnter={preloadEndSheet}
        onFocus={preloadEndSheet}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {cancel && (
          <DropdownMenuItem variant="destructive" onSelect={cancel} className="max-md:min-h-11">
            <BanIcon aria-hidden />
            {END_COPY.cancel}
          </DropdownMenuItem>
        )}
        {(markDefaulted || defaultOff) && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={markDefaulted ?? undefined}
            disabled={markDefaulted === null}
            className="max-md:min-h-11"
          >
            <CircleSlashIcon aria-hidden />
            <span className="flex flex-col">
              {END_COPY.markDefaulted}
              {defaultOff && (
                <span className="font-normal text-muted-foreground text-xs">{defaultOff}</span>
              )}
            </span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What ⋯ offers on this sale (the server's `can`, which also knows nothing is waiting). */
export function endMenuFor(
  s: Pick<SubscriptionDetail, 'status' | 'can'>,
  open: (sheet: EndSheet) => void,
): EndMenuActions | null {
  const defaultOff =
    s.can.cancel && s.status === 'active' && !s.can.markDefaulted ? END_COPY.notOverdue : null
  if (!s.can.cancel && !s.can.markDefaulted) return null
  return {
    cancel: s.can.cancel ? () => open('cancel') : null,
    markDefaulted: s.can.markDefaulted ? () => open('default') : null,
    defaultOff,
  }
}

/** The end sheet for the address's `?sheet=`, while the sale can still end that way. */
export function endSheetOpen(
  s: Pick<SubscriptionDetail, 'can'>,
  sheet: string | undefined,
): EndSheet | null {
  if (sheet === 'cancel' && s.can.cancel) return 'cancel'
  if (sheet === 'default' && s.can.markDefaulted) return 'default'
  return null
}
