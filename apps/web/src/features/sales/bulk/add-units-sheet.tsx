import { useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import { MAX_RUN_ROWS } from '@vento/shared'
import { ArrowLeftIcon, LoaderCircleIcon, PlusIcon } from 'lucide-react'
import { useId, useRef } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Sheet } from '@/components/ui/sheet'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { projectOptionsQuery } from '@/features/projects/projects-queries'
import { SheetFrame } from '@/features/team/sheet-frame'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { useOnline } from '@/lib/connection'
import { uuidParam } from '@/lib/search-params'
import { cn } from '@/lib/utils'
import { LabeledField } from '../form-parts'
import { gridQuery, unitTypesQuery } from '../units/units-queries'
import type { AddUnitsSheetProps } from './add-units-lazy'
import { isNewType } from './add-units-values'
import { PreviewTable, willCreate } from './preview-table'
import { RunRowFields } from './run-row-fields'
import { StepList } from './step-list'
import { useAddUnits } from './use-add-units'

/**
 * Add units (board BulkCreateUnits, a stepped sheet): Describe the runs (block, from–to, type
 * or **New type**, size) → **Preview** what would be created and what exists → **Create**. Nothing
 * is written until then; input stays through Back, errors and a dropped connection.
 */
export function AddUnitsSheet(props: AddUnitsSheetProps) {
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      <SheetFrame
        title="Add units"
        description="Describe each run of units once: a block, the first and last number, and the type."
        className="sm:w-[min(100vw,640px)]"
      >
        {props.open && <AddUnitsForm {...props} guard={guard} />}
      </SheetFrame>
    </Sheet>
  )
}

function AddUnitsForm({
  projectId,
  onProject,
  onClose,
  guard,
}: AddUnitsSheetProps & { guard: Guard }) {
  const id = useId()
  const online = useOnline()
  const entityId = useSearch({ from: '/_app/_shell', select: (s) => uuidParam(s.entity) })
  const options = useQuery(projectOptionsQuery(entityId)).data?.items ?? []
  const types =
    useQuery({ ...unitTypesQuery(projectId ?? ''), enabled: Boolean(projectId) }).data?.items ?? []
  const grid = useQuery({ ...gridQuery(projectId ?? ''), enabled: Boolean(projectId) }).data
  const name = grid?.project.name ?? options.find((p) => p.id === projectId)?.name
  const project =
    projectId && name
      ? { id: projectId, name }
      : projectId
        ? { id: projectId, name: '' }
        : undefined
  const add = useAddUnits(project, id, () => {
    discard.saved()
    onClose()
  })
  const discard = useDiscard(add.dirty, guard, onClose)
  const previewing = add.preview !== null

  return (
    <>
      <StepList step={previewing ? 1 : 0} />
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void (previewing ? add.create() : add.showPreview())
        }}
        className="flex flex-1 flex-col gap-4"
      >
        {add.preview ? (
          <PreviewTable preview={add.preview} />
        ) : (
          <>
            {!projectId && (
              <LabeledField id={`${id}-project`} label="Project" error={add.problems.project}>
                <NativeSelect
                  id={`${id}-project`}
                  value={projectId ?? ''}
                  onChange={(e) => onProject(e.target.value)}
                >
                  <option value="" disabled>
                    Choose a project
                  </option>
                  {options.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </LabeledField>
            )}
            <datalist id={`${id}-areas`}>
              {grid?.areas.map((a) => (
                <option key={a.id} value={a.name} />
              ))}
            </datalist>
            {add.rows.map((row, i) => {
              const owner = add.rows.find((r) => r.type === row.type)
              const inline =
                isNewType(row.type) && owner?.key === row.key
                  ? add.types.find((t) => `new:${t.key}` === row.type)
                  : undefined
              return (
                <RunRowFields
                  key={row.key}
                  row={row}
                  index={i}
                  types={types}
                  newTypes={add.types}
                  inlineType={inline}
                  areasListId={`${id}-areas`}
                  problems={add.problems}
                  onChange={(patch) => add.setRow(row.key, patch)}
                  onType={(patch) => inline && add.setType(inline.key, patch)}
                  onRemove={add.rows.length > 1 ? () => add.removeRow(row.key) : null}
                />
              )
            })}
            {add.rows.length < MAX_RUN_ROWS && (
              <Button
                type="button"
                variant="outline"
                onClick={add.addRow}
                className="self-start max-md:h-11"
              >
                <PlusIcon aria-hidden />
                Add row
              </Button>
            )}
            <p className="text-[13px] text-muted-foreground">
              Nothing is created until you confirm.
            </p>
          </>
        )}
        <SheetFooter>
          <FieldError role="alert">{add.problems.run}</FieldError>
          <SaveErrorAlert error={add.error} />
          {!online && <p className="text-muted-foreground text-sm">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex items-center justify-end gap-2">
            {previewing ? (
              <Button
                type="button"
                variant="ghost"
                onClick={add.back}
                className="mr-auto max-md:h-11"
              >
                <ArrowLeftIcon aria-hidden />
                Back
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={discard.cancel}
                className="max-md:h-11"
              >
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              disabled={add.pending || !online || (previewing && add.preview?.newCount === 0)}
              aria-busy={add.pending || undefined}
              className={cn('max-md:h-11 max-md:flex-1')}
            >
              {add.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {previewing ? createLabel(add.preview?.newCount ?? 0) : 'Preview'}
            </Button>
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
    </>
  )
}

/** "Create 60 units"; with none new, the preview's own words. */
const createLabel = (n: number) =>
  n === 0 ? willCreate(0) : `Create ${n} ${n === 1 ? 'unit' : 'units'}`
