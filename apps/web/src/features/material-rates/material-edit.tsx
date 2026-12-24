import { useQueryClient } from '@tanstack/react-query'
import {
  MATERIAL_GROUP_LABELS,
  MATERIAL_GROUPS,
  type MaterialDetail,
  type MaterialGroup,
  updateMaterialInput,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { client } from '@/lib/orpc'
import { invalidateRates } from './rates-queries'
import { UNIT_LIST_ID, UnitList } from './unit-list'

type Problems = Partial<Record<'name' | 'unit', string>>

/**
 * Edit material (decision B: people without company or project limits): name, unit and group.
 * The unit stays once it has rates or BoQ items; the server says so ("…its unit stays.").
 */
export function MaterialEdit({
  material,
  onDone,
}: {
  material: MaterialDetail
  onDone: () => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [name, setName] = useState(material.name)
  const [unit, setUnit] = useState(material.unit)
  const [group, setGroup] = useState<MaterialGroup>(material.group)
  const [problems, setProblems] = useState<Problems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = name !== material.name || unit !== material.unit || group !== material.group

  async function save() {
    const parsed = updateMaterialInput.safeParse({
      id: material.id,
      expectedVersion: material.version,
      ...(name !== material.name && { name }),
      ...(unit !== material.unit && { unit }),
      ...(group !== material.group && { group }),
    })
    if (!parsed.success) {
      const out: Problems = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0]
        if ((key === 'name' || key === 'unit') && !out[key]) out[key] = issue.message
      }
      setProblems(out)
      return
    }
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      await client.projects.materials.update(parsed.data)
      invalidateRates(queryClient)
      toast.success('Material saved')
      onDone()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3"
    >
      <Field data-invalid={!!problems.name}>
        <FieldLabel htmlFor={`${id}-name`}>Material name</FieldLabel>
        <Input
          id={`${id}-name`}
          value={name}
          autoComplete="off"
          aria-invalid={!!problems.name}
          onChange={(e) => setName(e.target.value)}
        />
        <FieldError>{problems.name}</FieldError>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field data-invalid={!!problems.unit}>
          <FieldLabel htmlFor={`${id}-unit`}>Unit</FieldLabel>
          <Input
            id={`${id}-unit`}
            value={unit}
            list={UNIT_LIST_ID}
            autoComplete="off"
            aria-invalid={!!problems.unit}
            onChange={(e) => setUnit(e.target.value)}
          />
          <FieldError>{problems.unit}</FieldError>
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
      <SaveErrorAlert error={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone} className="max-md:h-11">
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !dirty} className="max-md:h-11">
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Save material
        </Button>
      </div>
    </form>
  )
}
