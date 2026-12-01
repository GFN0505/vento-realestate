import {
  BOQ_FIELD_LABELS,
  BOQ_IMPORT_FIELDS,
  type BoqImportField,
  mappingProblem,
} from '@vento/shared'
import { useId } from 'react'
import { NativeSelect } from '@/components/native-select'
import { StatusBadge } from '@/components/status-badge'
import { columnsOf, type Draft } from './import-draft'
import { IMPORT_COPY } from './import-words'
import { StepTitle } from './step-title'

type Props = { draft: Draft; onDraft: (draft: Draft) => void }

/**
 * Map columns (board ImportWizard, step 2): each column in the file → a field, or **Don't
 * import**, with a sample (the first value under it); each column says Matched or Not imported.
 */
export function MapStep({ draft, onDraft }: Props) {
  const id = useId()
  const columns = columnsOf(draft)
  const fieldOf = (letter: string) =>
    (Object.entries(draft.mapping).find(([, l]) => l === letter)?.[0] ?? '') as BoqImportField | ''
  const matched = columns.filter((c) => fieldOf(c.letter)).length
  const problem = mappingProblem(draft.mapping)

  function choose(letter: string, field: BoqImportField | '') {
    const mapping = Object.fromEntries(
      Object.entries(draft.mapping).filter(([f, l]) => l !== letter && f !== field),
    )
    if (field) mapping[field] = letter
    onDraft({ ...draft, mapping })
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <StepTitle id={`${id}-title`}>Map columns</StepTitle>
        <p className="text-muted-foreground text-sm">
          {matched} of {columns.length} columns matched. Check each one, or choose{' '}
          {IMPORT_COPY.dontImport}.
        </p>
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">Columns in your file</caption>
          <thead className="border-b bg-muted/40 text-left text-muted-foreground text-xs uppercase tracking-[0.04em]">
            <tr>
              <th scope="col" className="h-10 px-4 font-semibold">
                Column in your file
              </th>
              <th scope="col" className="h-10 px-4 font-semibold">
                Field
              </th>
              <th scope="col" className="h-10 px-4 font-semibold max-md:hidden">
                Sample
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {columns.map((c) => {
              const field = fieldOf(c.letter)
              const label = c.heading || `Column ${c.letter}`
              return (
                <tr key={c.letter}>
                  <th scope="row" className="px-4 py-2.5 text-left font-medium">
                    <span className="text-muted-foreground tabular-nums">{c.letter} · </span>
                    {label}
                    {/* Board: every column says whether it's matched, in words as well as colour. */}
                    <StatusBadge tone={field ? 'emerald' : 'amber'} className="ml-2">
                      {field ? 'Matched' : 'Not imported'}
                    </StatusBadge>
                    <span className="block truncate font-normal text-muted-foreground text-xs md:hidden">
                      {c.sample}
                    </span>
                  </th>
                  <td className="px-4 py-2.5">
                    <NativeSelect
                      id={`${id}-${c.letter}`}
                      aria-label={`Field for ${label}`}
                      value={field}
                      onChange={(e) => choose(c.letter, e.target.value as BoqImportField | '')}
                    >
                      <option value="">{IMPORT_COPY.dontImport}</option>
                      {BOQ_IMPORT_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {BOQ_FIELD_LABELS[f]}
                        </option>
                      ))}
                    </NativeSelect>
                  </td>
                  <td className="max-w-56 truncate px-4 py-2.5 text-muted-foreground max-md:hidden">
                    {c.sample}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p role="alert" className="text-destructive text-sm empty:hidden">
        {problem ?? ''}
      </p>
    </section>
  )
}
