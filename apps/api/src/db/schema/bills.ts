import {
  BILL_LINE_KINDS,
  BILL_STATUSES,
  INVOICE_KEY_IGNORED,
  INVOICE_ROUNDING_LIMIT,
  NIGERIAN_STATES,
  WHT_AUTHORITIES,
  WHT_CATEGORIES,
  WHT_EXEMPTIONS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { contactKind, vendorProfiles } from './contacts'
import { files } from './files'
import { booksSettings, ledgerAccountCompanies, ledgerPostingRole, vatOnCosts } from './ledger'
import { organizations } from './organization'
import { goodsReceiptLines, goodsReceipts, purchaseOrderLines, purchaseOrders } from './procurement'
import { projectPhases, projects } from './projects'
import { collectionAccounts } from './receipts'
import { statutoryRules } from './statutory'

// Vendor bills (Finance slice 8 plan §3; decisions 0079 and 0080). A bill belongs to one company
// and names one vendor and at most one PO; its lines and what each PO line takes from each
// delivery key through it. Composite same-organization keys throughout (0012). The guards in
// 0108 keep drafts the only thing that changes, the takes within what was received, the totals
// equal to the lines and an approved bill posted; the services check first.

export const vendorBillStatus = pgEnum('vendor_bill_status', BILL_STATUSES)
export const vendorBillLineKind = pgEnum('vendor_bill_line_kind', BILL_LINE_KINDS)
export const whtCategory = pgEnum('wht_category', WHT_CATEGORIES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })
const LIMIT = sql.raw(INVOICE_ROUNDING_LIMIT)
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`
const STATES = sql.raw(NIGERIAN_STATES.map(quote).join(', '))
/**
 * The generated invoice key, built from the shared character set so it matches `invoiceKey`
 * exactly: the set dropped, then a–z upper cased with `translate` (locale-proof, unlike upper).
 */
const INVOICE_KEY_SQL = `translate(regexp_replace(invoice_number, '[${INVOICE_KEY_IGNORED}]', '', 'g'), 'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')`

export const vendorBills = pgTable(
  'vendor_bills',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    /** BILL-0001, per company at creation (decision 0065); never reused, even when void. */
    number: text().notNull(),
    vendorId: uuid().notNull(),
    purchaseOrderId: uuid(),
    invoiceNumber: text().notNull(),
    /** How invoice numbers compare (rule 3); the shared `invoiceKey` is its twin. */
    invoiceKey: text().generatedAlwaysAs(sql.raw(INVOICE_KEY_SQL)),
    /** The vendor's date as printed (0080). */
    invoiceDate: date({ mode: 'string' }).notNull(),
    /** The day it is booked and posted: open, after the start, not in the future (0080). */
    billDate: date({ mode: 'string' }).notNull(),
    dueDate: date({ mode: 'string' }).notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    subtotal: money().notNull(),
    vatAmount: money().notNull(),
    /** invoice_total − (subtotal + VAT): under ₦1.00 either way (Q6). */
    roundingAmount: money().notNull(),
    total: money().notNull(),
    invoiceTotal: money().notNull(),
    /** The VAT rule on the bill date, when the vendor is VAT registered (0062). */
    vatRuleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    vatRate: numeric({ precision: 7, scale: 4 }),
    /** Books settings' VAT on costs, copied when it is approved and never changed (Q7). */
    vatOnCosts: vatOnCosts(),
    invoiceFileId: uuid(),
    note: text(),
    status: vendorBillStatus().notNull().default('draft'),
    version: integer().notNull().default(1),
    approvalRequestId: uuid(),
    approvedAt: timestamptz(),
    approvedByUserId: byUser(),
    voidedAt: timestamptz(),
    voidedByUserId: byUser(),
    voidReason: text(),
    createdByUserId: byUser().notNull(),
    updatedByUserId: byUser(),
    ...timestamps,
  },
  (t) => [
    unique('vendor_bills_org_id_unique').on(t.organizationId, t.id),
    // Lines and takes key through the bill's company.
    unique('vendor_bills_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    unique('vendor_bills_org_entity_number_unique').on(t.organizationId, t.entityId, t.number),
    unique('vendor_bills_invoice_file_unique').on(t.invoiceFileId),
    // One live bill per vendor invoice in a company (rule 3).
    uniqueIndex('vendor_bills_invoice_unique')
      .on(t.organizationId, t.entityId, t.vendorId, t.invoiceKey)
      .where(sql`${t.status} <> 'void'`),
    // A bill needs the company's books (Q1).
    foreignKey({
      name: 'vendor_bills_books_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [booksSettings.organizationId, booksSettings.entityId],
    }),
    foreignKey({
      name: 'vendor_bills_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    foreignKey({
      name: 'vendor_bills_po_fk',
      columns: [t.organizationId, t.purchaseOrderId],
      foreignColumns: [purchaseOrders.organizationId, purchaseOrders.id],
    }),
    foreignKey({
      name: 'vendor_bills_invoice_file_fk',
      columns: [t.organizationId, t.invoiceFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'vendor_bills_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    // To pay and You owe, per company.
    index('vendor_bills_entity_status_due_idx').on(
      t.organizationId,
      t.entityId,
      t.status,
      t.dueDate,
    ),
    // The overview across companies.
    index('vendor_bills_open_due_idx')
      .on(t.organizationId, t.status, t.dueDate)
      .where(sql`${t.status} in ('approved', 'part_paid')`),
    // All, newest first.
    index('vendor_bills_entity_created_idx').on(t.organizationId, t.entityId, t.createdAt.desc()),
    // A vendor's bills; the control check.
    index('vendor_bills_vendor_idx').on(t.organizationId, t.vendorId, t.status),
    index('vendor_bills_po_idx')
      .on(t.organizationId, t.purchaseOrderId)
      .where(sql`${t.purchaseOrderId} is not null`),
    index('vendor_bills_approval_request_idx')
      .on(t.organizationId, t.approvalRequestId)
      .where(sql`${t.approvalRequestId} is not null`),
    index('vendor_bills_vat_rule_idx').on(t.vatRuleId),
    index('vendor_bills_approved_by_idx').on(t.approvedByUserId),
    index('vendor_bills_voided_by_idx').on(t.voidedByUserId),
    index('vendor_bills_created_by_idx').on(t.createdByUserId),
    index('vendor_bills_updated_by_idx').on(t.updatedByUserId),
    check('vendor_bills_number_format', sql`${t.number} ~ '^BILL-[0-9]{4,}$'`),
    check(
      'vendor_bills_invoice_number_length',
      sql`char_length(${t.invoiceNumber}) between 1 and 40`,
    ),
    check('vendor_bills_note_length', sql`${t.note} is null or char_length(${t.note}) <= 300`),
    // Foreign-currency bills are R2.
    check('vendor_bills_currency_ngn', sql`${t.currency} = 'NGN'`),
    check('vendor_bills_bill_after_invoice', sql`${t.billDate} >= ${t.invoiceDate}`),
    check('vendor_bills_due_after_invoice', sql`${t.dueDate} >= ${t.invoiceDate}`),
    check(
      'vendor_bills_amounts',
      sql`${t.subtotal} >= 0 and ${t.vatAmount} >= 0 and ${t.total} > 0 and ${t.invoiceTotal} > 0
        and ${t.total} = ${t.subtotal} + ${t.vatAmount} + ${t.roundingAmount}
        and ${t.roundingAmount} = ${t.invoiceTotal} - (${t.subtotal} + ${t.vatAmount})
        and abs(${t.roundingAmount}) < ${LIMIT}`,
    ),
    check('vendor_bills_vat_rule_pair', sql`(${t.vatRuleId} is null) = (${t.vatRate} is null)`),
    check(
      'vendor_bills_approved_fields',
      sql`(${t.approvedAt} is null) = (${t.approvedByUserId} is null)
        and (${t.approvedAt} is null) = (${t.vatOnCosts} is null)
        and (${t.status} not in ('approved', 'part_paid', 'paid') or ${t.approvedAt} is not null)
        and (${t.status} not in ('draft', 'waiting') or ${t.approvedAt} is null)`,
    ),
    check(
      'vendor_bills_void_fields',
      sql`(${t.voidedAt} is null) = (${t.voidedByUserId} is null)
        and (${t.voidedAt} is null) = (${t.voidReason} is null)
        and (${t.voidedAt} is not null) = (${t.status} = 'void')
        and (${t.voidReason} is null or char_length(${t.voidReason}) between 3 and 300)`,
    ),
    check(
      'vendor_bills_waiting_request',
      sql`${t.status} <> 'waiting' or ${t.approvalRequestId} is not null`,
    ),
    check(
      'vendor_bills_invoice_attached',
      sql`${t.status} in ('draft', 'void') or ${t.invoiceFileId} is not null`,
    ),
    check('vendor_bills_version_positive', sql`${t.version} >= 1`),
  ],
)

export const vendorBillLines = pgTable(
  'vendor_bill_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    billId: uuid().notNull(),
    position: smallint().notNull(),
    kind: vendorBillLineKind().notNull(),
    purchaseOrderLineId: uuid(),
    projectId: uuid(),
    phaseId: uuid(),
    /** `project` lines: which property-under-development role the cost goes to. */
    costRole: ledgerPostingRole(),
    /** `account` and `old_books` lines (the latter always the accrued-expenses account). */
    accountId: uuid(),
    description: text().notNull(),
    unit: text(),
    quantity: numeric({ precision: 14, scale: 3 }),
    rate: money(),
    /** The PO line's rate, kept beside the billed one (rule 5). */
    poRate: money(),
    amount: money().notNull(),
    vatAmount: money().notNull().default('0'),
    noVatReason: text(),
    whtCategory: whtCategory().notNull(),
    /** `po` lines: the 2120 the line clears, Σ of its takes' (set at approval, 0079). */
    clearedNgn: money(),
    ...timestamps,
  },
  (t) => [
    unique('vendor_bill_lines_org_id_unique').on(t.organizationId, t.id),
    unique('vendor_bill_lines_org_bill_id_unique').on(t.organizationId, t.billId, t.id),
    unique('vendor_bill_lines_bill_position_unique').on(t.billId, t.position),
    foreignKey({
      name: 'vendor_bill_lines_bill_fk',
      columns: [t.organizationId, t.entityId, t.billId],
      foreignColumns: [vendorBills.organizationId, vendorBills.entityId, vendorBills.id],
    }),
    foreignKey({
      name: 'vendor_bill_lines_po_line_fk',
      columns: [t.organizationId, t.purchaseOrderLineId],
      foreignColumns: [purchaseOrderLines.organizationId, purchaseOrderLines.id],
    }),
    // A project line's project is in the bill's company (rule 4).
    foreignKey({
      name: 'vendor_bill_lines_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }).onUpdate('restrict'),
    foreignKey({
      name: 'vendor_bill_lines_phase_fk',
      columns: [t.organizationId, t.projectId, t.phaseId],
      foreignColumns: [projectPhases.organizationId, projectPhases.projectId, projectPhases.id],
    }),
    // Only an account switched on in the company can take the line (0059).
    foreignKey({
      name: 'vendor_bill_lines_account_fk',
      columns: [t.organizationId, t.entityId, t.accountId],
      foreignColumns: [
        ledgerAccountCompanies.organizationId,
        ledgerAccountCompanies.entityId,
        ledgerAccountCompanies.accountId,
      ],
    }),
    index('vendor_bill_lines_bill_idx').on(t.organizationId, t.billId, t.position),
    index('vendor_bill_lines_po_line_idx')
      .on(t.organizationId, t.purchaseOrderLineId)
      .where(sql`${t.kind} = 'po'`),
    index('vendor_bill_lines_project_idx')
      .on(t.organizationId, t.projectId)
      .where(sql`${t.projectId} is not null`),
    index('vendor_bill_lines_account_idx')
      .on(t.organizationId, t.accountId)
      .where(sql`${t.accountId} is not null`),
    check(
      'vendor_bill_lines_by_kind',
      sql`case ${t.kind}
        when 'po' then ${t.purchaseOrderLineId} is not null and ${t.projectId} is not null
          and ${t.phaseId} is not null and ${t.quantity} > 0 and ${t.rate} > 0
          and ${t.poRate} is not null and ${t.amount} = round(${t.quantity} * ${t.rate}, 2)
          and ${t.accountId} is null and ${t.costRole} is null
        when 'project' then ${t.projectId} is not null and ${t.phaseId} is not null
          and ${t.costRole} in ('wip_construction', 'wip_professional_fees', 'wip_infrastructure')
          and ${t.purchaseOrderLineId} is null and ${t.accountId} is null
          and ${t.quantity} is null and ${t.rate} is null and ${t.poRate} is null
        when 'account' then ${t.accountId} is not null and ${t.purchaseOrderLineId} is null
          and ${t.costRole} is null and ${t.phaseId} is null
          and ${t.quantity} is null and ${t.rate} is null and ${t.poRate} is null
        when 'old_books' then ${t.accountId} is not null and ${t.projectId} is null
          and ${t.phaseId} is null and ${t.purchaseOrderLineId} is null and ${t.costRole} is null
          and ${t.vatAmount} = 0 and ${t.quantity} is null and ${t.rate} is null
          and ${t.poRate} is null
        else false end`,
    ),
    check('vendor_bill_lines_amounts', sql`${t.amount} > 0 and ${t.vatAmount} >= 0`),
    check(
      'vendor_bill_lines_no_vat_reason',
      sql`${t.noVatReason} is null or (char_length(${t.noVatReason}) between 3 and 120
        and ${t.vatAmount} = 0)`,
    ),
    check(
      'vendor_bill_lines_cleared',
      sql`${t.clearedNgn} is null or (${t.kind} = 'po' and ${t.clearedNgn} >= 0)`,
    ),
    check('vendor_bill_lines_position', sql`${t.position} between 1 and 100`),
    check(
      'vendor_bill_lines_description_length',
      sql`char_length(${t.description}) between 2 and 500`,
    ),
    check(
      'vendor_bill_lines_unit_length',
      sql`${t.unit} is null or char_length(${t.unit}) between 1 and 16`,
    ),
  ],
)

/** What each PO line on a bill takes from each delivery (0079): held while draft or waiting. */
export const vendorBillReceiptLines = pgTable(
  'vendor_bill_receipt_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    billId: uuid().notNull(),
    billLineId: uuid().notNull(),
    goodsReceiptId: uuid().notNull(),
    goodsReceiptLineId: uuid().notNull(),
    purchaseOrderLineId: uuid().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    /** The 2120 value this take clears: null until approval. */
    clearedNgn: money(),
    ...timestamps,
  },
  (t) => [
    unique('vendor_bill_receipt_lines_org_id_unique').on(t.organizationId, t.id),
    unique('vendor_bill_receipt_lines_line_delivery_unique').on(t.billLineId, t.goodsReceiptLineId),
    foreignKey({
      name: 'vendor_bill_receipt_lines_bill_line_fk',
      columns: [t.organizationId, t.billId, t.billLineId],
      foreignColumns: [vendorBillLines.organizationId, vendorBillLines.billId, vendorBillLines.id],
    }),
    foreignKey({
      name: 'vendor_bill_receipt_lines_bill_fk',
      columns: [t.organizationId, t.entityId, t.billId],
      foreignColumns: [vendorBills.organizationId, vendorBills.entityId, vendorBills.id],
    }),
    foreignKey({
      name: 'vendor_bill_receipt_lines_receipt_fk',
      columns: [t.organizationId, t.goodsReceiptId],
      foreignColumns: [goodsReceipts.organizationId, goodsReceipts.id],
    }),
    foreignKey({
      name: 'vendor_bill_receipt_lines_receipt_line_fk',
      columns: [t.organizationId, t.goodsReceiptLineId],
      foreignColumns: [goodsReceiptLines.organizationId, goodsReceiptLines.id],
    }),
    foreignKey({
      name: 'vendor_bill_receipt_lines_po_line_fk',
      columns: [t.organizationId, t.purchaseOrderLineId],
      foreignColumns: [purchaseOrderLines.organizationId, purchaseOrderLines.id],
    }),
    // What's left on a delivery line, isBilled, the guards.
    index('vendor_bill_receipt_lines_receipt_line_idx').on(t.organizationId, t.goodsReceiptLineId),
    index('vendor_bill_receipt_lines_receipt_idx').on(t.organizationId, t.goodsReceiptId),
    index('vendor_bill_receipt_lines_bill_idx').on(t.organizationId, t.billId),
    index('vendor_bill_receipt_lines_po_line_idx').on(t.organizationId, t.purchaseOrderLineId),
    // The close checklist's billed goods read a company's takes (billedGoods, held.ts).
    index('vendor_bill_receipt_lines_entity_idx').on(t.organizationId, t.entityId),
    check('vendor_bill_receipt_lines_quantity', sql`${t.quantity} > 0`),
    check(
      'vendor_bill_receipt_lines_cleared',
      sql`${t.clearedNgn} is null or ${t.clearedNgn} >= 0`,
    ),
  ],
)

// Bill payments (Finance slice 9 plan §3; decisions 0062, 0083 and 0084). One row per payment of
// one bill, from one NGN bank account of the bill's company, frozen with the payee's and payer's
// facts it used; one WHT row per bill line per payment naming the rule, rate and multiplier.
// Append-only (0111): a wrong payment is reversed by its own row (PR 3), never edited.

export const whtAuthority = pgEnum('wht_authority', WHT_AUTHORITIES)
export const whtExemption = pgEnum('wht_exemption', WHT_EXEMPTIONS)

export const billPayments = pgTable(
  'bill_payments',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    billId: uuid().notNull(),
    vendorId: uuid().notNull(),
    paidOn: date({ mode: 'string' }).notNull(),
    collectionAccountId: uuid().notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    bankReference: text(),
    note: text(),
    /** What comes off the bill: the bank's figure and the WHT together (IFRS 9.3.3.1). */
    settled: money().notNull(),
    whtAmount: money().notNull(),
    /** settled − WHT: what left the bank. */
    bankAmount: money().notNull(),
    /** This payment took the bill to nil: its bases are each line's exact remainder. */
    settlesRest: boolean().notNull(),
    payeeKind: contactKind().notNull(),
    payeeResident: boolean().notNull(),
    payeeState: text(),
    payeeHasTaxId: boolean().notNull(),
    /** Last 4 only (0041, 0081). */
    payeeTaxIdLast4: text(),
    payeeSmallDeclared: boolean().notNull(),
    payerSmallCompany: boolean().notNull(),
    /** This company's earlier live WHT bases to the vendor in the paid-on month. */
    monthBefore: money().notNull().default('0'),
    smallLimitRuleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    requestKey: uuid().notNull(),
    recordedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('bill_payments_org_id_unique').on(t.organizationId, t.id),
    unique('bill_payments_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    unique('bill_payments_org_bill_id_unique').on(t.organizationId, t.billId, t.id),
    // WHT lines point here with the company too, so a line's entity_id can't drift from its payment's.
    unique('bill_payments_org_entity_bill_id_unique').on(
      t.organizationId,
      t.entityId,
      t.billId,
      t.id,
    ),
    unique('bill_payments_request_key_unique').on(t.organizationId, t.requestKey),
    foreignKey({
      name: 'bill_payments_bill_fk',
      columns: [t.organizationId, t.entityId, t.billId],
      foreignColumns: [vendorBills.organizationId, vendorBills.entityId, vendorBills.id],
    }),
    foreignKey({
      name: 'bill_payments_vendor_fk',
      columns: [t.organizationId, t.vendorId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    // Same company, same currency: another company's or a foreign account can't be used.
    foreignKey({
      name: 'bill_payments_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    // Spent, and the month's small-payer sum per vendor.
    index('bill_payments_entity_paid_idx').on(t.organizationId, t.entityId, t.paidOn),
    index('bill_payments_vendor_paid_idx').on(t.organizationId, t.entityId, t.vendorId, t.paidOn),
    index('bill_payments_bill_idx').on(t.organizationId, t.billId),
    index('bill_payments_account_idx').on(t.organizationId, t.collectionAccountId, t.paidOn),
    index('bill_payments_recorded_by_idx').on(t.recordedByUserId),
    index('bill_payments_limit_rule_idx').on(t.smallLimitRuleId),
    // Finance slice 10: the Taxes reads, the tile and the checklist read only payments with WHT.
    // `wht_amount` rides along so the open-months sums are index-only (payments are
    // append-only, so the visibility map stays set); `id` too since PR 4 (0116), so the per-line
    // detail joins its WHT lines from the index alone. Last, so the order by day is kept.
    index('bill_payments_wht_open_cover_idx')
      .on(t.organizationId, t.entityId, t.paidOn, t.whtAmount, t.id)
      .where(sql`${t.whtAmount} > 0`),
    check('bill_payments_currency_ngn', sql`${t.currency} = 'NGN'`),
    check(
      'bill_payments_amounts',
      sql`${t.settled} > 0 and ${t.whtAmount} >= 0 and ${t.bankAmount} > 0
        and ${t.bankAmount} = ${t.settled} - ${t.whtAmount}`,
    ),
    check(
      'bill_payments_payee_state',
      sql`${t.payeeState} is null or ${t.payeeState} in (${STATES})`,
    ),
    check(
      'bill_payments_payee_tax_id',
      sql`(${t.payeeTaxIdLast4} is null or ${t.payeeTaxIdLast4} ~ '^[0-9]{4}$')
        and (${t.payeeHasTaxId} or ${t.payeeTaxIdLast4} is null)`,
    ),
    check(
      'bill_payments_small_payer',
      sql`${t.monthBefore} >= 0
        and (${t.smallLimitRuleId} is null) = (not ${t.payerSmallCompany})`,
    ),
    check(
      'bill_payments_text_lengths',
      sql`(${t.bankReference} is null or char_length(${t.bankReference}) between 1 and 60)
        and (${t.note} is null or char_length(${t.note}) <= 300)`,
    ),
  ],
)

export const billPaymentWht = pgTable(
  'bill_payment_wht',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    paymentId: uuid().notNull(),
    billId: uuid().notNull(),
    billLineId: uuid().notNull(),
    /** The bill line's. */
    position: smallint().notNull(),
    category: whtCategory().notNull(),
    ruleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    rate: numeric({ precision: 7, scale: 4 }),
    /** The no-TIN or small-supplier rule, when it changed the rate. */
    multiplierRuleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    multiplier: numeric({ precision: 7, scale: 4 }).notNull().default('1'),
    /** The line's before-VAT amount. */
    lineAmount: money().notNull(),
    base: money().notNull(),
    amount: money().notNull(),
    authority: whtAuthority(),
    authorityState: text(),
    exemption: whtExemption(),
    ...timestamps,
  },
  (t) => [
    unique('bill_payment_wht_org_id_unique').on(t.organizationId, t.id),
    unique('bill_payment_wht_payment_line_unique').on(t.paymentId, t.billLineId),
    foreignKey({
      name: 'bill_payment_wht_payment_fk',
      columns: [t.organizationId, t.entityId, t.billId, t.paymentId],
      foreignColumns: [
        billPayments.organizationId,
        billPayments.entityId,
        billPayments.billId,
        billPayments.id,
      ],
    }),
    foreignKey({
      name: 'bill_payment_wht_line_fk',
      columns: [t.organizationId, t.billId, t.billLineId],
      foreignColumns: [vendorBillLines.organizationId, vendorBillLines.billId, vendorBillLines.id],
    }),
    // Slice 10's schedule per authority.
    index('bill_payment_wht_authority_idx').on(
      t.organizationId,
      t.entityId,
      t.authority,
      t.authorityState,
    ),
    // Finance slice 10 PR 4 (0116): what Taxes' per-line sums read rides in the index, so the
    // detail over open months reads it alone (index-only; the table is append-only, so the
    // visibility map stays set). Replaces the plain (org, payment) index it starts with.
    index('bill_payment_wht_payment_cover_idx').on(
      t.organizationId,
      t.paymentId,
      t.amount,
      t.authority,
      t.authorityState,
    ),
    index('bill_payment_wht_line_idx').on(t.organizationId, t.billLineId),
    index('bill_payment_wht_rule_idx').on(t.ruleId),
    index('bill_payment_wht_multiplier_rule_idx').on(t.multiplierRuleId),
    check(
      'bill_payment_wht_amounts',
      sql`${t.base} >= 0 and ${t.base} <= ${t.lineAmount} and ${t.amount} >= 0
        and ${t.multiplier} >= 0`,
    ),
    check(
      'bill_payment_wht_none',
      sql`${t.category} <> 'none' or (${t.exemption} = 'none_category' and ${t.ruleId} is null
        and ${t.amount} = 0)`,
    ),
    check(
      'bill_payment_wht_exempt',
      sql`${t.exemption} is null or (${t.amount} = 0 and ${t.authority} is null)`,
    ),
    // Postgres round(numeric) is half away from zero: half up for these non-negative figures.
    check(
      'bill_payment_wht_worked',
      sql`${t.exemption} is not null or (${t.ruleId} is not null and ${t.rate} is not null
        and ${t.authority} is not null
        and ${t.amount} = round(${t.base} * ${t.rate} * ${t.multiplier} / 100, 2))`,
    ),
    check(
      'bill_payment_wht_state',
      sql`coalesce(${t.authority} = 'state', false) = (${t.authorityState} is not null)
        and (${t.authorityState} is null or ${t.authorityState} in (${STATES}))`,
    ),
    check(
      'bill_payment_wht_multiplier_rule',
      sql`(${t.multiplierRuleId} is null) = (${t.multiplier} = 1)`,
    ),
    check('bill_payment_wht_rate_pair', sql`(${t.ruleId} is null) = (${t.rate} is null)`),
  ],
)

/**
 * A payment's reversal (Finance slice 9 PR 3, decision 0084): written by the last approval of
 * its request, never changed. One per payment; "live" means a payment with no row here. Dated
 * the Lagos day of the approval, the day its mirror entry posts (0113 checks both at commit).
 */
export const billPaymentReversals = pgTable(
  'bill_payment_reversals',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    paymentId: uuid().notNull(),
    billId: uuid().notNull(),
    reason: text().notNull(),
    reversedOn: date({ mode: 'string' }).notNull(),
    approvalRequestId: uuid().notNull(),
    askedByUserId: byUser().notNull(),
    /** The last approver. */
    reversedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('bill_payment_reversals_org_id_unique').on(t.organizationId, t.id),
    unique('bill_payment_reversals_payment_unique').on(t.paymentId),
    // With the company, so a reversal's entity_id can't differ from its payment's.
    foreignKey({
      name: 'bill_payment_reversals_payment_fk',
      columns: [t.organizationId, t.entityId, t.billId, t.paymentId],
      foreignColumns: [
        billPayments.organizationId,
        billPayments.entityId,
        billPayments.billId,
        billPayments.id,
      ],
    }),
    foreignKey({
      name: 'bill_payment_reversals_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    index('bill_payment_reversals_entity_day_idx').on(t.organizationId, t.entityId, t.reversedOn),
    index('bill_payment_reversals_bill_idx').on(t.organizationId, t.billId),
    index('bill_payment_reversals_request_idx').on(t.organizationId, t.approvalRequestId),
    index('bill_payment_reversals_asked_by_idx').on(t.askedByUserId),
    index('bill_payment_reversals_reversed_by_idx').on(t.reversedByUserId),
    check('bill_payment_reversals_reason', sql`char_length(${t.reason}) between 3 and 300`),
  ],
)
