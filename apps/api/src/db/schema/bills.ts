import {
  BILL_LINE_KINDS,
  BILL_STATUSES,
  INVOICE_KEY_IGNORED,
  INVOICE_ROUNDING_LIMIT,
  WHT_CATEGORIES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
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
import { vendorProfiles } from './contacts'
import { files } from './files'
import { booksSettings, ledgerAccountCompanies, ledgerPostingRole, vatOnCosts } from './ledger'
import { organizations } from './organization'
import { goodsReceiptLines, goodsReceipts, purchaseOrderLines, purchaseOrders } from './procurement'
import { projectPhases, projects } from './projects'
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
