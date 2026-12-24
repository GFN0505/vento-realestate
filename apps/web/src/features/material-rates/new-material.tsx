import { useQueryClient } from '@tanstack/react-query'
import {
  createMaterialInput,
  MATERIAL_GROUP_LABELS,
  MATERIAL_GROUPS,
  type MaterialGroup,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { client } from '@/lib/orpc'
import { invalidateRates } from './rates-queries'
import { UNIT_LIST_ID, UnitList } from './unit-list'

export type CreatedMaterial = { id: string; name: string; unit: string }

type Props = {
  name: string
  /** The BoQ item's unit: the new material takes it, so the link holds. */
  unit?: string
  onCreated: (material: CreatedMaterial) => void
  onCancel: () => void
}

/**
 * "Create material Cement 42.5R" inline (plan §9): name, unit and group, then **Create
 * material**. Saved at once (projects.create), so the quote or item links to it.
 */
export function NewMaterial({ name: typed, unit: fixed, onCreated, onCancel }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [name, setName] = useState(typed)
  const [unit, setUnit] = useState(fixed ?? '')
  const [group, setGroup] = useState<MaterialGroup>('other')
  const [problem, setProblem] = useState<string | null>(null)
  const [fieldProblems, setFieldProblems] = useState<{ name?: string; unit?: string }>({})
  const [pending, setPending] = useState(false)

  async function create() {
    setProblem(null)
    const parsed = createMaterialInput.safeParse({ name, unit, group })
    if (!parsed.success) {
      const out: { name?: string; unit?: string } = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0]
        if ((key === 'name' || key === 'unit') && !out[key]) out[key] = issue.message
      }
      setFieldProblems(out)
      document.getElementById(`${id}-${out.name ? 'name' : 'unit'}`)?.focus()
      return
    }
    setFieldProblems({})
    setPending(true)
    try {
      const made = await client.projects.materials.create(parsed.data)
      invalidateRates(queryClient)
      onCreated({ id: made.id, name: made.name, unit: made.unit })
    } catch (error) {
      setProblem(apiErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3">
      <legend className="sr-only">New material</legend>
      <Field data-invalid={!!fieldProblems.name}>
        <FieldLabel htmlFor={`${id}-name`}>Material name</FieldLabel>
        <Input
          id={`${id}-name`}
          value={name}
          aria-invalid={!!fieldProblems.name}
          aria-describedby={fieldProblems.name ? `${id}-name-problem` : undefined}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        />
        <FieldError id={`${id}-name-problem`}>{fieldProblems.name}</FieldError>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field data-invalid={!!fieldProblems.unit}>
          <FieldLabel htmlFor={`${id}-unit`}>Unit</FieldLabel>
          <Input
            id={`${id}-unit`}
            value={unit}
            aria-invalid={!!fieldProblems.unit}
            aria-describedby={fieldProblems.unit ? `${id}-unit-problem` : undefined}
            readOnly={fixed !== undefined && fixed !== ''}
            list={UNIT_LIST_ID}
            autoComplete="off"
            placeholder="bag"
            className="read-only:bg-muted"
            onChange={(e) => setUnit(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
          <FieldError id={`${id}-unit-problem`}>{fieldProblems.unit}</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-group`}>Group</FieldLabel>
          <NativeSelect
            id={`${id}-group`}
            value={group}
            onChange={(e) => setGroup(e.target.value as MaterialGroup)}
          >
            {MATERIAL_GROUPS.map((g) => (
              <option key={g} value={g}>
                {MATERIAL_GROUP_LABELS[g]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <UnitList />
      <FieldError role="alert">{problem}</FieldError>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} className="max-md:h-11">
          Cancel
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending || !online}
          onClick={() => void create()}
          className="max-md:h-11"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Create material
        </Button>
      </div>
    </fieldset>
  )
}
