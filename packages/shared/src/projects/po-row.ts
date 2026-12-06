import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { PURCHASE_ORDER_STATUSES } from './procurement-catalog'

// A purchase order as lists show it (slice 4 PR 4): its own file, so the vendor profile's recent
// POs and the procurement schemas share it without importing each other.

export const purchaseOrderStatus = z.enum(PURCHASE_ORDER_STATUSES)

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
const quantityText = z.string().regex(/^\d{1,11}\.\d{3}$/)
const named = z.object({ id, name: z.string() })

export const poRow = z.object({
  id,
  reference: z.string(),
  project: named,
  /** The project's company: the PO belongs to it. */
  entity: named,
  vendor: named,
  status: purchaseOrderStatus,
  /** A draft waiting for approval: who decides it now. */
  waiting: z.object({ requestId: id, waitingOn: z.string() }).nullable(),
  /** The last request on a draft ended without approval; the comment shows on the PO. */
  lastDecision: z
    .object({
      outcome: z.enum(['rejected', 'expired', 'cancelled']),
      by: z.string().nullable(),
      comment: z.string().nullable(),
      at: z.iso.datetime(),
    })
    .nullable(),
  total: moneyText,
  /** "Cement 42.5R · 2,000 bag" and how many more lines. */
  firstLine: z.object({ description: z.string(), quantity: quantityText, unit: z.string() }),
  lineCount: z.number().int().min(1),
  /** Accepted of ordered when every line shares a unit; null otherwise. */
  received: z.object({ accepted: quantityText, of: quantityText, unit: z.string() }).nullable(),
  poDate: isoDate,
  deliverBy: isoDate,
})
export type PoRow = z.infer<typeof poRow>
