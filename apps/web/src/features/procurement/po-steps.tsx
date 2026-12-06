import type { PoDetail } from '@vento/shared'
import { ProcurementSteps } from './procurement-steps'

/**
 * Where the PO stands on the steps: a draft is step 2 (its request, if any, done); an issued PO
 * is waiting for goods (step 3); a received or closed one has done step 3 and waits for Finance.
 * A cancelled PO shows no steps.
 */
export function poStep(
  po: Pick<PoDetail, 'status' | 'request'>,
): { current: number; done: number } | null {
  switch (po.status) {
    case 'cancelled':
      return null
    case 'draft':
      return { current: 1, done: po.request ? 1 : 0 }
    case 'approved':
    case 'partially_received':
      return { current: 2, done: 2 }
    default:
      return { current: 3, done: 3 }
  }
}

export function PoSteps({ po }: { po: PoDetail }) {
  const step = poStep(po)
  return step ? <ProcurementSteps {...step} /> : null
}
