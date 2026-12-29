import { VAT_ON_COSTS } from '@vento/shared'
import { z } from 'zod'

// The bill approval's keys and stored payload, apart from the plug-in so the bill's reads and its
// approve can name them without importing the plug-in (which imports them).

export const BILL_ACTION = 'finance.bill.approve' as const
export const BILL_TARGET = 'vendor_bill'

/**
 * What the request stores: the bill, the version it was sent at, and the company's VAT on costs
 * then (the treatment the approver read). Never amounts or names.
 */
export const billPayload = z.strictObject({
  billId: z.uuid(),
  version: z.number().int().min(1),
  vatOnCosts: z.enum(VAT_ON_COSTS),
})
export type BillPayload = z.infer<typeof billPayload>
