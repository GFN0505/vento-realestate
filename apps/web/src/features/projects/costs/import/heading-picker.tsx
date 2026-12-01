import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { type Draft, rowsOf, withHeadingRow } from './import-draft'

type Props = { draft: Draft; onDraft: (draft: Draft) => void; onDone: () => void }

/** "Description · Unit · Qty · Rate": a row's first filled cells, short. */
function preview(row: readonly string[]): string {
  const cells = row.map((c) => c.trim()).filter(Boolean)
  return cells.length === 0 ? '(blank row)' : cells.slice(0, 5).join(' · ')
}

/**
 * **Change** the heading row (UI review 5): the sheet's first rows to pick from, each with its
 * first cells, and a row number for headings further down.
 */
export function HeadingPicker({ draft, onDraft, onDone }: Props) {
  const id = useId()
  const rows = rowsOf(draft)
  const shown = rows.slice(0, Math.min(rows.length, Math.max(5, draft.headingRow)))
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-sm">Which row has the headings?</legend>
        {shown.map((row, i) => {
          const n = i + 1
          const on = draft.headingRow === n
          return (
            <label
              key={n}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm md:min-h-9',
                on ? 'border-brand bg-selected' : 'hover:bg-muted/60',
              )}
            >
              <input
                type="radio"
                name={`${id}-row`}
                checked={on}
                onChange={() => onDraft(withHeadingRow(draft, n))}
                className="size-4 accent-primary"
              />
              <span className="w-12 shrink-0 text-muted-foreground tabular-nums">Row {n}</span>
              <span className="min-w-0 truncate">{preview(row)}</span>
            </label>
          )
        })}
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <Field className="max-w-48">
          <FieldLabel htmlFor={`${id}-heading`}>Headings are on row</FieldLabel>
          <Input
            id={`${id}-heading`}
            type="number"
            inputMode="numeric"
            min={1}
            max={Math.max(1, rows.length)}
            defaultValue={draft.headingRow}
            key={draft.headingRow}
            onBlur={(e) => {
              const n = Math.trunc(Number(e.target.value))
              if (n >= 1 && n !== draft.headingRow) onDraft(withHeadingRow(draft, n))
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const n = Math.trunc(Number(e.currentTarget.value))
              if (n >= 1) onDraft(withHeadingRow(draft, n))
              onDone()
            }}
          />
        </Field>
        <Button variant="outline" onClick={onDone} className="max-md:h-11">
          Done
        </Button>
      </div>
    </div>
  )
}
