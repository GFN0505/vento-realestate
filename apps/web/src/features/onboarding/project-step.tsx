import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type NigerianState, projectName } from '@vento/shared'
import { FormAlert } from '@vento/ui/components/auth/form-alert'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId, useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { LgaField } from '@/features/land/parcel-sheet/lga-field'
import { client } from '@/lib/orpc'
import { OnboardingActions, StepHeader } from './onboarding-layout'

type Values = { name: string; state: NigerianState | ''; lga: string }

/**
 * Step 3 (J-ONB-01 step 6): the first project's name and location, under the first company,
 * as a residential estate with no dates yet (dates can wait while it's in planning). Units come
 * with Sales. **Skip for now** goes Home, where the setup checklist keeps the item open.
 */
export function ProjectStep() {
  const id = useId()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const entities = useQuery(entitiesQuery())
  const [error, setError] = useState<unknown>(null)
  const form = useForm<Values>({ defaultValues: { name: '', state: '', lga: '' } })
  const { errors, isSubmitting } = form.formState
  const home = () => void navigate({ to: '/', replace: true })

  const submit = form.handleSubmit(async (values) => {
    const name = projectName.safeParse(values.name)
    if (!name.success) {
      form.setError('name', { message: name.error.issues[0]?.message }, { shouldFocus: true })
      return
    }
    if (!values.state)
      return form.setError('state', { message: 'Choose a state' }, { shouldFocus: true })
    if (!values.lga)
      return form.setError('lga', { message: 'Choose an LGA' }, { shouldFocus: true })
    const entityId = entities.data?.items[0]?.id
    if (!entityId)
      return setError(new Error("Your company isn't ready yet. Try again in a moment."))
    setError(null)
    try {
      const project = await client.projects.create({
        name: name.data,
        entityId,
        type: 'residential_estate',
        state: values.state,
        lga: values.lga,
      })
      void queryClient.invalidateQueries()
      toast.success(`${project.name} created`)
      home()
    } catch (caught) {
      setError(caught)
    }
  })

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="contents">
      <StepHeader title="First project">
        The development you're working on now. Phases, dates and units can be added later.
      </StepHeader>
      {error !== null && <FormAlert variant="error">{apiErrorMessage(error)}</FormAlert>}
      <Field data-invalid={!!errors.name}>
        <FieldLabel htmlFor={`${id}-name`}>Project name</FieldLabel>
        <Input
          id={`${id}-name`}
          autoComplete="off"
          autoCapitalize="words"
          autoFocus={hasFinePointer()}
          placeholder="Victoria Gardens Phase 2"
          aria-invalid={!!errors.name}
          {...form.register('name')}
        />
        <FieldError>{errors.name?.message}</FieldError>
      </Field>
      {/* The same state and LGA fields as a parcel's. */}
      <LgaField form={form} />
      <OnboardingActions>
        <Button type="button" variant="ghost" onClick={home}>
          Skip for now
        </Button>
        <Button type="submit" disabled={isSubmitting || entities.isPending}>
          Create project
        </Button>
      </OnboardingActions>
    </form>
  )
}
