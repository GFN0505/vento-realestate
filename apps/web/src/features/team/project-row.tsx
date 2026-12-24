import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Checkbox } from '@vento/ui/ui/checkbox'

type RowProps = {
  id: string
  name: string
  checked: boolean
  archived: boolean
  invalid: boolean
  onChange: (on: boolean) => void
}

/**
 * One project to tick. An archived one the person already has stays ticked and can be taken
 * away, but once unticked it can't be given again (the server refuses new archived projects).
 */
export function ProjectRow({ id, name, checked, archived, invalid, onChange }: RowProps) {
  const locked = archived && !checked
  return (
    <li>
      <label
        htmlFor={id}
        className={cn(
          'flex min-h-10 items-center gap-3 rounded-md px-2 text-sm max-md:min-h-11',
          locked ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer hover:bg-muted',
        )}
      >
        <Checkbox
          id={id}
          checked={checked}
          disabled={locked}
          onCheckedChange={(on) => onChange(on === true)}
          aria-invalid={invalid ? true : undefined}
        />
        <span className="min-w-0 truncate">{name}</span>
        {archived && <StatusBadge className="ml-auto">Archived</StatusBadge>}
      </label>
    </li>
  )
}
