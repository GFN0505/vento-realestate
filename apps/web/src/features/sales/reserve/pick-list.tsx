import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { CheckIcon, LoaderCircleIcon } from 'lucide-react'
import { useId } from 'react'

export type PickOption = { id: string; title: string; detail: string; aside?: string }

type Props = {
  label: string
  placeholder: string
  text: string
  onText: (text: string) => void
  options: readonly PickOption[]
  picked: string | undefined
  onPick: (id: string) => void
  searching: boolean
  /** "No units match. Only available units are listed." */
  none: string
  error?: string
}

/**
 * A search that finds a unit or a buyer, and the matches as one tap each (the reserve sheet and the
 * New subscription flow). The list is a group of pressed buttons: arrows aren't needed, Tab moves.
 */
export function PickList(p: Props) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`${id}-q`} className="font-medium text-sm">
        {p.label}
      </label>
      <div className="relative">
        <Input
          id={`${id}-q`}
          type="search"
          name="q"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          value={p.text}
          placeholder={p.placeholder}
          onChange={(e) => p.onText(e.target.value)}
          aria-invalid={!!p.error}
          aria-describedby={p.error ? `${id}-error` : undefined}
          aria-controls={`${id}-list`}
        />
        {p.searching && (
          <LoaderCircleIcon
            aria-hidden
            className="-translate-y-1/2 absolute top-1/2 right-3 size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
          />
        )}
      </div>
      {p.error && (
        <p id={`${id}-error`} className="text-[13px] text-destructive">
          {p.error}
        </p>
      )}
      <ul
        id={`${id}-list`}
        aria-label={`${p.label}: matches`}
        aria-live="polite"
        className="flex flex-col gap-1.5"
      >
        {p.options.length === 0 && !p.searching && (
          <li className="px-1 py-2 text-[13px] text-muted-foreground">{p.none}</li>
        )}
        {p.options.map((o) => {
          const on = o.id === p.picked
          return (
            <li key={o.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => p.onPick(o.id)}
                className={cn(
                  'flex min-h-14 w-full items-center gap-3 rounded-[10px] border bg-card px-3.5 py-2.5 text-left outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
                  on && 'border-selected-border bg-selected text-selected-foreground',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold text-sm">{o.title}</span>
                  <span
                    className={cn(
                      'truncate text-xs',
                      on ? 'text-selected-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {o.detail}
                  </span>
                </span>
                {o.aside && (
                  <span className="shrink-0 font-medium text-[13px] tabular-nums">{o.aside}</span>
                )}
                {on && <CheckIcon aria-hidden className="size-4 shrink-0 text-brand" />}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
