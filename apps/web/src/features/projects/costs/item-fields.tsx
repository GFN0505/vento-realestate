import { useQueryClient } from '@tanstack/react-query'
import { type BoqListOutput, PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { MoneyInput } from '@/components/money-input'
import { MaterialPicker } from '@/features/material-rates/material-picker'
import { UNIT_LIST_ID, UnitList } from '@/features/material-rates/unit-list'
import { orpc } from '@/lib/orpc'
import { amountLine, type FieldProblems, type ItemFields } from './item-values'

type Props = {
  id: string
  project: ProjectDetail
  fields: ItemFields
  set: (patch: Partial<ItemFields>) => void
  problems: FieldProblems
  adding: boolean
  canCreateMaterial: boolean
  /** Changes when Save and add another starts a fresh item: the picker's search clears. */
  resetKey: number
}

/** The item's fields: what, how much and at what rate first; links and references after. */
export function ItemFieldset({
  id,
  project,
  fields,
  set,
  problems,
  adding,
  canCreateMaterial,
  resetKey,
}: Props) {
  const [more, setMore] = useState(Boolean(fields.itemRef || fields.section))
  const amount = amountLine(fields.quantity, fields.rate)
  const inUse = useUnitsInUse(project.id)
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${id}-phase`}>Phase</FieldLabel>
        <NativeSelect
          id={`${id}-phase`}
          value={fields.phaseId}
          onChange={(e) => set({ phaseId: e.target.value })}
        >
          {project.phases.map((p) => (
            <option key={p.id} value={p.id}>
              {PHASE_LABELS[p.phase]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field data-invalid={!!problems.description}>
        <FieldLabel htmlFor={`${id}-description`}>Description</FieldLabel>
        <Textarea
          id={`${id}-description`}
          name="description"
          rows={2}
          className="resize-none"
          value={fields.description}
          autoFocus={adding && hasFinePointer()}
          placeholder="Cement 42.5R for columns and beams"
          aria-invalid={!!problems.description}
          onChange={(e) => set({ description: e.target.value })}
        />
        <FieldError>{problems.description}</FieldError>
      </Field>
      <div className="grid grid-cols-2 gap-3.5">
        <Field data-invalid={!!problems.unit}>
          <FieldLabel htmlFor={`${id}-unit`}>Unit</FieldLabel>
          <Input
            id={`${id}-unit`}
            name="unit"
            value={fields.unit}
            list={UNIT_LIST_ID}
            autoComplete="off"
            autoCapitalize="none"
            placeholder="bag"
            aria-invalid={!!problems.unit}
            onChange={(e) => set({ unit: e.target.value })}
          />
          <FieldError>{problems.unit}</FieldError>
        </Field>
        <Field data-invalid={!!problems.quantity}>
          <FieldLabel htmlFor={`${id}-quantity`}>Quantity</FieldLabel>
          <Input
            id={`${id}-quantity`}
            name="quantity"
            inputMode="decimal"
            autoComplete="off"
            value={fields.quantity}
            placeholder="18400"
            aria-invalid={!!problems.quantity}
            className="tabular-nums"
            onChange={(e) => set({ quantity: e.target.value })}
          />
          <FieldError>{problems.quantity}</FieldError>
        </Field>
      </div>
      <UnitList inUse={inUse} />
      <Field data-invalid={!!problems.rate}>
        <FieldLabel htmlFor={`${id}-rate`}>
          Rate{fields.unit.trim() ? ` per ${fields.unit.trim()}` : ''}
        </FieldLabel>
        <MoneyInput
          id={`${id}-rate`}
          name="rate"
          value={fields.rate}
          placeholder="8,600"
          aria-invalid={!!problems.rate}
          aria-describedby={`${id}-amount`}
          onChange={(rate) => set({ rate })}
        />
        <FieldError>{problems.rate}</FieldError>
        <p id={`${id}-amount`} aria-live="polite" className="text-sm tabular-nums">
          <span className="text-muted-foreground">Amount </span>
          <output htmlFor={`${id}-quantity ${id}-rate`} className="font-semibold">
            {amount ?? 'shows once quantity and rate are in'}
          </output>
        </p>
      </Field>
      <Field data-invalid={!!problems.material}>
        <FieldLabel htmlFor={`${id}-material`}>Material</FieldLabel>
        <FieldDescription>
          Optional. Links its latest price to this item; the BoQ rate stays.
        </FieldDescription>
        <MaterialPicker
          key={resetKey}
          id={`${id}-material`}
          value={fields.material}
          unit={fields.unit}
          canCreate={canCreateMaterial}
          invalid={!!problems.material}
          onChange={(material) =>
            set(material && !fields.unit.trim() ? { material, unit: material.unit } : { material })
          }
        />
        <FieldError>{problems.material}</FieldError>
      </Field>
      {project.areas.length > 0 && (
        <Field>
          <FieldLabel id={`${id}-area`}>Area</FieldLabel>
          <FilterChips
            label="Area"
            chips={[
              { value: 'site', label: 'Site-wide' },
              ...project.areas.map((a) => ({ value: a.id, label: a.name })),
            ]}
            value={fields.areaId ?? 'site'}
            onChange={(v) => set({ areaId: v === 'site' ? null : v })}
            className="flex-wrap"
          />
        </Field>
      )}
      <Field data-invalid={!!problems.specification}>
        <FieldLabel htmlFor={`${id}-spec`}>Specification</FieldLabel>
        <Textarea
          id={`${id}-spec`}
          name="specification"
          rows={2}
          className="resize-none"
          value={fields.specification}
          placeholder="Optional. Dangote 42.5R, 50 kg"
          aria-invalid={!!problems.specification}
          onChange={(e) => set({ specification: e.target.value })}
        />
        <FieldError>{problems.specification}</FieldError>
      </Field>
      {more ? (
        <div className="grid grid-cols-2 gap-3.5">
          <Field data-invalid={!!problems.itemRef}>
            <FieldLabel htmlFor={`${id}-ref`}>Item ref</FieldLabel>
            <Input
              id={`${id}-ref`}
              value={fields.itemRef}
              autoComplete="off"
              placeholder="3.1.2"
              aria-invalid={!!problems.itemRef}
              onChange={(e) => set({ itemRef: e.target.value })}
            />
            <FieldError>{problems.itemRef}</FieldError>
          </Field>
          <Field data-invalid={!!problems.section}>
            <FieldLabel htmlFor={`${id}-section`}>Bill section</FieldLabel>
            <Input
              id={`${id}-section`}
              value={fields.section}
              autoComplete="off"
              placeholder="Bill No. 3: Frame"
              aria-invalid={!!problems.section}
              onChange={(e) => set({ section: e.target.value })}
            />
            <FieldError>{problems.section}</FieldError>
          </Field>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setMore(true)}
          className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-sm text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
        >
          <ChevronDownIcon aria-hidden className="size-4" />
          Item ref and bill section
        </button>
      )}
    </>
  )
}

/** Units on this project's BoQ pages already read, most used first: the unit suggestions. */
function useUnitsInUse(projectId: string): string[] {
  const queryClient = useQueryClient()
  const counts = new Map<string, number>()
  for (const [, data] of queryClient.getQueriesData<BoqListOutput>({
    queryKey: orpc.projects.boq.list.key({ input: { projectId } }),
  })) {
    for (const item of data?.items ?? []) counts.set(item.unit, (counts.get(item.unit) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([unit]) => unit)
}
