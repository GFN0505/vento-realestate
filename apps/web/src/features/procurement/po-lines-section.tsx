import { MAX_PO_LINES, type ProjectDetail } from '@vento/shared'
import { PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { BoqSearch } from './boq-search'
import type { PoProblems } from './po-input'
import { PoLinesEditor } from './po-lines-editor'
import { boqLine, type PoDefaults, type PoFormLine, type PoVendor, typedLine } from './po-values'

type Props = {
  id: string
  project: ProjectDetail
  lines: readonly PoFormLine[]
  defaults: PoDefaults
  vendor: PoVendor | null
  problems: PoProblems
  /** Every change to the lines, as an update of the current ones. */
  onLines: (next: (lines: readonly PoFormLine[]) => PoFormLine[]) => void
}

/** The phase the work is in, else the first: where a typed line starts. */
export const workingPhase = (p: ProjectDetail) =>
  (p.phases.find((ph) => ph.phase === p.currentPhase) ?? p.phases[0])?.id ?? ''

/**
 * The PO's lines (board POCreate): the editor, then **Add from the BoQ** (a search of the
 * project's BoQ) and **Add line not in the BoQ**, up to 100 lines.
 */
export function PoLinesSection({ id, project, lines, defaults, vendor, problems, onLines }: Props) {
  const [adding, setAdding] = useState(false)
  const full = lines.length >= MAX_PO_LINES
  return (
    <section
      aria-labelledby={`${id}-lines-title`}
      className="flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      <h2 id={`${id}-lines-title`} className="font-heading font-semibold text-[15px]">
        Lines
      </h2>
      <PoLinesEditor
        id={id}
        project={project}
        lines={lines}
        defaults={defaults}
        vendor={vendor}
        problems={problems}
        onLine={(i, patch) =>
          onLines((all) => all.map((l, at) => (at === i ? { ...l, ...patch } : l)))
        }
        onRemove={(i) => onLines((all) => all.filter((_, at) => at !== i))}
      />
      {adding && (
        <BoqSearch
          id={`${id}-boq`}
          projectId={project.id}
          picked={lines.flatMap((l) => (l.boqItemId ? [l.boqItemId] : []))}
          onPick={(item) => {
            onLines((all) => [...all, boqLine(item)])
            setAdding(false)
          }}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={full}
          onClick={() => setAdding((a) => !a)}
          aria-expanded={adding}
          className="max-md:h-11"
        >
          <PlusIcon aria-hidden />
          Add from the BoQ
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={full}
          onClick={() => onLines((all) => [...all, typedLine(workingPhase(project))])}
          className="max-md:h-11"
        >
          <PlusIcon aria-hidden />
          Add line not in the BoQ
        </Button>
      </div>
      {full && (
        <p className="text-muted-foreground text-xs">
          A PO holds up to {MAX_PO_LINES} lines. Raise another PO for the rest.
        </p>
      )}
    </section>
  )
}
