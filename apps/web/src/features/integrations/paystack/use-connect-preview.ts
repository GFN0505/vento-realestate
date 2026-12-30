import { useQuery } from '@tanstack/react-query'
import { orpc } from '@/lib/orpc'

const CONNECT_ACTION = 'finance.paystack.connect'
const SUBJECT = 'paystack_company'

/** Who approves connecting this company, read once a key has passed its test. */
export function useConnectPreview(entityId: string, enabled: boolean) {
  const query = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: { actionKey: CONNECT_ACTION, subject: { type: SUBJECT, id: entityId }, entityId },
      staleTime: 0,
      retry: 1,
    }),
    enabled,
  })
  const data = query.data
  const needed = data?.needed === true ? data : null
  return {
    query,
    /** "Needs approval by Owner." (a sole owner connects at once, so no chain). */
    chain: needed && !needed.blocked && !needed.proceedsWithoutApprover ? needed.chain : null,
    blocked: needed?.blocked ?? null,
    soleOwner: needed?.proceedsWithoutApprover === true,
  }
}
