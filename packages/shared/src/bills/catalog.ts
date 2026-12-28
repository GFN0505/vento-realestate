import type { AccountSubtype, PostingRole } from '../ledger/enums'

// Vendor bills (Finance slice 8 plan §2–§4; decisions 0079–0081). Fixed vocabularies, each a
// Postgres enum too (values only grow), and the product rules a bill follows. These are product
// rules, not statutory values: WHT rates, the no-TIN multiplier and the VAT rate are only ever
// read from `statutory_rules`. No zod here, so light screens can import it.

/** draft → waiting → approved → (slice 9) part_paid → paid; void from draft, waiting or approved. */
export const BILL_STATUSES = ['draft', 'waiting', 'approved', 'part_paid', 'paid', 'void'] as const
export type BillStatus = (typeof BILL_STATUSES)[number]

export const BILL_STATUS_LABELS: Readonly<Record<BillStatus, string>> = {
  draft: 'Draft',
  waiting: 'Waiting for approval',
  approved: 'Approved',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void',
}

/**
 * A PO line (quantity × rate), a project cost, an allowed account, or an invoice from the old
 * books (clears 2110 Accrued expenses, decision 0080).
 */
export const BILL_LINE_KINDS = ['po', 'project', 'account', 'old_books'] as const
export type BillLineKind = (typeof BILL_LINE_KINDS)[number]

export const BILL_LINE_KIND_LABELS: Readonly<Record<BillLineKind, string>> = {
  po: 'From the purchase order',
  project: 'Project cost',
  account: 'Account',
  old_books: 'Invoice from the old books',
}

/** The WHT categories a line can carry (spec rule 7, plus Other services: plan Q10). */
export const WHT_CATEGORIES = [
  'building_construction',
  'other_construction',
  'supply_goods',
  'professional_services',
  'rent',
  'interest',
  'brokerage',
  'directors_fees',
  'other_services',
  'none',
] as const
export type WhtCategory = (typeof WHT_CATEGORIES)[number]

export const isWhtCategory = (v: string | undefined): v is WhtCategory =>
  (WHT_CATEGORIES as readonly string[]).includes(v ?? '')

export const WHT_CATEGORY_LABELS: Readonly<Record<WhtCategory, string>> = {
  building_construction: 'Building construction',
  other_construction: 'Other construction',
  supply_goods: 'Supply of goods',
  professional_services: 'Professional services',
  rent: 'Rent or hire',
  interest: 'Interest',
  brokerage: 'Brokerage',
  directors_fees: "Directors' fees",
  other_services: 'Other services',
  none: 'None',
}

/** The picker's hint under Supply of goods (plan rule 10). */
export const SUPPLY_GOODS_HINT =
  'Goods bought from a dealer. Goods the vendor makes itself have no WHT: pick None.'

/** What a project-cost line is: the property-under-development role it debits. */
export const PROJECT_COST_ROLES = [
  'wip_construction',
  'wip_professional_fees',
  'wip_infrastructure',
] as const satisfies readonly PostingRole[]
export type ProjectCostRole = (typeof PROJECT_COST_ROLES)[number]

export const PROJECT_COST_ROLE_LABELS: Readonly<Record<ProjectCostRole, string>> = {
  wip_construction: 'Construction',
  wip_professional_fees: 'Professional fees',
  wip_infrastructure: 'Infrastructure',
}

/**
 * The accounts an *Account* line can take besides expenses (plan §2 rule 6): prepayments, land
 * held, fixed assets, and property under development (with a project when the account needs
 * one). Expense-class accounts are allowed too; anything else (banks, clearing, tax, control,
 * payables, accruals, loans, intercompany, equity, income) is refused. 0108's
 * `vendor_bill_lines_check` names the same list.
 */
export const BILL_ACCOUNT_SUBTYPES = [
  'prepayment',
  'land_held',
  'property_under_development',
  'fixed_asset',
] as const satisfies readonly AccountSubtype[]

/** An individual vendor's tax ID (decision 0081): a NIN or the 13-digit Tax ID. */
export const VENDOR_TAX_ID_FORMS = ['nin', 'tax_id'] as const
export type VendorTaxIdForm = (typeof VENDOR_TAX_ID_FORMS)[number]

/** The digits each form has. */
export const TAX_ID_DIGITS: Readonly<Record<VendorTaxIdForm, number>> = { nin: 11, tax_id: 13 }

export const TAX_ID_FORM_LABELS: Readonly<Record<VendorTaxIdForm | 'company_tin', string>> = {
  nin: 'NIN',
  tax_id: 'Tax ID',
  company_tin: 'TIN',
}

/**
 * The lines' total (amounts + VAT) must agree with the typed invoice total within this; a smaller
 * difference posts as the bill's rounding (plan Q6). A product rule, named once here and in 0108.
 */
export const INVOICE_ROUNDING_LIMIT = '1.00'

/** A bill's due date defaults to its invoice date plus this many days (plan rule 2). */
export const BILL_DUE_DAYS = 30

/** The close checklist item: goods received this many days ago or more with no bill (spec). */
export const GOODS_UNBILLED_DAYS = 60

/** Lines on one bill. */
export const MAX_BILL_LINES = 100

export const INVOICE_NUMBER_MAX = 40
export const BILL_NOTE_MAX = 300
export const BILL_LINE_DESCRIPTION_MIN = 2
export const BILL_LINE_DESCRIPTION_MAX = 500
export const NO_VAT_REASON_MIN = 3
export const NO_VAT_REASON_MAX = 120
export const BILL_VOID_REASON_MIN = 3
export const BILL_VOID_REASON_MAX = 300

/** "BILL-0001": numbered per company (decision 0065). A database check holds the same shape. */
export const billNumber = (n: number): string => `BILL-${String(n).padStart(4, '0')}`

/** The memo on an old-books line's debit to 2110 (decision 0080). */
export const OLD_BOOKS_MEMO = 'Unpaid at the start'
