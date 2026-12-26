import { cn } from '@vento/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { ChevronDownIcon, EllipsisIcon, Trash2Icon } from 'lucide-react'
import { JOURNAL_COPY, lineName } from './journal-words'

const ICON =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground disabled:pointer-events-none disabled:opacity-40'

/** A line's quiet ⋯: **Remove line** (Undo shows in its place). Off on the journal's last line. */
export function LineMenu({
  position,
  canRemove,
  onRemove,
}: {
  position: number
  canRemove: boolean
  onRemove: () => void
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={`More for ${lineName(position).toLowerCase()}`}
        disabled={!canRemove}
        className={ICON}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onRemove} className="max-md:min-h-11">
          <Trash2Icon aria-hidden />
          {JOURNAL_COPY.removeLine}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** **Details** with how many are filled, opening the line's project, other company and memo. */
export function DetailsToggle({
  open,
  count,
  controls,
  onToggle,
  compact = false,
}: {
  open: boolean
  count: number
  controls: string
  onToggle: () => void
  /** The table's narrow column: the icon, with the words for screen readers. */
  compact?: boolean
}) {
  const words = count > 0 ? `${JOURNAL_COPY.details} · ${count}` : JOURNAL_COPY.details
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      title={compact ? words : undefined}
      className={cn(
        compact
          ? ICON
          : 'inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm font-semibold text-link text-sm outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8',
        compact && count > 0 && 'text-link',
      )}
    >
      <span className={compact ? 'sr-only' : undefined}>{words}</span>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          'size-4 transition-transform motion-reduce:transition-none',
          open && 'rotate-180',
        )}
      />
    </button>
  )
}
