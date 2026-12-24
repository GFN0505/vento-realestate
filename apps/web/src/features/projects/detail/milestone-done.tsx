import { useQueryClient } from '@tanstack/react-query'
import type { MilestoneRow, ProjectDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { FUTURE_DONE_DATE } from '../project-words'
import { refreshProject } from '../projects-queries'
import { type EvidenceState, MilestoneEvidence } from './milestone-evidence'
import { SaveProblem } from './save-problem'
import { useProjectSave } from './use-project-save'
import { useSaveProgress } from './use-save-progress'

type Props = {
  /** The project as the sheet last loaded it: its plan version goes with the save. */
  project: ProjectDetail
  milestone: MilestoneRow
  onDone: () => void
  /** Check the latest: the sheet moves its baseline forward. */
  onLatest: (latest: ProjectDetail) => void
}

/**
 * Inside the milestone sheet: **Mark done** (a date on or before today, evidence optional, Undo
 * for 2 minutes) or, once done, **Reopen** with *What happened*.
 */
export function MilestoneDone(props: Props) {
  return props.milestone.doneOn ? <Reopen {...props} /> : <MarkDone {...props} />
}

function Reopen({ project, milestone, onDone, onLatest }: Props) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const save = useProjectSave(project.id)

  function reopen() {
    if (reason.trim().length < 3)
      return setProblem('Say what happened, e.g. slab failed inspection')
    setProblem(null)
    void save.run(
      () =>
        client.projects.milestones.reopen({
          id: milestone.id,
          expectedPlanVersion: project.planVersion,
          reason,
        }),
      (saved) => {
        refreshProject(queryClient, saved)
        toast.success(`${milestone.name} reopened`)
        onDone()
      },
    )
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <p className="text-[13px]">
        Done {formatDate(milestone.doneOn ?? '')}
        {milestone.doneBy && ` · ${milestone.doneBy.name}`}
        {milestone.evidence.length > 0 && ` · ${milestone.evidence.length} evidence files`}
      </p>
      <Field data-invalid={!!problem}>
        <FieldLabel htmlFor={`${id}-why`}>What happened</FieldLabel>
        <Textarea
          id={`${id}-why`}
          rows={2}
          value={reason}
          placeholder="Slab failed inspection"
          aria-invalid={!!problem}
          onChange={(e) => setReason(e.target.value)}
        />
        <FieldError>{problem}</FieldError>
      </Field>
      <SaveProblem save={save} onLatest={onLatest} />
      <Button
        type="button"
        variant="outline"
        disabled={save.pending || save.checking || !online}
        className="self-start max-md:h-11"
        onClick={reopen}
      >
        {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
        Reopen milestone
      </Button>
    </section>
  )
}

function MarkDone({ project, milestone, onDone, onLatest }: Props) {
  const id = useId()
  const today = todayInLagos()
  const online = useOnline()
  const [doneOn, setDoneOn] = useState(today)
  const [future, setFuture] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceState>({
    fileIds: [],
    pending: 0,
    failed: 0,
    dirty: false,
  })
  const save = useSaveProgress(project.id, onDone)

  function markDone() {
    if (doneOn > today) {
      setFuture(true)
      document.getElementById(`${id}-on`)?.focus()
      return
    }
    void save.run(
      () =>
        client.projects.milestones.markDone({
          id: milestone.id,
          expectedPlanVersion: project.planVersion,
          doneOn,
          evidenceFileIds: evidence.fileIds,
        }),
      `${milestone.name} marked done`,
    )
  }

  return (
    <section aria-label="Mark done" className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <h3 className="font-semibold text-[13px]">Mark done</h3>
      <Field data-invalid={future}>
        <FieldLabel htmlFor={`${id}-on`}>Done on</FieldLabel>
        <Input
          id={`${id}-on`}
          type="date"
          max={today}
          value={doneOn}
          aria-invalid={future || undefined}
          onChange={(e) => {
            setDoneOn(e.target.value)
            setFuture(false)
          }}
          className="max-w-48 tabular-nums"
        />
        <FieldError>{future ? FUTURE_DONE_DATE : null}</FieldError>
      </Field>
      <span className="font-medium text-xs">Evidence</span>
      <MilestoneEvidence disabled={!online} onChange={setEvidence} />
      <SaveProblem save={save} onLatest={onLatest} />
      <Button
        type="button"
        disabled={
          save.pending || save.checking || !online || evidence.pending > 0 || evidence.failed > 0
        }
        className="self-start max-md:h-11"
        onClick={markDone}
      >
        {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
        {evidence.pending > 0 ? waitingForUploads(evidence.pending) : 'Mark done'}
      </Button>
    </section>
  )
}
