// The ledger's fixed vocabularies (Finance slice 2 plan §2–§3, decisions 0056 and 0059). Each is a
// Postgres enum too: values can be added later, never removed or renamed. Constants and types
// only, so the web can import them without the zod schemas.

export const ACCOUNT_CLASSES = ['asset', 'liability', 'equity', 'income', 'expense'] as const
export type AccountClass = (typeof ACCOUNT_CLASSES)[number]

/** Each account type with the class it belongs to; a chart account's pair must match. */
export const ACCOUNT_SUBTYPE_CLASS = {
  bank: 'asset',
  cash: 'asset',
  clearing: 'asset',
  prepayment: 'asset',
  tax_receivable: 'asset',
  land_held: 'asset',
  property_under_development: 'asset',
  completed_property: 'asset',
  fixed_asset: 'asset',
  intercompany_receivable: 'asset',
  payable: 'liability',
  accrual: 'liability',
  goods_not_billed: 'liability',
  retention: 'liability',
  contract_liability: 'liability',
  refund_liability: 'liability',
  suspense: 'liability',
  tax_payable: 'liability',
  payroll_payable: 'liability',
  loan: 'liability',
  intercompany_payable: 'liability',
  equity_capital: 'equity',
  retained_earnings: 'equity',
  opening_equity: 'equity',
  revenue: 'income',
  other_income: 'income',
  cost_of_sales: 'expense',
  operating_expense: 'expense',
  finance_cost: 'expense',
  fx: 'expense',
  rounding: 'expense',
  income_tax: 'expense',
} as const satisfies Record<string, AccountClass>
export type AccountSubtype = keyof typeof ACCOUNT_SUBTYPE_CLASS
export const ACCOUNT_SUBTYPES = Object.keys(ACCOUNT_SUBTYPE_CLASS) as [
  AccountSubtype,
  ...AccountSubtype[],
]

/** The first digit of a code decides its class: 1 assets … 5–8 costs (spec, chart template). */
export const CLASS_OF_FIRST_DIGIT: Readonly<Record<string, AccountClass>> = {
  '1': 'asset',
  '2': 'liability',
  '3': 'equity',
  '4': 'income',
  '5': 'expense',
  '6': 'expense',
  '7': 'expense',
  '8': 'expense',
}

/** What a journal line can be tagged with; an account may require some of them. */
export const LEDGER_DIMENSIONS = [
  'project',
  'phase',
  'subscription',
  'contact',
  'counterparty_entity',
  'bank_account',
] as const
export type LedgerDimension = (typeof LEDGER_DIMENSIONS)[number]

/** Source types that post (decision 0056). Later slices add theirs. */
export const LEDGER_SOURCES = [
  'receipt',
  'refund',
  'refund_payment',
  'grn',
  'opening_position',
  'opening_balance',
  'manual_journal',
  /** A month-end revaluation run (Finance slice 7, decision 0078). */
  'fx_revaluation',
  /** A revaluation of the opening balances at the start (an opening source, 0057 and 0078). */
  'opening_revaluation',
  /** A vendor bill on its last approval, and its void (Finance slice 8, decisions 0079–0080). */
  'vendor_bill',
  /** A payment on a bill, with its WHT (Finance slice 9); `reversed` with decision 0084. */
  'bill_payment',
  /**
   * What a company paid the NRS or a state IRS for a month's WHT (Finance slice 10, decision
   * 0085); `reversed` with decision 0086.
   */
  'wht_remittance',
  /** Paystack money that can't be placed for certain, held in suspense (Finance slice 12, 0089). */
  'unmatched_money',
  /** Paystack's fee on one transaction, the company's part (Finance slice 13, decision 0092). */
  'paystack_transaction',
  /** What one Paystack settlement paid into the bank (Finance slice 13, decision 0092). */
  'paystack_settlement',
  /**
   * Record bank item on a statement line: bank charges, interest received or WHT the bank
   * deducted (Finance slice 14, decision 0095).
   */
  'bank_item',
] as const
export type LedgerSource = (typeof LEDGER_SOURCES)[number]

export const LEDGER_EVENTS = [
  'recorded',
  'reversed',
  'reversed_covered',
  'due',
  'paid',
  'received',
  'imported',
  'undone',
  'posted',
  /** Undo of a register import whose paid to date is inside the opening balances (slice 3 Q2). */
  'undone_covered',
  /** A bill voided after it posted: the mirror of its recorded entry (Finance slice 8). */
  'voided',
  /** Paystack's fee on a transaction (Finance slice 13). */
  'fee',
  /** A Paystack settlement paid into the bank (Finance slice 13). */
  'settled',
  /**
   * A receipt Paystack made, reversed (Finance slice 13, owner 31 Dec 2026): buyer money held back
   * into suspense, not out of Paystack clearing, so the money can be matched again. Posted fresh,
   * not a mirror.
   */
  'reversed_to_suspense',
  /**
   * A receipt matched from Unmatched money in, reversed because the money left Paystack (recalled
   * by the bank, recorded twice) or for AML review (Finance slice 13, owner 31 Dec 2026): buyer
   * money held out of the gateway, as any Paystack receipt's reversal for those reasons, so the
   * money doesn't go back in the queue. Posted fresh, not a mirror (the match debited suspense).
   */
  'reversed_to_gateway',
] as const
export type LedgerEvent = (typeof LEDGER_EVENTS)[number]

/**
 * Every event a reversal posts under: one reversal key (`reversed`) can be written as any of
 * them, so a reversal is looked up, held unique and counted under all of them.
 */
export const REVERSAL_EVENTS = [
  'reversed',
  'reversed_covered',
  'reversed_to_suspense',
  'reversed_to_gateway',
] as const satisfies readonly LedgerEvent[]

/** The events each source can post. A database check holds the same pairs. */
export const LEDGER_SOURCE_EVENTS = {
  receipt: [
    'recorded',
    'reversed',
    'reversed_covered',
    'reversed_to_suspense',
    'reversed_to_gateway',
  ],
  refund: ['due'],
  refund_payment: ['paid'],
  grn: ['received', 'reversed', 'reversed_covered'],
  opening_position: ['imported', 'undone', 'undone_covered'],
  opening_balance: ['posted'],
  manual_journal: ['posted', 'reversed'],
  fx_revaluation: ['posted'],
  opening_revaluation: ['posted'],
  vendor_bill: ['recorded', 'voided'],
  bill_payment: ['paid', 'reversed'],
  wht_remittance: ['paid', 'reversed'],
  unmatched_money: ['received'],
  paystack_transaction: ['fee'],
  paystack_settlement: ['settled'],
  bank_item: ['recorded'],
} as const satisfies Record<LedgerSource, readonly LedgerEvent[]>

/** Events that mirror an earlier entry, so they always name it in `reverses`. */
export const MIRROR_EVENTS = [
  'reversed',
  'undone',
  'voided',
] as const satisfies readonly LedgerEvent[]

/** Sources dated exactly on the books' start date (decision 0057). */
export const OPENING_SOURCES = [
  'opening_balance',
  'opening_position',
  'opening_revaluation',
] as const satisfies readonly LedgerSource[]

/** How VAT paid on costs is treated per company (Books settings; slice 8 posts it). */
export const VAT_ON_COSTS = ['add_to_cost', 'claim_back'] as const
export type VatOnCosts = (typeof VAT_ON_COSTS)[number]

/** A round of opening balances (Finance slice 3 plan §2): round 1 starts the books. */
export const OPENING_STATUSES = ['draft', 'sent', 'posted'] as const
export type OpeningStatus = (typeof OPENING_STATUSES)[number]

/** A row of a company's month-lock history (Finance slice 6, decision 0075). */
export const PERIOD_LOCK_KINDS = ['locked', 'reopened'] as const
export type PeriodLockKind = (typeof PERIOD_LOCK_KINDS)[number]

/** What a company's books are, from its settings row (not stored: plan §2 Lifecycles). */
export const BOOKS_STATES = ['not_started', 'sent', 'started'] as const
export type BooksState = (typeof BOOKS_STATES)[number]

/**
 * The four opening lines Vento Real Estate works out from its own records (decisions 0057 and
 * 0068), each with the posting role it lands on. Never typed.
 */
export const WORKED_OUT_ROLES = {
  buyer_money_held: 'contract_liability',
  buyer_charges_held: 'buyer_charges_held',
  refunds_payable: 'refunds_payable',
  goods_not_billed: 'grni',
} as const satisfies Record<string, PostingRole>
export type WorkedOutKind = keyof typeof WORKED_OUT_ROLES
export const WORKED_OUT_KINDS = Object.keys(WORKED_OUT_ROLES) as [WorkedOutKind, ...WorkedOutKind[]]

/** What happened to a posting key: an entry, covered by opening balances, or nothing to post. */
export const POSTING_OUTCOMES = ['posted', 'covered', 'empty'] as const
export type PostingOutcome = (typeof POSTING_OUTCOMES)[number]

/**
 * Posting roles: code posts to a role, never to a code (decision 0059). Every role the template
 * maps, later slices' included, so a role never needs a migration to exist. Words complete
 * "Used for …" on the chart.
 */
export const POSTING_ROLE_LABELS = {
  bank_ngn: 'naira bank accounts',
  bank_foreign: 'foreign currency bank accounts',
  paystack_clearing: 'Paystack money on its way to the bank',
  wht_receivable: 'tax deducted from money paid to the company',
  input_vat: 'VAT paid on costs that can be claimed back',
  land_held: 'land held for development',
  wip_construction: 'construction costs',
  wip_professional_fees: 'professional fees on projects',
  wip_borrowing_costs: 'borrowing costs on projects',
  wip_infrastructure: 'infrastructure costs',
  completed_property: 'finished property held for sale',
  due_from_related: 'money owed by other companies in the group',
  trade_payables: 'bills owed to vendors',
  grni: 'goods received not billed',
  retentions_payable: 'retentions held back from contractors',
  contract_liability: 'buyer money held',
  buyer_charges_held: 'buyer charges held',
  refunds_payable: 'refunds owed to buyers',
  suspense: 'money not yet identified',
  wht_payable_federal: 'withholding tax owed to NRS',
  wht_payable_state: 'withholding tax owed to the state',
  output_vat: 'VAT charged on sales',
  paye_payable: 'PAYE owed',
  pension_payable: 'pension contributions owed',
  nhf_payable: 'NHF contributions owed',
  cit_payable: 'company income tax owed',
  levy_payable: 'development levy owed',
  stamp_duty_payable: 'stamp duty owed',
  construction_loans: 'construction loans',
  loan_interest_payable: 'loan interest owed',
  due_to_related: 'money owed to other companies in the group',
  retained_earnings: 'profit kept from earlier years',
  opening_balance_equity: 'opening balances',
  revenue_property: 'property sales',
  revenue_land: 'land sales',
  deductions_kept: 'deductions kept when a sale ends',
  buyer_charges_earned: 'buyer charges earned',
  rent_income: 'rent',
  service_charge_income: 'service charges',
  interest_income: 'interest earned',
  cost_of_property_sold: 'the cost of property sold',
  cost_of_land_sold: 'the cost of land sold',
  salaries: 'salaries',
  commissions: 'sales commissions',
  bank_charges: 'bank charges',
  payment_processing_fees: 'payment processing fees',
  interest_expense: 'interest paid',
  fx_realised: 'exchange gains and losses on money settled',
  fx_unrealised: 'exchange gains and losses at month-end',
  rounding: 'kobo rounding',
  cit_expense: 'company income tax',
  levy_expense: 'development levy',
  /** Finance slice 8 (decision 0080): 2110, cleared by bills for invoices from the old books. */
  accrued_expenses: 'supplier invoices still unpaid at the start',
  /**
   * Finance slice 8: 1690, built up by depreciation (a later slice). A contra account, so no bill
   * line posts to it although it is a fixed asset account.
   */
  accumulated_depreciation: 'depreciation built up on fixed assets',
} as const
export type PostingRole = keyof typeof POSTING_ROLE_LABELS
export const POSTING_ROLES = Object.keys(POSTING_ROLE_LABELS) as [PostingRole, ...PostingRole[]]

/**
 * The parent a company bank account's own ledger account sits under, by its currency (0059); a
 * Paystack gateway's sits under Paystack clearing (1180, Finance slice 11, decision 0061).
 */
export const BANK_PARENT_ROLE = {
  ngn: 'bank_ngn',
  foreign: 'bank_foreign',
  gateway: 'paystack_clearing',
} as const

/** "6150", or a bank account's child "1100-01" (up to 999 per parent). A database check too. */
export const ACCOUNT_CODE_PATTERN = /^[0-9]{4}(-[0-9]{2,3})?$/
