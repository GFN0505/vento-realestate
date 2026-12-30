import type { Bill } from '@vento/shared'
import { BILLS_COPY } from './bills-words'

/**
 * Where a bill stands (board VendorBill's steps; WHT remitted and Credit note come with slice 10):
 * a draft is being recorded, a waiting bill is matched and waits for approval, an approved one
 * waits to be paid, a part-paid one says what's left ("Part paid · ₦13.4m left"), and a paid one
 * has done all four. A void bill shows none.
 */
export function billSteps(
  bill: Pick<Bill, 'status' | 'outstanding'>,
): { steps: string[]; current: number; done: number } | null {
  const paid =
    bill.status === 'part_paid' ? `Part paid · ${BILLS_COPY.left(bill.outstanding)}` : 'Paid'
  const steps = ['Bill received', 'Matched', 'Approved', paid]
  switch (bill.status) {
    case 'void':
      return null
    case 'draft':
      return { steps, current: 0, done: 0 }
    case 'waiting':
      return { steps, current: 2, done: 2 }
    case 'paid':
      return { steps, current: 4, done: 4 }
    default:
      return { steps, current: 3, done: 3 }
  }
}
