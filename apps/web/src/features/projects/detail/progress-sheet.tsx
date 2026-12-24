import type { ProjectDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { client } from '@/lib/orpc'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { FUTURE_DONE_DATE, PROJECTS_COPY } from '../project-words'
import { type EvidenceState, MilestoneEvidence } from './milestone-evidence'
import {
  futureDoneDates,
  initialDraft,
  isDirty,
  type ProgressDraft,
  phaseLine,
  progressInput,
  rebaseDraft,
  savedToastText,
  stepPercent,
} from './progress-values'
import { SaveProblem } from './save-problem'
import { useDiscard } from './use-discard'
import { useSaveProgress } from './use-save-progress'

type Props = { project: ProjectDetail; onClose: () => void; guard: Guard }

/**
 * Update progress (spec, pattern: wide sheet): each phase's % in 5% steps against where the plan
 * says it should be today, its milestones to tick done with a date and evidence, then **Save
 * progress**. One save, one Undo.
 *
 * The sheet works on the project as it was when opened (`base`), so a refresh in the background
 * never turns someone else's save into one of this person's changes: only what they touched is
 * sent, with the plan version they saw. **Check the latest** moves the base forward.
 */
export function ProgressForm({ project, onClose, guard }: Props) {
  const today = todayInLagos()
  const online = useOnline()
  const [base, setBase] = useState(project)
  const [draft, setDraft] = useState<ProgressDraft>(() => initialDraft(project, today))
  const [evidence, setEvidence] = useState<Record<string, EvidenceState>>({})
  const [future, setFuture] = useState<string[]>([])
  const dirty = isDirty(base, draft) || Object.values(evidence).some((e) => e.dirty)
  const discard = useDiscard(dirty, guard, onClose)
  const save = useSaveProgress(base.id, () => {
    discard.saved()
    onClose()
  })
  const pending = Object.values(evidence).reduce((n, e) => n + e.pending, 0)
  const failed = Object.values(evidence).some((e) => e.failed > 0)

  const setPhase = (id: string, patch: Partial<ProgressDraft['phases'][string]>) =>
    setDraft((d) => ({
      ...d,
      phases: { ...d.phases, [id]: { ...d.phases[id], ...patch } as never },
    }))
  const setMilestone = (id: string, patch: Partial<ProgressDraft['milestones'][string]>) =>
    setDraft((d) => ({
      ...d,
      milestones: { ...d.milestones, [id]: { ...d.milestones[id], ...patch } as never },
    }))

  function submit() {
    const late = futureDoneDates(draft, today)
    setFuture(late)
    if (late.length > 0) {
      requestAnimationFrame(() => document.getElementById(`on-${late[0]}`)?.focus())
      return
    }
    void save.run(
      () =>
        client.projects.progress.update(
          progressInput(
            base,
            draft,
            Object.fromEntries(Object.entries(evidence).map(([id, e]) => [id, e.fileIds])),
          ),
        ),
      savedToastText(base, draft),
    )
  }

  const onLatest = (latest: ProjectDetail) => {
    setDraft((d) => rebaseDraft(base, d, latest, today))
    setBase(latest)
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-col gap-4"
    >
      <ol className="flex flex-col divide-y rounded-lg border">
        {base.phases.map((phase) => {
          const d = draft.phases[phase.id]
          if (!d) return null
          const milestones = base.milestones.filter((m) => m.phaseId === phase.id && !m.doneOn)
          return (
            <li key={phase.id} className="flex flex-col gap-3 px-3 py-3 sm:px-4">
              <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1 text-[13px]">
                  <span className="font-semibold">
                    {phaseLine(phase, d.percent).split(' · ')[0]}
                  </span>
                  <span className="text-muted-foreground">
                    {' · '}
                    {phaseLine(phase, d.percent).split(' · ').slice(1).join(' · ')}
                  </span>
                </span>
                <fieldset
                  aria-label={`${phaseLine(phase, d.percent)}`}
                  className="flex items-center gap-1"
                >
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Lower ${phaseLine(phase, d.percent).split(' · ')[0]} by 5%`}
                    disabled={d.percent === 0}
                    onClick={() => setPhase(phase.id, { percent: stepPercent(d.percent, -1) })}
                    className="size-11 md:size-9"
                  >
                    <MinusIcon aria-hidden />
                  </Button>
                  <output
                    aria-live="polite"
                    className="w-12 text-center font-semibold tabular-nums"
                  >
                    {d.percent}%
                  </output>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Raise ${phaseLine(phase, d.percent).split(' · ')[0]} by 5%`}
                    disabled={d.percent === 100}
                    onClick={() => setPhase(phase.id, { percent: stepPercent(d.percent, 1) })}
                    className="size-11 md:size-9"
                  >
                    <PlusIcon aria-hidden />
                  </Button>
                </fieldset>
              </div>
              {milestones.map((m) => {
                const md = draft.milestones[m.id]
                if (!md) return null
                return (
                  <div
                    key={m.id}
                    className="flex flex-col gap-2 rounded-md bg-muted/40 px-3 py-2.5"
                  >
                    <div className="flex min-h-8 items-center gap-2.5 text-[13px]">
                      <Checkbox
                        id={`done-${m.id}`}
                        checked={md.done}
                        onCheckedChange={(on) => setMilestone(m.id, { done: on === true })}
                      />
                      <label htmlFor={`done-${m.id}`} className="font-medium">
                        Mark done: {m.name}
                      </label>
                    </div>
                    {md.done && (
                      <div className="flex flex-col gap-2 pl-7">
                        <label htmlFor={`on-${m.id}`} className="font-medium text-xs">
                          Done on
                        </label>
                        <Input
                          id={`on-${m.id}`}
                          type="date"
                          max={today}
                          value={md.doneOn}
                          aria-invalid={future.includes(m.id) || undefined}
                          aria-describedby={
                            future.includes(m.id) ? `on-${m.id}-problem` : undefined
                          }
                          onChange={(e) => {
                            setMilestone(m.id, { doneOn: e.target.value })
                            setFuture((all) => all.filter((x) => x !== m.id))
                          }}
                          className="max-w-48 tabular-nums"
                        />
                        {future.includes(m.id) && (
                          <p id={`on-${m.id}-problem`} className="text-destructive text-xs">
                            {FUTURE_DONE_DATE}
                          </p>
                        )}
                        <span className="text-xs font-medium">Evidence</span>
                        <MilestoneEvidence
                          disabled={!online}
                          onChange={(state) => setEvidence((all) => ({ ...all, [m.id]: state }))}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </li>
          )
        })}
      </ol>
      <SheetFooter>
        <SaveProblem save={save} onLatest={onLatest} />
        {failed && (
          <p role="alert" className="text-[13px] text-destructive">
            A file didn't upload. Try again or remove it.
          </p>
        )}
        {!online && (
          <p role="status" className="text-[13px] text-status-amber-fg">
            {PROJECTS_COPY.offline}
          </p>
        )}
        <div className="flex items-center gap-2">
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!dirty || save.pending || save.checking || !online || pending > 0 || failed}
            aria-busy={save.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {(save.pending || pending > 0) && (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            )}
            {pending > 0 ? waitingForUploads(pending) : 'Save progress'}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
