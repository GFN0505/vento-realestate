import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { describedBy } from './form-parts'

type Props = {
  id: string
  value: string
  onChange: (value: string) => void
  /** The project's areas, offered as chips under the field. */
  areas: readonly string[]
  error?: string | null
  disabled?: boolean
}

/**
 * A unit's block: typed (a new name adds the block with the units) or picked from the project's
 * blocks as chips under the field, the Area chips' pattern (no native datalist, whose list
 * looks different on every phone). The placeholder reads as a hint, never as a value.
 */
export function BlockField({ id, value, onChange, areas, error, disabled }: Props) {
  const picked = value.trim().toLowerCase()
  return (
    <>
      <Input
        id={id}
        name="block"
        value={value}
        disabled={disabled}
        placeholder="None, or type a new one"
        autoComplete="off"
        maxLength={40}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error)}
      />
      {areas.length > 0 && !disabled && (
        <fieldset aria-label="This project's areas" className="flex flex-wrap gap-1.5">
          {areas.map((name) => {
            const on = picked === name.toLowerCase()
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? '' : name)}
                className={cn(
                  'inline-flex h-11 items-center rounded-full border px-3.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8',
                  on
                    ? 'border-selected-border bg-selected text-selected-foreground'
                    : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {name}
              </button>
            )
          })}
        </fieldset>
      )}
    </>
  )
}
