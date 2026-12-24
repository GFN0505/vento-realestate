import { useQueryClient } from '@tanstack/react-query'
import {
  PHASE_LABELS,
  type ProjectDetail,
  phaseDatesProblem,
  suggestPhaseDates,
} from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { LoaderCircleIcon, Wand2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { client } from '@/lib/orpc'
import { refreshProject } from '../projects-queries'
import { PhaseDates } from './phase-dates'
import { type PhaseRow, phaseRows, rebaseRows } from './phases-values'
import { SaveProblem } from './save-problem'
import { useDiscard } from './use-discard'
import { useProjectSave } from './use-project-save'

/**
 * Edit phases (pattern): the eight catalog phases, present or removed (a phase with work or
 * milestones stays, with the reason in place), and planned dates while in planning. Works on the
 * project as opened (see ProgressForm); Check the latest keeps the person's own changes.
 */
export function PhasesForm({
  project,
  guard,
  onClose,
}: {
  project: ProjectDetail
  guard: Guard
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const [base, setBase] = useState(project)
  const initial = phaseRows(base)
  const [rows, setRows] = useState(initial)
  const save = useProjectSave(base.id)
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  const planning = base.status === 'planning'
  const dated = Boolean(base.plannedStartOn && base.plannedHandoverOn)
  const set = (i: number, patch: Partial<PhaseRow>) =>
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const problems = rows.map((r) =>
    r.included
      ? phaseDatesProblem({ plannedStartOn: r.start || null, plannedEndOn: r.end || null }, base)
      : null,
  )

  function suggest() {
    if (!base.plannedStartOn || !base.plannedHandoverOn) return
    const spans = new Map(
      suggestPhaseDates(
        base.plannedStartOn,
        base.plannedHandoverOn,
        rows.filter((r) => r.included).map((r) => r.phase),
      ).map((s) => [s.phase, s]),
    )
    setRows((all) =>
      all.map((r) => {
        const s = spans.get(r.phase)
        return s ? { ...r, start: s.plannedStartOn, end: s.plannedEndOn } : r
      }),
    )
  }

  function submit() {
    if (problems.some(Boolean) || !rows.some((r) => r.included)) return
    void save.run(
      () =>
        client.projects.phases.set({
          projectId: base.id,
          expectedPlanVersion: base.planVersion,
          phases: rows
            .filter((r) => r.included)
            .map((r) => ({
              phase: r.phase,
              plannedStartOn: r.start || null,
              plannedEndOn: r.end || null,
            })),
        }),
      (saved) => {
        refreshProject(queryClient, saved)
        toast.success('Phases saved')
        discard.saved()
        onClose()
      },
    )
  }

  const onLatest = (latest: ProjectDetail) => {
    setRows((current) => rebaseRows(initial, current, phaseRows(latest)))
    setBase(latest)
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-col gap-3"
    >
      {planning && dated && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={suggest}
          className="self-end max-md:h-11"
        >
          <Wand2Icon aria-hidden />
          Suggest dates
        </Button>
      )}
      {!planning && (
        <p className="text-[13px] text-muted-foreground">
          Planned dates can't change once construction starts.
        </p>
      )}
      <ol className="flex flex-col divide-y rounded-lg border">
        {rows.map((r, i) => (
          <li key={r.phase} className="flex flex-col gap-2 px-3 py-2.5">
            <div className="flex min-h-8 items-center gap-2.5">
              <Checkbox
                id={`phase-${r.phase}`}
                checked={r.included}
                disabled={r.included && r.locked !== null}
                onCheckedChange={(on) => set(i, { included: on === true })}
              />
              <label
                htmlFor={`phase-${r.phase}`}
                className={cn(
                  'flex-1 font-medium text-[13px]',
                  !r.included && 'text-muted-foreground line-through',
                )}
              >
                {PHASE_LABELS[r.phase]}
              </label>
            </div>
            {r.included && r.locked && (
              <p className="pl-7 text-muted-foreground text-xs">{r.locked}</p>
            )}
            {r.included && dated && (
              <PhaseDates
                row={r}
                editable={planning}
                problem={problems[i] ?? null}
                onChange={(patch) => set(i, patch)}
              />
            )}
          </li>
        ))}
      </ol>
      <SheetFooter>
        <SaveProblem save={save} onLatest={onLatest} />
        <div className="flex items-center gap-2">
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!dirty || save.pending || save.checking || !online || problems.some(Boolean)}
            className="max-md:h-11 max-md:flex-1"
          >
            {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Save phases
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
