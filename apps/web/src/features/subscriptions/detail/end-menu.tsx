import type { SubscriptionDetail } from '@vento/shared'
import { BanIcon, CalendarSyncIcon, CircleSlashIcon, EllipsisIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { preloadEndSheet } from './end-lazy'
import { END_COPY, type EndSheet } from './ending-words'
import { RESCHEDULE_PAGE_WORDS } from './reschedule/page-words'
import { preloadRescheduleSheet } from './reschedule/reschedule-lazy'

/** Each is null when the viewer can't take it; `defaultOff` says why Mark as defaulted is off. */
export type EndMenuActions = {
  /** Slice 8: **Reschedule plan**, first. */
  reschedule: (() => void) | null
  cancel: (() => void) | null
  markDefaulted: (() => void) | null
  defaultOff: string | null
}

/** Both sheets' code starts loading on the way to the menu. */
const preload = () => {
  preloadRescheduleSheet()
  preloadEndSheet()
}

/**
 * The header's ⋯ (board SubscriptionDetail, plans §6): **Reschedule plan** first (slice 8), then
 * on an active sale **Mark as defaulted**
 * (off with "Only overdue subscriptions can be marked as defaulted." while nothing is overdue),
 * then, alone in rose under a separator, **Cancel subscription**. The sheet's code starts loading
 * on the way to the menu.
 */
export function EndMenu({ number, actions }: { number: string; actions: EndMenuActions }) {
  const { reschedule, cancel, markDefaulted, defaultOff } = actions
  const ends = markDefaulted || defaultOff
  // A chosen item opens the sheet, which takes focus; the menu mustn't pull it back to ⋯.
  const chose = useRef(false)
  const choose = (go: () => void) => () => {
    chose.current = true
    go()
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${number}`}
        className={menuTrigger}
        onPointerEnter={preload}
        onFocus={preload}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-56"
        onCloseAutoFocus={(e) => {
          if (chose.current) e.preventDefault()
          chose.current = false
        }}
      >
        {reschedule && (
          <DropdownMenuItem onSelect={choose(reschedule)} className="max-md:min-h-11">
            <CalendarSyncIcon aria-hidden />
            {RESCHEDULE_PAGE_WORDS.menuItem}
          </DropdownMenuItem>
        )}
        {ends && (
          <DropdownMenuItem
            onSelect={markDefaulted ? choose(markDefaulted) : undefined}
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
        {cancel && (
          <>
            {(ends || reschedule) && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant="destructive"
              onSelect={choose(cancel)}
              className="max-md:min-h-11"
            >
              <BanIcon aria-hidden />
              {END_COPY.cancel}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What ⋯ offers on this sale (the server's `can`, which also knows nothing is waiting). */
export function endMenuFor(
  s: Pick<SubscriptionDetail, 'status' | 'can'>,
  open: (sheet: EndSheet | 'reschedule') => void,
): EndMenuActions | null {
  const defaultOff =
    s.can.cancel && s.status === 'active' && !s.can.markDefaulted ? END_COPY.notOverdue : null
  if (!s.can.cancel && !s.can.markDefaulted && !s.can.reschedule) return null
  return {
    reschedule: s.can.reschedule ? () => open('reschedule') : null,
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

const END_SHEETS: readonly string[] = ['cancel', 'default']

/**
 * `?sheet=cancel|default` (or `names`: `reschedule`) that won't open (the sale ended, the viewer
 * can't, something waits) leaves the address, as the Overdue page does. Checked when the address
 * changes, not when the sale does: acting from the sheet closes the sheet itself.
 */
export function useStaleEndSheet(
  sheet: string | undefined,
  open: boolean,
  drop: () => void,
  names: readonly string[] = END_SHEETS,
) {
  const stale = sheet !== undefined && names.includes(sheet) && !open
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new address is checked
  useEffect(() => {
    if (stale) drop()
  }, [sheet])
}
