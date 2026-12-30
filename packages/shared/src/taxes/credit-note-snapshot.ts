import { z } from 'zod'
import { whtAuthority } from '../bills/bill-payment-schema'
import { WHT_CATEGORIES } from '../bills/catalog'
import { nigerianState } from '../common/nigeria'
import { isoDate } from '../common/schemas'

// What a WHT credit note prints (Finance slice 10 plan §5; decisions 0037, 0045 and 0085): frozen
// in the remittance's transaction, so later branding, name or rule changes never change an issued
// note, and it already names the authority, the remittance date and the reference. The
// developer's brand only, never a Vento mark. A person's TIN is only ever its last 4 (0041, 0081).

export const CREDIT_NOTE_SNAPSHOT_VERSION = 1

const amount = z.string().regex(/^\d{1,14}\.\d{2}$/)
/** "••••4821": a person's tax ID as it may ever be shown. */
const PERSON_TIN = /^••••[0-9]{4}$/

export const creditNoteSnapshot = z
  .object({
    version: z.literal(CREDIT_NOTE_SNAPSHOT_VERSION),
    number: z.string().regex(/^WHT-CN-\d{4,}$/),
    /** The remittance's paid-on day: the note is issued when the tax is remitted. */
    issuedOn: isoDate,
    brand: z.object({
      primary: z.string(),
      onPrimary: z.string(),
      accent: z.string(),
      logoFileId: z.string().nullable(),
      tagline: z.string().nullable(),
      contact: z
        .object({
          phone: z.string().nullable(),
          email: z.string().nullable(),
          address: z.string().nullable(),
          website: z.string().nullable(),
        })
        .nullable(),
    }),
    company: z.object({
      name: z.string(),
      rcNumber: z.string().nullable(),
      tin: z.string().nullable(),
      /** The company's address from its branding; absent on notes issued before PR 2. */
      address: z.string().nullish(),
    }),
    vendor: z.object({
      name: z.string(),
      kind: z.enum(['company', 'individual']),
      /** A company's TIN, a person's "••••4821", or "No TIN". */
      tin: z.string(),
    }),
    bill: z.object({
      number: z.string(),
      invoiceNumber: z.string(),
      purchaseOrders: z.array(z.string()).max(20),
      /** The first line's description, with "and 2 more lines". */
      description: z.string(),
    }),
    payment: z.object({ paidOn: isoDate, settled: amount }),
    lines: z
      .array(
        z.object({
          category: z.enum(WHT_CATEGORIES),
          /** The rate applied, e.g. "2.0000" (the rule's × the no-TIN multiplier). */
          rate: z.string(),
          doubled: z.boolean(),
          base: amount,
          amount,
        }),
      )
      .min(1)
      .max(100),
    totalBase: amount,
    totalWht: amount,
    period: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), label: z.string() }),
    authority: z.object({
      kind: whtAuthority,
      state: nigerianState.nullable(),
      /** "Nigeria Revenue Service". */
      name: z.string(),
      /** "NRS". */
      label: z.string(),
    }),
    remittedOn: isoDate,
    reference: z.string().min(1).max(60),
    preparedBy: z.string(),
  })
  .refine(
    (s) =>
      s.vendor.kind === 'company' || s.vendor.tin === 'No TIN' || PERSON_TIN.test(s.vendor.tin),
    {
      path: ['vendor', 'tin'],
      message: 'A person’s tax ID is shown as its last 4 only',
    },
  )
export type CreditNoteSnapshot = z.infer<typeof creditNoteSnapshot>
