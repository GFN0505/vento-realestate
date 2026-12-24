import { Link } from '@tanstack/react-router'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason } from '@vento/ui/lib/error-data'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, LoaderCircleIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { ownWaitingRequest, REFUSAL_COPY } from './boq-refusal'
import { CancelRequest } from './pending-parts'
import type { ItemSave } from './use-item-save'

type Props = {
  save: Omit<ItemSave, 'run'>
  projectId: string
  /** The sheet already shows the change waiting on this item, with who and Cancel request. */
  waiting: boolean
  onCheck: () => void
}

/**
 * Why the item didn't save; when someone saved first, **Check the latest** loads their save
 * under what this person changed, then says so. A change already waiting on the item offers
 * **Cancel request** only to its maker (the server names the request to them alone); once the
 * BoQ refreshes, the note at the top of the sheet takes over and names who it waits on.
 */
export function ItemSaveProblem({ save, projectId, waiting, onCheck }: Props) {
  const reason = errorReason(save.error)
  if (reason === 'waiting_for_approval' && waiting) return null
  const own = ownWaitingRequest(save.error)
  return (
    <>
      {typeof save.error === 'string' ? (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{save.error}</AlertDescription>
        </Alert>
      ) : own || reason === 'too_many_waiting' ? (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription className="gap-2.5">
            <p>{apiErrorMessage(save.error)}</p>
            {own ? (
              <CancelRequest
                requestId={own}
                projectId={projectId}
                onCancelled={save.dismiss}
                className="w-fit"
              />
            ) : (
              <Link
                to="/approvals"
                search={{ tab: 'mine' }}
                className="w-fit rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3"
              >
                {REFUSAL_COPY.seeMyRequests}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      ) : (
        <SaveErrorAlert error={save.error} />
      )}
      {save.stale && (
        <Button
          type="button"
          variant="outline"
          disabled={save.checking}
          onClick={onCheck}
          className="self-start max-md:h-11"
        >
          {save.checking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Check the latest
        </Button>
      )}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {save.refreshed ? 'Showing the latest. Your changes are still here.' : ''}
      </p>
    </>
  )
}
