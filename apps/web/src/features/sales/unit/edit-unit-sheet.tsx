import { useQuery, useQueryClient } from '@tanstack/react-query'
import { UNIT_NOTES_MAX, type UnitDetail } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { connection, useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { describedBy, focusFirst, LabeledField } from '../form-parts'
import { gridQuery, invalidateSales, unitQuery, unitTypesQuery } from '../units/units-queries'
import {
  rebaseUnit,
  UNIT_FIELD_ORDER,
  type UnitFields,
  type UnitProblems,
  unitFields,
  updateUnitValues,
} from './edit-unit-values'
import type { EditUnitSheetProps } from './unit-sheet-lazy'

/**
 * Edit unit (board Main, edit side sheet): number, block, type, size and notes. A unit with a
 * sale keeps its number, block, type and size (they're on its letters); notes always change.
 */
export function EditUnitSheet({ unitId, onClose }: EditUnitSheetProps) {
  const guard: Guard = useRef(null)
  const query = useQuery({ ...unitQuery(unitId ?? ''), enabled: Boolean(unitId) })
  const unit = query.data
  return (
    <Sheet
      open={Boolean(unitId)}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        title={unit ? `Edit ${unit.number}` : 'Edit unit'}
        description={unit?.project.name}
        onOpenAutoFocus={focusOnOpen("input[id$='-number']")}
      >
        {unit ? (
          <EditUnitForm key={unit.id} unit={unit} guard={guard} onClose={onClose} />
        ) : (
          <Skeleton aria-hidden className="h-40 w-full rounded-[10px]" />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = { unit: UnitDetail; guard: Guard; onClose: () => void }

function EditUnitForm({ unit, guard, onClose }: FormProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const types = useQuery(unitTypesQuery(unit.project.id)).data?.items ?? []
  const areas = useQuery(gridQuery(unit.project.id)).data?.areas ?? []
  const [base, setBase] = useState(unit)
  const [initial, setInitial] = useState(() => unitFields(unit))
  const [fields, setFields] = useState(initial)
  const [problems, setProblems] = useState<UnitProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)
  const [pending, setPending] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  // A sold unit's number, block, type and size are on its letters (slice 3).
  const locked = base.status !== 'available' && base.status !== 'not_released'
  const set = (patch: Partial<UnitFields>) => setFields((f) => ({ ...f, ...patch }))

  async function submit() {
    setError(null)
    const checked = updateUnitValues(initial, fields, base)
    if (!checked.ok) {
      setProblems(checked.problems)
      return focusFirst(id, UNIT_FIELD_ORDER, checked.problems)
    }
    setProblems({})
    if (!dirty) return onClose()
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved = await client.sales.units.update(checked.input)
      queryClient.setQueryData(unitQuery(saved.id).queryKey, saved)
      invalidateSales(queryClient)
      discard.saved()
      onClose()
      toast.success(`${saved.number} saved`)
    } catch (caught) {
      if (errorReason(caught) === 'number_taken') {
        const message = caught instanceof Error ? caught.message : 'That number is taken'
        setProblems({ number: message })
        focusFirst(id, UNIT_FIELD_ORDER, { number: message })
      } else {
        setStale(errorReason(caught) === 'stale')
        setError(caught)
      }
    } finally {
      setPending(false)
    }
  }

  async function checkLatest() {
    try {
      const latest = await client.sales.units.get({ id: base.id })
      queryClient.setQueryData(unitQuery(latest.id).queryKey, latest)
      const next = unitFields(latest)
      setFields(rebaseUnit(initial, fields, next))
      setInitial(next)
      setBase(latest)
      setStale(false)
      setError(null)
    } catch (caught) {
      setError(caught)
    }
  }

  const field = (key: keyof UnitFields) => ({
    id: `${id}-${key}`,
    name: key,
    ...describedBy(`${id}-${key}`, problems[key]),
  })

  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-1 flex-col gap-4"
      >
        {locked && (
          <p className="text-[13px] text-muted-foreground">
            {base.number} has a sale, so only its notes can change.
          </p>
        )}
        <div className="grid grid-cols-2 gap-4">
          <LabeledField id={`${id}-number`} label="Unit number" error={problems.number}>
            <Input
              {...field('number')}
              value={fields.number}
              disabled={locked}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={12}
              onChange={(e) => set({ number: e.target.value })}
            />
          </LabeledField>
          <LabeledField id={`${id}-blockName`} label="Block" error={problems.blockName}>
            <Input
              {...field('blockName')}
              value={fields.blockName}
              disabled={locked}
              list={`${id}-areas`}
              autoComplete="off"
              maxLength={40}
              onChange={(e) => set({ blockName: e.target.value })}
            />
            <datalist id={`${id}-areas`}>
              {areas.map((a) => (
                <option key={a.id} value={a.name} />
              ))}
            </datalist>
          </LabeledField>
        </div>
        <LabeledField id={`${id}-typeId`} label="Type" error={problems.typeId}>
          <NativeSelect
            {...field('typeId')}
            value={fields.typeId}
            disabled={locked}
            onChange={(e) => set({ typeId: e.target.value })}
          >
            {types.length === 0 && <option value={base.type.id}>{base.type.name}</option>}
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
        <LabeledField id={`${id}-sizeSqm`} label="Size (m²)" error={problems.sizeSqm}>
          <Input
            {...field('sizeSqm')}
            value={fields.sizeSqm}
            disabled={locked}
            inputMode="decimal"
            autoComplete="off"
            className="tabular-nums"
            onChange={(e) => set({ sizeSqm: e.target.value })}
          />
        </LabeledField>
        <LabeledField id={`${id}-notes`} label="Notes" error={problems.notes}>
          <Textarea
            {...field('notes')}
            value={fields.notes}
            rows={3}
            maxLength={UNIT_NOTES_MAX}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </LabeledField>
        <SheetFooter>
          <SaveErrorAlert error={stale ? null : error} />
          {stale && (
            <div role="alert" className="flex flex-col gap-2 text-sm">
              <p>{error instanceof Error ? error.message : 'Someone changed this unit.'}</p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void checkLatest()}
                className="self-start max-md:h-11"
              >
                Check the latest
              </Button>
            </div>
          )}
          {!online && <p className="text-muted-foreground text-sm">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !online || stale}
              aria-busy={pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Save unit
            </Button>
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
    </>
  )
}
