import { MAX_BEDROOMS, UNIT_KIND_LABELS, UNIT_KINDS, type UnitType } from '@vento/shared'
import { XIcon } from 'lucide-react'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { describedBy, LabeledField } from '../form-parts'
import { sqm } from '../units/unit-words'
import {
  isNewType,
  NEW_TYPE,
  type NewType,
  type RunProblems,
  type RunRow,
  rowNumbers,
} from './add-units-values'

type Props = {
  row: RunRow
  index: number
  types: readonly Pick<UnitType, 'id' | 'name' | 'sizeSqm'>[]
  newTypes: readonly NewType[]
  /** The new type this row added, edited under it. */
  inlineType: NewType | undefined
  areasListId: string
  problems: RunProblems
  onChange: (patch: Partial<RunRow>) => void
  onType: (patch: Partial<NewType>) => void
  onRemove: (() => void) | null
}

/** "20 units: A-01 to A-20", once the range reads. */
function rowSummary(row: RunRow): string | null {
  const numbers = rowNumbers(row)
  if (numbers.length === 0) return null
  if (numbers.length === 1) return `1 unit: ${numbers[0]}`
  return `${numbers.length} units: ${numbers[0]} to ${numbers.at(-1)}`
}

/** One run of units: Block, From, To, Type (or **New type** inline) and Size (m²). */
export function RunRowFields(p: Props) {
  const { row, problems } = p
  const id = (field: string) => `${row.key}-${field}`
  const typeSize = isNewType(row.type)
    ? p.newTypes.find((t) => `new:${t.key}` === row.type)?.sizeSqm
    : p.types.find((t) => t.id === row.type)?.sizeSqm
  const summary = rowSummary(row)
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border px-3.5 pt-2.5 pb-3.5">
      <legend className="sr-only">Row {p.index + 1}</legend>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-muted-foreground text-xs" aria-live="polite">
          {summary ?? `Row ${p.index + 1}`}
        </span>
        {p.onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove row ${p.index + 1}`}
            onClick={p.onRemove}
            className="size-8 max-md:size-11"
          >
            <XIcon aria-hidden />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <LabeledField
          id={id('blockName')}
          label="Block"
          error={problems[id('blockName')]}
          className="col-span-2"
        >
          <Input
            id={id('blockName')}
            name="block"
            value={row.blockName}
            list={p.areasListId}
            placeholder="Block A"
            autoComplete="off"
            maxLength={40}
            onChange={(e) => p.onChange({ blockName: e.target.value })}
            {...describedBy(id('blockName'), problems[id('blockName')])}
          />
        </LabeledField>
        <LabeledField id={id('from')} label="From" error={problems[id('from')]}>
          <Input
            id={id('from')}
            name="from"
            value={row.from}
            placeholder="A-01"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
            onChange={(e) => p.onChange({ from: e.target.value })}
            {...describedBy(id('from'), problems[id('from')])}
          />
        </LabeledField>
        <LabeledField id={id('to')} label="To" error={problems[id('to')]}>
          <Input
            id={id('to')}
            name="to"
            value={row.to}
            placeholder="A-20"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
            onChange={(e) => p.onChange({ to: e.target.value })}
            {...describedBy(id('to'), problems[id('to')])}
          />
        </LabeledField>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
        <LabeledField id={id('type')} label="Type" error={problems[id('type')]}>
          <NativeSelect
            id={id('type')}
            name="type"
            value={row.type}
            required
            onChange={(e) => p.onChange({ type: e.target.value })}
            {...describedBy(id('type'), problems[id('type')])}
          >
            <option value="" disabled>
              Choose a type
            </option>
            {p.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            {p.newTypes.map((t) => (
              <option key={t.key} value={`new:${t.key}`}>
                {t.name.trim() ? `${t.name.trim()} (new)` : 'New type'}
              </option>
            ))}
            <option value={NEW_TYPE}>New type…</option>
          </NativeSelect>
        </LabeledField>
        <LabeledField id={id('sizeSqm')} label="Size (m²)" error={problems[id('sizeSqm')]}>
          <Input
            id={id('sizeSqm')}
            name="size"
            value={row.sizeSqm}
            inputMode="decimal"
            autoComplete="off"
            placeholder={typeSize ? sqm(typeSize).replace(' m²', '') : undefined}
            className="tabular-nums"
            onChange={(e) => p.onChange({ sizeSqm: e.target.value })}
            {...describedBy(id('sizeSqm'), problems[id('sizeSqm')])}
          />
        </LabeledField>
      </div>
      {p.inlineType && (
        <NewTypeFields type={p.inlineType} problems={problems} onChange={p.onType} />
      )}
    </fieldset>
  )
}

/** **New type** inline: name, kind, bedrooms and size; it's created with the units. */
function NewTypeFields({
  type,
  problems,
  onChange,
}: {
  type: NewType
  problems: RunProblems
  onChange: (patch: Partial<NewType>) => void
}) {
  const id = (field: string) => `${type.key}-${field}`
  return (
    <fieldset className="grid grid-cols-2 gap-3 rounded-md bg-muted/60 p-3">
      <legend className="sr-only">New type</legend>
      <LabeledField
        id={id('name')}
        label="New type name"
        error={problems[id('name')]}
        className="col-span-2"
      >
        <Input
          id={id('name')}
          value={type.name}
          placeholder="3-bed terrace"
          autoComplete="off"
          maxLength={60}
          onChange={(e) => onChange({ name: e.target.value })}
          {...describedBy(id('name'), problems[id('name')])}
        />
      </LabeledField>
      <LabeledField id={id('kind')} label="Kind" error={problems[id('kind')]}>
        <NativeSelect
          id={id('kind')}
          value={type.kind}
          onChange={(e) => onChange({ kind: e.target.value as NewType['kind'] })}
          {...describedBy(id('kind'), problems[id('kind')])}
        >
          {UNIT_KINDS.map((k) => (
            <option key={k} value={k}>
              {UNIT_KIND_LABELS[k]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
      <LabeledField id={id('bedrooms')} label="Bedrooms" error={problems[id('bedrooms')]}>
        <Input
          id={id('bedrooms')}
          value={type.bedrooms}
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          placeholder={type.kind === 'plot' ? '—' : '3'}
          onChange={(e) =>
            onChange({
              bedrooms: e.target.value.replace(/\D/g, '').slice(0, String(MAX_BEDROOMS).length),
            })
          }
          {...describedBy(id('bedrooms'), problems[id('bedrooms')])}
        />
      </LabeledField>
      <LabeledField
        id={id('sizeSqm')}
        label="Size (m²)"
        error={problems[id('sizeSqm')]}
        className="col-span-2"
      >
        <Input
          id={id('sizeSqm')}
          value={type.sizeSqm}
          inputMode="decimal"
          autoComplete="off"
          placeholder="180"
          className="tabular-nums"
          onChange={(e) => onChange({ sizeSqm: e.target.value })}
          {...describedBy(id('sizeSqm'), problems[id('sizeSqm')])}
        />
      </LabeledField>
    </fieldset>
  )
}
