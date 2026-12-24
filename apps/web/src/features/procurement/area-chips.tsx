import { cn } from '@vento/ui/lib/utils'

/**
 * Area chips (board MaterialRequest): one or none, pressed in the brand tint, 44 px on phones.
 * Tapping the chosen one again clears it.
 */
export function AreaChips({
  areas,
  value,
  onChange,
}: {
  areas: readonly { id: string; name: string }[]
  value: string | null
  onChange: (areaId: string | null) => void
}) {
  if (areas.length === 0) return null
  return (
    <fieldset className="flex flex-col">
      <legend className="mb-2 font-semibold text-sm">Area (optional)</legend>
      <div className="flex flex-wrap gap-1.5">
        {areas.map((a) => {
          const on = value === a.id
          return (
            <button
              key={a.id}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? null : a.id)}
              className={cn(
                'inline-flex h-11 items-center rounded-full border px-3.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8',
                on
                  ? 'border-selected-border bg-selected text-selected-foreground'
                  : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {a.name}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
