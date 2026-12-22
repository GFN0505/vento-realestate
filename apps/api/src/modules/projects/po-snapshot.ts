import { z } from 'zod'

// What a PO's PDF is drawn from (decision 0037), frozen at approval in `issued_snapshot`: the
// company letterhead, vendor, delivery, lines, VAT and approvers as they were then. Rendering
// reads only this, so a later change to the company or vendor never alters an issued document.
// `version` lets the template read older snapshots after it changes shape.

const money = z.string().regex(/^\d{1,12}\.\d{2}$/)

export const poSnapshot = z.object({
  version: z.literal(1),
  reference: z.string(),
  poDate: z.iso.date(),
  deliverBy: z.iso.date(),
  company: z.object({
    name: z.string(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
    /** The developer group the company belongs to (the contact line). */
    organizationName: z.string(),
  }),
  vendor: z.object({
    name: z.string(),
    address: z.string().nullable(),
    rcNumber: z.string().nullable(),
    tin: z.string().nullable(),
  }),
  deliverTo: z.object({
    project: z.string(),
    area: z.string().nullable(),
    siteContactName: z.string().nullable(),
    siteContactPhone: z.string().nullable(),
  }),
  paymentTerms: z.string().nullable(),
  lines: z.array(
    z.object({
      position: z.number().int(),
      description: z.string(),
      unit: z.string(),
      quantity: z.string(),
      rate: money,
      amount: money,
    }),
  ),
  subtotal: money,
  vat: z.object({ rate: z.string(), amount: money }).nullable(),
  total: money,
  currency: z.literal('NGN'),
  /** The material requests its lines came from. */
  requestedBy: z.array(z.object({ reference: z.string(), name: z.string() })),
  /** Who sent it. */
  issuedBy: z.string(),
  /** Approvers in step order; empty when no rule applied. */
  approvedBy: z.array(z.object({ name: z.string(), step: z.number().int() })),
  approvedAt: z.iso.datetime(),
})
export type PoSnapshot = z.infer<typeof poSnapshot>
