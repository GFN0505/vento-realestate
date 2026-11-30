import { PHASE_LABELS } from '@vento/shared'
import { Wand2Icon } from 'lucide-react'
import { useId } from 'react'
import { useWatch } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { type ProjectForm, withSuggestedDates } from './project-values'

/**
 * New project, step 2: the eight phases in order with suggested dates. Untick any that don't
 * apply; **Suggest dates** spreads the plan again over the ones kept.
 */
export function PhasesStep({ form }: { form: ProjectForm }) {
  const id = useId()
  const phases = useWatch({ control: form.control, name: 'phases' })
  const [start, end] = useWatch({
    control: form.control,
    name: ['plannedStartOn', 'plannedHandoverOn'],
  })
  const errors = form.formState.errors.phases as Record<number, { message?: string }> | undefined
  const dated = Boolean(start && end)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          {dated
            ? "Dates are split by each phase's usual share of the work."
            : "Add the project's planned dates to plan its phases. They can wait while it's in planning."}
        </p>
        {dated && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              form.setValue('phases', withSuggestedDates(form.getValues()), { shouldDirty: true })
            }
            className="shrink-0 max-md:h-11"
          >
            <Wand2Icon aria-hidden />
            Suggest dates
          </Button>
        )}
      </div>
      <ol className="flex flex-col divide-y rounded-lg border">
        {phases.map((p, i) => {
          const error = errors?.[i]?.message
          return (
            <li key={p.phase} className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex min-h-8 items-center gap-2.5">
                <Checkbox
                  id={`${id}-${p.phase}`}
                  checked={p.included}
                  onCheckedChange={(on) =>
                    form.setValue(`phases.${i}.included`, on === true, { shouldDirty: true })
                  }
                />
                <label
                  htmlFor={`${id}-${p.phase}`}
                  className={cn(
                    'flex-1 font-medium text-[13px]',
                    !p.included && 'text-muted-foreground line-through',
                  )}
                >
                  {PHASE_LABELS[p.phase]}
                </label>
                {!p.included && <span className="text-muted-foreground text-xs">Removed</span>}
              </div>
              {p.included && dated && (
                <div className="grid grid-cols-2 gap-2 pl-7">
                  <Input
                    type="date"
                    aria-label={`${PHASE_LABELS[p.phase]} planned start`}
                    aria-invalid={!!error}
                    className="tabular-nums"
                    {...form.register(`phases.${i}.plannedStartOn`)}
                  />
                  <Input
                    type="date"
                    aria-label={`${PHASE_LABELS[p.phase]} planned end`}
                    aria-invalid={!!error}
                    className="tabular-nums"
                    {...form.register(`phases.${i}.plannedEndOn`)}
                  />
                  {error && (
                    <p role="alert" className="col-span-2 text-destructive text-xs">
                      {error}
                    </p>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
