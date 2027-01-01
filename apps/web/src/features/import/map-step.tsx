import { NativeSelect } from '@vento/ui/components/native-select'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useId } from 'react'
import { FieldOptions } from './field-options'
import { columnsOf, type ImportDraft } from './import-draft'
import type { ImportFields, ImportMapping } from './import-fields'
import { StepTitle } from './step-title'

/** The Map step's words, in the kind's own terms. */
export type MapWords = { dontImport: string }

type Props<F extends string> = {
  fields: ImportFields<F>
  words: MapWords
  draft: ImportDraft<F>
  onDraft: (draft: ImportDraft<F>) => void
  /**
   * Neutral where most columns are left on purpose (a trial balance's account names, opening
   * columns); amber where a column left out is likely a missed match.
   */
  unmappedTone?: 'amber' | 'slate'
}

/**
 * Map columns (board ImportWizard, step 2): each column in the file → a field, or **Don't
 * import**, with a sample (the first value under it); each column says Matched or Not imported.
 */
export function MapStep<F extends string>({
  fields,
  words,
  draft,
  onDraft,
  unmappedTone = 'amber',
}: Props<F>) {
  const id = useId()
  const columns = columnsOf(draft)
  const fieldOf = (letter: string) =>
    (Object.entries(draft.mapping).find(([, l]) => l === letter)?.[0] ?? '') as F | ''
  const matched = columns.filter((c) => fieldOf(c.letter)).length
  const problem = fields.mappingProblem(draft.mapping)

  function choose(letter: string, field: F | '') {
    const mapping: ImportMapping<F> = Object.fromEntries(
      Object.entries(draft.mapping).filter(([f, l]) => l !== letter && f !== field),
    ) as ImportMapping<F>
    if (field) mapping[field] = letter
    onDraft({ ...draft, mapping })
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <StepTitle id={`${id}-title`}>Map columns</StepTitle>
        <p className="text-muted-foreground text-sm">
          {matched} of {columns.length} columns matched. Check each one, or choose{' '}
          {words.dontImport}.
        </p>
        {fields.groups
          ?.filter((g) => g.locked)
          .map((g) => (
            <p key={g.label} className="text-muted-foreground text-sm">
              <span className="font-medium text-foreground">{g.label}:</span> {g.locked}
            </p>
          ))}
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
                  {/* Phones: the column takes what the select leaves (max-w-0 + w-full), its
                      heading wraps and its sample truncates, so the select never leaves the card. */}
                  <th
                    scope="row"
                    className="w-full max-w-0 px-4 py-2.5 text-left font-medium [overflow-wrap:anywhere] md:w-auto md:max-w-none"
                  >
                    <span className="text-muted-foreground tabular-nums">{c.letter} · </span>
                    {label}
                    {/* Only the exception is marked (design review): a matched column shows its
                        field beside it, so a badge on every row was noise. */}
                    {!field && (
                      <StatusBadge tone={unmappedTone} className="ml-2">
                        Not imported
                      </StatusBadge>
                    )}
                    <span className="block truncate font-normal text-muted-foreground text-xs md:hidden">
                      {c.sample}
                    </span>
                  </th>
                  <td className="w-[46%] min-w-36 px-4 py-2.5 max-md:pl-0 md:w-auto md:max-w-64">
                    <NativeSelect
                      className="truncate"
                      id={`${id}-${c.letter}`}
                      aria-label={`Field for ${label}`}
                      value={field}
                      onChange={(e) => choose(c.letter, e.target.value as F | '')}
                    >
                      <option value="">{words.dontImport}</option>
                      <FieldOptions fields={fields} />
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
