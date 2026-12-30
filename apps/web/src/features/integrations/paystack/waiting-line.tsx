import { Link } from '@tanstack/react-router'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { INTEGRATIONS_COPY, waitingText } from './integrations-words'
import type { PaystackActions } from './use-paystack-actions'

type Request = { id: string; waitingFor: string }

type ActionsProps = {
  request: Request
  /** Finance edit: **Cancel request**. */
  canCancel: boolean
  /** Opens the approvals inbox: **See the request**. */
  seeRequests: boolean
  actions: PaystackActions
}

/** **See the request** and **Cancel request** for a request waiting on a card. */
export function RequestActions({ request, canCancel, seeRequests, actions }: ActionsProps) {
  const cancelling = actions.pending?.kind === 'cancel' && actions.pending.key === request.id
  if (!canCancel && !seeRequests) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {seeRequests && (
        <Button asChild variant="outline" size="sm" className="max-md:h-11">
          <Link to="/approvals" search={{ id: request.id }}>
            {INTEGRATIONS_COPY.seeRequest}
          </Link>
        </Button>
      )}
      {canCancel && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={cancelling}
          onClick={() => void actions.cancelRequest(request.id)}
          className="max-md:h-11"
        >
          {cancelling && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {INTEGRATIONS_COPY.cancelRequest}
        </Button>
      )}
    </div>
  )
}

type LineProps = ActionsProps & { what: string }

/**
 * A live connection's change waiting for approval: "New settlement account Zenith Bank ··5566 ·
 * Waiting for approval by Olumide Bankole", or new keys, with its actions.
 */
export function WaitingLine({ what, ...rest }: LineProps) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-md border border-status-amber-border bg-status-amber-bg px-3 py-2.5 text-[13px] text-status-amber-fg">
      <p>
        <span className="font-medium">{what}</span> · {waitingText(rest.request.waitingFor)}
      </p>
      <RequestActions {...rest} />
    </div>
  )
}
