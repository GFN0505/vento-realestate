import { z } from 'zod'
import { billPayStart, payRefusal, whtAuthority } from '../bills/bill-payment-schema'
import { whtAuthorityLabel } from '../bills/bill-payment-words'
import { BILL_VOID_REASON_MAX, BILL_VOID_REASON_MIN, WHT_CATEGORIES } from '../bills/catalog'
import { money } from '../common/money'
import { nigerianState } from '../common/nigeria'
import { id, isoDate, paginationInput } from '../common/schemas'
import { booksStatus } from '../ledger/views'
import { WHT_DUE_STATES } from './taxes-maths'
import { remitReferenceMessage } from './taxes-words'

// The Taxes page's schemas (Finance slice 10 plan §4; decisions 0085 and 0086). Inputs are
// strict; money in outputs is 2-dp text. A period is never stored: it is a company, an authority
// (with the state for a state IRS) and a month, worked out from payments and remittance items.

const moneyText = z.string().regex(/^-?\d{1,18}\.\d{2}$/)
const count = z.number().int().min(0)
const entryRef = z.object({ id, number: z.string() })

/** A calendar month, "2026-12". */
export const isoMonth = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Pick a month' })
  .refine((v) => v >= '1900-01', { message: 'Pick a month from 1900 onwards' })

export const WHT_REFERENCE_MAX = 60

/** A credit note's email state (plan §2 Lifecycle; the record is the queue, decision 0064). */
export const WHT_CREDIT_NOTE_EMAIL_STATES = [
  'not_sent',
  'queued',
  'sent',
  'no_email',
  'failed',
] as const
export type WhtCreditNoteEmailState = (typeof WHT_CREDIT_NOTE_EMAIL_STATES)[number]
export const WHT_NOTE_MAX = 300

/** One company, authority and month. `state` is null for the NRS and set for a state IRS. */
export const whtPeriodKey = z
  .strictObject({
    entityId: id,
    month: isoMonth,
    authority: whtAuthority,
    state: nigerianState.nullable(),
  })
  .refine((k) => (k.authority === 'state') === (k.state !== null), {
    path: ['state'],
    message: 'Pick the state for a state IRS, and none for the NRS',
  })
export type WhtPeriodKey = z.infer<typeof whtPeriodKey>

export const whtDueState = z.enum(WHT_DUE_STATES)

export const taxesInput = z.strictObject({ entityId: id.optional(), month: isoMonth.optional() })
export type TaxesInput = z.input<typeof taxesInput>

export const remittanceRow = z.object({
  id,
  paidOn: isoDate,
  reference: z.string(),
  amount: moneyText,
  paymentCount: count,
  /** "Wema Bank ··6789". */
  account: z.string(),
  entry: entryRef.nullable(),
  recordedBy: z.string(),
  creditNotes: z.object({
    count,
    first: z.string(),
    last: z.string(),
    emailed: count,
    queued: count,
    noEmail: count,
    /** The vendors behind `noEmail` (one vendor can have several notes). */
    noEmailVendors: count,
    failed: count,
  }),
  /** PR 4 (decision 0086). Always null until then. */
  reversal: z
    .object({
      state: z.enum(['waiting', 'reversed']),
      reason: z.string(),
      by: z.string(),
      on: isoDate.nullable(),
      entry: entryRef.nullable(),
      requestId: id.nullable(),
    })
    .nullable(),
  /**
   * The remittance's last reversal request that ended unapproved, while none waits or posted:
   * rejected (by whom, their comment), expired, or out of date. A cancelled one is silent (as a
   * bill payment's, slice 9).
   */
  reversalEnded: z
    .object({
      how: z.enum(['rejected', 'expired', 'out_of_date']),
      by: z.string(),
      comment: z.string().nullable(),
    })
    .nullish(),
})
export type RemittanceRow = z.infer<typeof remittanceRow>

export const whtPeriod = z.object({
  key: z.object({
    entityId: id,
    month: isoMonth,
    authority: whtAuthority,
    state: nigerianState.nullable(),
  }),
  /** "NRS", "Ogun State IRS". */
  authorityLabel: z.string(),
  withheld: moneyText,
  remitted: moneyText,
  left: moneyText,
  paymentCount: count,
  leftCount: count,
  vendors: count,
  dueOn: isoDate.nullable(),
  /** "Due 21 Jan 2027", or the missing rule's words. */
  dueWords: z.string(),
  state: whtDueState,
  daysLate: z.number().int().nullable(),
  remittances: z.array(remittanceRow).max(20),
  reversalsWaiting: count,
  can: z.object({
    remit: z.boolean(),
    export: z.boolean(),
    email: z.boolean(),
    reverse: z.boolean(),
  }),
})
export type WhtPeriod = z.infer<typeof whtPeriod>

export const taxesMonth = z.object({
  month: isoMonth,
  label: z.string(),
  today: isoDate,
  companies: z
    .array(
      z.object({
        entityId: id,
        name: z.string(),
        books: booksStatus,
        periods: z.array(whtPeriod).max(40),
        /** Earlier months with WHT left, newest first. */
        earlier: z
          .array(
            z.object({
              month: isoMonth,
              label: z.string(),
              leftNgn: moneyText,
              overdue: z.boolean(),
            }),
          )
          .max(12),
      }),
    )
    .max(50),
  /** False while any due-date rule read is unverified. */
  verified: z.boolean(),
})
export type TaxesMonth = z.infer<typeof taxesMonth>

export const PERIOD_PAYMENT_FILTERS = ['left', 'remitted', 'all'] as const

export const periodPaymentsInput = z
  .strictObject({
    entityId: id,
    month: isoMonth,
    authority: whtAuthority,
    state: nigerianState.nullable(),
    filter: z.enum(PERIOD_PAYMENT_FILTERS).default('all'),
  })
  .extend(paginationInput.shape)
  .refine((k) => (k.authority === 'state') === (k.state !== null), {
    path: ['state'],
    message: 'Pick the state for a state IRS, and none for the NRS',
  })
export type PeriodPaymentsInput = z.input<typeof periodPaymentsInput>

export const periodPayment = z.object({
  paymentId: id,
  paidOn: isoDate,
  bill: z.object({ id, number: z.string() }),
  /** `tin`: "20417765-0001", "••••4821" or "No TIN"; a person's whole number never. */
  vendor: z.object({ id, name: z.string(), tin: z.string() }),
  lines: z
    .array(
      z.object({
        category: z.enum(WHT_CATEGORIES),
        rate: z.string(),
        doubled: z.boolean(),
        base: moneyText,
        amount: moneyText,
      }),
    )
    .max(100),
  wht: moneyText,
  remittance: z.object({ id, paidOn: isoDate, reference: z.string() }).nullable(),
  creditNote: z.object({ id, number: z.string(), cancelled: z.boolean() }).nullable(),
  reversalWaiting: z.boolean(),
})
export type PeriodPayment = z.infer<typeof periodPayment>

export const remitStartInput = z
  .strictObject({
    entityId: id,
    month: isoMonth,
    authority: whtAuthority,
    state: nigerianState.nullable(),
    /** The amount on that day (payments paid on or before it). Today by default. */
    paidOn: isoDate.optional(),
  })
  .refine((k) => (k.authority === 'state') === (k.state !== null), {
    path: ['state'],
    message: 'Pick the state for a state IRS, and none for the NRS',
  })
export type RemitStartInput = z.input<typeof remitStartInput>

export const remitStart = z.object({
  key: whtPeriod.shape.key,
  companyName: z.string(),
  authorityLabel: z.string(),
  /** On `paidOn`: the payments left to remit paid on or before it. */
  paidOn: isoDate,
  amount: moneyText,
  count,
  vendors: count,
  dueOn: isoDate.nullable(),
  today: isoDate,
  /** The later of the period's first day and the books' first open day. */
  firstDay: isoDate,
  accounts: billPayStart.shape.accounts,
  /** Books locked through today, a reversal waiting, nothing to remit, books not started. */
  blocked: payRefusal.extend({ requestId: id.nullable() }).nullable(),
})
export type RemitStart = z.infer<typeof remitStart>

export const remitInput = z
  .strictObject({
    entityId: id,
    month: isoMonth,
    authority: whtAuthority,
    state: nigerianState.nullable(),
    // Any UUID: the browser makes it with crypto.randomUUID() (v4), as bill payments do.
    requestKey: z.uuid(),
    paidOn: isoDate,
    collectionAccountId: id,
    reference: z
      .string()
      .trim()
      .max(WHT_REFERENCE_MAX, {
        message: `Use ${WHT_REFERENCE_MAX} characters or fewer`,
      }),
    note: z
      .string()
      .trim()
      .max(WHT_NOTE_MAX, { message: `Use ${WHT_NOTE_MAX} characters or fewer` })
      .optional(),
    /** What the sheet showed: different at record time is `stale` (rule 8). */
    expectedAmount: money,
    expectedCount: z.number().int().min(1),
  })
  .superRefine((v, c) => {
    if ((v.authority === 'state') !== (v.state !== null)) {
      c.addIssue({
        code: 'custom',
        path: ['state'],
        message: 'Pick the state for a state IRS, and none for the NRS',
      })
    }
    if (v.reference === '') {
      c.addIssue({
        code: 'custom',
        path: ['reference'],
        message: remitReferenceMessage(whtAuthorityLabel(v.authority, v.state)),
      })
    }
  })
export type RemitInput = z.input<typeof remitInput>

export const remitOutput = z.object({ remittanceId: id, notice: z.string(), creditNotes: count })
export type RemitOutput = z.infer<typeof remitOutput>

// Slice 10 PR 2: credit notes, their PDF and their email (plan §4, §5; decision 0064).

/** At most this many notes picked by id in one Email again. */
export const EMAIL_CREDIT_NOTES_MAX = 200

export const creditNotesInput = z.strictObject({ remittanceId: id, ...paginationInput.shape })
export type CreditNotesInput = z.input<typeof creditNotesInput>

export const creditNoteRow = z.object({
  id,
  number: z.string(),
  vendor: z.string(),
  /** For "Add email" on a note whose vendor has no email address. */
  vendorId: id,
  wht: moneyText,
  email: z.enum(WHT_CREDIT_NOTE_EMAIL_STATES),
  emailedAt: z.iso.datetime().nullable(),
  /** PR 4 (decision 0086): the remittance was reversed. Always false until then. */
  cancelled: z.boolean(),
})
export type CreditNoteRow = z.infer<typeof creditNoteRow>

export const creditNoteDownloadInput = z.strictObject({ id })
export const creditNoteDownload = z.object({ url: z.string(), fileName: z.string() })
export type CreditNoteDownload = z.infer<typeof creditNoteDownload>

export const emailCreditNotesInput = z.strictObject({
  remittanceId: id,
  /** Email again: only these (sent ones included). Otherwise every note not yet sent. */
  ids: z.array(id).min(1).max(EMAIL_CREDIT_NOTES_MAX).optional(),
})
export type EmailCreditNotesInput = z.input<typeof emailCreditNotesInput>

export const emailCreditNotesOutput = z.object({
  queued: count,
  noEmail: count,
  alreadySent: count,
  notice: z.string(),
})
export type EmailCreditNotesOutput = z.infer<typeof emailCreditNotesOutput>

// Slice 10 PR 3: the schedule export, the overview's Taxes due next and Home's WHT to remit.

/** The most lines one schedule export holds (as the ledger's exports). */
export const WHT_SCHEDULE_MAX_LINES = 50_000

/** One company, authority and month: the CSV of its WHT lines (owner Q4). */
export const exportScheduleInput = whtPeriodKey
export type ExportScheduleInput = z.input<typeof exportScheduleInput>

const totalText = z.string().regex(/^\d{1,18}\.\d{2}$/)

/**
 * Taxes due next (plan §5): over the member's companies (and ?entity=), every period with WHT
 * left. `next` is the earliest due, overdue first; `moreNgn` is what every other period has left.
 * Absent without `finance.tax` or `finance.ledger`, and for members limited to projects.
 */
export const taxesDueTile = z.object({
  next: z
    .object({
      entityId: id,
      month: isoMonth,
      authority: whtAuthority,
      state: nigerianState.nullable(),
      authorityLabel: z.string(),
      amountNgn: totalText,
      dueOn: isoDate.nullable(),
      overdue: z.boolean(),
    })
    .nullable(),
  overdueNgn: totalText,
  overdueCount: count,
  moreNgn: totalText,
  /** The newest remittance in scope, for "Nothing to remit." when there is none left. */
  lastRemittedOn: isoDate.nullable(),
  /** Companies with WHT left, most first; empty with ?entity=. */
  perCompany: z.array(
    z.object({ entityId: id, name: z.string(), leftNgn: totalText, nextDueOn: isoDate.nullable() }),
  ),
})
export type TaxesDueTile = z.infer<typeof taxesDueTile>

/** Home's WHT to remit (plan §5): a period due within 7 days of the Lagos today, or overdue. */
export const whtDueRow = z.object({
  key: whtPeriod.shape.key,
  /** "Remit December WHT · ₦892,000.00 to the NRS". */
  label: z.string(),
  companyName: z.string(),
  amount: moneyText,
  dueOn: isoDate,
  /** "Due 21 Jan 2027", "Due today", "3 days overdue". */
  dueWords: z.string(),
  overdue: z.boolean(),
})
export type WhtDueRow = z.infer<typeof whtDueRow>

/** Decision 0086: a remittance's reversal, asked with a reason; it goes for approval. */
export const reverseRemittanceInput = z.strictObject({
  remittanceId: id,
  reason: z
    .string()
    .trim()
    .min(BILL_VOID_REASON_MIN, {
      message: `Say why in at least ${BILL_VOID_REASON_MIN} characters`,
    })
    .max(BILL_VOID_REASON_MAX, { message: `Use ${BILL_VOID_REASON_MAX} characters or fewer` }),
})
export type ReverseRemittanceInput = z.input<typeof reverseRemittanceInput>

/** The asker's answer: the request's notice ("Sent for approval to …"). */
export const reverseRemittanceOutput = z.object({ notice: z.string() })
export type ReverseRemittanceOutput = z.infer<typeof reverseRemittanceOutput>
