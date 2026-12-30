import { type Bill, Decimal } from '@vento/shared'
import { BILLS_COPY } from './bills-words'

type Steps = {
  steps: string[]
  current: number
  done: number
  /** Step 6's credit note, when there is exactly one: the step opens its PDF. */
  note: { index: number; id: string; number: string } | null
}

/** Live payments with WHT kept back: what steps 5 and 6 are about (Finance slice 10). */
export const whtPayments = (payments: Bill['payments']) =>
  payments.filter((p) => p.reversal?.state !== 'reversed' && new Decimal(p.wht).gt(0))

const notesOf = (payments: Bill['payments']) =>
  payments.flatMap((p) => (p.remittance?.creditNote ? [p.remittance.creditNote] : []))

/** Step 6: the credit note's number, or how many once there are several. */
function noteStep(payments: Bill['payments']): string {
  const notes = notesOf(payments)
  if (notes.length === 1) return notes[0]?.number ?? 'Credit note'
  return notes.length > 1 ? `${notes.length} credit notes` : 'Credit note'
}

/**
 * Where a bill stands (board VendorBill's steps): a draft is being recorded, a waiting bill is
 * matched and waits for approval, an approved one waits to be paid, a part-paid one says what's
 * left ("Part paid · ₦13.4m left"), and a paid one has done all four. With WHT kept back (Finance
 * slice 10), **5 WHT remitted** is ticked once every live payment's WHT is on a remittance, and
 * **6 Credit note** with it (credit notes are issued at remittance, decision 0085). A void bill
 * shows none.
 */
export function billSteps(
  bill: Pick<Bill, 'status' | 'outstanding' | 'payments'>,
  /** `finance.tax` is on: without Taxes, steps 5 and 6 only once something was remitted. */
  taxes: boolean,
): Steps | null {
  const paid =
    bill.status === 'part_paid' ? `Part paid · ${BILLS_COPY.left(bill.outstanding)}` : 'Paid'
  const withWht = whtPayments(bill.payments)
  const shown = withWht.length > 0 && (taxes || withWht.some((p) => p.remittance))
  const tax = shown ? ['WHT remitted', noteStep(withWht)] : []
  const steps = ['Bill received', 'Matched', 'Approved', paid, ...tax]
  const notes = notesOf(withWht)
  const [only] = notes
  const note = shown && notes.length === 1 && only ? { index: 5, ...only } : null
  const at = (n: number) => ({ steps, current: n, done: n, note })
  switch (bill.status) {
    case 'void':
      return null
    case 'draft':
      return at(0)
    case 'waiting':
      return at(2)
    case 'paid':
      return at(tax.length > 0 && withWht.every((p) => p.remittance) ? 6 : 4)
    default:
      return at(3)
  }
}
