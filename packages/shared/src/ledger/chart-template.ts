import type { AccountSubtype, LedgerDimension, PostingRole } from './enums'

// The Vento chart template (Finance spec, "Chart template (slice 2)"; decision 0059): copied once
// into an organization's chart the first time its ledger opens. Versioned data: a later version
// never changes a chart already copied; it reaches existing organizations only by a migration.
// Codes are permanent once used; names are the organization's to change. Bank accounts get their
// own child accounts under 1100 and 1150 when the ledger is set up (chart-setup.ts).
// Version 2 (Finance slice 5, decision 0074): due from and due to related companies need the
// other company on every line; 0100 brought charts copied from version 1 to the same.
// Version 3 (Finance slice 8, decision 0080): 2110 Accrued expenses carries `accrued_expenses`,
// which bills clear for invoices from the old books, and 1690 Accumulated depreciation carries
// `accumulated_depreciation`, which keeps bills off it; 0108 mapped both on charts already copied.

export const CHART_TEMPLATE_VERSION = 3

export type TemplateAccount = {
  code: string
  name: string
  subtype: AccountSubtype
  /** Posted only by Vento's own postings (manual lines need Accounting approve and a reason). */
  isControl?: true
  /** A foreign monetary item, revalued at month-end. */
  revalues?: true
  requiredDimensions?: readonly LedgerDimension[]
  /** The posting roles mapped here when the chart is copied. */
  roles?: readonly PostingRole[]
}

const a = (
  code: string,
  name: string,
  subtype: AccountSubtype,
  more: Omit<TemplateAccount, 'code' | 'name' | 'subtype'> = {},
): TemplateAccount => ({ code, name, subtype, ...more })

const SALE: readonly LedgerDimension[] = ['subscription']
/** Intercompany accounts name the company on the other side (decision 0074). */
export const INTERCOMPANY_DIMENSIONS: readonly LedgerDimension[] = ['counterparty_entity']
export const INTERCOMPANY_SUBTYPES: readonly AccountSubtype[] = [
  'intercompany_receivable',
  'intercompany_payable',
]

export const CHART_TEMPLATE: readonly TemplateAccount[] = [
  // Assets
  a('1010', 'Cash on hand', 'cash'),
  a('1100', 'Bank: NGN accounts', 'bank', { roles: ['bank_ngn'] }),
  a('1150', 'Bank: foreign', 'bank', { roles: ['bank_foreign'] }),
  a('1180', 'Paystack clearing', 'clearing', { isControl: true, roles: ['paystack_clearing'] }),
  a('1240', 'Prepayments', 'prepayment'),
  a('1250', 'Advances to contractors', 'prepayment'),
  a('1310', 'WHT receivable', 'tax_receivable', { roles: ['wht_receivable'] }),
  a('1320', 'Input VAT recoverable', 'tax_receivable', { roles: ['input_vat'] }),
  a('1410', 'Land held for development', 'land_held', { roles: ['land_held'] }),
  a('1420', 'Property under development: construction', 'property_under_development', {
    requiredDimensions: ['project'],
    roles: ['wip_construction'],
  }),
  a('1430', 'Property under development: professional fees', 'property_under_development', {
    roles: ['wip_professional_fees'],
  }),
  a('1440', 'Property under development: borrowing costs', 'property_under_development', {
    roles: ['wip_borrowing_costs'],
  }),
  a('1450', 'Property under development: infrastructure', 'property_under_development', {
    roles: ['wip_infrastructure'],
  }),
  a('1480', 'Completed property held for sale', 'completed_property', {
    roles: ['completed_property'],
  }),
  a('1610', 'Buildings', 'fixed_asset'),
  a('1620', 'Plant and machinery', 'fixed_asset'),
  a('1630', 'Motor vehicles', 'fixed_asset'),
  a('1640', 'Furniture and fittings', 'fixed_asset'),
  a('1650', 'Computer equipment', 'fixed_asset'),
  a('1690', 'Accumulated depreciation', 'fixed_asset', { roles: ['accumulated_depreciation'] }),
  a('1710', 'Due from related companies', 'intercompany_receivable', {
    requiredDimensions: INTERCOMPANY_DIMENSIONS,
    roles: ['due_from_related'],
  }),
  // Liabilities
  a('2100', 'Trade payables', 'payable', { isControl: true, roles: ['trade_payables'] }),
  a('2110', 'Accrued expenses', 'accrual', { roles: ['accrued_expenses'] }),
  a('2120', 'Goods received not billed', 'goods_not_billed', {
    isControl: true,
    requiredDimensions: ['contact', 'project'],
    roles: ['grni'],
  }),
  a('2130', 'Retentions payable', 'retention', { roles: ['retentions_payable'] }),
  a('2200', 'Buyer money held', 'contract_liability', {
    isControl: true,
    requiredDimensions: SALE,
    roles: ['contract_liability'],
  }),
  a('2210', 'Buyer charges held', 'contract_liability', {
    isControl: true,
    requiredDimensions: SALE,
    roles: ['buyer_charges_held'],
  }),
  a('2220', 'Refunds payable', 'refund_liability', {
    isControl: true,
    revalues: true,
    requiredDimensions: SALE,
    roles: ['refunds_payable'],
  }),
  a('2290', 'Suspense: unidentified money', 'suspense', { roles: ['suspense'] }),
  a('2310', 'WHT payable: NRS', 'tax_payable', { roles: ['wht_payable_federal'] }),
  a('2315', 'WHT payable: state', 'tax_payable', { roles: ['wht_payable_state'] }),
  a('2320', 'Output VAT', 'tax_payable', { roles: ['output_vat'] }),
  a('2330', 'PAYE payable', 'payroll_payable', { roles: ['paye_payable'] }),
  a('2340', 'Pension contributions payable', 'payroll_payable', { roles: ['pension_payable'] }),
  a('2350', 'NHF contributions payable', 'payroll_payable', { roles: ['nhf_payable'] }),
  a('2360', 'Company income tax payable', 'tax_payable', { roles: ['cit_payable'] }),
  a('2365', 'Development levy payable', 'tax_payable', { roles: ['levy_payable'] }),
  a('2370', 'Stamp duty payable', 'tax_payable', { roles: ['stamp_duty_payable'] }),
  a('2410', 'Construction loans', 'loan', { roles: ['construction_loans'] }),
  a('2420', 'Loan interest payable', 'accrual', { roles: ['loan_interest_payable'] }),
  a('2430', 'Shareholder and director loans', 'loan'),
  a('2510', 'Due to related companies', 'intercompany_payable', {
    requiredDimensions: INTERCOMPANY_DIMENSIONS,
    roles: ['due_to_related'],
  }),
  // Equity
  a('3010', 'Share capital', 'equity_capital'),
  a('3100', 'Retained earnings', 'retained_earnings', { roles: ['retained_earnings'] }),
  a('3200', 'Opening balance equity', 'opening_equity', { roles: ['opening_balance_equity'] }),
  // Income
  a('4010', 'Revenue: property', 'revenue', { roles: ['revenue_property'] }),
  a('4020', 'Revenue: land', 'revenue', { roles: ['revenue_land'] }),
  a('4100', 'Deductions kept on cancellation and default', 'other_income', {
    roles: ['deductions_kept'],
  }),
  a('4110', 'Buyer charges earned', 'other_income', { roles: ['buyer_charges_earned'] }),
  a('4200', 'Rental income', 'other_income', { roles: ['rent_income'] }),
  a('4210', 'Service charge income', 'other_income', { roles: ['service_charge_income'] }),
  a('4300', 'Interest income', 'other_income', { roles: ['interest_income'] }),
  // Costs
  a('5010', 'Cost of property sold', 'cost_of_sales', { roles: ['cost_of_property_sold'] }),
  a('5020', 'Cost of land sold', 'cost_of_sales', { roles: ['cost_of_land_sold'] }),
  a('6010', 'Salaries and wages', 'operating_expense', { roles: ['salaries'] }),
  a('6100', 'Marketing', 'operating_expense'),
  a('6110', 'Sales commissions', 'operating_expense', { roles: ['commissions'] }),
  a('6200', 'Professional fees', 'operating_expense'),
  a('6300', 'Rent and office', 'operating_expense'),
  a('6400', 'Bank charges and transfer duty', 'operating_expense', { roles: ['bank_charges'] }),
  a('6410', 'Payment processing fees', 'operating_expense', {
    roles: ['payment_processing_fees'],
  }),
  a('6500', 'Depreciation', 'operating_expense'),
  a('6900', 'Other admin expenses', 'operating_expense'),
  a('7010', 'Interest expense', 'finance_cost', { roles: ['interest_expense'] }),
  a('7100', 'FX gains and losses: realised', 'fx', { roles: ['fx_realised'] }),
  a('7110', 'FX gains and losses: unrealised', 'fx', { roles: ['fx_unrealised'] }),
  a('7900', 'Rounding', 'rounding', { roles: ['rounding'] }),
  a('8010', 'Company income tax', 'income_tax', { roles: ['cit_expense'] }),
  a('8020', 'Development levy', 'income_tax', { roles: ['levy_expense'] }),
]
