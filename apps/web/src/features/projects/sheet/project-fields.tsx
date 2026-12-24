import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { PROJECT_TYPE_LABELS, PROJECT_TYPES, type ProjectDetail } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import { useWatch } from 'react-hook-form'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { LgaField } from '@/features/land/parcel-sheet/lga-field'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { nameTakenText } from '../project-words'
import { projectNameTakenQuery } from '../projects-queries'
import { MoreProjectOptions } from './more-project-options'
import { ParcelPicker } from './parcel-picker'
import type { ProjectForm } from './project-values'

type Props = { form: ProjectForm; project: ProjectDetail | null; autoFocusName: boolean }

/**
 * New / Edit project's details (spec "Create / edit"): name, company, type, parcels (New only,
 * with Land & title), location, planned dates; then More options.
 */
export function ProjectFields({ form, project, autoFocusName }: Props) {
  const id = useId()
  const { errors } = form.formState
  const companies = useCurrentEntity().options
  const withLand = canViewModule(useEffectiveAccess(), 'land')
  return (
    <>
      <NameField form={form} excludeId={project?.id} autoFocus={autoFocusName} />
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
        <Field data-invalid={!!errors.entityId}>
          <FieldLabel htmlFor={`${id}-company`}>Company</FieldLabel>
          <NativeSelect
            id={`${id}-company`}
            aria-invalid={!!errors.entityId}
            {...form.register('entityId')}
          >
            <option value="" disabled>
              Choose a company
            </option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <FieldError>{errors.entityId && 'Choose the company developing this project'}</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-type`}>Type</FieldLabel>
          <NativeSelect id={`${id}-type`} {...form.register('type')}>
            {PROJECT_TYPES.map((t) => (
              <option key={t} value={t}>
                {PROJECT_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {!project && withLand && <ParcelPicker form={form} />}
      {/* State and LGA are the same two fields as a parcel's; the component reads only those. */}
      <LgaField form={form} />
      <Field data-invalid={!!errors.area}>
        <FieldLabel htmlFor={`${id}-area`}>Area or town</FieldLabel>
        <Input
          id={`${id}-area`}
          autoComplete="address-level2"
          autoCapitalize="words"
          placeholder="Ajah"
          aria-invalid={!!errors.area}
          {...form.register('area')}
        />
        <FieldError>{errors.area?.message}</FieldError>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
        <Field data-invalid={!!errors.plannedStartOn}>
          <FieldLabel htmlFor={`${id}-start`}>Planned start</FieldLabel>
          <Input
            id={`${id}-start`}
            type="date"
            className="tabular-nums"
            aria-invalid={!!errors.plannedStartOn}
            {...form.register('plannedStartOn')}
          />
          <FieldError>{errors.plannedStartOn?.message}</FieldError>
        </Field>
        <Field data-invalid={!!errors.plannedHandoverOn}>
          <FieldLabel htmlFor={`${id}-handover`}>Planned handover</FieldLabel>
          <Input
            id={`${id}-handover`}
            type="date"
            className="tabular-nums"
            aria-invalid={!!errors.plannedHandoverOn}
            {...form.register('plannedHandoverOn')}
          />
          <FieldError>{errors.plannedHandoverOn?.message}</FieldError>
        </Field>
      </div>
      {!project && (
        <p className="-mt-2 text-muted-foreground text-xs">
          Dates can wait while the project is in planning.
        </p>
      )}
      <MoreProjectOptions
        form={form}
        defaultOpen={Boolean(project?.areas.length)}
        projectId={project?.id}
      />
    </>
  )
}

/** Project name, with the spec's hint: "There's already a project called … Open it". */
function NameField({
  form,
  excludeId,
  autoFocus,
}: {
  form: ProjectForm
  excludeId?: string
  autoFocus: boolean
}) {
  const id = useId()
  const error = form.formState.errors.name?.message
  const name = useWatch({ control: form.control, name: 'name' }).trim()
  const settled = useDebouncedValue(name, 400)
  const taken = useQuery({
    ...projectNameTakenQuery(settled, excludeId),
    enabled: settled.length >= 2 && form.getFieldState('name').isDirty,
  })
  const clash = taken.data && settled === name ? taken.data : null
  return (
    <Field data-invalid={!!error || !!clash}>
      <FieldLabel htmlFor={id}>Project name</FieldLabel>
      <Input
        id={id}
        autoComplete="off"
        autoCapitalize="words"
        autoFocus={autoFocus}
        enterKeyHint="next"
        placeholder="Victoria Gardens Phase 2"
        aria-invalid={!!error}
        aria-describedby={error || clash ? `${id}-note` : undefined}
        {...form.register('name')}
      />
      {error ? (
        <FieldError id={`${id}-note`}>{error}</FieldError>
      ) : (
        clash && (
          <FieldDescription id={`${id}-note`} aria-live="polite" className="text-status-amber-fg">
            {nameTakenText(clash.name)}{' '}
            <Link
              to="/projects/$projectId"
              params={{ projectId: clash.id }}
              className="font-semibold text-link underline-offset-4 hover:underline"
            >
              Open it
            </Link>
          </FieldDescription>
        )
      )}
    </Field>
  )
}
