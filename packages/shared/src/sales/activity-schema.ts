import { z } from 'zod'
import { APPROVAL_ACTION_KEYS } from '../approvals/catalog'
import { id, paginationInput } from '../common/schemas'
import { salesTimelineEvent } from './schema'

// A sale's Activity (Sales slice 8 plan §5, question 2): its audit events, newest first, in the
// units' Activity shape. Requests asked and approved for an ending or a reschedule are folded
// into the module's own lines; a request that ended without running carries its action and note,
// so the web can offer **Ask again** on an expired reschedule.

export const subscriptionActivityInput = paginationInput.extend({ id })

export const subscriptionActivityEvent = salesTimelineEvent.extend({
  /** For `approval.*` events: the request, its action and the expiry note; null otherwise. */
  approval: z
    .object({
      requestId: id,
      actionKey: z.enum(APPROVAL_ACTION_KEYS),
      /** "A payment landed after this was asked. Ask again." on a request that expired stale. */
      note: z.string().nullable(),
    })
    .nullable(),
})
export type SubscriptionActivityEvent = z.infer<typeof subscriptionActivityEvent>
