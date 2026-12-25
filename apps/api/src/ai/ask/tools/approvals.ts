import { countWaiting } from '@/modules/approvals/approvals.service'
import { countWaitingByAction } from '@/modules/approvals/waiting-by-action'
import { basisLine } from './format'
import { withParts } from './parts'

// approvals_waiting (plan §7): the top bar's count and the same rule split by action. Never
// `listApprovals`, which expires requests on read (a write) and returns who made each one.

const anyMember = () => true

export const approvalsWaiting = withParts({
  name: 'approvals_waiting',
  description:
    'Requests waiting for this person to approve, as the Approvals inbox counts them. Ask can never approve or reject: the person does that on Approvals.',
  fields: {},
  parts: {
    for_me: {
      says: 'how many requests wait for this person now',
      feature: null,
      can: anyMember,
      async run(ctx) {
        const n = await countWaiting(ctx.db, ctx)
        return {
          waiting_for_me: n,
          basis: basisLine(n, 'request', 'requests'),
          link: ctx.links.mint('approvals', { label: 'Approvals' }),
        }
      },
    },
    by_type: {
      says: 'the same requests by kind (a price list, a reschedule, a purchase order, …)',
      feature: null,
      can: anyMember,
      async run(ctx) {
        const rows = await countWaitingByAction(ctx.db, ctx)
        const n = rows.reduce((s, r) => s + r.count, 0)
        return {
          by_type: rows.map((r) => ({ kind: r.label, waiting: r.count })),
          basis: basisLine(n, 'request', 'requests'),
          link: ctx.links.mint('approvals', { label: 'Approvals' }),
        }
      },
    },
  },
})
