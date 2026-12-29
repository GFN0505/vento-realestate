import { Switch } from '@vento/ui/ui/switch'
import type { ReactNode } from 'react'

/** One yes/no on the tax sheet: the whole row is the switch's label, at least 44px tall. */
export function Toggle(p: {
  id: string
  title: string
  note: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label
      htmlFor={p.id}
      className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg border px-3.5 py-3"
    >
      <span className="flex flex-col">
        <span className="font-semibold text-sm">{p.title}</span>
        <span className="text-muted-foreground text-xs">{p.note}</span>
      </span>
      <Switch id={p.id} checked={p.checked} onCheckedChange={p.onChange} />
    </label>
  )
}
