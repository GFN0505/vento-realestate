import { CheckIcon, ChevronDownIcon, LoaderCircleIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { type KeyboardEvent, type Ref, useId, useState } from 'react'
import { cn } from '../lib/utils'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../ui/command'

/*
 * A searchable pick-one list (Finance slice 4 plan §7, Q7), generalised from the audit log's
 * person picker: Popover + cmdk, options passed in as data, grouped, searched by any word of the
 * label or detail (a code's start ranks first). The trigger is a labelled `combobox` button, so
 * `<label htmlFor>` names it; ↑↓ ↵ Esc inside, and typing on the trigger opens it with that
 * letter. Rows are 44 px on phones; the list is the trigger's width, the screen's at 375 px.
 * cmdk ships with ⌘K already, so this adds a few KB to whichever chunk uses it.
 */

export type ComboboxOption = {
  value: string
  /** "1100-01 Wema Bank ··6789". */
  label: string
  /** Muted after the label: "GBP", "Archived". Searched too. */
  detail?: string
  keywords?: readonly string[]
}

/** A heading and its options; an empty label is a list with no heading. */
export type ComboboxGroup = { label: string; options: readonly ComboboxOption[] }

type Props = {
  id?: string
  name?: string
  /** '' = nothing picked. */
  value: string
  onChange: (value: string) => void
  groups: readonly ComboboxGroup[]
  /** The trigger's words with nothing picked: "Pick an account". */
  placeholder: string
  /** The search box's name: "Search accounts". */
  searchLabel: string
  searchPlaceholder?: string
  /** "No account matches." */
  emptyText?: string
  /** The options are still on their way: the trigger says so and stays shut. */
  loading?: boolean
  loadingText?: string
  /** The picked option's words when it isn't among the options (archived, filtered out). */
  valueLabel?: string
  disabled?: boolean
  className?: string
  ref?: Ref<HTMLButtonElement>
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

/** Every search word must appear; a label starting with the search (a code) ranks first. */
export function comboboxScore(value: string, search: string, keywords?: string[]): number {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 1
  // The words people see, never the value (an id would match any digits).
  const seen = keywords && keywords.length > 0 ? keywords : [value]
  const label = (seen[0] ?? '').toLowerCase()
  const hay = seen.join(' ').toLowerCase()
  if (!words.every((w) => hay.includes(w))) return 0
  return label.startsWith(words[0] ?? '') ? 1 : 0.5
}

export function Combobox({
  id,
  name,
  value,
  onChange,
  groups,
  placeholder,
  searchLabel,
  searchPlaceholder,
  emptyText = 'Nothing matches.',
  loading = false,
  loadingText = 'Loading…',
  valueLabel,
  disabled = false,
  className,
  ref,
  ...aria
}: Props) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const popupId = useId()
  const picked = value ? groups.flatMap((g) => g.options).find((o) => o.value === value) : undefined
  const shown = picked ? picked.label : value ? (valueLabel ?? placeholder) : placeholder
  const change = (next: boolean) => {
    setOpen(next)
    if (!next) setText('')
  }
  const pick = (next: string) => {
    onChange(next)
    change(false)
  }
  // On the closed trigger ↑ or ↓ opens the list, and typing starts the search with that letter,
  // as a native select would.
  const typeToOpen = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open || loading || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      return setOpen(true)
    }
    if (e.key.length !== 1 || e.key === ' ') return
    e.preventDefault()
    setText(e.key)
    setOpen(true)
  }

  return (
    <Popover.Root open={open && !loading} onOpenChange={change}>
      {name && <input type="hidden" name={name} value={value} />}
      <Popover.Trigger
        ref={ref}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open && !loading}
        // The popup is a dialog holding the search box and its list (cmdk names the list's id).
        aria-controls={open ? popupId : undefined}
        aria-haspopup="dialog"
        aria-busy={loading || undefined}
        aria-invalid={aria['aria-invalid'] || undefined}
        aria-describedby={aria['aria-describedby']}
        disabled={disabled}
        onKeyDown={typeToOpen}
        className={cn(
          'flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-left text-base outline-none transition-[border-color,box-shadow] hover:border-input-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm',
          className,
        )}
      >
        <span className={cn('min-w-0 truncate', !picked && !value && 'text-muted-foreground')}>
          {loading ? loadingText : shown}
          {picked?.detail && <span className="text-muted-foreground"> · {picked.detail}</span>}
        </span>
        {loading ? (
          <LoaderCircleIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin"
          />
        ) : (
          <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          id={popupId}
          aria-label={searchLabel}
          align="start"
          sideOffset={6}
          collisionPadding={16}
          className="z-50 w-(--radix-popover-trigger-width) min-w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-popover shadow-lg"
        >
          <Command filter={comboboxScore} defaultValue={value || undefined} label={searchLabel}>
            <CommandInput
              value={text}
              onValueChange={setText}
              placeholder={searchPlaceholder ?? searchLabel}
              aria-label={searchLabel}
              className="h-11 sm:h-11 sm:text-sm"
            />
            <CommandList
              label={searchLabel}
              className="max-h-[min(20rem,calc(var(--radix-popover-content-available-height)-4rem))]"
            >
              <CommandEmpty className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                {emptyText}
              </CommandEmpty>
              {groups.map((g) => (
                <CommandGroup key={g.label || 'all'} heading={g.label || undefined}>
                  {g.options.map((o) => (
                    <CommandItem
                      key={o.value}
                      value={o.value}
                      keywords={[o.label, ...(o.detail ? [o.detail] : []), ...(o.keywords ?? [])]}
                      onSelect={pick}
                      className="px-4"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {o.label}
                        {o.detail && <span className="text-muted-foreground"> · {o.detail}</span>}
                      </span>
                      {o.value === value && <CheckIcon aria-label="Chosen" className="ml-auto" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
