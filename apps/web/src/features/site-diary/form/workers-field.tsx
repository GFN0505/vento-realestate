import { MAX_DIARY_WORKERS } from '@vento/shared'
import { daysUntilInLagos, formatDayMonth } from '@vento/ui/lib/format'
import { MinusIcon, PlusIcon } from 'lucide-react'
import { Controller, type UseFormReturn } from 'react-hook-form'
import { FieldError } from './choice-chips'
import type { EntryFormValues } from './entry-values'

type Props = {
  form: UseFormReturn<EntryFormValues>
  last: { workers: number; on: string } | null
  today: string
  /** The person changed the count: an area change no longer replaces it. */
  onTouched: () => void
}

/** "Yesterday: 38" / "Last: 38 · 28 Nov" / nothing before the first entry. */
export function lastWorkersText(last: Props['last'], now = new Date()): string | null {
  if (!last) return null
  const days = daysUntilInLagos(last.on, now)
  if (days === -1) return `Yesterday: ${last.workers}`
  if (days === 0) return `Earlier today: ${last.workers}`
  return `Last: ${last.workers} · ${formatDayMonth(last.on)}`
}

const step =
  'flex size-12 items-center justify-center text-foreground outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:bg-muted disabled:opacity-40 [&_svg]:size-5'

export function WorkersField({ form, last, onTouched }: Props) {
  const hint = lastWorkersText(last)
  const error = form.formState.errors.workers?.message
  return (
    <Controller
      control={form.control}
      name="workers"
      render={({ field }) => {
        const set = (n: number) => {
          onTouched()
          field.onChange(Math.max(0, Math.min(MAX_DIARY_WORKERS, n)))
        }
        return (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <label htmlFor="diary-workers" className="font-semibold text-[13px]">
                  Workers on site
                </label>
                {hint && <p className="text-muted-foreground text-xs tabular-nums">{hint}</p>}
              </div>
              <div className="flex items-center overflow-hidden rounded-[10px] border bg-card">
                <button
                  type="button"
                  aria-label="Fewer workers"
                  className={step}
                  disabled={field.value <= 0}
                  onClick={() => set(field.value - 1)}
                >
                  <MinusIcon aria-hidden />
                </button>
                <input
                  id="diary-workers"
                  ref={field.ref}
                  name={field.name}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={String(field.value)}
                  onChange={(e) => set(Number(e.target.value.replace(/\D/g, '') || 0))}
                  onBlur={field.onBlur}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'diary-workers-error' : undefined}
                  className="h-12 w-14 bg-transparent text-center font-semibold text-xl tabular-nums outline-none focus-visible:bg-muted"
                />
                <button
                  type="button"
                  aria-label="More workers"
                  className={step}
                  onClick={() => set(field.value + 1)}
                >
                  <PlusIcon aria-hidden />
                </button>
              </div>
            </div>
            <FieldError id="diary-workers-error" message={error} />
          </div>
        )
      }}
    />
  )
}
