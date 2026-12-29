import type { UnbilledLine } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { BookOpenIcon, HardHatIcon, HistoryIcon, PackageIcon, PlusIcon } from 'lucide-react'
import { useRef } from 'react'

export type AddLine =
  | { kind: 'project' | 'account' | 'old_books' }
  | { kind: 'po'; line: UnbilledLine }

type Props = {
  /** PO lines with goods left that aren't on the bill (one was removed). */
  poLines: readonly UnbilledLine[]
  poReference: string | null
  /** Accounting view: the chart's accounts can be read. */
  accounts: boolean
  /** The company's books hold accrued expenses for this vendor (0080). */
  oldBooks: boolean
  disabled: boolean
  onAdd: (add: AddLine) => void
  /** Once the menu has closed after a pick: focus goes to the new line. */
  onAdded: () => void
}

const item = 'max-md:min-h-11'

/**
 * **Add line** (plan §7): a project cost, an account, and an invoice from the old books when the
 * company's books hold one for this vendor; a removed PO line comes back from here too.
 */
export function AddLineMenu({
  poLines,
  poReference,
  accounts,
  oldBooks,
  disabled,
  onAdd,
  onAdded,
}: Props) {
  // A pick moves focus to the new line, so the menu mustn't take it back to Add line.
  const chose = useRef(false)
  const add = (line: AddLine) => () => {
    chose.current = true
    onAdd(line)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          data-add-line
          className="w-fit max-md:h-11"
        >
          <PlusIcon aria-hidden />
          Add line
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-56"
        onCloseAutoFocus={(e) => {
          // After the menu's own focus trap has let go, so the new field can take focus.
          if (chose.current) {
            e.preventDefault()
            onAdded()
          }
          chose.current = false
        }}
      >
        {poLines.length > 0 && (
          <>
            <DropdownMenuLabel>From {poReference}</DropdownMenuLabel>
            {poLines.map((l) => (
              <DropdownMenuItem
                key={l.purchaseOrderLineId}
                onSelect={add({ kind: 'po', line: l })}
                className={item}
              >
                <PackageIcon aria-hidden />
                {l.description}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={add({ kind: 'project' })} className={item}>
          <HardHatIcon aria-hidden />
          Project cost
        </DropdownMenuItem>
        {accounts && (
          <DropdownMenuItem onSelect={add({ kind: 'account' })} className={item}>
            <BookOpenIcon aria-hidden />
            Account
          </DropdownMenuItem>
        )}
        {oldBooks && (
          <DropdownMenuItem onSelect={add({ kind: 'old_books' })} className={item}>
            <HistoryIcon aria-hidden />
            Invoice from the old books
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
