import { Link } from '@tanstack/react-router'
import type { ApprovalRequestDetail } from '@vento/shared'

/** BoQ changes (decision 0038): an approved one moves the BoQ, budget and import history. */
export const BOQ_CHANGE = 'projects.boq.change'

/**
 * The import waiting on this request, when the viewer may read its rows (its approvers and its
 * maker); null otherwise. The server marks an import's request with `subjectRef`; an Undo's job
 * is already imported, so its items are on the BoQ itself.
 */
export function waitingImport(
  detail: Pick<ApprovalRequestDetail, 'status' | 'summary' | 'canDecide' | 'isOwn'>,
): { jobId: string; projectId: string } | null {
  const ref = detail.summary.subjectRef
  if (ref?.kind !== 'import_job' || ref.change !== 'import') return null
  if (detail.status !== 'pending' || (!detail.canDecide && !detail.isOwn)) return null
  return { jobId: ref.jobId, projectId: ref.projectId }
}

/** **See the rows** under a waiting import's summary: every row of the file, read-only. */
export function SeeImportRows({
  projectId,
  jobId,
  requestId,
}: {
  projectId: string
  jobId: string
  requestId: string
}) {
  return (
    <Link
      to="/projects/$projectId/import-boq"
      params={{ projectId }}
      search={{ review: requestId, job: jobId }}
      className="w-fit rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2.5"
    >
      See the rows →
    </Link>
  )
}
