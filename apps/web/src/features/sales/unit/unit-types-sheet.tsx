import { useQuery, useQueryClient } from '@tanstack/react-query'
import { UNIT_KIND_LABELS, type UnitType, updateUnitTypeInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client } from '@/lib/orpc'
import { describedBy, LabeledField, problemsOf } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { sqm, unitsCount } from '../units/unit-words'
import { invalidateSales, unitTypesQuery } from '../units/units-queries'
import type { UnitTypesSheetProps } from './unit-sheet-lazy'

/** "House · 3 bed · 180 m²". */
export const typeFacts = (t: Pick<UnitType, 'kind' | 'bedrooms' | 'sizeSqm'>) =>
  [UNIT_KIND_LABELS[t.kind], t.bedrooms !== null ? `${t.bedrooms} bed` : null, sqm(t.sizeSqm)]
    .filter(Boolean)
    .join(' · ')

/**
 * Unit types (`?sheet=types`, pattern): a project's types with their unit counts. Rename or
 * resize one (existing units keep their size); remove one only while no unit or price uses it.
 */
export function UnitTypesSheet({ projectId, onClose }: UnitTypesSheetProps) {
  const query = useQuery({ ...unitTypesQuery(projectId ?? ''), enabled: Boolean(projectId) })
  const types = query.data?.items
  return (
    <Sheet open={Boolean(projectId)} onOpenChange={(open) => !open && onClose()}>
      <SheetFrame
        title="Unit types"
        description="New types are added with their units in Add units."
      >
        {!types ? (
          <Skeleton aria-hidden className="h-40 w-full rounded-[10px]" />
        ) : types.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No unit types yet.</p>
        ) : (
          <ul className="flex flex-col">
            {types.map((t) => (
              <TypeRow key={t.id} type={t} projectId={projectId ?? ''} />
            ))}
          </ul>
        )}
      </SheetFrame>
    </Sheet>
  )
}

function TypeRow({ type, projectId }: { type: UnitType; projectId: string }) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(type.name)
  const [size, setSize] = useState(type.sizeSqm.replace(/\.00$/, ''))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const reset = () => {
    setName(type.name)
    setSize(type.sizeSqm.replace(/\.00$/, ''))
    setProblems({})
    setRefusal(null)
    setEditing(false)
  }

  /** Undo for Remove: the same type again (no unit or price used it, so nothing else is lost). */
  const restore = () =>
    void client.sales.unitTypes
      .create({
        projectId,
        name: type.name,
        kind: type.kind,
        bedrooms: type.bedrooms,
        sizeSqm: type.sizeSqm,
      })
      .then(() => {
        invalidateSales(queryClient)
        toast.success(`${type.name} restored`, SALES_TOAST)
      })
      .catch((error: unknown) => toast.error(apiErrorMessage(error), SALES_TOAST))

  async function run(job: () => Promise<unknown>, done: string, undo?: () => void) {
    setRefusal(null)
    if (!connection.isOnline()) return setRefusal(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      await job()
      invalidateSales(queryClient)
      setEditing(false)
      toast.success(done, {
        ...SALES_TOAST,
        ...(undo && { duration: 8_000, action: { label: 'Undo', onClick: undo } }),
      })
    } catch (error) {
      setRefusal(apiErrorMessage(error))
    } finally {
      setPending(false)
    }
  }

  function save() {
    const input = { id: type.id, name, sizeSqm: size }
    const parsed = updateUnitTypeInput.safeParse(input)
    if (!parsed.success) return setProblems(problemsOf(parsed.error))
    setProblems({})
    void run(() => client.sales.unitTypes.update(input), `${name.trim()} saved`)
  }

  return (
    <li className="flex flex-col gap-3 border-t py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-semibold text-sm">{type.name}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {typeFacts(type)} · {unitsCount(type.unitCount)}
          </span>
        </div>
        {!editing && (
          <div className="flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditing(true)}
              aria-label={`Edit ${type.name}`}
              className="max-md:h-11"
            >
              Edit
            </Button>
            {type.unitCount === 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending || !online}
                onClick={() =>
                  void run(
                    () => client.sales.unitTypes.remove({ id: type.id }),
                    `${type.name} removed`,
                    restore,
                  )
                }
                aria-label={`Remove ${type.name}`}
                className="text-destructive max-md:h-11"
              >
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
      {editing && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-3"
        >
          <LabeledField id={`${id}-name`} label="Name" error={problems.name}>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={60}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              {...describedBy(`${id}-name`, problems.name)}
            />
          </LabeledField>
          <LabeledField id={`${id}-size`} label="Size (m²)" error={problems.sizeSqm}>
            <Input
              id={`${id}-size`}
              value={size}
              inputMode="decimal"
              autoComplete="off"
              onChange={(e) => setSize(e.target.value)}
              {...describedBy(`${id}-size`, problems.sizeSqm)}
            />
          </LabeledField>
          <p className="col-span-2 text-muted-foreground text-xs">
            Units already added keep their size.
          </p>
          <div className="col-span-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={reset} className="max-md:h-11">
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !online} className="max-md:h-11">
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Save type
            </Button>
          </div>
        </form>
      )}
      {refusal && (
        <p role="alert" className="text-[13px] text-destructive">
          {refusal}
        </p>
      )}
    </li>
  )
}
