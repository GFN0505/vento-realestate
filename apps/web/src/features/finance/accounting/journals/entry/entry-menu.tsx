import type { EntryDetail } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, Undo2Icon } from 'lucide-react'
import { loadReverseSheet } from './reverse-door'
import { REVERSE_COPY } from './reverse-words'

/** The ⋯ button's id: where focus returns when the reverse sheet closes without sending. */
export const ENTRY_MENU_ID = 'entry-actions'
/** The reversal waiting banner's id (see entry-waiting.tsx). */
const WAITING_ID = 'entry-reversal-waiting'
/** The entry's title, focusable from script: the last place focus can land. */
export const ENTRY_TITLE_ID = 'entry-title'

/**
 * Where focus goes once a reverse sheet closes: ⋯ if it's still there, else the waiting banner
 * (someone asked meanwhile), else the entry's title, so it never drops to the page's body.
 */
export function focusEntryAction() {
  const target =
    document.getElementById(ENTRY_MENU_ID) ??
    document.getElementById(WAITING_ID) ??
    document.getElementById(ENTRY_TITLE_ID)
  target?.focus()
}

/**
 * The entry's ⋯ (plan §7): **Reverse journal** on a posted manual journal that isn't reversed,
 * with no reversal waiting, for someone who may ask (`reversal.canReverse`, the server's say).
 */
export function EntryMenu({ e, onReverse }: { e: EntryDetail; onReverse: () => void }) {
  if (!e.reversal?.canReverse || e.reversal.waitingRequestId) return null
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          id={ENTRY_MENU_ID}
          variant="outline"
          size="icon"
          aria-label={REVERSE_COPY.menuLabel}
          onPointerEnter={() => void loadReverseSheet().catch(() => {})}
          onFocus={() => void loadReverseSheet().catch(() => {})}
          className="ml-auto size-11 md:size-9"
        >
          <EllipsisIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onReverse} className="max-md:min-h-11">
          <Undo2Icon aria-hidden />
          {REVERSE_COPY.reverse}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
