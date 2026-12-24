import type { BoqImportRow } from '@vento/shared'
import { PHASE_LABELS, type ProjectDetail, type ProjectPhase } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { useId, useState } from 'react'
import { focusAfterFix } from '@/features/import/fix-focus'
import { leftUnlinked, linkedTo, needsArea, needsPhase, rowActions } from './row-actions'
import type { ImportFixes, RowSet } from './use-fixes'

type Props = { row: BoqImportRow; project: ProjectDetail; fixes: ImportFixes }

const BUSY = 'aria-disabled:opacity-60 max-md:h-11 md:text-sm'
const PHASE_PICKER = 'select[aria-label^="Phase for row"]'

/**
 * A row's problems in words and its quick fixes (plan §9): pick a phase, and set it for the whole
 * bill section at once; pick one of the project's areas; plus the row's actions. Each fix is a
 * server call; the row shows the answer and focus lands on what replaced the control pressed, or
 * the next row needing a fix (UI review 1). While a fix is on its way the row's controls say busy
 * but keep focus (C5).
 */
export function RowFixes({ row, project, fixes }: Props) {
  const id = useId()
  const [chosen, setChosen] = useState<ProjectPhase | ''>('')
  const section = row.values.section
  const busy = fixes.pending.has(row.rowNumber)
  const locked = busy || (section ? fixes.pending.has(`section:${section}`) : false)
  const kept = fixes.kept.has(row.rowNumber)
  const actions = rowActions(row, kept)
  const phase = needsPhase(row)
  const area = needsArea(row)
  const skipped = row.status === 'skipped'
  const lock = { 'aria-disabled': locked || undefined, 'aria-busy': locked || undefined }

  async function fix(set: RowSet, how: { next?: string; onward?: boolean; like?: string }) {
    if (locked) return
    const origin = document.activeElement
    if (await fixes.fixRow(row, set)) {
      await focusAfterFix({ row: row.rowNumber, origin, prefer: how.next, ...how })
    }
  }
  async function fixBill(name: string, to: ProjectPhase) {
    if (locked) return
    const origin = document.activeElement
    if (await fixes.fixSection(name, to)) {
      await focusAfterFix({ row: row.rowNumber, origin, onward: true, like: PHASE_PICKER })
    }
  }

  // A skipped row drops its errors: its cells won't be imported (UI review 12). Notes stay
  // ("Read as a subtotal of the rows above.").
  const notes = skipped ? row.problems.filter((p) => p.severity !== 'error') : row.problems
  const linked = linkedTo(row)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(notes.length > 0 || leftUnlinked(row) || linked) && (
        <ul className="flex flex-col gap-0.5 text-sm">
          {notes.map((p) => (
            <li
              key={`${p.field}-${p.code}`}
              className={cn(
                p.severity === 'error' ? 'text-status-amber-fg' : 'text-muted-foreground',
              )}
            >
              {p.message}
            </li>
          ))}
          {leftUnlinked(row) && (
            <li className="text-muted-foreground">Left unlinked: {row.values.materialName}</li>
          )}
          {linked && <li className="text-muted-foreground">Linked to {linked}</li>}
        </ul>
      )}
      {(phase || area || actions.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {phase && !skipped && (
            <NativeSelect
              id={`${id}-phase`}
              aria-label={`Phase for row ${row.rowNumber}`}
              value={chosen}
              {...lock}
              className="h-9 max-md:h-11 md:h-9"
              onChange={(e) => {
                if (locked) return
                const next = e.target.value as ProjectPhase
                setChosen(next)
                // Under a bill heading the choice usually fits the whole bill: ask which.
                if (next && !section)
                  void fix({ phase: next }, { onward: true, like: PHASE_PICKER })
              }}
            >
              <option value="">Pick a phase</option>
              {project.phases.map((p) => (
                <option key={p.id} value={p.phase}>
                  {PHASE_LABELS[p.phase]}
                </option>
              ))}
            </NativeSelect>
          )}
          {phase && !skipped && section && chosen && (
            <>
              <Button
                size="sm"
                {...lock}
                className={cn(
                  'h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left',
                  BUSY,
                  'max-md:h-auto max-md:min-h-11',
                )}
                onClick={() => void fixBill(section, chosen)}
              >
                Set {PHASE_LABELS[chosen]} for every row in “{section}”
              </Button>
              <Button
                variant="ghost"
                size="sm"
                {...lock}
                aria-label={`Just row ${row.rowNumber}`}
                className={BUSY}
                onClick={() => void fix({ phase: chosen }, { onward: true, like: PHASE_PICKER })}
              >
                Just this row
              </Button>
            </>
          )}
          {area && !skipped && project.areas.length > 0 && (
            <NativeSelect
              aria-label={`Area for row ${row.rowNumber}`}
              value=""
              {...lock}
              className="h-9 max-md:h-11 md:h-9"
              onChange={(e) =>
                e.target.value && void fix({ areaId: e.target.value }, { onward: true })
              }
            >
              <option value="">Pick an area</option>
              {project.areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          )}
          {actions.map((a) => (
            <Button
              key={a.label}
              data-fix={a.label}
              aria-label={`${a.label}, row ${row.rowNumber}`}
              variant="ghost"
              size="sm"
              {...lock}
              className={BUSY}
              onClick={() => void fix(a.set, a)}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
