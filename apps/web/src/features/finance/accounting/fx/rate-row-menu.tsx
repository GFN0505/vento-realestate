import type { FxRateRow } from '@vento/shared'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { BanIcon, EllipsisIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useRef } from 'react'
import { rememberOpener } from '@/lib/use-return-focus'
import { MENU_ATTR } from './fx-focus'
import { FX_COPY, rowMenuLabel } from './fx-words'

const trigger =
  'inline-flex size-11 shrink-0 aria-disabled:cursor-wait items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

export type RowActions = {
  /** Accounting edit with every company (owner Q7). */
  canChange: boolean
  /** Rates being removed: their ⋯ waits. */
  busy: ReadonlySet<string>
  onCorrect: (r: FxRateRow) => void
  onRemove: (r: FxRateRow, trigger: HTMLElement | null) => void
  onWithdraw: (r: FxRateRow) => void
}

/**
 * What can be done to a rate (plan §7). Anything the server would refuse is left out, never
 * shown disabled: an unused rate can be corrected or removed, a used one only withdrawn, and a
 * withdrawn one is kept as it is.
 */
export function rowMenuItems(r: FxRateRow, canChange: boolean) {
  const live = canChange && r.withdrawn === null
  return { correct: live && !r.used, remove: live && !r.used, withdraw: live && r.used }
}

export const hasRowMenu = (r: FxRateRow, canChange: boolean) => {
  const i = rowMenuItems(r, canChange)
  return i.correct || i.remove || i.withdraw
}

export { MENU_ATTR }

export function RateRowMenu({ r, actions }: { r: FxRateRow; actions: RowActions }) {
  const ref = useRef<HTMLButtonElement>(null)
  const items = rowMenuItems(r, actions.canChange)
  // Holds the ⋯'s place, so rows line up.
  if (!hasRowMenu(r, actions.canChange)) {
    return <span aria-hidden className="size-11 shrink-0 md:size-8" />
  }
  const busy = actions.busy.has(r.id)
  // aria-disabled, not disabled: a disabled button drops focus to the page.
  const stop = (e: { preventDefault: () => void }) => busy && e.preventDefault()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={ref}
        {...{ [MENU_ATTR]: r.id }}
        aria-label={rowMenuLabel(r)}
        aria-disabled={busy || undefined}
        onPointerDown={stop}
        onKeyDown={stop}
        className={trigger}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {items.correct && (
          <DropdownMenuItem
            onSelect={() => {
              // The sheet gives focus back to this ⋯, not the menu item that leaves with it.
              rememberOpener(ref.current)
              actions.onCorrect(r)
            }}
          >
            <PencilIcon aria-hidden />
            {FX_COPY.correct}
          </DropdownMenuItem>
        )}
        {items.remove && (
          <DropdownMenuItem onSelect={() => actions.onRemove(r, ref.current)}>
            <Trash2Icon aria-hidden />
            {FX_COPY.remove}
          </DropdownMenuItem>
        )}
        {items.withdraw && (
          <DropdownMenuItem
            onSelect={() => {
              rememberOpener(ref.current)
              actions.onWithdraw(r)
            }}
          >
            <BanIcon aria-hidden />
            {FX_COPY.withdraw}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
