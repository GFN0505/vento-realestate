import { NIGERIAN_STATES, WHT_CREDIT_NOTE_EMAIL_STATES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { billPayments, whtAuthority } from './bills'
import { vendorProfiles } from './contacts'
import { files } from './files'
import { entities, organizations } from './organization'
import { collectionAccounts } from './receipts'

// WHT remittances and credit notes (Finance slice 10 plan §3; decisions 0085 and 0086). A
// remittance is one company's payment to the NRS or one state's IRS for one month of payments,
// covering the payments written as its items, frozen; one credit note per item, numbered per
// company. Append-only (0115), except a credit note's PDF and email fields. "Remitted" is the
// existence of a live item: payments are append-only, so it is never a column on them.

export const whtCreditNoteEmail = pgEnum('wht_credit_note_email', WHT_CREDIT_NOTE_EMAIL_STATES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`
const STATES = sql.raw(NIGERIAN_STATES.map(quote).join(', '))

export const whtRemittances = pgTable(
  'wht_remittances',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    authority: whtAuthority().notNull(),
    /** The state whose IRS was paid; null for the NRS. */
    authorityState: text(),
    /** The period's month, as its first day. */
    periodMonth: date({ mode: 'string' }).notNull(),
    paidOn: date({ mode: 'string' }).notNull(),
    collectionAccountId: uuid().notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    /** Σ its items: worked out, never typed (0085). */
    amount: money().notNull(),
    paymentCount: integer().notNull(),
    /** The authority's receipt reference. Not unique: an authority may reuse one. */
    reference: text().notNull(),
    note: text(),
    requestKey: uuid().notNull(),
    recordedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('wht_remittances_org_id_unique').on(t.organizationId, t.id),
    unique('wht_remittances_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    unique('wht_remittances_request_key_unique').on(t.organizationId, t.requestKey),
    foreignKey({
      name: 'wht_remittances_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    // Same company, same currency: another company's or a foreign account can't be used.
    foreignKey({
      name: 'wht_remittances_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    index('wht_remittances_period_idx').on(
      t.organizationId,
      t.entityId,
      t.periodMonth,
      t.authority,
      t.authorityState,
    ),
    index('wht_remittances_account_idx').on(t.organizationId, t.collectionAccountId, t.paidOn),
    index('wht_remittances_entity_paid_idx').on(t.organizationId, t.entityId, t.paidOn),
    index('wht_remittances_recorded_by_idx').on(t.recordedByUserId),
    check('wht_remittances_currency_ngn', sql`${t.currency} = 'NGN'`),
    check('wht_remittances_amounts', sql`${t.amount} > 0 and ${t.paymentCount} > 0`),
    check(
      'wht_remittances_period',
      sql`${t.periodMonth} = date_trunc('month', ${t.periodMonth})::date
        and ${t.paidOn} >= ${t.periodMonth}`,
    ),
    check(
      'wht_remittances_state',
      sql`(${t.authority} = 'state') = (${t.authorityState} is not null)
        and (${t.authorityState} is null or ${t.authorityState} in (${STATES}))`,
    ),
    check(
      'wht_remittances_text_lengths',
      sql`char_length(${t.reference}) between 1 and 60
        and (${t.note} is null or char_length(${t.note}) <= 300)`,
    ),
  ],
)

/** One payment a remittance covers, with its vendor and whole WHT, frozen at record time. */
export const whtRemittanceItems = pgTable(
  'wht_remittance_items',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    remittanceId: uuid().notNull(),
    paymentId: uuid().notNull(),
    vendorId: uuid().notNull(),
    amount: money().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('wht_remittance_items_org_id_unique').on(t.organizationId, t.id),
    unique('wht_remittance_items_payment_unique').on(t.organizationId, t.remittanceId, t.paymentId),
    foreignKey({
      name: 'wht_remittance_items_remittance_fk',
      columns: [t.organizationId, t.entityId, t.remittanceId],
      foreignColumns: [whtRemittances.organizationId, whtRemittances.entityId, whtRemittances.id],
    }),
    // With the company: a remittance covers only its own company's payments.
    foreignKey({
      name: 'wht_remittance_items_payment_fk',
      columns: [t.organizationId, t.entityId, t.paymentId],
      foreignColumns: [billPayments.organizationId, billPayments.entityId, billPayments.id],
    }),
    foreignKey({
      name: 'wht_remittance_items_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    // Not unique: a reversed remittance's payment is covered again (0086).
    index('wht_remittance_items_payment_idx').on(t.organizationId, t.paymentId),
    index('wht_remittance_items_vendor_idx').on(t.organizationId, t.entityId, t.vendorId),
    check('wht_remittance_items_amount', sql`${t.amount} > 0`),
  ],
)

/**
 * A WHT credit note (0085): one per covered payment, `WHT-CN-0001` per company (0065), issued in
 * the remittance's transaction from a snapshot frozen then (0037). Only its PDFs (each set once)
 * and its email state ever change.
 */
export const whtCreditNotes = pgTable(
  'wht_credit_notes',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    number: integer().notNull(),
    remittanceId: uuid().notNull(),
    paymentId: uuid().notNull(),
    vendorId: uuid().notNull(),
    snapshot: jsonb().notNull(),
    pdfFileId: uuid(),
    /** PR 4 (0086): the "Cancelled" re-render; the original stays. */
    cancelledPdfFileId: uuid(),
    emailStatus: whtCreditNoteEmail().notNull().default('not_sent'),
    emailAttempts: smallint().notNull().default(0),
    emailNextAt: timestamptz(),
    emailedAt: timestamptz(),
    // PR 4 (0116): set by the drain right before the mailer is called, cleared by the mark
    // after. A reversal tells the vendor of a note marked here (the email may land after it),
    // never of one only claimed.
    emailSendingAt: timestamptz(),
    emailRequestedByUserId: byUser(),
    ...timestamps,
  },
  (t) => [
    unique('wht_credit_notes_org_id_unique').on(t.organizationId, t.id),
    unique('wht_credit_notes_number_unique').on(t.organizationId, t.entityId, t.number),
    unique('wht_credit_notes_item_unique').on(t.organizationId, t.remittanceId, t.paymentId),
    foreignKey({
      name: 'wht_credit_notes_item_fk',
      columns: [t.organizationId, t.remittanceId, t.paymentId],
      foreignColumns: [
        whtRemittanceItems.organizationId,
        whtRemittanceItems.remittanceId,
        whtRemittanceItems.paymentId,
      ],
    }),
    // With the company: a note is numbered in its remittance's company.
    foreignKey({
      name: 'wht_credit_notes_remittance_fk',
      columns: [t.organizationId, t.entityId, t.remittanceId],
      foreignColumns: [whtRemittances.organizationId, whtRemittances.entityId, whtRemittances.id],
    }),
    foreignKey({
      name: 'wht_credit_notes_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    foreignKey({
      name: 'wht_credit_notes_pdf_fk',
      columns: [t.organizationId, t.pdfFileId],
      foreignColumns: [files.organizationId, files.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'wht_credit_notes_cancelled_pdf_fk',
      columns: [t.organizationId, t.cancelledPdfFileId],
      foreignColumns: [files.organizationId, files.id],
    }).onDelete('restrict'),
    index('wht_credit_notes_remittance_idx').on(t.organizationId, t.remittanceId, t.number),
    index('wht_credit_notes_payment_idx').on(t.organizationId, t.paymentId),
    index('wht_credit_notes_vendor_idx').on(t.organizationId, t.vendorId),
    index('wht_credit_notes_pdf_idx').on(t.pdfFileId),
    index('wht_credit_notes_cancelled_pdf_idx').on(t.cancelledPdfFileId),
    index('wht_credit_notes_requested_by_idx').on(t.emailRequestedByUserId),
    // The email sweep, across organizations (0064's sweeps).
    index('wht_credit_notes_email_due_idx')
      .on(t.emailNextAt)
      .where(sql`${t.emailStatus} in ('queued', 'failed')`),
    check('wht_credit_notes_number', sql`${t.number} > 0`),
    check('wht_credit_notes_attempts', sql`${t.emailAttempts} between 0 and 5`),
    check(
      'wht_credit_notes_emailed',
      sql`(${t.emailStatus} = 'sent') = (${t.emailedAt} is not null)`,
    ),
    check(
      'wht_credit_notes_sending',
      sql`${t.emailSendingAt} is null or ${t.emailStatus} = 'queued'`,
    ),
  ],
)

/**
 * A remittance's reversal (Finance slice 10 PR 4, decision 0086): written by the last approval of
 * its request, never changed. One per remittance; "live" means a remittance with no row here.
 * Dated the Lagos day of the approval, the day its mirror entry posts (0117 checks both at
 * commit). Its items stop covering their payments and its credit notes read cancelled.
 */
export const whtRemittanceReversals = pgTable(
  'wht_remittance_reversals',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    remittanceId: uuid().notNull(),
    reason: text().notNull(),
    reversedOn: date({ mode: 'string' }).notNull(),
    approvalRequestId: uuid().notNull(),
    askedByUserId: byUser().notNull(),
    /** The last approver. */
    reversedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('wht_remittance_reversals_org_id_unique').on(t.organizationId, t.id),
    unique('wht_remittance_reversals_remittance_unique').on(t.remittanceId),
    // With the company, so a reversal's entity_id can't differ from its remittance's.
    foreignKey({
      name: 'wht_remittance_reversals_remittance_fk',
      columns: [t.organizationId, t.entityId, t.remittanceId],
      foreignColumns: [whtRemittances.organizationId, whtRemittances.entityId, whtRemittances.id],
    }),
    foreignKey({
      name: 'wht_remittance_reversals_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    index('wht_remittance_reversals_entity_day_idx').on(t.organizationId, t.entityId, t.reversedOn),
    index('wht_remittance_reversals_request_idx').on(t.organizationId, t.approvalRequestId),
    index('wht_remittance_reversals_asked_by_idx').on(t.askedByUserId),
    index('wht_remittance_reversals_reversed_by_idx').on(t.reversedByUserId),
    check('wht_remittance_reversals_reason', sql`char_length(${t.reason}) between 3 and 300`),
  ],
)
