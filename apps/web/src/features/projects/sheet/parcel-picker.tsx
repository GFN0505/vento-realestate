import { useQuery } from '@tanstack/react-query'
import { MapPinIcon, XIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { useFieldArray, useWatch } from 'react-hook-form'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { client } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { candidateNotes } from '../parcel-notes'
import { parcelCandidatesQuery } from '../projects-queries'
import type { ProjectForm } from './project-values'

/**
 * Parcels (optional): search the parcels the viewer can see and add the ones the project is
 * built on, with the notes that matter (another company, not acquired, encumbered). The first
 * one fills an empty location.
 */
export function ParcelPicker({ form }: { form: ProjectForm }) {
  const id = useId()
  const [q, setQ] = useState('')
  const settled = useDebouncedValue(q.trim(), 250)
  const chosen = useFieldArray({ control: form.control, name: 'parcels', keyName: 'key' })
  const entityId = useWatch({ control: form.control, name: 'entityId' })
  const company = useCurrentEntity().options.find((e) => e.id === entityId)?.name ?? null
  const results = useQuery({
    ...parcelCandidatesQuery(undefined, settled),
    enabled: settled.length >= 1,
  })
  const picked = new Set(chosen.fields.map((p) => p.id))
  const rows = (results.data?.items ?? []).filter((c) => !picked.has(c.parcelId))

  async function fillLocation(parcelId: string) {
    if (form.getValues('state')) return
    const parcel = await client.land.parcels.get({ id: parcelId }).catch(() => null)
    if (!parcel || form.getValues('state')) return
    form.setValue('state', parcel.state, { shouldDirty: true })
    form.setValue('lga', parcel.lga, { shouldDirty: true })
    if (!form.getValues('area') && parcel.area) form.setValue('area', parcel.area)
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>Parcels</FieldLabel>
      <FieldDescription>Optional. The land this project is built on.</FieldDescription>
      {chosen.fields.length > 0 && (
        <ul aria-label="Chosen parcels" className="flex flex-col gap-1.5">
          {chosen.fields.map((p, i) => (
            <li
              key={p.key}
              className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2"
            >
              <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-[13px]">
                  {p.name} · <span className="tabular-nums">{p.reference}</span>
                </span>
                {p.note && <span className="text-status-amber-fg text-xs">{p.note}</span>}
              </span>
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => chosen.remove(i)}
                className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
              >
                <XIcon aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        type="search"
        value={q}
        autoComplete="off"
        placeholder="Search parcels by name or reference"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
      />
      {settled && (
        <ul
          aria-label="Parcels found"
          aria-live="polite"
          className="flex max-h-60 flex-col overflow-y-auto rounded-lg border"
        >
          {rows.length === 0 && (
            <li className="px-3 py-2.5 text-[13px] text-muted-foreground">
              {results.isFetching ? 'Searching parcels…' : 'No parcels match.'}
            </li>
          )}
          {rows.map((c) => {
            const notes = candidateNotes(c, company)
            return (
              <li key={c.parcelId} className="border-b last:border-b-0">
                <button
                  type="button"
                  onClick={() => {
                    chosen.append({
                      id: c.parcelId,
                      name: c.name,
                      reference: c.reference,
                      note: notes.join(' ') || null,
                    })
                    setQ('')
                    if (chosen.fields.length === 0) void fillLocation(c.parcelId)
                  }}
                  className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left outline-hidden hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span className="font-medium text-[13px]">
                    {c.name} · <span className="tabular-nums">{c.reference}</span>
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {[c.entityName, ...notes].join(' · ')}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Field>
  )
}
