import { useQuery } from '@tanstack/react-query'
import { NativeSelect } from '@vento/ui/components/native-select'
import { isUuid } from '@vento/ui/lib/search-params'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { ChevronDownIcon, PlusIcon, XIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { useFieldArray, useWatch } from 'react-hook-form'
import { managerOptionsQuery } from '../projects-queries'
import type { ProjectForm } from './project-values'

/** Progressive disclosure (spec): planned units, areas and the project manager. */
export function MoreProjectOptions({
  form,
  defaultOpen,
  projectId,
}: {
  form: ProjectForm
  defaultOpen: boolean
  /** Editing: the project, so the manager choices fit it. */
  projectId?: string
}) {
  const id = useId()
  const { errors } = form.formState
  const [open, setOpen] = useState(defaultOpen)
  const shown = open || Boolean(errors.plannedUnits || errors.areas || errors.managerMemberId)
  const areas = useFieldArray({ control: form.control, name: 'areas' })
  const [draft, setDraft] = useState('')
  const entityId = useWatch({ control: form.control, name: 'entityId' })
  const managers = useQuery({
    ...managerOptionsQuery(entityId, projectId),
    enabled: shown && isUuid(entityId),
  })

  const addArea = () => {
    const name = draft.trim()
    if (!name) return
    areas.append({ name })
    setDraft('')
  }

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen(!shown)}
        className="-mx-1 flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 font-semibold text-[13px] text-link outline-hidden hover:text-link-hover focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
      >
        More options
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-4 transition-transform duration-150 motion-reduce:transition-none',
            shown && 'rotate-180',
          )}
        />
      </button>
      <div id={`${id}-panel`} hidden={!shown} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
          <Field data-invalid={!!errors.plannedUnits}>
            <FieldLabel htmlFor={`${id}-units`}>Planned units</FieldLabel>
            <Input
              id={`${id}-units`}
              inputMode="numeric"
              autoComplete="off"
              placeholder="60"
              className="tabular-nums"
              aria-invalid={!!errors.plannedUnits}
              {...form.register('plannedUnits')}
            />
            <FieldError>{errors.plannedUnits?.message}</FieldError>
          </Field>
          <Field data-invalid={!!errors.managerMemberId}>
            <FieldLabel htmlFor={`${id}-pm`}>Project manager</FieldLabel>
            <NativeSelect
              id={`${id}-pm`}
              aria-invalid={!!errors.managerMemberId}
              {...form.register('managerMemberId')}
            >
              <option value="">You</option>
              {(managers.data?.items ?? []).map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.name} · {m.roleName}
                </option>
              ))}
            </NativeSelect>
            <FieldError>{errors.managerMemberId?.message}</FieldError>
          </Field>
        </div>
        <Field data-invalid={!!errors.areas}>
          <FieldLabel htmlFor={`${id}-area`}>Areas</FieldLabel>
          <FieldDescription>
            Areas are places on site you'll log work against, like Block A or Zone 1.
          </FieldDescription>
          {areas.fields.length > 0 && (
            <ul aria-label="Areas" className="flex flex-wrap gap-1.5">
              {areas.fields.map((area, i) => (
                <li
                  key={area.id}
                  className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-1 pl-2.5 text-[13px]"
                >
                  {form.getValues(`areas.${i}.name`)}
                  <button
                    type="button"
                    aria-label={`Remove ${form.getValues(`areas.${i}.name`)}`}
                    onClick={() => areas.remove(i)}
                    className="flex size-7 items-center justify-center rounded-full text-muted-foreground outline-hidden hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <XIcon aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              id={`${id}-area`}
              value={draft}
              autoComplete="off"
              autoCapitalize="words"
              placeholder="Block A"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                addArea()
              }}
            />
            <Button type="button" variant="outline" onClick={addArea} className="max-md:h-11">
              <PlusIcon aria-hidden />
              Add
            </Button>
          </div>
          <FieldError>{errors.areas?.message ?? errors.areas?.root?.message}</FieldError>
        </Field>
      </div>
    </div>
  )
}
