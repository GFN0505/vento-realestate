import { hasFinePointer } from '@vento/ui/lib/pointer'

/**
 * Where a sheet starts: its first text field on a mouse or trackpad, its title on a phone (a
 * focused field would pop the keyboard over the sheet before it's read).
 */
export function focusOnOpen(field: string) {
  return (event: Event) => {
    event.preventDefault()
    const sheet = event.currentTarget as HTMLElement | null
    const target = hasFinePointer()
      ? sheet?.querySelector<HTMLElement>(field)
      : sheet?.querySelector<HTMLElement>('[data-slot="sheet-title"]')
    target?.focus()
  }
}
