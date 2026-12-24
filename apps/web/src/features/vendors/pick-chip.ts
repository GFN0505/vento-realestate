import { cn } from '@vento/ui/lib/utils'

/**
 * The sheets' pick chips (kind, roles, trades, body): the site diary form's ChoiceChips look,
 * 44 px tall. Kept here rather than imported, so the vendor sheets don't split the diary form's
 * chips into a chunk of their own (one more name in Home's first load).
 */
export const pickChip = (on: boolean) =>
  cn(
    'inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full border px-4 font-semibold text-sm outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:opacity-80',
    on
      ? 'border-selected-border bg-selected text-selected-foreground'
      : 'border-border bg-card text-foreground hover:bg-muted',
  )
