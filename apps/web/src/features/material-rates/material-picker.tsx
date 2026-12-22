import { useQuery } from '@tanstack/react-query'
import { PackageIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { type CreatedMaterial, NewMaterial } from './new-material'
import { materialOptionsQuery } from './rates-queries'
import { naira } from './rates-words'

export type PickedMaterial = CreatedMaterial

type Props = {
  id: string
  value: PickedMaterial | null
  onChange: (material: PickedMaterial | null) => void
  /** Only materials in this unit (a BoQ item's); a new one takes it. */
  unit?: string
  /** projects.create: "Create material …" at the end of the results. */
  canCreate: boolean
  invalid?: boolean
  describedBy?: string
  placeholder?: string
}

const row =
  'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm outline-hidden hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'

/**
 * Pick a material from the library by name (non-archived; in the item's unit when it has one),
 * with each one's latest price, or create one inline. Archived materials aren't offered.
 */
export function MaterialPicker({
  id,
  value,
  onChange,
  unit,
  canCreate,
  invalid,
  describedBy,
  placeholder,
}: Props) {
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState<string | null>(null)
  const settled = useDebouncedValue(q.trim(), 250)
  const results = useQuery({
    ...materialOptionsQuery(settled, unit?.trim()),
    enabled: !value && settled.length >= 1,
  })
  const items = results.data?.items ?? []
  const filter = unit?.trim() ?? ''
  // With the item's unit as a filter, the same name in another unit is looked up too, so the
  // picker says why nothing shows and never offers to create a duplicate (N6).
  const elsewhere = useQuery({
    ...materialOptionsQuery(settled),
    enabled:
      !value && filter !== '' && settled.length >= 1 && results.isSuccess && items.length === 0,
  })
  const hidden = filter !== '' && items.length === 0 && (elsewhere.data?.items.length ?? 0) > 0
  const named = (list: readonly { name: string }[]) =>
    list.some((m) => m.name.toLowerCase() === settled.toLowerCase())
  const exact = named(items) || (hidden && named(elsewhere.data?.items ?? []))

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
        <PackageIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {value.name} <span className="font-normal text-muted-foreground">· per {value.unit}</span>
        </span>
        <button
          type="button"
          aria-label={`Unlink ${value.name}`}
          onClick={() => onChange(null)}
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
        >
          <XIcon aria-hidden className="size-4" />
        </button>
      </div>
    )
  }
  if (creating !== null) {
    return (
      <NewMaterial
        name={creating}
        unit={unit?.trim() || undefined}
        onCreated={(m) => {
          setCreating(null)
          setQ('')
          onChange(m)
        }}
        onCancel={() => setCreating(null)}
      />
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        id={id}
        type="search"
        value={q}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder ?? 'Search materials'}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
      />
      {settled && (
        <p role="status" className="text-muted-foreground text-xs">
          {results.isFetching && items.length === 0
            ? 'Searching materials…'
            : hidden
              ? `No materials priced per ${filter} match "${settled}". Change the unit to see others.`
              : items.length === 0
                ? 'No materials match.'
                : `${items.length} ${items.length === 1 ? 'material' : 'materials'} found`}
        </p>
      )}
      {settled && (items.length > 0 || (canCreate && !exact && settled.length >= 2)) && (
        <ul
          aria-label="Materials found"
          className="flex max-h-60 flex-col overflow-y-auto rounded-lg border"
        >
          {items.map((m) => (
            <li key={m.id} className="border-b last:border-b-0">
              <button
                type="button"
                className={row}
                onClick={() => onChange({ id: m.id, name: m.name, unit: m.unit })}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{m.name}</span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  {m.latest ? `${naira(m.latest.rate)} / ${m.unit}` : `per ${m.unit}`}
                </span>
              </button>
            </li>
          ))}
          {canCreate && !exact && settled.length >= 2 && (
            <li>
              <button
                type="button"
                className={`${row} font-semibold text-link`}
                onClick={() => setCreating(settled)}
              >
                <PlusIcon aria-hidden className="size-4" />
                Create material {settled}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
